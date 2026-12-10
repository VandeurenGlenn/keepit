import { LiteElement, html, css, property } from '@vandeurenglenn/lite'
import '@vandeurenglenn/lite-elements/icon.js'
import { api } from '../api/client.js'
import type { AppSettings, PlanningEntry, Prestation } from '../../types/index.js'
import { workdayPlan } from '../../helpers/workday.js'
import { materialPlacementRows } from '../../helpers/material-placement.js'
import { setCachedAppSettings } from '../helpers/place-settings.js'
import { showToast } from '../helpers/toast.js'

export class HomeView extends LiteElement {
  @property({ type: Object, consumes: true }) accessor user
  @property({ type: Object, consumes: true }) accessor jobs
  @property({ type: Boolean }) accessor savingPreference = false
  @property({ type: Object }) accessor control: any
  @property({ type: Array }) accessor todayPlanning: PlanningEntry[] = []
  @property({ type: String }) accessor workdayError = ''
  @property({ type: Boolean }) accessor workdayLoading = false
  @property({ type: Object }) accessor activeSession: (Prestation & { id: string }) | undefined
  @property({ type: Number }) accessor now = Date.now()
  @property({ type: Object }) accessor appSettings: AppSettings = {}
  @property({ type: String }) accessor addressCountryDraft = ''
  @property({ type: Boolean }) accessor savingAppSettings = false
  clockTimer?: ReturnType<typeof setInterval>
  private dashboardRequest = 0
  private refreshWorkday = () => { if (!this.user?.roles?.includes('admin')) void this.loadDashboard() }

  connectedCallback() {
    super.connectedCallback()
    setTimeout(() => void this.loadDashboard())
    window.addEventListener('focus', this.refreshWorkday)
    window.addEventListener('online', this.refreshWorkday)
    this.clockTimer = setInterval(() => {
      this.now = Date.now()
    }, 60_000)
  }
  disconnectedCallback() {
    if (this.clockTimer) clearInterval(this.clockTimer)
    this.dashboardRequest++
    window.removeEventListener('focus', this.refreshWorkday)
    window.removeEventListener('online', this.refreshWorkday)
    super.disconnectedCallback()
  }

  async loadDashboard() {
    if (!this.isConnected || !this.user?.id) return
    const request = ++this.dashboardRequest
    const userId = this.user.id
    const current = () => this.isConnected && this.dashboardRequest === request && this.user?.id === userId
    const admin = this.user.roles?.includes('admin')
    try {
      const timelinePromise = this.user?.currentJob ? api.getMyTimeline(90).catch(() => []) : Promise.resolve([])
      if (admin) {
        const [control, timeline, settings] = await Promise.all([
          api.getControlCenter(),
          timelinePromise,
          api.getAppSettings()
        ])
        if (!current()) return
        this.control = control
        this.appSettings = settings
        this.addressCountryDraft = settings.addressCountry || ''
        setCachedAppSettings(settings)
        this.setActiveSession(timeline)
      } else {
        this.workdayLoading = true
        this.workdayError = ''
        void timelinePromise.then((timeline) => { if (current()) this.setActiveSession(timeline) })
        const start = new Date()
        const end = new Date(start.getTime() + 7 * 86_400_000)
        const planning = await api.getPlanning(start.toISOString(), end.toISOString())
        if (current()) this.todayPlanning = planning.filter((item) => item.userIds.includes(userId))
      }
    } catch (error) {
      if (current() && !admin) this.workdayError = 'Je planning kon niet vernieuwd worden.'
      console.warn('Dashboard laden mislukt', error)
    } finally {
      if (current()) this.workdayLoading = false
    }
  }

  setActiveSession(entries: Array<Prestation & { id: string }>) {
    this.activeSession =
      entries.find((item) => item.id === this.user?.currentPrestationId && !item.checkout) ||
      entries.find((item) => item.jobId === this.user?.currentJob && !item.checkout)
  }

  activeSessionLabel() {
    if (!this.activeSession) return 'Je handmatig bevestigde werkregistratie loopt.'
    const started = new Intl.DateTimeFormat('nl-BE', { hour: '2-digit', minute: '2-digit' }).format(
      this.activeSession.checkin
    )
    const minutes = Math.max(0, Math.floor((this.now - this.activeSession.checkin) / 60_000))
    const hours = Math.floor(minutes / 60)
    const rest = minutes % 60
    return `Manueel gestart om ${started} · ${hours ? `${hours}u ` : ''}${rest} min bezig`
  }

