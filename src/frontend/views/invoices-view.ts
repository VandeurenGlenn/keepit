import { LiteElement, html, css, property, query } from '@vandeurenglenn/lite'
import '@material/web/fab/fab.js'
import '@vandeurenglenn/lite-elements/icon-button.js'
import '@material/web/textfield/outlined-text-field.js'
import '@vandeurenglenn/flex-elements/container.js'
import './../elements/chip/field.js'
import { JobsMixin } from '../mixins/jobs.js'
import { CompaniesMixin } from '../mixins/companies.js'
import { Invoice, InvoiceHourSelection, Job, MaterialLine, Prestation, User } from './../../types/index.js'
import { ChipField } from './../elements/chip/field.js'
import { api } from '../api/client.js'
import { hasPostalAddress } from '../../helpers/place-address.js'
import { allocateMaterialDiscount, type MaterialDiscountContext } from '../../helpers/material-discount.js'
import { billablePrestationDuration, invoiceHoursWithoutLabor, invoiceLaborAmount, millisecondsPerHour, parseHourlyRate } from '../../helpers/invoice-labor.js'
import mimes from 'mime'
import './../elements/list/item.js'
import './../elements/view/header.js'
import '@vandeurenglenn/lite-elements/icon.js'
import { showToast } from '../helpers/toast.js'
import { confirmAction } from '../helpers/confirmation.js'

type MaterialDraft = {
  name: string
  quantity: number
  unit: string
  unitPrice?: number
  articleNumber?: string
  productNumber?: string
  packagingQuantity?: number
  kind?: MaterialLine['kind']
}

type HoursByUser = Record<string, Prestation[]>

const durationToHours = (durationMs: number): string => {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return '0.00 h'
  return `${(durationMs / (1000 * 60 * 60)).toFixed(2)} h`
}

const prestationDuration = billablePrestationDuration

const formatDateTime = (value?: number): string => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '-'
  return new Date(value).toLocaleString('nl-BE')
}

export class InvoicesView extends JobsMixin(CompaniesMixin(LiteElement)) {
  @property({ type: Object, consumes: true }) accessor invoices: Record<string, Invoice> = {}
  @property({ type: Boolean }) accessor takingPicture = false
  @property({ type: Boolean }) accessor addingInvoice = false
  @property({ type: String }) accessor facingMode = 'environment'
  @property({ type: Object, consumes: true }) accessor user: User | undefined = undefined
  @property({ type: Object, consumes: true }) accessor companies: Record<string, unknown> = {}
  @property({ type: String }) accessor notes = ''
  @property({ type: String }) accessor hourlyRateDraft = ''
  @property({ type: Array }) accessor materialSuggestions: MaterialLine[] = []
  @property({ type: Array }) accessor materials: MaterialDraft[] = []
  @property({ type: Object }) accessor billableHours: HoursByUser = {}
  @property({ type: Object }) accessor selectedHourKeys = new Set<string>()
  @property({ type: Object }) accessor hourUsers: Record<string, User> = {}
  @property({ type: Object }) accessor openHourUsers: Record<string, boolean> = {}
  @property({ type: Boolean }) accessor openMaterials = false
  @property({ type: Array }) accessor billableMaterials: MaterialLine[] = []
  @property({ type: Object }) accessor materialDiscount: MaterialDiscountContext | undefined
  @property({ type: String }) accessor invoiceKind: 'standard' | 'interim' | 'final' = 'standard'
  @property({ type: String }) accessor prefillJobId = ''
  @property({ type: String }) accessor createForJob = ''
  @property({ type: Boolean }) accessor savingInvoice = false
  @property({ type: Boolean }) accessor billingLoading = false
  @property({ type: Boolean }) accessor billingLoadFailed = false
  @property({ type: Object }) accessor attachment: File | null = null
  @property({ type: Boolean }) accessor cameraReady = false

  @query('chip-field[label="jobs"]') accessor jobChips!: ChipField
  @query('chip-field[label="companies"]') accessor companyChips!: ChipField

  currentStream: MediaStream | null = null
  favoriteNames: Set<string> = new Set()
  private billingRequest = 0
  private billingJob?: string
  private cameraRequest = 0

  dataUrl: string | null = null

  firstRender() {
    if (this.createForJob && this.jobs?.[this.createForJob]) {
      void this._addInvoice(this.createForJob)
    }
  }

