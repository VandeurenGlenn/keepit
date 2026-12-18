import { LiteElement, css, html, property } from '@vandeurenglenn/lite'
import '@vandeurenglenn/lite-elements/icon.js'
import { api, ApiError } from '../api/client.js'
import { materialPlacementRows, placedMaterialQuantity } from '../../helpers/material-placement.js'
import { isClosedJob, planningJobOptions } from '../../helpers/planning-jobs.js'
import { planningDraftFields, planningDraftInterval } from '../../helpers/planning-draft.js'
import { confirmAction } from '../helpers/confirmation.js'
import { showToast } from '../helpers/toast.js'
import { findPlanningConflicts } from '../helpers/planning-conflicts.js'
import { setUnsavedChanges } from '../helpers/unsaved-changes.js'
import type { Job, Jobs, PlanningEntry, User, Users } from '../../types/index.js'

const dateKey = (date: Date) => {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

const monthGrid = (month: Date): Date[] => {
  const first = new Date(month.getFullYear(), month.getMonth(), 1)
  const mondayOffset = (first.getDay() + 6) % 7
  const start = new Date(first)
  start.setDate(first.getDate() - mondayOffset)
  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(start)
    date.setDate(start.getDate() + index)
    return date
  })
}

const timeValue = (iso: string) =>
  new Intl.DateTimeFormat('nl-BE', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso))

const agendaDate = new Intl.DateTimeFormat('nl-BE', { weekday: 'long', day: 'numeric', month: 'long' })