  get greeting() {
    const hour = Number(
      new Intl.DateTimeFormat('en-GB', {
        hour: '2-digit',
        hourCycle: 'h23',
        timeZone: 'Europe/Brussels'
      }).format(this.now)
    )
    if (hour >= 5 && hour < 12) return 'Goedemorgen'
    if (hour >= 12 && hour < 18) return 'Goedemiddag'
    if (hour >= 18) return 'Goedenavond'
    return 'Goedenacht'
  }

  static styles = [
    css`
      :host {
        display: flex;
        flex-direction: column;
        width: 100%;
        max-width: 920px;
        padding: 20px;
        box-sizing: border-box;
        gap: 18px;
      }

      h1,
      h2,
      p {
        margin: 0;
      }

      .eyebrow {
        color: var(--app-accent);
        font-size: 0.75rem;
        font-weight: 500;
        letter-spacing: 0;
      }

      .hero {
        display: flex;
        flex-direction: column;
        gap: 8px;
      }

      .hero h1 {
        font-size: 2.15rem;
        font-weight: 600;
        line-height: 1.15;
        letter-spacing: 0;
      }

      .muted {
        color: var(--md-sys-color-on-surface-variant);
        line-height: 1.5;
      }

      .work-card,
      .privacy-card {
        display: flex;
        gap: 18px;
        padding: 22px;
        border-radius: var(--app-radius-panel);
        border: 1px solid var(--app-border);
        background: var(--app-panel);
        box-shadow: var(--app-shadow-soft);
      }

      a {
        color: inherit;
        text-decoration: none;
      }

      .admin-grid,
      .quick-actions {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 10px;
      }

      .admin-stat,
      .quick-action,
      .alert {
        border: 1px solid var(--app-border);
        background: var(--app-panel);
        border-radius: var(--app-radius-panel);
        box-shadow: var(--app-shadow-soft);
        transition:
          border-color 160ms ease,
          background 160ms ease,
          transform 160ms ease;
      }

      .admin-stat:hover,
      .quick-action:hover,
      .alert:hover {
        border-color: color-mix(in srgb, var(--app-accent) 36%, var(--app-border));
        background: var(--app-panel-strong);
        transform: translateY(-1px);
      }

      .admin-stat:focus-visible,
      .quick-action:focus-visible,
      .alert:focus-visible,
      .section-link:focus-visible {
        outline: 2px solid var(--app-accent);
        outline-offset: 2px;
      }

      .admin-stat {
        display: grid;
        grid-template-columns: 36px minmax(0, 1fr);
        grid-template-rows: auto auto;
        gap: 3px 11px;
        min-height: 88px;
        padding: 15px;
        box-sizing: border-box;
      }

      .stat-icon {
        grid-row: 1 / 3;
        display: grid;
        place-items: center;
        align-self: center;
        width: 36px;
        height: 36px;
        border-radius: 10px;
        background: var(--app-accent-soft);
        color: var(--app-accent);
      }

      .stat-icon custom-icon {
        --custom-icon-color: currentColor;
        --custom-icon-size: 19px;
      }

      .admin-stat strong {
        align-self: end;
        color: var(--md-sys-color-on-surface);
        font-size: 1.45rem;
        line-height: 1;
      }

      .admin-stat > span:last-child {
        align-self: start;
        overflow: hidden;
        color: var(--md-sys-color-on-surface-variant);
        font-size: 0.72rem;
        text-overflow: ellipsis;
        white-space: normal;
      }

      .quick-action {
        display: flex;
        align-items: center;
        gap: 10px;
        min-height: 52px;
        padding: 0 14px;
        font-size: 0.79rem;
        font-weight: 700;
      }

      .quick-action custom-icon {
        --custom-icon-color: var(--app-accent);
        --custom-icon-size: 19px;
      }

      .section-link {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        min-height: 34px;
        padding: 0 10px;
        border: 1px solid var(--app-border);
        border-radius: 9px;
        color: var(--md-sys-color-on-surface-variant);
        font-size: 0.75rem;
        font-weight: 650;
      }

      .section-link custom-icon {
        --custom-icon-color: currentColor;
        --custom-icon-size: 16px;
      }

      .alerts {
        display: flex;
        flex-direction: column;
        gap: 8px;
      }

      .alert {
        display: grid;
        grid-template-columns: auto minmax(0, 1fr) auto;
        align-items: center;
        gap: 12px;
        min-height: 64px;
        padding: 10px 13px;
        box-sizing: border-box;
      }

      .alert-icon {
        display: grid;
        place-items: center;
        width: 40px;
        height: 40px;
        border-radius: 11px;
        background: var(--app-warning-soft);
        color: var(--app-warning);
      }

      .alert.critical {
        border-left: 3px solid var(--md-sys-color-error);
      }

      .alert.critical .alert-icon {
        background: color-mix(in srgb, var(--md-sys-color-error) 14%, transparent);
        color: var(--md-sys-color-error);
      }

      .alert-copy strong,
      .alert-copy span {
        display: block;
      }

      .alert-copy strong {
        font-size: 0.82rem;
      }

      .alert-copy span {
        margin-top: 3px;
        color: var(--md-sys-color-on-surface-variant);
        font-size: 0.72rem;
      }

      .planning-card {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 14px;
        border: 1px solid var(--app-border);
        border-radius: var(--app-radius-panel);
        background: var(--app-panel);
      }

      .planning-card strong,
      .planning-card span {
        display: block;
      }

      .planning-card span {
        margin-top: 4px;
        color: var(--md-sys-color-on-surface-variant);
        font-size: 0.76rem;
      }

      .work-card {
        position: relative;
        align-items: center;
        justify-content: space-between;
        overflow: hidden;
        background: var(--app-panel);
        box-shadow: none;
      }

      .dashboard-label { margin:4px 0 -5px; font-size:.88rem; font-weight:650; }
      .dashboard-settings { border-top:1px solid var(--app-border); padding:8px 0; }
      .dashboard-settings summary { width:fit-content; padding:8px 2px; color:var(--md-sys-color-on-surface-variant); font-size:.82rem; cursor:pointer; }
      .dashboard-settings .settings-card { margin-top:8px; box-shadow:none; }
      .dashboard-date { color:var(--app-accent-label); }

      .work-card::before {
        content: '';
        position: absolute;
        inset: 0 auto 0 0;
        width: 3px;
        background: var(--app-accent);
      }

      .work-copy {
        display: flex;
        flex-direction: column;
        gap: 7px;
        min-width: 0;
      }

      .status {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        width: fit-content;
        color: var(--app-success);
        font-size: 0.82rem;
        font-weight: 600;
      }

      .status::before {
        content: '';
        width: 9px;
        height: 9px;
        border-radius: 50%;
        background: currentColor;
        box-shadow: 0 0 0 5px var(--app-success-soft);
      }

      .work-card h2 {
        font-size: 1.45rem;
      }

      .primary,
      .secondary,
      .job {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 8px;
        min-height: 48px;
        padding: 0 18px;
        border-radius: var(--app-radius-control);
        border: 1px solid transparent;
        font: inherit;
        font-weight: 600;
        text-decoration: none;
        cursor: pointer;
        box-sizing: border-box;
      }

      .primary {
        color: var(--md-sys-color-on-primary);
        background: var(--app-accent);
      }

      .primary custom-icon { --custom-icon-color: var(--md-sys-color-on-primary); }

      .secondary {
        color: var(--md-sys-color-on-surface);
        background: var(--app-panel-strong);
        border-color: var(--app-border);
      }

      .section-heading {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
      }

      .section-heading h2 {
        font-size: 1.2rem;
      }

      .jobs {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 12px;
      }

      .job {
        justify-content: flex-start;
        min-height: 70px;
        border-radius: var(--app-radius-control);
        color: var(--md-sys-color-on-surface);
        background: var(--app-panel);
        border-color: var(--app-border);
        overflow: hidden;
      }

      .job custom-icon {
        color: var(--app-accent);
        flex: 0 0 auto;
      }

      .job span {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .privacy-card {
        align-items: flex-start;
        justify-content: space-between;
      }

      .privacy-copy {
        display: flex;
        flex-direction: column;
        gap: 7px;
        max-width: 620px;
      }

      .privacy-actions {
        display: flex;
        align-items: center;
        gap: 10px;
        flex: 0 0 auto;
      }

      .settings-card {
        align-items: center;
        justify-content: space-between;
      }

      .settings-controls {
        display: flex;
        align-items: end;
        gap: 10px;
        flex: 0 0 auto;
      }

      .settings-field {
        display: flex;
        flex-direction: column;
        gap: 6px;
        color: var(--md-sys-color-on-surface-variant);
        font-size: .72rem;
        font-weight: 700;
      }

      .settings-field select {
        min-width: 210px;
        min-height: 48px;
        padding: 0 12px;
        border: 1px solid var(--app-border);
        border-radius: var(--app-radius-control);
        background: var(--app-panel-strong);
        color: var(--md-sys-color-on-surface);
        font: inherit;
      }

      button[disabled] {
        opacity: 0.6;
        cursor: wait;
      }

      @media (max-width: 720px) {
        :host {
          padding: 12px;
        }

        .work-card,
        .privacy-card {
          flex-direction: column;
          align-items: stretch;
          padding: 18px;
          border-radius: var(--app-radius-panel);
        }

        .jobs {
          grid-template-columns: 1fr;
        }

        .admin-grid,
        .quick-actions {
          grid-template-columns: repeat(2, minmax(0, 1fr));
        }

        .primary,
        .secondary {
          width: 100%;
        }

        .privacy-actions {
          flex-direction: column;
          align-items: stretch;
        }

        .settings-card,
        .settings-controls {
          flex-direction: column;
          align-items: stretch;
        }

        .settings-field select { width: 100%; }
      }
      .dashboard-hero { gap:5px; padding:4px 0 9px; border-bottom:1px solid var(--app-border); }
      .dashboard-hero h1 { font-size:clamp(1.45rem,3vw,1.9rem); font-weight:650; letter-spacing:-.025em; }
      .dashboard-date { color:var(--md-sys-color-on-surface-variant); font-size:.8rem; }
      .dashboard-date span { margin:0 3px; color:var(--app-accent-label); }
      .dashboard-top { display:grid; grid-template-columns:minmax(0,1.25fr) minmax(0,1fr); align-items:stretch; gap:18px; }
      .dashboard-work { flex-direction:column; align-items:flex-start; padding:17px; gap:12px; }
      .dashboard-work::before { display:none; }
      .dashboard-kicker { color:var(--app-accent-label); font-size:.72rem; font-weight:650; }
      .dashboard-work h2 { font-size:1.24rem; font-weight:650; overflow-wrap:anywhere; }
      .dashboard-work .muted { font-size:.84rem; }
      .dashboard-work .primary { min-height:44px; padding:0 13px; font-size:.84rem; }
      .shortcut-panel { display:flex; flex-direction:column; justify-content:center; min-width:0; gap:0; }
      .shortcut-panel h2 { padding:4px 8px; color:var(--md-sys-color-on-surface-variant); font-size:.72rem; font-weight:600; }
      .shortcut-panel a { display:grid; grid-template-columns:17px minmax(0,1fr) 16px; align-items:center; gap:9px; min-height:36px; padding:0 8px; border-radius:7px; font-size:.84rem; }
      .shortcut-panel custom-icon,.review custom-icon { --custom-icon-color:currentColor; --custom-icon-size:17px; }
      .shortcut-panel a custom-icon { color:var(--md-sys-color-on-surface-variant); }
      .shortcut-panel a:hover,.dashboard-metrics a:hover { background:var(--app-panel-strong); }
      .dashboard-metrics { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); padding:5px; border:1px solid var(--app-border); border-radius:var(--app-radius-panel); background:var(--app-panel); }
      .dashboard-metrics a { display:grid; align-content:center; min-height:63px; padding:5px 11px; border-radius:7px; }
      .dashboard-metrics a + a { border-left:1px solid var(--app-border); }
      .dashboard-metrics strong { font-size:1.3rem; font-weight:600; font-variant-numeric:tabular-nums; }
      .dashboard-metrics span { color:var(--md-sys-color-on-surface-variant); font-size:.74rem; overflow-wrap:anywhere; }
      .shortcut-panel a:focus-visible,.dashboard-metrics a:focus-visible { outline:2px solid var(--app-accent-label); outline-offset:-2px; }
      .review .section-heading { margin-bottom:5px; }
      .review .section-heading h2 { display:flex; align-items:center; gap:8px; font-size:1rem; font-weight:650; }
      .review-count { padding:1px 6px; border-radius:6px; background:var(--app-panel-strong); font-size:.72rem; font-variant-numeric:tabular-nums; }
      .review .section-link { padding:0 2px; border:0; }
      .review .alerts { gap:0; }
      .review .alert { min-height:52px; padding:7px 6px; border:0; border-top:1px solid var(--app-border); border-radius:0; background:none; box-shadow:none; }
      .review .alert:hover { transform:none; background:var(--app-panel); }
      .review .alert-icon { width:28px; height:28px; border-radius:7px; }
      .review-empty { padding:10px 0; font-size:.84rem; }
      .workday-main .work-copy { min-width:0; }
      .workday-info { display:grid; gap:9px; min-width:0; }
      .workday-links { display:flex; flex-wrap:wrap; gap:7px; }
      .workday-links a { flex:1 1 auto; min-height:42px; justify-content:center; text-decoration:none; }
      .workday-note,.workday-materials,.workday-error { margin:0; padding:10px 12px; border:1px solid var(--app-border); border-radius:var(--app-radius-control); background:var(--app-panel); }
      .workday-note { display:grid; gap:4px; font-size:.85rem; overflow-wrap:anywhere; }
      .workday-note span { white-space:pre-wrap; }
      .workday-materials summary { cursor:pointer; font-weight:650; }
      .workday-materials ul { margin:7px 0 0; padding:0; list-style:none; }
      .workday-materials li { display:flex; align-items:baseline; justify-content:space-between; gap:8px; padding:7px 0; border-top:1px solid var(--app-border); font-size:.82rem; }
      .workday-materials li span { overflow-wrap:anywhere; }
      .workday-materials li strong { flex:none; }
      .workday-error button { margin-left:6px; }
      @media (max-width: 580px) {
        .dashboard-top { grid-template-columns:minmax(0,1fr); gap:12px; }
        .shortcut-panel { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); column-gap:4px; }
        .shortcut-panel h2 { grid-column:1/-1; }
        .shortcut-panel a { min-height:44px; }
        .dashboard-metrics { grid-template-columns:repeat(2,minmax(0,1fr)); }
        .dashboard-metrics a:nth-child(3) { border-left:0; }
        .dashboard-metrics a:nth-child(n+3) { border-top:1px solid var(--app-border); }
      }
    `
  ]