  disconnectedCallback() {
    this.stopInvoiceCamera()
    ++this.billingRequest
    super.disconnectedCallback()
  }
  static styles = [
    css`
      :host {
        display: flex;
        flex-direction: column;
        min-height: 100%;
        width: 100%;
        max-width: 1180px;
        gap: 16px;
        padding: 22px;
        box-sizing: border-box;
      }

      .workspace-panel,
      .capture-panel,
      .list-panel {
        display: flex;
        flex-direction: column;
        gap: 16px;
        width: 100%;
        padding: 18px;
        border-radius: var(--app-radius-panel);
        background: var(--app-panel);
        border: 1px solid var(--app-border);
        box-shadow: var(--app-shadow-soft);
        box-sizing: border-box;
      }

      .capture-panel[hidden] { display:none; }
      .attachment-panel { display:grid; gap:9px; padding:14px; border:1px dashed var(--app-border); border-radius:var(--app-radius-control); }
      .attachment-panel h3 { margin:0; font-size:.88rem; }
      .attachment-panel p { margin:0; color:var(--md-sys-color-on-surface-variant); font-size:.78rem; overflow-wrap:anywhere; }
      .attachment-panel .form-actions { justify-content:flex-start; flex-wrap:wrap; }
      .attachment-panel img { width:min(100%,160px); max-height:140px; object-fit:contain; }
      .invoice-selection { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px; }
      .invoice-selection > div { min-width:0; display:grid; align-content:start; gap:7px; }
      .invoice-selection h3 { margin:0; font-size:.88rem; }
      .billing-summary { display:flex; flex-wrap:wrap; gap:10px; margin:0; }
      .billing-summary > div { flex:1 1 140px; padding:10px 12px; border:1px solid var(--app-border); border-radius:10px; }
      .billing-summary dt { color:var(--md-sys-color-on-surface-variant); font-size:.72rem; }
      .billing-summary dd { margin:4px 0 0; font-weight:650; font-variant-numeric:tabular-nums; }
      .hourly-rate { display:grid; gap:5px; max-width:280px; }
      .hourly-rate input { box-sizing:border-box; width:100%; min-height:42px; padding:0 10px; border:1px solid var(--app-border); border-radius:var(--app-radius-control); background:var(--app-panel-strong); color:inherit; font:inherit; }
      .hourly-rate small { color:var(--md-sys-color-on-surface-variant); }
      @media(max-width:640px) { .invoice-selection { grid-template-columns:minmax(0,1fr); } }

      .workspace-head,
      .panel-title-wrap,
      .top-actions,
      .capture-form,
      .list-stack {
        display: flex;
        flex-direction: column;
        gap: 12px;
      }

      .panel-kicker {
        display: inline-flex;
        width: fit-content;
        padding: 6px 10px;
        border-radius: 999px;
        background: var(--app-accent-soft);
        color: var(--app-accent);
        font-size: 0.76rem;
        font-weight: 500;
        letter-spacing: 0;
      }

      .panel-title-row {
        display: flex;
        justify-content: space-between;
        align-items: flex-start;
        gap: 12px;
        flex-wrap: wrap;
      }

      .panel-title,
      .panel-description {
        margin: 0;
      }

      .panel-title {
        font-size: 1.5rem;
        line-height: 1.08;
      }

      .panel-description {
        color: var(--md-sys-color-on-surface-variant);
        max-width: 62ch;
        line-height: 1.55;
      }

      button {
        border: 1px solid color-mix(in srgb, var(--app-border) 84%, transparent 16%);
        background: color-mix(in srgb, var(--md-sys-color-surface) 94%, white 6%);
        color: var(--md-sys-color-on-surface);
        min-height: 40px;
        border-radius: 11px;
        padding: 0 14px;
        font: inherit;
        cursor: pointer;
      }

      button.primary {
        background: var(--app-accent);
        color: var(--md-sys-color-on-primary);
        border-color: color-mix(in srgb, var(--app-accent) 82%, white 18%);
      }

      button:disabled {
        cursor: not-allowed;
        opacity: .56;
      }

      button:focus-visible,
      a:focus-visible,
      input:focus-visible,
      select:focus-visible {
        outline: 2px solid var(--app-accent);
        outline-offset: 2px;
      }

      .form-actions {
        display: flex;
        justify-content: flex-end;
        gap: 8px;
      }

      .camera-bar {
        display: flex;
        justify-content: center;
        align-items: center;
        gap: 16px;
        position: absolute;
        bottom: 16px;
        left: 0;
        width: 100%;
        background-color: rgba(0, 0, 0, 0.2);
        padding: 16px;
        box-sizing: border-box;
      }

      .camera-wrapper {
        position: relative;
        width: 100%;
        min-height: 420px;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        z-index: 1000;
        color: var(--md-sys-color-on-background);
        font-size: 2rem;
        text-align: center;
        padding: 16px;
        box-sizing: border-box;
        backdrop-filter: blur(5px);
        transition: opacity 0.3s ease-in-out;
        border-radius: var(--app-radius-panel);
        overflow: hidden;
        background: color-mix(in srgb, var(--md-sys-color-surface-container) 86%, black 14%);
      }

      .list-stack {
        display: flex;
        flex-direction: column;
        gap: 16px;
      }
      .invoice-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 12px;
      }
      .invoice-card {
        position: relative;
        display: flex;
        min-width: 0;
        min-height: 92px;
        border: 1px solid var(--app-border);
        border-radius: 17px;
        background: linear-gradient(145deg, var(--app-panel-strong), var(--app-panel));
        box-shadow: var(--app-shadow-soft);
      }
      .invoice-link {
        display: grid;
        grid-template-columns: 44px minmax(0, 1fr);
        align-items: center;
        gap: 12px;
        width: 100%;
        padding: 15px 54px 15px 15px;
        box-sizing: border-box;
        color: inherit;
        text-decoration: none;
      }
      .invoice-icon {
        display: grid;
        place-items: center;
        width: 44px;
        height: 44px;
        border-radius: 13px;
        background: var(--app-accent-soft);
        color: var(--app-accent);
        --custom-icon-color: currentColor;
        --custom-icon-size: 22px;
      }
      .invoice-copy { min-width: 0; }
      .invoice-copy strong,.invoice-copy span { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
      .invoice-copy strong { font-size:.94rem; }
      .invoice-copy span { margin-top:5px; color:var(--md-sys-color-on-surface-variant); font-size:.76rem; }
      .invoice-copy .invoice-type {
        display: inline-flex;
        width: fit-content;
        margin-top: 7px;
        padding: 3px 7px;
        border-radius: 999px;
        background: var(--app-accent-soft);
        color: var(--app-accent);
        font-size: .65rem;
        font-weight: 700;
      }
      .invoice-delete {
        position:absolute;
        top:50%;
        right:12px;
        width:34px;
        height:34px;
        min-height:34px;
        padding:0;
        transform:translateY(-50%);
        color:var(--md-sys-color-on-surface-variant);
        background:transparent;
      }
      .invoice-delete:hover { color:var(--md-sys-color-error); }
      .invoice-delete custom-icon { --custom-icon-color:currentColor; --custom-icon-size:18px; }
      img[adding-invoice-image] {
        width: min(100%, 520px);
        height: auto;
        border-radius: 18px;
        border: 1px solid color-mix(in srgb, var(--app-border) 84%, transparent 16%);
        box-shadow: var(--app-shadow-soft);
      }

      video {
        width: 100%;
        height: 100%;
        object-fit: cover;
      }

      .notes-field {
        width: 100%;
        margin-top: 4px;
      }

      .invoice-kind-field {
        display: flex;
        flex-direction: column;
        gap: 7px;
        color: var(--md-sys-color-on-surface-variant);
        font-size: .78rem;
        font-weight: 700;
      }

      .invoice-kind-field select {
        min-height: 44px;
        padding: 0 12px;
        border: 1px solid var(--app-border);
        border-radius: var(--app-radius-control);
        background: var(--app-panel-strong);
        color: var(--md-sys-color-on-surface);
        font: inherit;
      }

      .materials-panel {
        display: flex;
        flex-direction: column;
        gap: 10px;
      }

      .hours-user-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
      }

      .hours-user-title {
        display: flex;
        align-items: center;
        gap: 10px;
        flex-wrap: wrap;
      }

      .hours-user-total {
        color: var(--md-sys-color-on-surface-variant);
        font-size: 0.92rem;
      }

      .hours-user-toggle {
        padding: 8px 12px;
      }

      .materials-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 10px;
        flex-wrap: wrap;
      }

      .materials-header h3 {
        margin: 0;
        font-size: 1rem;
      }

      .materials-header-meta {
        display: flex;
        align-items: center;
        gap: 10px;
        flex-wrap: wrap;
      }

      .materials-total-inline {
        color: var(--md-sys-color-on-surface-variant);
        font-size: 0.92rem;
      }

      .materials-toggle {
        padding: 8px 12px;
      }

      .material-row {
        display: grid;
        grid-template-columns: minmax(180px, 1fr) 100px 120px 120px auto;
        gap: 8px;
        align-items: center;
      }

      .material-input-wrap {
        display: flex;
        flex-direction: column;
        gap: 4px;
      }

      .material-row input {
        width: 100%;
        padding: 10px 12px;
        border-radius: 12px;
        border: 1px solid color-mix(in srgb, var(--app-border) 84%, transparent 16%);
        background: color-mix(in srgb, var(--app-panel-strong) 95%, white 5%);
        color: var(--md-sys-color-on-surface);
        box-sizing: border-box;
      }

      .material-meta {
        min-height: 1em;
        font-size: 0.75rem;
        color: var(--md-sys-color-on-surface-variant);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .material-row button {
        padding: 8px 12px;
      }

      .material-summary {
        display: flex;
        justify-content: flex-end;
        color: var(--md-sys-color-on-surface-variant);
        font-size: 0.92rem;
      }

      .empty-state {
        display: grid;
        justify-items: center;
        gap: 8px;
        padding: 48px 20px;
        border: 1px dashed var(--app-border);
        border-radius: var(--app-radius-control);
        color: var(--md-sys-color-on-surface-variant);
        text-align: center;
      }

      .empty-state custom-icon {
        width: 34px;
        height: 34px;
        color: var(--app-accent);
      }

      .empty-state strong { color: var(--md-sys-color-on-surface); }
      .empty-state p { max-width: 46ch; margin: 0; font-size: .8rem; line-height: 1.5; }

      @media (max-width: 720px) {
        :host {
          padding: 12px;
        }

        .workspace-panel,
        .capture-panel,
        .list-panel {
          padding: 16px;
          border-radius: var(--app-radius-panel);
        }

        .panel-title-row,
        .top-actions,
        .camera-bar {
          flex-direction: column;
          align-items: stretch;
        }

        .form-actions {
          display: grid;
          grid-template-columns: 1fr 1fr;
        }

        button.primary,
        .camera-bar custom-icon-button {
          width: 100%;
        }

        .camera-wrapper {
          min-height: 320px;
        }

        .material-row {
          grid-template-columns: 1fr 1fr;
        }

        .material-row button {
          grid-column: span 2;
        }
      }
      @media (max-width: 780px) { .invoice-grid { grid-template-columns:1fr; } }
    `
  ]