export class PlanningView extends LiteElement {
  @property({ type: Object, consumes: true }) accessor user: User | undefined
  @property({ type: Object, consumes: true }) accessor jobs: Jobs = {}
  @property({ type: Object, consumes: true }) accessor users: Users = {}
  @property({ type: Object }) accessor visibleMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1)
  @property({ type: Array }) accessor entries: PlanningEntry[] = []
  @property({ type: Boolean }) accessor loading = true
  @property({ type: Boolean }) accessor createOnOpen = false
  @property({ type: String }) accessor viewMode: 'agenda' | 'month' | '' = ''
  @property({ type: Boolean }) accessor saving = false
  @property({ type: Boolean }) accessor editorOpen = false
  @property({ type: String }) accessor editingId = ''
  @property({ type: String }) accessor selectedDate = dateKey(new Date())
  @property({ type: String }) accessor selectedJob = ''
  @property({ type: Array }) accessor selectedUsers: string[] = []
  @property({ type: String }) accessor startTime = '08:00'
  @property({ type: String }) accessor endTime = '16:30'
  @property({ type: Number }) accessor endDayOffset = 0
  @property({ type: String }) accessor copiedFromDate = ''
  @property({ type: String }) accessor notes = ''
  @property({ type: String }) accessor error = ''
  @property({ type: String }) accessor loadError = ''
  @property({ type: Boolean }) accessor savingPlacement = false
  @property({ type: String }) accessor placementError = ''
  editorBaseline = ''
  private creationId = ''
  private editorOpener?: HTMLElement
  private entriesRequest = 0
  private mobileLayout = matchMedia('(max-width: 720px)')
  private updateLayout = () => this.requestRender()

  draftSignature(){return JSON.stringify([this.selectedDate,this.selectedJob,[...this.selectedUsers].sort(),this.startTime,this.endTime,this.endDayOffset,this.notes])}
  get editorDirty(){return this.editorOpen&&Boolean(this.editorBaseline)&&this.draftSignature()!==this.editorBaseline}
  onChange(){queueMicrotask(()=>{if(this.isConnected)setUnsavedChanges('planning',this.editorDirty)})}
  get canEdit() { return this.user?.roles?.includes('admin') === true }

  focusEditor() {
    this.editorOpener = this.shadowRoot?.activeElement as HTMLElement | undefined
    requestAnimationFrame(() => { if (this.editorOpen) this.shadowRoot?.querySelector<HTMLElement>('.editor-head button')?.focus() })
  }

  async closeEditor() {
    if (this.saving || this.savingPlacement) return
    if (this.editorDirty && !(await confirmAction({ title: 'Planning sluiten?', message: 'Niet-bewaarde wijzigingen aan de planning gaan verloren. Al afgevinkt materiaal blijft bewaard.', confirmLabel: 'Wijzigingen weggooien' }))) return
    this.editorOpen = false
    this.editorOpener?.focus()
  }

  connectedCallback() {
    super.connectedCallback()
    this.mobileLayout.addEventListener('change', this.updateLayout)
    void this.loadEntries()
  }

  firstRender() {
    if (this.createOnOpen) this.openNew()
  }

  disconnectedCallback() {
    this.mobileLayout.removeEventListener('change', this.updateLayout)
    this.entriesRequest++
    this.editorOpen = false
    setUnsavedChanges('planning',false)
    super.disconnectedCallback()
  }

  get days() {
    return monthGrid(this.visibleMonth)
  }

  get monthLabel() {
    const label = new Intl.DateTimeFormat('nl-BE', { month: 'long', year: 'numeric' }).format(this.visibleMonth)
    return label.charAt(0).toUpperCase() + label.slice(1)
  }

  get upcoming() {
    const now = new Date()
    now.setHours(0, 0, 0, 0)
    return this.entries.filter((entry) => new Date(entry.end) >= now).slice(0, 6)
  }

  entriesForDay(day: Date) {
    const key = dateKey(day)
    return this.entries.filter((entry) => dateKey(new Date(entry.start)) === key)
  }

  jobFor(entry: PlanningEntry): Job | undefined {
    return this.jobs?.[entry.jobId]
  }

  userFor(id: string): User | undefined {
    return this.users?.[id]
  }

  async saveMaterialPlacement(index: number, value: boolean | number) {
    const id = this.selectedJob
    const job = this.jobs[id]
    if (!job || this.savingPlacement || this.saving) return

    this.savingPlacement = true
    this.placementError = ''
    try {
      const updated = await api.setJobMaterialPlacement(id, index, value, job.updatedAt ?? '')
      this.jobs = { ...this.jobs, [id]: updated }
      showToast('Plaatsing opgeslagen op de job.')
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        try {
          const updated = await api.getJob(id)
          this.jobs = { ...this.jobs, [id]: updated }
          this.placementError = error.message
        } catch {
          this.placementError = 'De lijst kon niet vernieuwd worden. Open Planning opnieuw en probeer nog eens.'
        }
      } else {
        this.placementError = error instanceof ApiError ? error.message : 'De materiaalstatus kon niet worden opgeslagen.'
      }
    } finally {
      this.savingPlacement = false
    }
  }

  get draftInterval() {
    const interval = planningDraftInterval(this.selectedDate, this.startTime, this.endTime, this.endDayOffset)
    return interval && { ...interval, jobId: this.selectedJob, userIds: this.selectedUsers }
  }

  get planningConflicts() {
    const interval = this.draftInterval
    return interval ? findPlanningConflicts(this.entries, interval, this.editingId || this.creationId) : []
  }

  renderMaterialList(rows: ReturnType<typeof materialPlacementRows>['remaining'], installed = false) {
    return html`<ul class="job-materials-list">
      ${rows.map(({ material, index }) => {
        const original = this.jobs[this.selectedJob]?.materials?.[index] || material
        const placed = placedMaterialQuantity(original)
        return html`<li><label class="job-material-row">
        <input type="checkbox" .checked=${installed} ?disabled=${this.savingPlacement || this.saving}
          aria-label=${`${material.name}, ${material.quantity} ${material.unit || 'st.'}: geplaatst`}
          @change=${(event: Event) => {
            const input = event.target as HTMLInputElement
            input.checked = installed
            void this.saveMaterialPlacement(index, !installed)
          }} />
        <span class="job-material-name">${installed ? 'Geplaatst' : 'Alles geplaatst'} · ${material.name}</span>
        <span class="job-material-quantity">${material.quantity} ${material.unit || 'st.'}</span>
      </label>
      ${!installed && original.quantity > 1 ? html`<label class="partial-placement">Geplaatst aantal
        <input type="number" step="any" min="0" max=${original.quantity} .value=${String(placed)}
          aria-label=${`Geplaatst aantal: ${material.name}`} ?disabled=${this.savingPlacement || this.saving}
          @change=${(event: Event) => {
            const input = event.target as HTMLInputElement
            const amount = input.valueAsNumber
            const valid = input.validity.valid && Number.isFinite(amount)
            input.value = String(placed)
            if (valid && amount !== placed) void this.saveMaterialPlacement(index, amount)
          }} />
      </label>` : ''}
      </li>`})}
    </ul>`
  }

  async loadEntries() {
    const request = ++this.entriesRequest
    const isCurrent = () => this.isConnected && request === this.entriesRequest
    this.loading = true
    this.loadError = ''
    try {
      const days = this.days
      const from = new Date(days[0])
      from.setHours(0, 0, 0, 0)
      const to = new Date(days[days.length - 1])
      to.setDate(to.getDate() + 1)
      to.setHours(0, 0, 0, 0)
      const entries = await api.getPlanning(from.toISOString(), to.toISOString())
      if (isCurrent()) this.entries = entries
    } catch (error) {
      if (isCurrent()) {
        this.entries = []
        this.loadError = error instanceof Error ? error.message : 'Planning kon niet geladen worden.'
      }
    } finally {
      if (isCurrent()) this.loading = false
    }
  }

  changeMonth(offset: number) {
    this.visibleMonth = new Date(this.visibleMonth.getFullYear(), this.visibleMonth.getMonth() + offset, 1)
    void this.loadEntries()
  }

  goToday() {
    const today = new Date()
    this.visibleMonth = new Date(today.getFullYear(), today.getMonth(), 1)
    void this.loadEntries()
  }

  openNew(day = new Date()) {
    if (!this.canEdit) return
    this.creationId = crypto.randomUUID()
    this.editingId = ''
    this.copiedFromDate = ''
    this.selectedDate = dateKey(day)
    this.selectedJob = ''
    this.selectedUsers = []
    this.startTime = '08:00'
    this.endTime = '16:30'
    this.endDayOffset = 0
    this.notes = ''
    this.error = ''
    this.placementError = ''
    this.editorOpen = true
    this.editorBaseline = this.draftSignature()
    this.focusEditor()
  }

  openEntry(entry: PlanningEntry, event?: Event) {
    event?.stopPropagation()
    const start = new Date(entry.start)
    this.editingId = entry.id
    this.copiedFromDate = ''
    this.selectedDate = dateKey(start)
    this.applyDraftFields(entry)
    this.error = ''
    this.placementError = ''
    this.editorOpen = true
    this.editorBaseline = this.draftSignature()
    this.focusEditor()
  }

  applyDraftFields(entry: PlanningEntry) {
    const draft = planningDraftFields(entry)
    this.selectedJob = draft.jobId
    this.selectedUsers = draft.userIds.filter((id) => Object.hasOwn(this.users, id))
    this.startTime = draft.startTime
    this.endTime = draft.endTime
    this.endDayOffset = draft.endDayOffset
    this.notes = draft.notes
  }

  async copyPlanning() {
    if (!this.canEdit || this.saving || this.savingPlacement) return
    const source = this.entries.find((entry) => entry.id === this.editingId)
    if (!source) return
    const job = this.jobs[source.jobId]
    if (!job || isClosedJob(job)) { this.error = 'Heropen de job voor je deze planning kopieert.'; return }
    if (this.editorDirty && !(await confirmAction({ title: 'Bewaarde planning kopiëren?', message: 'Niet-bewaarde wijzigingen worden niet overgenomen.', confirmLabel: 'Bewaarde planning kopiëren' }))) return
    this.creationId = crypto.randomUUID()
    this.editingId = ''
    this.copiedFromDate = dateKey(new Date(source.start))
    this.selectedDate = ''
    this.applyDraftFields(source)
    this.error = ''
    this.placementError = ''
    this.editorBaseline = this.draftSignature()
    requestAnimationFrame(() => this.shadowRoot?.querySelector<HTMLInputElement>('.date-field input')?.focus())
  }

  toggleUser(id: string) {
    this.selectedUsers = this.selectedUsers.includes(id)
      ? this.selectedUsers.filter((userId) => userId !== id)
      : [...this.selectedUsers, id]
  }

  async save() {
    if (!this.canEdit || this.saving || this.savingPlacement) return
    if (!this.selectedJob || this.selectedUsers.length === 0) {
      this.error = 'Kies een job en minstens één medewerker.'
      return
    }

    if (this.copiedFromDate && (!this.selectedDate || this.selectedDate === this.copiedFromDate)) {
      this.error = 'Kies een andere datum voor de kopie.'
      return
    }
    const input = this.draftInterval
    if (!input) {
      this.error = 'Controleer de begin- en eindtijd.'
      return
    }

    this.saving = true
    this.error = ''
    try {
      const buffer = 30 * 60_000
      const nearby = await api.getPlanning(
        new Date(Date.parse(input.start) - buffer).toISOString(),
        new Date(Date.parse(input.end) + buffer).toISOString())
      const conflicts = findPlanningConflicts(nearby, input, this.editingId || this.creationId)
      if (conflicts.length && !(await confirmAction({
        title: 'Planning bevat conflicten',
        message: conflicts.map((conflict) => `${this.jobFor(conflict.entry)?.name || 'Andere job'} · ${timeValue(conflict.entry.start)}–${timeValue(conflict.entry.end)}: ${conflict.kind === 'overlap' ? 'overlap' : 'minder dan 30 min reistijd'}`).join(' · '),
        confirmLabel: 'Toch bewaren'
      }))) return
      if (!this.isConnected || !this.editorOpen) return
      const payload = { ...input, notes: this.notes }
      if (this.editingId) await api.updatePlanning(this.editingId, payload)
      else await api.createPlanning({ ...payload, requestId: this.creationId })
      const target = new Date(input.start)
      this.visibleMonth = new Date(target.getFullYear(), target.getMonth(), 1)
      this.editorOpen = false
      setUnsavedChanges('planning',false)
      await this.loadEntries()
    } catch (error) {
      this.error = error instanceof Error ? error.message : 'Planning kon niet bewaard worden.'
    } finally {
      this.saving = false
    }
  }

  async removePlanning() {
    if (!this.canEdit || this.saving || this.savingPlacement || !this.editingId || !(await confirmAction({ title: 'Planning verwijderen?', message: 'De werknemers zien deze planning daarna niet meer.', confirmLabel: 'Planning verwijderen' }))) return
    this.saving = true
    try {
      await api.deletePlanning(this.editingId)
      this.editorOpen = false
      setUnsavedChanges('planning',false)
      await this.loadEntries()
      showToast('Planning verwijderd.')
    } catch (error) {
      this.error = error instanceof Error ? error.message : 'Planning kon niet verwijderd worden.'
    } finally {
      this.saving = false
    }
  }

  static styles = [css`
    :host { display:flex; flex-direction:column; width:100%; min-height:100%; gap:16px; padding:22px; box-sizing:border-box; }
    h1,h2,h3,p { margin:0; }
    button,input,select,textarea { font:inherit; }
    button { cursor:pointer; color:inherit; }
    .page-header { display:flex; align-items:center; justify-content:space-between; gap:20px; padding:20px 22px; border:1px solid var(--app-border); border-radius:var(--app-radius-panel); background:var(--app-panel); box-shadow:var(--app-shadow-soft); }
    .heading { display:flex; align-items:center; gap:15px; }
    .heading-icon { display:grid; place-items:center; width:46px; height:46px; flex:none; border-radius:var(--app-radius-control); color:var(--app-accent); background:var(--app-accent-soft); --custom-icon-color:currentColor; --custom-icon-size:24px; }
    .eyebrow { color:var(--app-accent); font-size:.72rem; font-weight:500; letter-spacing:0; }
    h1 { margin-top:3px; font-size:1.75rem; font-weight:600; line-height:1.2; letter-spacing:0; }
    .subtitle { margin-top:6px; color:var(--md-sys-color-on-surface-variant); font-size:.88rem; }
    .primary { display:inline-flex; align-items:center; justify-content:center; gap:8px; min-height:44px; padding:0 16px; border:1px solid var(--app-accent-strong); border-radius:var(--app-radius-control); background:var(--app-accent); color:var(--md-sys-color-on-primary); font-weight:600; }
    .primary custom-icon { --custom-icon-color:currentColor; --custom-icon-size:19px; }
    .workspace { display:grid; grid-template-columns:minmax(0,1fr) 290px; gap:16px; align-items:start; }
    .calendar-panel,.upcoming-panel { overflow:hidden; border:1px solid var(--app-border); border-radius:var(--app-radius-panel); background:var(--app-panel); box-shadow:var(--app-shadow-soft); }
    .calendar-toolbar { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:14px 16px; border-bottom:1px solid var(--app-border); }
    .month-actions { display:flex; align-items:center; gap:6px; }
    .icon-button,.today { min-height:38px; border:1px solid var(--app-border); border-radius:10px; background:var(--app-panel-strong); }
    .icon-button { display:grid; place-items:center; width:38px; padding:0; }
    .icon-button custom-icon { --custom-icon-size:20px; --custom-icon-color:currentColor; }
    .today { padding:0 12px; font-size:.8rem; font-weight:500; }
    .month-title { font-size:1.05rem; }
    .weekdays,.calendar-grid { display:grid; grid-template-columns:repeat(7,minmax(0,1fr)); }
    .weekdays span { padding:9px 8px; color:var(--md-sys-color-on-surface-variant); font-size:.68rem; font-weight:500; text-align:center; border-bottom:1px solid var(--app-border); }
    .day { position:relative; min-width:0; min-height:118px; padding:8px; border:0; border-right:1px solid var(--app-border); border-bottom:1px solid var(--app-border); background:transparent; text-align:left; cursor:pointer; }
    .day:nth-child(7n) { border-right:0; }
    .day:hover { background:var(--app-accent-soft); }
    .day.outside { color:color-mix(in srgb,var(--md-sys-color-on-surface-variant) 52%,transparent 48%); background:color-mix(in srgb,var(--app-panel) 75%,transparent 25%); }
    .day-number { display:grid; place-items:center; width:26px; height:26px; margin-bottom:5px; border-radius:999px; font-size:.76rem; font-weight:550; }
    .day.today-day .day-number { background:var(--app-accent); color:var(--md-sys-color-on-primary); }
    .day-entries { display:flex; flex-direction:column; gap:4px; }
    .entry-chip { display:block; width:100%; min-width:0; padding:5px 6px; overflow:hidden; border:1px solid color-mix(in srgb,var(--app-accent) 24%,var(--app-border) 76%); border-radius:7px; background:var(--app-accent-soft); color:var(--md-sys-color-on-surface); font-size:.67rem; font-weight:500; line-height:1.15; text-overflow:ellipsis; white-space:nowrap; }
    .more { padding:3px 5px; border:0; border-radius:5px; background:var(--app-panel-strong); color:var(--md-sys-color-on-surface-variant); font-size:.65rem; font-weight:500; }
    .upcoming-head { padding:17px; border-bottom:1px solid var(--app-border); }
    .upcoming-head h2 { font-size:1rem; }
    .upcoming-head p { margin-top:4px; color:var(--md-sys-color-on-surface-variant); font-size:.76rem; }
    .upcoming-list { display:flex; flex-direction:column; padding:8px; gap:5px; }
    .upcoming-item { display:grid; grid-template-columns:42px minmax(0,1fr); gap:10px; align-items:center; width:100%; padding:10px; border:0; border-radius:12px; background:transparent; text-align:left; }
    .upcoming-item:hover { background:var(--app-accent-soft); }
    .date-badge { display:flex; flex-direction:column; align-items:center; padding:6px 3px; border-radius:10px; background:var(--app-panel-strong); border:1px solid var(--app-border); }
    .date-badge strong { font-size:1rem; }
    .date-badge span { color:var(--app-accent); font-size:.58rem; font-weight:550; }
    .upcoming-copy { min-width:0; }
    .upcoming-copy strong,.upcoming-copy span { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .upcoming-copy strong { font-size:.8rem; }
    .upcoming-copy span { margin-top:3px; color:var(--md-sys-color-on-surface-variant); font-size:.68rem; }
    .empty { padding:28px 16px; color:var(--md-sys-color-on-surface-variant); font-size:.8rem; text-align:center; }
    .loading,.page-error { padding:12px 16px; border-radius:12px; font-size:.8rem; }
    .loading { color:var(--md-sys-color-on-surface-variant); }
    .page-error,.form-error { color:var(--md-sys-color-error); background:color-mix(in srgb,var(--md-sys-color-error) 10%,transparent 90%); }
    .scrim { position:fixed; inset:0; z-index:1199; background:rgba(10,8,8,.58); }
    .editor { position:fixed; isolation:isolate; z-index:1200; top:0; right:0; bottom:0; display:flex; flex-direction:column; width:min(440px,100vw); background:var(--md-sys-color-background); border-left:1px solid var(--app-border); box-shadow:-24px 0 60px rgba(0,0,0,.22); }
    .editor-head { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:20px; border-bottom:1px solid var(--app-border); }
    .editor-head h2 { font-size:1.18rem; }
    .editor-body { display:flex; flex:1; min-height:0; flex-direction:column; gap:17px; overflow:auto; overscroll-behavior:contain; padding:20px; }
    label,.field-group { display:flex; flex-direction:column; gap:7px; color:var(--md-sys-color-on-surface-variant); font-size:.78rem; font-weight:500; }
    input,select,textarea { width:100%; box-sizing:border-box; border:1px solid var(--app-border); border-radius:11px; background:var(--app-panel); color:var(--md-sys-color-on-surface); }
    input,select { height:44px; padding:0 12px; }
    textarea { min-height:90px; padding:11px 12px; resize:vertical; }
    .time-row { display:grid; grid-template-columns:1fr 1fr; gap:11px; }
    .date-field { grid-column:1 / -1; }
    .field-group-title { display:flex; flex-direction:row; align-items:center; justify-content:space-between; gap:10px; }
    .selection-count { padding:3px 8px; border-radius:999px; background:var(--app-panel-strong); color:var(--md-sys-color-on-surface-variant); font-size:.65rem; font-weight:500; }
    .selection-count.active { background:var(--app-accent-soft); color:var(--app-accent); }
    .job-materials { display:flex; flex-direction:column; gap:8px; padding:12px; border:1px solid var(--app-border); border-radius:12px; background:var(--app-panel); }
    .job-materials-head { display:flex; align-items:center; justify-content:space-between; gap:10px; color:var(--md-sys-color-on-surface); }
    .job-materials-head strong { font-size:.78rem; }
    .job-materials-list { margin:0; padding:0; list-style:none; }
    .job-materials-list li + li { border-top:1px solid var(--app-border); }
    .job-material-row { display:grid; grid-template-columns:18px minmax(0,1fr) auto; align-items:center; gap:9px; min-height:34px; padding:4px 0; color:var(--md-sys-color-on-surface); font-size:.73rem; cursor:pointer; }
    .job-material-row input { width:16px; height:16px; padding:0; margin:0; accent-color:var(--app-accent); }
    .job-material-name { overflow-wrap:anywhere; }
    .job-material-quantity { color:var(--md-sys-color-on-surface-variant); font-size:.67rem; text-align:right; }
    .packing-row { display:flex; justify-content:space-between; gap:8px; padding:6px 0; font-size:.75rem; }
    .packing-row span:first-child { overflow-wrap:anywhere; }
    .packing-row span:last-child { white-space:nowrap; }
    .job-materials[open] > summary { margin-bottom:8px; }
    .job-materials > summary::before { content:'›'; color:var(--app-accent); font-size:1rem; }
    .job-materials[open] > summary::before { transform:rotate(90deg); }
    .job-materials-head strong { margin-right:auto; }
    .partial-placement { flex-direction:row; align-items:center; justify-content:space-between; margin:0 0 6px 27px; font-size:.7rem; }
    .partial-placement input { width:5.5rem; height:32px; }
    .job-materials details { border-top:1px solid var(--app-border); padding-top:8px; }
    .job-materials summary { cursor:pointer; color:var(--app-accent); font-size:.75rem; }
    .job-materials-empty { color:var(--md-sys-color-on-surface-variant); font-size:.7rem; font-weight:500; }
    .employee-list { display:flex; flex-direction:column; gap:6px; }
    .employee { position:relative; display:grid; grid-template-columns:36px minmax(0,1fr) 22px; align-items:center; gap:11px; min-height:58px; padding:8px 12px; overflow:hidden; border:1px solid var(--app-border); border-radius:12px; background:var(--app-panel); color:var(--md-sys-color-on-surface); cursor:pointer; }
    .employee::before { content:''; position:absolute; inset:0 auto 0 0; width:3px; background:transparent; }
    .employee:hover { border-color:color-mix(in srgb,var(--app-accent) 34%,var(--app-border) 66%); }
    .employee.selected { border-color:color-mix(in srgb,var(--app-accent) 62%,var(--app-border) 38%); background:color-mix(in srgb,var(--app-accent) 10%,var(--app-panel) 90%); }
    .employee.selected::before { background:var(--app-accent); }
    .employee input { grid-column:3; grid-row:1; width:19px; height:19px; margin:0; justify-self:end; accent-color:var(--app-accent); }
    .avatar { grid-column:1; grid-row:1; display:grid; place-items:center; width:36px; height:36px; border-radius:10px; background:var(--app-accent-soft); color:var(--app-accent); font-weight:600; }
    .employee-copy { min-width:0; }
    .employee-copy strong,.employee-copy span { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .employee-copy strong { font-size:.78rem; }
    .employee-copy span { margin-top:3px; color:var(--md-sys-color-on-surface-variant); font-size:.68rem; font-weight:500; }
    .form-error { padding:10px 12px; border-radius:10px; font-size:.75rem; }
    .conflicts { display:flex; flex-direction:column; gap:7px; padding:11px 12px; border:1px solid color-mix(in srgb,#f0a13a 35%,var(--app-border)); border-radius:var(--app-radius-control); background:color-mix(in srgb,#f0a13a 10%,transparent); }
    .conflicts strong { color:#e69a38; font-size:.76rem; }
    .conflicts span { color:var(--md-sys-color-on-surface-variant); font-size:.7rem; line-height:1.35; }
    .editor-actions { display:flex; flex-wrap:wrap; align-items:center; justify-content:flex-end; gap:9px; padding:15px 20px; border-top:1px solid var(--app-border); }
    .secondary,.danger { min-height:42px; padding:0 14px; border:1px solid var(--app-border); border-radius:var(--app-radius-control); background:var(--app-panel); font-weight:500; }
    .danger { margin-right:auto; color:var(--md-sys-color-error); }
    .calendar-toolbar { flex-wrap:wrap; }
    .mode-switch { display:flex; gap:3px; padding:3px; border:1px solid var(--app-border); border-radius:10px; }
    .mode-switch button { min-height:38px; padding:0 12px; border:0; border-radius:7px; background:transparent; font-size:.8rem; }
    .mode-switch button[aria-pressed=true] { background:var(--app-accent-soft); color:var(--app-accent-label); font-weight:650; }
    .day-number { padding:0; border:0; background:transparent; }
    .agenda { display:grid; gap:14px; padding:14px; }
    .agenda-day { display:grid; gap:5px; }
    .agenda-day h3 { margin:0 0 4px; color:var(--md-sys-color-on-surface-variant); font-size:.78rem; text-transform:capitalize; }
    .agenda-entry { display:grid; grid-template-columns:minmax(88px,auto) minmax(0,1fr) 18px; align-items:center; gap:8px; min-height:54px; padding:8px 10px; border:1px solid var(--app-border); border-radius:10px; background:var(--app-panel-strong); text-align:left; }
    .agenda-entry:hover { background:var(--app-accent-soft); }
    .agenda-time { color:var(--app-accent-label); font-size:.76rem; font-variant-numeric:tabular-nums; white-space:nowrap; }
    .agenda-job { display:grid; gap:3px; overflow-wrap:anywhere; }
    .agenda-job strong { font-size:.88rem; }
    .agenda-job small { color:var(--md-sys-color-on-surface-variant); font-size:.72rem; }
    .agenda-entry custom-icon { --custom-icon-color:currentColor; --custom-icon-size:18px; }
    button:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible { outline:none; box-shadow:0 0 0 3px color-mix(in srgb,var(--app-accent) 23%,transparent 77%); }
    @media(max-width:1050px) { .workspace { grid-template-columns:1fr; } .upcoming-panel { display:none; } }
    @media(max-width:720px) {
      :host { padding:10px; gap:10px; }
      .page-header { padding:16px; border-radius:var(--app-radius-panel); }
      .heading-icon { display:none; }
      .page-header > .primary { width:44px; padding:0; }
      .page-header > .primary span { display:none; }
      .calendar-panel { border-radius:var(--app-radius-panel); }
      .calendar-toolbar { padding:11px; }
      .month-title { font-size:.92rem; }
      .today { padding:0 8px; }
      .weekdays span { padding:7px 2px; font-size:.58rem; }
      .day { min-height:76px; padding:4px 3px; }
      .day-number { width:22px; height:22px; margin:0 auto 3px; font-size:.67rem; }
      .entry-chip { padding:4px 3px; border:0; border-radius:5px; font-size:.57rem; text-align:center; }
      .more { padding:2px; font-size:.56rem; }
      .editor { top:auto; width:100%; max-height:92dvh; border-left:0; border-top:1px solid var(--app-border); border-radius:16px 16px 0 0; }
      .editor-head,.editor-body { padding:16px; }
      .editor-actions { padding:12px 16px max(12px,env(safe-area-inset-bottom)); }
      .editor input,.editor select,.editor textarea { font-size:16px; }
    }
  `]

  renderEntry(entry: PlanningEntry) {
    const job = this.jobFor(entry)
    return html`<button class="entry-chip" title=${`${timeValue(entry.start)} · ${job?.name || 'Onbekende job'}`} @click=${(event: Event) => this.openEntry(entry, event)}>${timeValue(entry.start)} ${job?.name || 'Job'}</button>`
  }

  renderEditor() {
    if (!this.editorOpen) return ''
    const users = Object.entries(this.users || {}).sort(([, a], [, b]) => (a.name || a.email).localeCompare(b.name || b.email, 'nl'))
    const originalJobId = this.entries.find((entry) => entry.id === this.editingId)?.jobId
    const jobs = planningJobOptions(this.jobs || {}, originalJobId)
    const selectedJob = jobs.find(([id]) => id === this.selectedJob)?.[1]
    const { remaining, placed } = materialPlacementRows(selectedJob?.materials)
    return html`
      <div class="scrim" @click=${() => void this.closeEditor()}></div>
      <aside class="editor" role="dialog" aria-modal="true" aria-label="Planning" @keydown=${(event: KeyboardEvent) => { if (event.key === 'Escape') void this.closeEditor() }}>
        <header class="editor-head">
          <div><span class="eyebrow">Werkplanning</span><h2>${!this.canEdit ? 'Mijn planning' : this.editingId ? 'Planning aanpassen' : this.copiedFromDate ? 'Planning kopiëren' : 'Nieuwe planning'}</h2></div>
          <button class="icon-button" aria-label="Sluiten" @click=${() => void this.closeEditor()}><custom-icon icon="close"></custom-icon></button>
        </header>
        <div class="editor-body">
          <label>Job
            <select .value=${this.selectedJob} ?disabled=${!this.canEdit || this.saving || this.savingPlacement} @change=${(event: Event) => {
              this.selectedJob = (event.target as HTMLSelectElement).value
              this.placementError = ''
            }}>
              <option value="" ?selected=${!selectedJob}>${jobs.length ? 'Kies een job' : 'Geen actieve jobs beschikbaar'}</option>
              ${jobs.map(([id, job]) => html`<option value=${id} ?selected=${id === this.selectedJob}>${job.name}${isClosedJob(job) ? ' (afgerond)' : ''}</option>`)}
            </select>
          </label>
          <div class="time-row">
            <label class="date-field">${this.copiedFromDate ? 'Nieuwe datum' : 'Datum'}<input ?disabled=${!this.canEdit || this.saving} type="date" .value=${this.selectedDate} @input=${(event: Event) => (this.selectedDate = (event.target as HTMLInputElement).value)} /></label>
            <label>Van<input ?disabled=${!this.canEdit || this.saving} type="time" .value=${this.startTime} @input=${(event: Event) => (this.startTime = (event.target as HTMLInputElement).value)} /></label>
            <label>${this.endDayOffset ? `Tot (+${this.endDayOffset} ${this.endDayOffset === 1 ? 'dag' : 'dagen'})` : 'Tot'}<input ?disabled=${!this.canEdit || this.saving} type="time" .value=${this.endTime} @input=${(event: Event) => (this.endTime = (event.target as HTMLInputElement).value)} /></label>
          </div>
          ${this.planningConflicts.length ? html`<div class="conflicts" role="alert"><strong>Controleer deze planning</strong>${this.planningConflicts.map((conflict) => html`<span>${conflict.userIds.map((id) => this.userFor(id)?.name || this.userFor(id)?.email || 'Medewerker').join(', ')}: ${conflict.kind === 'overlap' ? 'overlapt met' : 'minder dan 30 min reistijd na/voor'} ${this.jobFor(conflict.entry)?.name || 'een andere job'} (${timeValue(conflict.entry.start)}–${timeValue(conflict.entry.end)}).</span>`)}</div>` : ''}
          <div class="field-group">
            <div class="field-group-title"><span>Medewerkers</span><span class="selection-count ${this.selectedUsers.length ? 'active' : ''}">${this.selectedUsers.length} geselecteerd</span></div>
            <div class="employee-list">
              ${users.map(([id, user]) => html`<label class="employee ${this.selectedUsers.includes(id) ? 'selected' : ''}">
                <span class="avatar">${(user.name || user.email || '?').charAt(0).toUpperCase()}</span>
                <span class="employee-copy"><strong>${user.name || user.email}</strong><span>${user.email || 'Medewerker'}</span></span>
                <input type="checkbox" ?disabled=${!this.canEdit || this.saving} aria-label=${`${user.name || user.email} selecteren`} .checked=${this.selectedUsers.includes(id)} @change=${() => this.toggleUser(id)} />
              </label>`)}
            </div>
          </div>
          ${selectedJob && !isClosedJob(selectedJob)
            ? html`<details class="job-materials" aria-label="Materiaal voor deze job">
                <summary class="job-materials-head">
                  <strong>Materiaal meenemen</strong>
                  <span class="selection-count ${remaining.length ? 'active' : ''}">
                    ${remaining.length} ${remaining.length === 1 ? 'regel' : 'regels'}
                  </span>
                </summary>
                ${remaining.length
                  ? html`<ul class="job-materials-list">${remaining.map(({ material }) => html`<li class="packing-row">
                      <span>${material.name}</span><span>${material.quantity} ${material.unit || 'st.'}</span>
                    </li>`)}</ul>`
                  : html`<span class="job-materials-empty">${placed.length ? 'Niets meer mee te nemen.' : 'Geen materiaal aan deze job gekoppeld.'}</span>`}
                ${remaining.length || placed.length ? html`<details class="placement-editor"><summary>Plaatsing bijwerken</summary>
                  <p class="job-materials-empty">Wijzigingen worden meteen op de job opgeslagen, ook als je de planning niet bewaart.</p>
                  ${remaining.length ? this.renderMaterialList(remaining) : ''}
                  ${placed.length ? html`<details><summary>Geplaatst (${placed.length})</summary>${this.renderMaterialList(placed, true)}</details>` : ''}
                  ${this.placementError ? html`<div class="form-error" role="alert">${this.placementError}</div>` : ''}
                </details>` : ''}
              </details>`
            : ''}
          <label>Notitie (optioneel)<textarea ?readonly=${!this.canEdit || this.saving} placeholder="Materiaal meenemen, toegang, contactpersoon…" .value=${this.notes} @input=${(event: Event) => (this.notes = (event.target as HTMLTextAreaElement).value)}></textarea></label>
          ${this.error ? html`<div class="form-error">${this.error}</div>` : ''}
        </div>
        <footer class="editor-actions">
          ${this.canEdit && this.editingId ? html`<button class="danger" ?disabled=${this.saving || this.savingPlacement} @click=${() => this.removePlanning()}>Verwijderen</button>
            <button type="button" class="secondary" ?disabled=${this.saving || this.savingPlacement} @click=${() => void this.copyPlanning()}>Kopiëren</button>` : ''}
          <button class="secondary" ?disabled=${this.saving} @click=${() => void this.closeEditor()}>${this.canEdit ? 'Annuleren' : 'Sluiten'}</button>
          ${this.canEdit ? html`<button class="primary" ?disabled=${this.saving || this.savingPlacement} @click=${() => this.save()}>${this.saving ? 'Bewaren…' : 'Bewaren'}</button>` : ''}
        </footer>
      </aside>`
  }

  render() {
    const today = dateKey(new Date())
    const mode = this.viewMode || (this.mobileLayout.matches ? 'agenda' : 'month')
    const agendaDays = mode === 'agenda' ? this.days
      .filter((day) => day.getMonth() === this.visibleMonth.getMonth())
      .map((day) => ({ day, entries: this.entriesForDay(day).sort((a, b) => Date.parse(a.start) - Date.parse(b.start)) }))
      .filter(({ entries }) => entries.length) : []
    return html`
      <header class="page-header">
        <div class="heading"><span class="heading-icon"><custom-icon icon="calendar_month"></custom-icon></span><div><span class="eyebrow">Teamoverzicht</span><h1>Planning</h1><p class="subtitle">Plan jobs en medewerkers in één overzicht.</p></div></div>
        ${this.canEdit ? html`<button class="primary" aria-label="Nieuwe planning" @click=${() => this.openNew()}><custom-icon icon="add"></custom-icon><span>Nieuwe planning</span></button>` : ''}
      </header>
      ${this.error && !this.editorOpen ? html`<div class="page-error">${this.error}</div>` : ''}
      ${this.loadError ? html`<div class="page-error" role="alert">${this.loadError}
        <button type="button" @click=${() => void this.loadEntries()}>Opnieuw proberen</button>
      </div>` : ''}
      <section class="workspace">
        <div class="calendar-panel">
          <header class="calendar-toolbar">
            <h2 class="month-title">${this.monthLabel}</h2>
            <div class="mode-switch" role="group" aria-label="Weergave">
              <button type="button" aria-pressed=${mode === 'agenda' ? 'true' : 'false'} @click=${() => { this.viewMode = 'agenda' }}>Agenda</button>
              <button type="button" aria-pressed=${mode === 'month' ? 'true' : 'false'} @click=${() => { this.viewMode = 'month' }}>Maand</button>
            </div>
            <div class="month-actions"><button class="today" @click=${() => this.goToday()}>Vandaag</button><button class="icon-button" aria-label="Vorige maand" @click=${() => this.changeMonth(-1)}><custom-icon icon="chevron_left"></custom-icon></button><button class="icon-button" aria-label="Volgende maand" @click=${() => this.changeMonth(1)}><custom-icon icon="chevron_right"></custom-icon></button></div>
          </header>
          ${this.loading ? html`<div class="loading" role="status">Planning laden…</div>` : this.loadError ? '' : mode === 'agenda'
            ? html`<div class="agenda">${agendaDays.length ? agendaDays.map(({ day, entries }) => html`<section class="agenda-day">
                <h3>${dateKey(day) === today ? 'Vandaag · ' : ''}${agendaDate.format(day)}</h3>
                ${entries.map((entry) => html`<button type="button" class="agenda-entry" @click=${() => this.openEntry(entry)}>
                  <span class="agenda-time">${timeValue(entry.start)}–${timeValue(entry.end)}</span>
                  <span class="agenda-job"><strong>${this.jobFor(entry)?.name || 'Onbekende job'}</strong>
                    <small>${entry.userIds.map((id) => this.userFor(id)?.name || 'Medewerker').join(', ') || 'Geen medewerkers'}</small></span>
                  <custom-icon icon="chevron_right"></custom-icon>
                </button>`)}
              </section>`) : html`<p class="empty">Geen jobs gepland in deze maand.</p>`}</div>`
            : html`<div class="weekdays">${['Ma','Di','Wo','Do','Vr','Za','Zo'].map((day) => html`<span>${day}</span>`)}</div><div class="calendar-grid">${this.days.map((day) => {
            const entries = this.entriesForDay(day)
            return html`<div class="day ${day.getMonth() !== this.visibleMonth.getMonth() ? 'outside' : ''} ${dateKey(day) === today ? 'today-day' : ''}" @click=${() => this.openNew(day)}>
              <button type="button" class="day-number" aria-label=${'Planning toevoegen op ' + agendaDate.format(day)}>${day.getDate()}</button>
              <span class="day-entries">${entries.slice(0, 3).map((entry) => this.renderEntry(entry))}${entries.length > 3 ? html`<button type="button" class="more" @click=${(event: Event) => { event.stopPropagation(); this.viewMode = 'agenda' }}>+${entries.length - 3} meer</button>` : ''}</span>
            </div>`
          })}</div>`}
        </div>
        <aside class="upcoming-panel"><header class="upcoming-head"><h2>Binnenkort</h2><p>Volgende geplande jobs</p></header><div class="upcoming-list">${this.upcoming.length ? this.upcoming.map((entry) => {
          const date = new Date(entry.start)
          const job = this.jobFor(entry)
          return html`<button class="upcoming-item" @click=${(event: Event) => this.openEntry(entry, event)}><span class="date-badge"><strong>${date.getDate()}</strong><span>${new Intl.DateTimeFormat('nl-BE',{month:'short'}).format(date)}</span></span><span class="upcoming-copy"><strong>${job?.name || 'Onbekende job'}</strong><span>${timeValue(entry.start)}–${timeValue(entry.end)} · ${entry.userIds.length} ${entry.userIds.length === 1 ? 'persoon' : 'personen'}</span></span></button>`
        }) : html`<p class="empty">Nog niets gepland in deze periode.</p>`}</div></aside>
      </section>
      ${this.renderEditor()}
    `
  }
}

customElements.define('planning-view', PlanningView)