  get currentJob() {
    return this.user?.currentJob ? this.jobs?.[this.user.currentJob] : undefined
  }

  get availableJobs() {
    return (Object.entries(this.jobs || {}) as Array<[string, any]>)
      .filter(([, job]) => job.status !== 'completed')
      .filter(([, job]) => !job.archivedAt)
      .slice(0, 6)
  }

  async toggleContinuousTimeline() {
    if (this.savingPreference) return
    const enabled = !this.user?.preferences?.continuousTimelineLocation
    this.savingPreference = true
    try {
      if (enabled && 'Notification' in window && Notification.permission === 'default') {
        await Notification.requestPermission().catch(() => undefined)
      }
      await api.updateContinuousTimelinePreference(enabled)
      this.user.preferences = { ...this.user.preferences, continuousTimelineLocation: enabled }
      this.requestRender()
      window.dispatchEvent(new CustomEvent('keepit-timeline-preference', { detail: { enabled } }))
    } catch {
      showToast('De locatievoorkeur kon niet worden opgeslagen. Probeer opnieuw.')
    } finally {
      this.savingPreference = false
    }
  }

  async toggleNotificationPreference(
    key: 'planningNotifications' | 'planningEmailNotifications' | 'locationSuggestionNotifications'
  ) {
    if (this.savingPreference) return
    const enabled = this.user?.preferences?.[key] !== false
    this.savingPreference = true
    try {
      const preferences = await api.updateUserPreferences({ [key]: !enabled })
      this.user.preferences = { ...this.user.preferences, ...preferences }
      this.requestRender()
      window.dispatchEvent(new CustomEvent('keepit-timeline-preference'))
    } catch {
      showToast('De meldingsvoorkeur kon niet worden opgeslagen. Probeer opnieuw.')
    } finally {
      this.savingPreference = false
    }
  }