  resetMaterials() {
    this.materials = [{ name: '', quantity: 1, unit: '', unitPrice: undefined }]
  }

  addMaterialRow = () => {
    this.materials = [...this.materials, { name: '', quantity: 1, unit: '', unitPrice: undefined }]
  }

  removeMaterialRow = (index: number) => {
    this.materials = this.materials.filter((_, currentIndex) => currentIndex !== index)
    if (this.materials.length === 0) this.resetMaterials()
  }

  updateMaterialField<K extends keyof MaterialDraft>(index: number, key: K, value: MaterialDraft[K]) {
    this.materials = this.materials.map((material, currentIndex) =>
      currentIndex === index ? { ...material, [key]: value } : material
    )

    // Track to history when a complete material is added
    if (key === 'name' && typeof value === 'string' && value.trim()) {
      const updatedMaterial = this.materials[index]
      if (updatedMaterial) {
        void api.addToHistory({
          name: updatedMaterial.name,
          quantity: updatedMaterial.quantity,
          unit: updatedMaterial.unit,
          unitPrice: updatedMaterial.unitPrice,
          articleNumber: updatedMaterial.articleNumber,
          productNumber: updatedMaterial.productNumber,
          packagingQuantity: updatedMaterial.packagingQuantity
        })
      }
    }
  }

  get sanitizedMaterials(): MaterialLine[] {
    const normalized: MaterialLine[] = []

    for (const material of this.materials) {
      const name = material.name.trim()
      if (!name) continue

      const small = material.kind === 'small-materials'
      const quantity = small ? 1 : Number(material.quantity)
      const unitPrice = material.unitPrice === undefined ? undefined : Number(material.unitPrice)

      normalized.push({
        name,
        quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : 1,
        unit: material.unit.trim() || undefined,
        unitPrice: unitPrice !== undefined && Number.isFinite(unitPrice) && unitPrice >= 0 ? unitPrice : undefined,
        kind: material.kind,
        smallMaterialAmount: small && Number.isFinite(unitPrice) ? Math.max(0, unitPrice) : undefined,
        articleNumber: material.articleNumber,
        productNumber: material.productNumber,
        packagingQuantity: material.packagingQuantity
      })
    }

    return normalized
  }

  get materialsTotal(): number {
    return this.sanitizedMaterials.reduce((sum, material) => {
      const unitPrice = material.unitPrice || 0
      return sum + unitPrice * material.quantity
    }, 0)
  }

  toggleMaterials() {
    this.openMaterials = !this.openMaterials
  }

  loadJobMaterials() {
    const materials = this.billableMaterials
    this.materials = materials.length
      ? materials.map((material) => ({
          name: material.name,
          quantity: Number(material.quantity) > 0 ? Number(material.quantity) : 1,
          unit: material.unit || '',
          unitPrice: material.unitPrice !== undefined ? Number(material.unitPrice) : undefined,
          kind: material.kind,
          articleNumber: material.articleNumber,
          productNumber: material.productNumber,
          packagingQuantity: material.packagingQuantity
        }))
      : [{ name: '', quantity: 1, unit: '', unitPrice: undefined }]
    this.openMaterials = true
  }

  async selectInvoiceJob(jobId?: string) {
    if (!this.addingInvoice || (this.billingJob === jobId && !this.billingLoadFailed)) return
    this.billingJob = jobId
    const request = ++this.billingRequest
    const current = () => this.isConnected && this.addingInvoice && request === this.billingRequest
    this.billableMaterials = []
    this.materialDiscount = undefined
    this.billableHours = {}
    this.selectedHourKeys = new Set()
    this.hourUsers = {}
    this.openHourUsers = {}
    this.resetMaterials()
    this.billingLoadFailed = false
    this.billingLoading = !!jobId
    if (!jobId) return
    const linkedCustomer = (this.jobs?.[jobId] as Job | undefined)?.customerId
    if (linkedCustomer && this.companyChips) {
      this.companyChips.selected = [linkedCustomer]
      this.companyChips.requestRender()
      void this.loadMaterialSuggestions(linkedCustomer)
    }
    try {
      const [billing, hours] = await Promise.all([api.getBillableJobMaterials(jobId), api.getJobHours(jobId, true)])
      if (!current()) return
      this.billableMaterials = billing.materials
      this.materialDiscount = billing.materialDiscount
      this.billableHours = Object.fromEntries(Object.entries(hours).filter(([, entries]) => entries.length))
      this.loadJobMaterials()
      void this.loadHourUsers(Object.keys(this.billableHours), current)
    } catch {
      if (current()) this.billingLoadFailed = true
    } finally {
      if (current()) this.billingLoading = false
    }
  }

  getMaterialSuggestion(name: string): MaterialLine | undefined {
    const normalized = name.trim().toLowerCase()
    if (!normalized) return undefined
    return this.materialSuggestions.find((suggestion) => suggestion.name.trim().toLowerCase() === normalized)
  }

  getMaterialSuggestionLabel(suggestion: MaterialLine): string {
    const details: string[] = []
    if (suggestion.articleNumber) details.push(`ART: ${suggestion.articleNumber}`)
    if (suggestion.productNumber) details.push(`PROD: ${suggestion.productNumber}`)
    if (typeof suggestion.packagingQuantity === 'number') details.push(`VPH: ${suggestion.packagingQuantity}`)
    if (typeof suggestion.unitPrice === 'number') {
      const unit = suggestion.unit?.trim() ? `/${suggestion.unit.trim()}` : ''
      details.push(`€${suggestion.unitPrice.toFixed(2)}${unit}`)
    }
    return details.join(' | ')
  }

  applyMaterialSuggestion(index: number, name: string) {
    const suggestion = this.getMaterialSuggestion(name)
    if (!suggestion) return

    this.materials = this.materials.map((material, currentIndex) => {
      if (currentIndex !== index) return material
      return {
        ...material,
        name: suggestion.name,
        unit: suggestion.unit || material.unit,
        unitPrice: suggestion.unitPrice ?? material.unitPrice,
        articleNumber: suggestion.articleNumber,
        productNumber: suggestion.productNumber,
        packagingQuantity: suggestion.packagingQuantity
      }
    })
  }

  async loadMaterialSuggestions(company?: string) {
    try {
      const suggestions = await api.getInvoiceMaterials(company)
      const allMaterials = Array.isArray(suggestions) ? suggestions : []

      // Get favorites and history
      const favorites = await api.getFavorites()
      const history = await api.getHistory()

      // Cache favorite names for template use
      this.favoriteNames = new Set(favorites.map((m) => m.name))

      // Create a map for quick lookups
      const favoriteNames = new Set(favorites.map((m) => m.name))
      const historyNames = new Set(history.map((m) => m.name))

      // Separate materials
      const favoriteMats = allMaterials.filter((m) => favoriteNames.has(m.name))
      const historyMats = allMaterials.filter((m) => historyNames.has(m.name) && !favoriteNames.has(m.name))
      const otherMats = allMaterials.filter((m) => !favoriteNames.has(m.name) && !historyNames.has(m.name))

      // Combine: favorites first, then recently used, then others
      this.materialSuggestions = [...favoriteMats, ...historyMats, ...otherMats]
    } catch (error) {
      console.error('Failed to load material suggestions:', error)
      this.materialSuggestions = []
    }
  }

  private async refreshFavorites(): Promise<void> {
    try {
      const favorites = await api.getFavorites()
      this.favoriteNames = new Set(favorites.map((m) => m.name))
      this.materialSuggestions = [...this.materialSuggestions]
    } catch (error) {
      console.error('Failed to refresh favorites:', error)
    }
  }

  async loadHourUsers(userIds: string[], current: () => boolean) {
    const users: Record<string, User> = {}
    await Promise.all(userIds.map(async (id) => {
      const user = await api.getUser(id).catch(() => undefined)
      if (user) users[id] = user
    }))
    if (current()) this.hourUsers = users
  }

  toggleBillableHours(userId: string) {
    this.openHourUsers = {
      ...this.openHourUsers,
      [userId]: !this.openHourUsers[userId]
    }
  }

  get availableHours(): InvoiceHourSelection[] {
    return Object.entries(this.billableHours).flatMap(([userId, entries]) => entries.flatMap((entry) =>
      entry.id && entry.checkout !== undefined
        ? [{ userId, id: entry.id, checkin: entry.checkin, checkout: entry.checkout, duration: prestationDuration(entry) }]
        : []
    ))
  }

  hourKey(userId: string, id?: string) { return JSON.stringify([userId, id]) }

  setHourChecked(userId: string, id: string | undefined, checked: boolean) {
    if (!id) return
    const keys = new Set(this.selectedHourKeys)
    if (checked) keys.add(this.hourKey(userId, id))
    else keys.delete(this.hourKey(userId, id))
    this.selectedHourKeys = keys
  }

  get selectedHours() { return this.availableHours.filter((row) => this.selectedHourKeys.has(this.hourKey(row.userId, row.id))) }

  get totalBillableDuration(): number {
    return this.selectedHours.reduce((sum, row) => sum + row.duration, 0)
  }

  async refreshBillableHours() {
    const job = this.billingJob
    if (!job || this.billingLoading || this.savingInvoice) return
    const request = ++this.billingRequest
    const current = () => this.isConnected && this.addingInvoice && request === this.billingRequest
    this.billingLoading = true
    try {
      const hours = await api.getJobHours(job, true)
      if (!current()) return
      this.billableHours = hours
      this.selectedHourKeys = new Set()
      void this.loadHourUsers(Object.keys(hours), current)
    } catch { if (current()) showToast('De uren konden niet vernieuwd worden.') }
    finally { if (current()) this.billingLoading = false }
  }

  applyPrefilledJob = async () => {
    if (!this.prefillJobId) return
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    if (!this.jobChips) return
    this.jobChips.selected = [this.prefillJobId]
    this.jobChips.requestRender()
    await this.selectInvoiceJob(this.prefillJobId)
  }

  _addInvoice = async (jobId = '') => {
    this.addingInvoice = true
    this.prefillJobId = jobId
    this.notes = ''
    this.resetMaterials()
    this.openMaterials = false
    this.billableHours = {}
    this.selectedHourKeys = new Set()
    this.hourUsers = {}
    this.openHourUsers = {}
    if (jobId) await this.applyPrefilledJob()
    else await this.loadMaterialSuggestions()
  }