  async saveAddressCountry() {
    this.savingAppSettings = true
    try {
      const settings = await api.updateAppSettings({ addressCountry: this.addressCountryDraft || undefined })
      this.appSettings = settings
      this.addressCountryDraft = settings.addressCountry || ''
      setCachedAppSettings(settings)
      window.dispatchEvent(new CustomEvent('keepit-toast', { detail: { message: 'Globale adresinstelling opgeslagen.' } }))
    } catch (error) {
      console.error('App settings update failed', error)
      window.dispatchEvent(new CustomEvent('keepit-toast', { detail: { message: 'De adresinstelling kon niet opgeslagen worden.' } }))
    } finally {
      this.savingAppSettings = false
    }
  }

  renderWorkday() {
    const activeId = this.user?.currentJob
    const { focus, next } = workdayPlan(this.todayPlanning, this.jobs || {}, this.user?.id || '', this.now, activeId)
    const jobId = activeId || focus?.jobId
    const job = jobId ? this.jobs?.[jobId] : undefined
    const jobLink = jobId ? `#!/job?selected=${encodeURIComponent(jobId)}` : undefined
    const address = job?.place?.formattedAddress?.trim()
    const coords = job?.place?.location
    const destination = coords && Number.isFinite(coords.latitude) && Number.isFinite(coords.longitude)
      ? `${coords.latitude},${coords.longitude}` : address
    const route = destination ? `https://www.google.com/maps/dir/?${new URLSearchParams({ api: '1', destination })}` : undefined
    const jobNote = job?.notes?.at(-1)?.text?.trim()
    const plannedNote = focus?.notes?.trim()
    const materials = materialPlacementRows(job?.materials).remaining
    const startLink = activeId ? '#!/checkout' : jobId ? `#!/checkin?job=${encodeURIComponent(jobId)}` : '#!/checkin'
    const day = new Intl.DateTimeFormat('nl-BE', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Brussels' })
    const clock = new Intl.DateTimeFormat('nl-BE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Brussels' })
    const describe = (entry: PlanningEntry) => `${day.format(new Date(entry.start))} · ${clock.format(new Date(entry.start))}–${clock.format(new Date(entry.end))}`
    return html`
      <section class="hero">
        <span class="eyebrow dashboard-date">${day.format(this.now)}</span>
        <h1>Mijn werkdag</h1>
      </section>
      <section class="work-card workday-main" aria-labelledby="workday-job">
        <div class="work-copy">
          <span class="status">${activeId ? 'Aan het werk' : focus ? 'Geplande werf' : 'Geen geplande werf'}</span>
          <h2 id="workday-job">${job?.name || (activeId ? 'Actieve werkregistratie' : 'Kies een job')}</h2>
          ${address ? html`<p class="muted">${address}</p>` : ''}
          <p class="muted">${activeId ? this.activeSessionLabel()
            : focus ? describe(focus) : this.workdayLoading ? 'Planning laden…' : 'Je kunt ook zonder planning werk starten.'}</p>
        </div>
        <a class="primary" href=${startLink}><custom-icon icon=${activeId ? 'stop_circle' : 'play_arrow'}></custom-icon>
          ${activeId ? 'Werk stoppen' : 'Werk starten'}</a>
      </section>
      ${this.workdayError ? html`<p class="workday-error" role="status">${this.workdayError}
        <button type="button" class="secondary" @click=${() => void this.loadDashboard()}>Opnieuw proberen</button></p>` : ''}
      ${jobLink && job ? html`<section class="workday-info" aria-label="Werfinformatie">
        <div class="workday-links">
          ${route ? html`<a class="secondary" href=${route} target="_blank" rel="noopener noreferrer"><custom-icon icon="near_me"></custom-icon>Route</a>` : ''}
          <a class="secondary" href=${jobLink + '&tab=notes'}><custom-icon icon="notes"></custom-icon>Werfnotities</a>
          <a class="secondary" href=${jobLink + '&tab=materials'}><custom-icon icon="inventory2"></custom-icon>Materialen</a>
        </div>
        ${plannedNote ? html`<p class="workday-note"><strong>Planning</strong><span>${plannedNote}</span></p>` : ''}
        ${jobNote && jobNote !== plannedNote ? html`<p class="workday-note"><strong>Laatste werfnotitie</strong><span>${jobNote}</span></p>` : ''}
        <details class="workday-materials"><summary>Materiaal meenemen · ${materials.length} ${materials.length === 1 ? 'regel' : 'regels'}</summary>
          ${materials.length ? html`<ul>${materials.map(({ material }) => html`<li><span>${material.name}</span><strong>${material.quantity} ${material.unit || 'st.'}</strong></li>`)}</ul>`
            : html`<p class="muted">Niets op de meeneemlijst.</p>`}
        </details>
      </section>` : ''}
      ${next ? html`<a class="planning-card" href="#!/planning"><div><strong>Hierna · ${this.jobs[next.jobId]?.name || 'Werf'}</strong>
        <span>${describe(next)}</span></div><custom-icon icon="chevron_right"></custom-icon></a>` : ''}
    `
  }