  stopInvoiceCamera = () => {
    ++this.cameraRequest
    this.currentStream?.getTracks().forEach((track) => track.stop())
    this.currentStream = null
    this.cameraReady = false
    this.takingPicture = false
  }

  startInvoiceCamera = async (facingMode = this.facingMode) => {
    const request = ++this.cameraRequest
    this.currentStream?.getTracks().forEach((track) => track.stop())
    this.currentStream = null
    this.cameraReady = false
    this.takingPicture = true
    const isCurrent = () => this.isConnected && request === this.cameraRequest && this.addingInvoice
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera niet beschikbaar')
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode, width: { ideal: 1600 }, height: { ideal: 2000 } }
      })
      const video = isCurrent() && this.shadowRoot?.querySelector('video')
      if (!video) {
        stream.getTracks().forEach((track) => track.stop())
        if (isCurrent()) throw new Error('Camera niet beschikbaar')
        return
      }
      this.currentStream = stream
      this.facingMode = facingMode
      video.srcObject = stream
      await video.play()
      if (isCurrent()) this.cameraReady = true
    } catch {
      if (!isCurrent()) return
      this.stopInvoiceCamera()
      showToast('De camera kon niet worden geopend. Je kunt een bestand kiezen of verdergaan zonder bijlage.')
    }
  }

  selectInvoiceAttachment = (event: Event) => {
    const input = event.target as HTMLInputElement
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    if (!['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(file.type) || file.size > 20 * 1024 * 1024) {
      showToast('Kies een JPG, PNG, WebP of PDF van maximaal 20 MB.')
      return
    }
    this.dataUrl = null
    this.attachment = file
  }
  _handleFabKeyUp = (event: KeyboardEvent) => {
    if (event.key === 'Enter' || event.key === 'Space') {
      event.preventDefault()
      this._addInvoice()
    }
  }

  _takePicture = async () => {
    return new Promise((resolve) => {
      const canvas = document.createElement('canvas')
      const video = this.shadowRoot?.querySelector('video')
      if (!video || !this.currentStream) {
        resolve(undefined)
        return
      }

      const { height, width } = this.currentStream.getVideoTracks()[0].getSettings()
      canvas.width = width || video.videoWidth || 1920
      canvas.height = height || video.videoHeight || 1080
      const context = canvas.getContext('2d')
      if (!context) {
        resolve(undefined)
        return
      }

      context.drawImage(video, 0, 0)

      const data = canvas.toDataURL('image/jpeg', 0.9)
      this.dataUrl = data
      this.attachment = this.dataURLtoFile(data, 'Camerafoto')
      this.stopInvoiceCamera()
      resolve(data)

      //  photo.setAttribute('src', data)
    })
  }

  dataURLtoFile(dataurl: string, filename: string) {
    const arr = dataurl.split(',')
    const mimeMatch = arr[0]?.match(/:(.*?);/)
    if (!mimeMatch) throw new Error('Invalid data url')
    const mime = mimeMatch[1]
    const bstr = atob(arr[arr.length - 1])
    let n = bstr.length
    const u8arr = new Uint8Array(n)
    while (n--) {
      u8arr[n] = bstr.charCodeAt(n)
    }
    return new File([u8arr], `${filename}.${mimes.getExtension(mime)}`, { type: mime })
  }

  closeInvoiceForm = () => {
    ++this.billingRequest
    this.billingJob = undefined
    this.billingLoading = false
    this.billingLoadFailed = false
    this.stopInvoiceCamera()
    this.addingInvoice = false
    this.savingInvoice = false
    this.dataUrl = null
    this.attachment = null
    this.prefillJobId = ''
    this.notes = ''
    this.billableMaterials = []
    this.materialDiscount = undefined
    this.billableHours = {}
    this.selectedHourKeys = new Set()
    this.hourUsers = {}
    this.openHourUsers = {}
    this.invoiceKind = 'standard'
    this.hourlyRateDraft = ''
    this.resetMaterials()
  }

  _saveInvoice = async () => {
    if (this.savingInvoice || this.billingLoading || this.billingLoadFailed) return
    const selectedCompany = this.companyChips.selected[0]
    const selectedJob = this.jobChips.selected[0]
    const companies = ((this as any).companies || {}) as Record<string, any>
    const userId = (this.user as User & { id?: string })?.id || this.user?.email
    const materials = this.sanitizedMaterials
    if (!userId) return showToast('Er is geen actieve gebruiker gevonden.')

    if (!selectedJob) return showToast('Kies een job voor deze factuur.')
    if (!this.notes) this.notes = 'Geen notities'
    if (!selectedCompany) return showToast('Kies een klant.')
    if (!hasPostalAddress(companies[selectedCompany]?.place)) {
      return showToast('Vul eerst het factuuradres in op de klantenfiche.')
    }
    const hourSelection = this.selectedHours
    const hasBillableHours = hourSelection.length > 0
    const hourlyRate = hasBillableHours ? parseHourlyRate(this.hourlyRateDraft) : undefined
    if (hasBillableHours && hourlyRate === undefined) {
      this.shadowRoot?.getElementById('invoice-hourly-rate')?.focus()
      return showToast('Vul een tarief in, of vink de uren uit om ze later te factureren.')
    }
    if (hourlyRate === 0 && !await confirmAction({ title: 'Geselecteerde uren voor €0 boeken?', message: 'Deze uren worden afgesloten voor facturatie. Vink ze uit als je ze later wilt aanrekenen.', confirmLabel: 'Uren boeken voor €0' })) return

    const _date = new Date()
    const date = _date.toISOString()
    const formattedDate = _date.toLocaleDateString().replace(/\//g, '-')

    const minutes = _date.getMinutes()
    const formattedTime = `${_date.getHours()}:${minutes < 10 ? '0' : ''}${minutes}`

    const invoiceId = crypto.randomUUID()
    const jobName = (this.jobs?.[selectedJob] as Job | undefined)?.name
    const invoiceName = `${jobName || companies[selectedCompany]?.name || 'Factuur'} ${formattedDate} ${formattedTime}`

    this.savingInvoice = true
    try {
      let invoiceImages: string[] = []
      if (this.attachment) {
        const formData = new FormData()
        formData.append('files', this.attachment, `${invoiceId}.${mimes.getExtension(this.attachment.type)}`)
        invoiceImages = await api.uploadInvoiceFile(formData)
      }

      const invoice: Invoice & { notes: string; hourSelection: InvoiceHourSelection[] } = {
        name: invoiceName,
        description: jobName ? `Factuur voor ${jobName}` : 'Factuur',
        invoiceImages,
        company: selectedCompany,
        job: selectedJob,
        user: userId,
        createdAt: date,
        updatedAt: date,
        notes: this.notes,
        materials,
        hourlyRate,
        hourSelection,
        kind: this.invoiceKind
      }

      const data = await api.createInvoice(invoice)

      this.invoices[data.uuid] = data.content
      this.closeInvoiceForm()
      this.requestRender()
      showToast('Conceptfactuur bewaard. Er is niets verstuurd.')
    } catch (error) {
      console.error('Error saving invoice:', error)
      showToast(error instanceof Error ? error.message : 'De factuur kon niet bewaard worden.')
    } finally {
      this.savingInvoice = false
    }
  }

  renderAddInvoice() {
    const durationMs = this.totalBillableDuration
    const rate = parseHourlyRate(this.hourlyRateDraft)
    const labor = rate === undefined ? undefined : invoiceLaborAmount(durationMs, rate)
    const discountedMaterials = this.materialDiscount
      ? Math.max(0, this.materialsTotal - allocateMaterialDiscount(this.materialsTotal, this.materialDiscount))
      : this.materialsTotal
    const euro = new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR' })
    return html`
      ${this.takingPicture ? html`
        <section class="capture-panel">
          <div class="workspace-head">
          <span class="panel-kicker">Opname</span>
            <div class="panel-title-wrap">
              <h2 class="panel-title">Factuur vastleggen</h2>
              <p class="panel-description">Maak een scherpe opname en werk daarna metadata en notities bij.</p>
            </div>
          </div>
          <span class="camera-wrapper"
            ><video playsinline autoplay muted></video>
            <span class="camera-bar">
              <button
                class="primary"
                ?disabled=${!this.cameraReady}
                @click=${() => this._takePicture()}>
                Neem foto
              </button>
              <button ?disabled=${!this.cameraReady} @click=${() => void this.startInvoiceCamera(this.facingMode === 'user' ? 'environment' : 'user')}>Wissel camera</button>
              <button @click=${this.stopInvoiceCamera}>Terug naar factuur</button>
            </span>
          </span>
        </section>
      ` : ''}
      <section class="capture-panel" ?hidden=${this.takingPicture}>
        <div class="workspace-head">
        <span class="panel-kicker">Facturatie</span>
          <div class="panel-title-row">
            <div class="panel-title-wrap">
              <h2 class="panel-title">Nieuwe conceptfactuur</h2>
              <p class="panel-description">Controleer de job, klant, factureerbare uren en resterende materialen.</p>
            </div>
            <div class="form-actions">
              <button ?disabled=${this.savingInvoice} @click=${() => this.closeInvoiceForm()}>Annuleren</button>
            </div>
          </div>
        </div>

        <div class="capture-form">
          ${this.billingLoading ? html`<p role="status">Factureerbare uren en materialen laden…</p>` : ''}
          ${this.billingLoadFailed ? html`<p role="alert">De jobgegevens konden niet geladen worden.
            <button type="button" @click=${() => void this.selectInvoiceJob(this.billingJob)}>Probeer opnieuw</button>
          </p>` : ''}
          <div class="invoice-selection">
          <div><h3>Job</h3><chip-field
            label="jobs"
            customEvent
            @chip-selected=${(event: CustomEvent<string[]>) => {
              void this.selectInvoiceJob(event.detail[0])
            }}
            @add-chip=${() => {
              this._createJob()
            }}
            .chips=${(Object.entries(this.jobs || {}) as Array<[string, any]>).map(([uuid, data]) => {
              return {
                label: data.name,
                value: uuid
              }
            })}></chip-field></div>

          <div><h3>Klant</h3><chip-field
            label="companies"
            customEvent
            @add-chip=${() => {
              ;(this as any)._addCompany()
            }}
            @chip-selected=${(event: CustomEvent<string[]>) => {
              void this.loadMaterialSuggestions(event.detail[0])
            }}
            .chips=${(
              Object.entries(((this as any).companies || {}) as Record<string, any>) as Array<[string, any]>
            )
              .filter(([, data]) => (data.relationshipType || 'customer') === 'customer')
              .map(([uuid, data]) => ({
                label: data.name,
                value: uuid
              }))}
            ></chip-field></div>
          </div>

          ${this.billingJob && !this.billingLoading && !this.billingLoadFailed ? html`
          ${this.selectedHours.length > 0 ? html`<label class="hourly-rate" for="invoice-hourly-rate">
            Uurtarief (€/uur, excl. btw)
            <input id="invoice-hourly-rate" type="text" inputmode="decimal" placeholder="bv. 65,00"
              .value=${this.hourlyRateDraft} ?disabled=${this.savingInvoice} aria-describedby="invoice-rate-hint"
              @input=${(event: Event) => { this.hourlyRateDraft = (event.target as HTMLInputElement).value }}>
            <small id="invoice-rate-hint">Vink uren uit om ze later te factureren. Bij €0 worden de gekozen uren wel als gefactureerd geboekt.</small>
          </label>` : ''}
          <dl class="billing-summary">
            <div><dt>Geselecteerde uren</dt><dd>${(durationMs / millisecondsPerHour).toLocaleString('nl-BE', { maximumFractionDigits: 2 })} u</dd></div>
            <div><dt>Werkuren · excl. btw</dt><dd>${durationMs > 0 && labor === undefined ? 'Vul een uurtarief in' : euro.format(labor ?? 0)}</dd></div>
            <div><dt>Materialen${this.materialDiscount?.rate ? ' na materiaalkorting' : ''} · excl. btw</dt><dd>${euro.format(discountedMaterials)}</dd></div>
            <div><dt>Totaal excl. btw</dt><dd>${durationMs > 0 && labor === undefined ? '–' : euro.format(discountedMaterials + (labor ?? 0))}</dd></div>
          </dl>` : ''}

          <label class="invoice-kind-field">Factuurtype
            <select .value=${this.invoiceKind} @change=${(event: Event) => (this.invoiceKind = (event.target as HTMLSelectElement).value as 'standard' | 'interim' | 'final')}>
              <option value="standard">Gewone factuur</option>
              <option value="interim">Tussenfactuur</option>
              <option value="final">Eindfactuur</option>
            </select>
            <small>Het type verandert je selectie niet. Alleen gekozen uren en getoonde materialen gaan mee.</small>
          </label>

          <div class="materials-panel">
            <div class="materials-header">
              <div class="materials-header-meta">
                <h3>Materialen op deze factuur</h3>
                <span class="materials-total-inline">Totaal € ${this.materialsTotal.toFixed(2)}</span>
                ${this.materialDiscount?.rate ? html`<span class="materials-total-inline">
                  Na materiaalkorting (${this.materialDiscount.rate}%): €
                  ${Math.max(0, this.materialsTotal - allocateMaterialDiscount(this.materialsTotal, this.materialDiscount)).toFixed(2)}
                </span>` : ''}
              </div>
              <button
                type="button"
                class="materials-toggle"
                @click=${() => this.toggleMaterials()}>
                ${this.openMaterials ? 'Verberg materialen' : 'Toon materialen'}
              </button>
            </div>

            ${this.openMaterials
              ? html`
                  ${this.jobChips?.selected?.[0] && this.billableMaterials.length
                    ? html`
                        <button
                          type="button"
                          @click=${() => this.loadJobMaterials()}>
                          Resterende jobmaterialen laden
                        </button>
                      `
                    : null}

                  <button
                    type="button"
                    @click=${this.addMaterialRow}>
                    Materiaal toevoegen
                  </button>

                  <datalist id="material-suggestions-list">
                    ${this.materialSuggestions.map(
                      (suggestion) =>
                        html`<option
                          value=${suggestion.name}
                          label=${this.getMaterialSuggestionLabel(suggestion)}></option>`
                    )}
                  </datalist>

                  ${this.materials.map(
                    (material, index) => html`
                      <div class="material-row">
                        <div class="material-input-wrap">
                          <input
                            type="text"
                            list="material-suggestions-list"
                            placeholder="Materiaal"
                            ?readonly=${material.kind === 'small-materials'}
                            .value=${material.name}
                            @input=${(event: Event) => {
                              const input = event.target as HTMLInputElement
                              this.updateMaterialField(index, 'name', input.value)
                              this.applyMaterialSuggestion(index, input.value)
                            }} />
                          <div class="material-meta">
                            ${material.name
                              ? this.getMaterialSuggestionLabel(this.getMaterialSuggestion(material.name) || material)
                              : ''}
                          </div>
                        </div>
                        <input
                          type="number"
                          min="0.01"
                          step="0.01"
                          placeholder="Aantal"
                          ?readonly=${material.kind === 'small-materials'}
                          .value=${String(material.quantity)}
                          @input=${(event: Event) => {
                            const input = event.target as HTMLInputElement
                            this.updateMaterialField(index, 'quantity', Number(input.value || 0))
                          }} />
                        <input
                          type="text"
                          placeholder="Eenheid"
                          ?readonly=${material.kind === 'small-materials'}
                          .value=${material.unit}
                          @input=${(event: Event) => {
                            const input = event.target as HTMLInputElement
                            this.updateMaterialField(index, 'unit', input.value)
                          }} />
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          placeholder="€/stuk"
                          .value=${material.unitPrice === undefined ? '' : String(material.unitPrice)}
                          @input=${(event: Event) => {
                            const input = event.target as HTMLInputElement
                            this.updateMaterialField(
                              index,
                              'unitPrice',
                              input.value === '' ? undefined : Number(input.value)
                            )
                          }} />
                        <button
                          type="button"
                          title=${this.favoriteNames.has(material.name)
                            ? 'Uit favorieten verwijderen'
                            : 'Toevoegen aan favorieten'}
                          @click=${() => {
                            if (material.name.trim()) {
                              if (this.favoriteNames.has(material.name)) {
                                void api.removeFromFavorites(material.name).then(() => this.refreshFavorites())
                              } else {
                                void api
                                  .addToFavorites(this.getMaterialSuggestion(material.name) || material)
                                  .then(() => this.refreshFavorites())
                              }
                            }
                          }}>
                          ${this.favoriteNames.has(material.name) ? '★' : '☆'}
                        </button>
                        <button
                          type="button"
                          @click=${() => this.removeMaterialRow(index)}>
                          Verwijder
                        </button>
                      </div>
                    `
                  )}
                `
              : null}
          </div>

          <div class="materials-panel">
            <div class="materials-header">
              <h3>Factureerbare uren</h3>
              <button type="button" class="hours-user-toggle" ?disabled=${this.savingInvoice || this.billingLoading || !this.billingJob}
                @click=${() => void this.refreshBillableHours()}>Uren vernieuwen</button>
            </div>

            ${this.billingLoading || this.billingLoadFailed ? '' : Object.keys(this.billableHours).length === 0
              ? html`<div class="material-summary">Geen factureerbare uren voor deze job.</div>`
              : html`
                  <p class="material-summary">Niet aangevinkte uren blijven beschikbaar voor een volgende factuur.</p>
                  <div class="form-actions">
                    <button type="button" ?disabled=${this.savingInvoice} @click=${() => {
                      this.selectedHourKeys = new Set(this.availableHours.map(row => this.hourKey(row.userId, row.id)))
                    }}>Alles selecteren</button>
                    <button type="button" ?disabled=${this.savingInvoice} @click=${() => { this.selectedHourKeys = new Set() }}>Selectie wissen</button>
                  </div>
                  ${Object.entries(this.billableHours).map(([userId, prestations]) => {
                    const personTotal = prestations.reduce((sum, prestation) => sum + prestationDuration(prestation), 0)
                    const isOpen = Boolean(this.openHourUsers[userId])

                    return html`
                      <div class="materials-panel">
                        <div class="hours-user-header">
                          <div class="hours-user-title">
                            <strong>${this.hourUsers[userId]?.name || userId}</strong>
                            <span class="hours-user-total">${durationToHours(personTotal)}</span>
                          </div>
                          <button
                            type="button"
                            class="hours-user-toggle"
                            @click=${() => this.toggleBillableHours(userId)}>
                            ${isOpen ? 'Verberg uren' : 'Toon uren'}
                          </button>
                        </div>
                        ${isOpen
                          ? html`${prestations.map(
                              (prestation) => html`
                                <div class="material-row">
                                  <label><input type="checkbox" ?disabled=${this.savingInvoice || !prestation.id}
                                    .checked=${this.selectedHourKeys.has(this.hourKey(userId, prestation.id))}
                                    @change=${(event: Event) => this.setHourChecked(userId, prestation.id, (event.target as HTMLInputElement).checked)}>
                                    Meetellen</label>
                                  <div>${formatDateTime(Number(prestation.checkin))}</div>
                                  <div>${formatDateTime(Number(prestation.checkout))}</div>
                                  <div>${durationToHours(prestationDuration(prestation))}</div>
                                </div>
                              `
                            )}`
                          : null}
                      </div>
                    `
                  })}

                  <div class="material-summary">Geselecteerd: ${this.selectedHours.length} · ${durationToHours(this.totalBillableDuration)}</div>
                `}
          </div>

          <section class="attachment-panel" aria-labelledby="invoice-attachment-heading">
            <h3 id="invoice-attachment-heading">Bijlage <small>· Optioneel</small></h3>
            <p aria-live="polite">${this.attachment?.name || 'Voeg een foto of PDF toe (max. 20 MB).'}</p>
            ${this.dataUrl ? html`<img src=${this.dataUrl} alt="Voorbeeld van de camerafoto">` : ''}
            <input id="invoice-attachment" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" hidden @change=${this.selectInvoiceAttachment}>
            <div class="form-actions">
              <button type="button" ?disabled=${this.savingInvoice} @click=${() => this.shadowRoot?.getElementById('invoice-attachment')?.click()}>Bestand kiezen</button>
              <button type="button" ?disabled=${this.savingInvoice} @click=${() => void this.startInvoiceCamera()}>Foto maken</button>
              ${this.attachment ? html`<button type="button" ?disabled=${this.savingInvoice} @click=${() => { this.attachment = null; this.dataUrl = null }}>Bijlage verwijderen</button>` : ''}
            </div>
          </section>

          <md-outlined-text-field
            class="notes-field"
            label="Interne notities"
            @input=${(e: Event) => { this.notes = (e.target as HTMLInputElement).value }}>
          </md-outlined-text-field>
          ${this.billingJob && !this.billingLoading && !this.billingLoadFailed ? html`
          <dl class="billing-summary">
            <div><dt>Geselecteerde uren</dt><dd>${(durationMs / millisecondsPerHour).toLocaleString('nl-BE', { maximumFractionDigits: 2 })} u</dd></div>
            <div><dt>Blijft open</dt><dd>${durationToHours(this.availableHours.reduce((sum, row) => sum + row.duration, 0) - durationMs)}</dd></div>
            <div><dt>Werkuren · excl. btw</dt><dd>${durationMs > 0 && labor === undefined ? 'Vul een uurtarief in' : euro.format(labor ?? 0)}</dd></div>
            <div><dt>Materialen${this.materialDiscount?.rate ? ' na materiaalkorting' : ''} · excl. btw</dt><dd>${euro.format(discountedMaterials)}</dd></div>
            <div><dt>Totaal excl. btw</dt><dd>${durationMs > 0 && labor === undefined ? '–' : euro.format(discountedMaterials + (labor ?? 0))}</dd></div>
          </dl>` : ''}
          <div class="form-actions">
            <button type="button" class="primary" ?disabled=${!this.billingJob || this.savingInvoice || this.billingLoading || this.billingLoadFailed}
              @click=${() => this._saveInvoice()}>${this.savingInvoice ? 'Bewaren…' : 'Concept bewaren'}</button>
          </div>
        </div>
      </section>
    `
  }

  _deleteInvoice = async (key: string) => {
    if (!(await confirmAction({ title: 'Factuur verwijderen?', message: 'Deze factuur verdwijnt uit Keepit. De gekoppelde uren en materialen worden opnieuw factureerbaar.', confirmLabel: 'Factuur verwijderen' }))) return

    try {
      await api.deleteInvoice(key)
      delete this.invoices[key]
      this.requestRender()
      showToast('Factuur verwijderd.')
    } catch (error) {
      console.error('Failed to delete invoice:', error)
      showToast('De factuur kon niet verwijderd worden.')
    }
  }

  render() {
    const invoiceEntries = Object.entries(this.invoices || {}).sort(([, left], [, right]) =>
      String(right?.createdAt || '').localeCompare(String(left?.createdAt || ''))
    )
    return this.addingInvoice
      ? this.renderAddInvoice()
      : html`
          <section class="workspace-panel">
            <div class="workspace-head">
              <span class="panel-kicker">Administratie</span>
              <div class="panel-title-row">
                <div class="panel-title-wrap">
                  <h2 class="panel-title">Facturen</h2>
                  <p class="panel-description">
                    Bewaar facturen, koppel ze aan jobs en houd alle details samen.
                  </p>
                </div>
                <button
                  class="primary"
                  @click=${() => this._addInvoice()}>
                  Nieuwe factuur
                </button>
              </div>
            </div>
          </section>

          <section class="list-panel">
            ${invoiceEntries.length
              ? html`<div class="invoice-grid">
                  ${invoiceEntries.map(([key, invoice]) => {
                    const job = this.jobs?.[invoice.job] as Job | undefined
                    const company = (this.companies as Record<string, any>)?.[invoice.company]
                    const type = invoice.kind === 'interim' ? 'Tussenfactuur' : invoice.kind === 'final' ? 'Eindfactuur' : 'Factuur'
                    const date = invoice.createdAt ? new Date(invoice.createdAt).toLocaleDateString('nl-BE') : 'Datum onbekend'
                    return html`<article class="invoice-card">
                      <a class="invoice-link" href=${`#!/invoice?selected=${key}`}>
                        <span class="invoice-icon"><custom-icon icon="receipt"></custom-icon></span>
                        <span class="invoice-copy">
                          <strong>${invoice?.name || 'Naamloze factuur'}</strong>
                          <span>${job?.name || company?.name || 'Niet gekoppeld'} · ${date}</span>
                          <span class="invoice-type">${type}</span>
                          ${invoiceHoursWithoutLabor(invoice) ? html`<span class="invoice-type">Controleer werkbedrag</span>` : ''}
                        </span>
                      </a>
                      ${invoice.status !== 'finalized' ? html`<button class="invoice-delete" aria-label="Factuur verwijderen" @click=${() => this._deleteInvoice(key)}><custom-icon icon="delete"></custom-icon></button>` : ''}
                    </article>`
                  })}
                </div>`
              : html`<div class="empty-state"><custom-icon icon="receipt_long"></custom-icon><strong>Nog geen facturen</strong><p>Maak een factuur vanuit een job of voeg hier een nieuwe factuur toe.</p></div>`}
          </section>
        `
  }
}

customElements.define('invoices-view', InvoicesView)