  render() {
    const tracking = Boolean(this.user?.preferences?.continuousTimelineLocation)
    if (this.user?.roles?.includes('admin')) return this.renderAdminDashboard()
    const notifications = html`<section class="privacy-card settings-card">
        <div class="privacy-copy">
          <span class="eyebrow">Meldingsvoorkeuren</span>
          <h2>Kies welke suggesties je ontvangt</h2>
          <p class="muted">
            Planning en locatievoorstellen blijven apart instelbaar. Geen enkele melding start of stopt automatisch
            werk.
          </p>
        </div>
        <div class="privacy-actions">
          <button
            class="secondary"
            ?disabled=${this.savingPreference}
            @click=${() => this.toggleNotificationPreference('planningNotifications')}>
            Planning: ${this.user?.preferences?.planningNotifications === false ? 'uit' : 'aan'}</button
          ><button
            class="secondary"
            ?disabled=${this.savingPreference}
            @click=${() => this.toggleNotificationPreference('planningEmailNotifications')}>
            Planning via e-mail: ${this.user?.preferences?.planningEmailNotifications === false ? 'uit' : 'aan'}</button
          ><button
            class="secondary"
            ?disabled=${this.savingPreference}
            @click=${() => this.toggleNotificationPreference('locationSuggestionNotifications')}>
            Locatiesuggesties: ${this.user?.preferences?.locationSuggestionNotifications === false ? 'uit' : 'aan'}
          </button>
        </div>
      </section>`

    return html`
      ${this.renderWorkday()}

      <div class="quick-actions" aria-label="Meer werkopties">
        <a class="quick-action" href="#!/planning"><custom-icon icon="calendar_month"></custom-icon>Mijn planning</a>
        <a class="quick-action" href="#!/timeline"><custom-icon icon="timeline"></custom-icon>Tijdlijn</a>
      </div>
      ${!this.user?.currentJob ? html`<details class="dashboard-settings">
        <summary>Andere job starten</summary>
        <div class="jobs">${this.availableJobs.map(([id, job]) => html`
          <a class="job" href=${`#!/checkin?job=${encodeURIComponent(id)}`}><custom-icon icon="work"></custom-icon><span>${job.name}</span></a>
        `)}</div>
        <a class="muted" href="#!/jobs">Alle jobs</a>
      </details>` : ''}

      <details class="dashboard-settings">
        <summary>Meldingen en locatievoorkeuren</summary>
        ${notifications}
      <section class="privacy-card settings-card">
        <div class="privacy-copy">
          <span class="eyebrow">Optionele 24u-tijdlijn</span>
          <h2>${tracking ? 'Toestemming voor de 24u-tijdlijn staat aan' : 'Doorlopend volgen blijft jouw keuze'}</h2>
          <p class="muted">
            ${tracking
              ? 'De timeline-checker detecteert betekenisvolle stops zolang Keepit actief is. Je kunt de toestemming altijd intrekken.'
              : 'Start- en eindlocaties horen bij je expliciete check-in en checkout. Alleen doorlopende 24u-locatiecontrole vereist deze extra opt-in.'}
          </p>
        </div>
        <div class="privacy-actions">
          <a
            class="secondary"
            href="#!/timeline">
            <custom-icon icon="timeline"></custom-icon>
            Tijdlijn
          </a>
          <button
            class="secondary"
            ?disabled=${this.savingPreference}
            @click=${() => this.toggleContinuousTimeline()}>
            ${tracking ? '24u-tijdlijn uitzetten' : '24u-tijdlijn toestaan'}
          </button>
        </div>
      </section>
      </details>
    `
  }

  renderAdminDashboard() {
    const summary = this.control?.summary || {}
    const alerts = this.control?.alerts || []
    const date = new Intl.DateTimeFormat('nl-BE', { weekday:'long', day:'numeric', month:'long', timeZone:'Europe/Brussels' }).format(this.now)
    const metrics = [
      ['Vandaag gepland', summary.todayPlanning, '#!/planning'],
      ['Actieve jobs', summary.activeJobs, '#!/jobs'],
      ['Conceptoffertes', summary.draftQuotes, '#!/quotes'],
      ['Facturen', summary.invoices, '#!/invoices']
    ] as const
    const shortcuts = [
      ['calendar_month', 'Planning maken', '#!/planning?create=1'],
      ['work', 'Nieuwe job', '#!/jobs?create=1'],
      ['request_quote', 'Nieuwe offerte', '#!/quote'],
      ['backup', 'Back-ups', '#!/backups']
    ]
    return html`
      <header class="hero dashboard-hero">
        <p class="dashboard-date">Vandaag <span aria-hidden="true">/</span> ${date}</p>
        <h1>${this.greeting} ${this.user?.name?.split(' ')[0] || ''}</h1>
      </header>

      <div class="dashboard-top">
        <section class="work-card dashboard-work" aria-labelledby="work-title">
          <div class="work-copy">
            <span class="dashboard-kicker">Werkregistratie</span>
            <h2 id="work-title">${this.currentJob?.name || 'Klaar om te starten'}</h2>
            <p class="muted">${this.currentJob ? this.activeSessionLabel() : 'Kies de job waaraan je nu werkt.'}</p>
          </div>
          <a class="primary" href=${this.currentJob ? '#!/checkout' : '#!/checkin'}>
            <custom-icon icon=${this.currentJob ? 'stop_circle' : 'play_arrow'}></custom-icon>${this.currentJob ? 'Werk stoppen' : 'Werk starten'}
          </a>
        </section>
        <section class="shortcut-panel" aria-labelledby="shortcut-title">
          <h2 id="shortcut-title">Snel naar</h2>
          ${shortcuts.map(([icon, label, href]) => html`<a href=${href}><custom-icon icon=${icon}></custom-icon><span>${label}</span><custom-icon icon="chevron_right"></custom-icon></a>`)}
        </section>
      </div>

      <section class="dashboard-metrics" aria-label="Overzicht">
        ${metrics.map(([label, count, href]) => html`<a href=${href}><strong>${count ?? '–'}</strong><span>${label}</span></a>`)}
      </section>

      <section class="review" aria-labelledby="review-title">
        <div class="section-heading">
          <h2 id="review-title">Te controleren uren ${alerts.length ? html`<span class="review-count">${alerts.length}</span>` : ''}</h2>
          <a class="section-link" href="#!/timeline">Tijdlijn <custom-icon icon="chevron_right"></custom-icon></a>
        </div>
        ${alerts.length ? html`<div class="alerts">
          ${alerts.slice(0, 8).map((item: any) => html`<a class=${`alert ${item.severity}`} href=${item.href}>
            <span class="alert-icon"><custom-icon icon=${item.kind === 'open' ? 'timer' : item.kind === 'future' ? 'schedule' : 'warning'}></custom-icon></span>
            <span class="alert-copy"><strong>${item.title}</strong><span>${item.detail}</span></span>
            <custom-icon icon="chevron_right"></custom-icon>
          </a>`)}
        </div>` : html`<p class="review-empty muted">${this.control ? 'Geen urenregistraties die controle vragen.' : 'Geen overzicht beschikbaar.'}</p>`}
      </section>
      <details class="dashboard-settings">
        <summary>Werkruimte-instellingen</summary>
        <section class="privacy-card settings-card">
        <div class="privacy-copy">
          <span class="eyebrow">Globale instelling</span>
          <h2>Standaardland voor adressen</h2>
          <p class="muted">Automatisch gebruikt het land uit de browser. Kies hier een land om dit voor iedereen te overschrijven.</p>
        </div>
        <div class="settings-controls">
          <label class="settings-field">Adresland
            <select .value=${this.addressCountryDraft} @change=${(event: Event) => (this.addressCountryDraft = (event.target as HTMLSelectElement).value)}>
              <option value="">Automatisch via browser</option>
              <option value="BE">België</option>
              <option value="NL">Nederland</option>
              <option value="LU">Luxemburg</option>
              <option value="FR">Frankrijk</option>
              <option value="DE">Duitsland</option>
            </select>
          </label>
          <button class="secondary" ?disabled=${this.savingAppSettings || this.addressCountryDraft === (this.appSettings.addressCountry || '')} @click=${() => void this.saveAddressCountry()}>${this.savingAppSettings ? 'Opslaan…' : 'Opslaan'}</button>
        </div>
        </section>
      </details>`
  }
}

customElements.define('home-view', HomeView)
