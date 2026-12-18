import { LiteElement, html, css, property } from '@vandeurenglenn/lite'
import '@vandeurenglenn/lite-elements/icon.js'
import { Companies, Job, MaterialLine, Place, Prestation, ShopProduct, User } from '../../types/index.js'
import type { JobBillingReview, JobNote } from '../../types/index.js'
import { api } from '../api/client.js'
import { setUnsavedChanges } from '../helpers/unsaved-changes.js'
import { showToast } from '../helpers/toast.js'
import { mergeMaterialRows } from '../helpers/material-merge.js'
import { materialPlacementRows, placedMaterialQuantity, placementFields } from '../../helpers/material-placement.js'
import '../flows/data-input.js'

function msToTime(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '-'
  const seconds = ms / 1000
  const minutes = ms / 60_000
  if (seconds < 60) return `${Math.round(seconds)} sec`
  if (minutes < 60) return `${Math.round(minutes)} min`
  const hours = ms / 3_600_000
  return `${hours.toLocaleString('nl-BE', { maximumFractionDigits: 1 })} u`
}

const getPrestationDuration = (prestation: Prestation): number => {
  if (typeof prestation.duration === 'number' && Number.isFinite(prestation.duration)) {
    return prestation.duration
  }

  const checkin = Number(prestation.checkin)
  const checkout = prestation.checkout !== undefined ? Number(prestation.checkout) : Number.NaN

  if (Number.isFinite(checkin) && Number.isFinite(checkout)) {
    return Math.max(0, checkout - checkin)
  }

  return Number.NaN
}

const formatPrestationRange = (checkinValue?: number, checkoutValue?: number): string => {
  if (typeof checkinValue !== 'number' || !Number.isFinite(checkinValue)) return '-'

  const checkin = new Date(checkinValue)
  const checkout =
    typeof checkoutValue === 'number' && Number.isFinite(checkoutValue)
      ? new Date(checkoutValue)
      : undefined
  const dateFormatter = new Intl.DateTimeFormat('nl-BE', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric'
  })
  const timeFormatter = new Intl.DateTimeFormat('nl-BE', {
    hour: '2-digit',
    minute: '2-digit'
  })

  if (!checkout) return `${dateFormatter.format(checkin)} · ${timeFormatter.format(checkin)}`
  if (dateFormatter.format(checkin) === dateFormatter.format(checkout)) {
    return `${dateFormatter.format(checkin)} · ${timeFormatter.format(checkin)}–${timeFormatter.format(checkout)}`
  }

  return `${dateFormatter.format(checkin)} ${timeFormatter.format(checkin)} – ${dateFormatter.format(checkout)} ${timeFormatter.format(checkout)}`
}

type HoursByUser = Record<string, Prestation[]>
const STANDARD_WORKDAY_LIMIT_MS = 12 * 60 * 60 * 1000
const currencyFormatter = new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR' })

type MaterialDraft = {
  name: string
  quantity: number
  placed?: boolean
  placedQuantity?: number
  unit: string
  unitPrice?: number
  kind?: 'material' | 'small-materials'
  smallMaterialAmount?: number
  articleNumber?: string
  productNumber?: string
  packagingQuantity?: number
  description?: string
  image?: string
  technicalData?: Record<string, string>
}

export class JobView extends LiteElement {
  @property({ type: Object, consumes: true }) accessor user: User | undefined = undefined
  @property({ type: Object }) accessor hours: HoursByUser = {}
  @property({ type: Object, consumes: true }) accessor users: { [userId: string]: User } = {}
  @property({ type: Object, consumes: true }) accessor companies: Companies = {}
  @property({ type: Object }) accessor openUsers: Record<string, boolean> = {}
  @property({ type: Boolean }) accessor openMaterials = false
  @property({ type: String }) accessor activeSection: 'hours' | 'materials' | 'notes' | 'billing' = 'hours'
  @property({ type: Object }) accessor billingReview: JobBillingReview | undefined
  @property({ type: String }) accessor billingError = ''
  private billingRequest?: AbortController
  @property({ type: Array }) accessor materialSuggestions: MaterialLine[] = []
  @property({ type: Array }) accessor materials: MaterialDraft[] = []
  @property({ type: Number }) accessor materialDiscountPercent = 0
  @property({ type: String }) accessor selectedJobId = ''
  @property({ type: Boolean }) accessor materialPickerOpen = false
  @property({ type: String }) accessor materialPickerQuery = ''
  @property({ type: Array }) accessor materialPickerProducts: ShopProduct[] = []
  @property({ type: Boolean }) accessor materialPickerLoading = false
  @property({ type: Object }) accessor materialPickerQuantities: Map<string, number> = new Map()
  @property({ type: String }) accessor materialPickerMessage = ''
  @property({ type: String }) accessor cartImportSource: 'desco' | 'alelek' = 'desco'
  @property({ type: String }) accessor cartImportText = ''
  @property({ type: Boolean }) accessor cartImporting = false
  @property({ type: Array }) accessor cartImportUnmatched: string[] = []
  @property({ type: Boolean }) accessor editingDetails = false
  @property({ type: Boolean }) accessor savingDetails = false
  @property({ type: String }) accessor detailName = ''
  @property({ type: String }) accessor detailDescription = ''
  @property({ type: String }) accessor detailPlaceValue = ''
  @property({ type: Object }) accessor detailPlace: Place | undefined
  @property({ type: String }) accessor detailCustomerId = ''
  @property({ type: String }) accessor correctionId = ''
  @property({ type: String }) accessor correctionUserId = ''
  @property({ type: String }) accessor correctionStart = ''
  @property({ type: String }) accessor correctionEnd = ''
  @property({ type: String }) accessor correctionReason = ''
  @property({ type: Boolean }) accessor correctingHours = false
  @property({ type: Boolean }) accessor addingHours = false
  @property({ type: Boolean }) accessor savingAddedHours = false
  @property({ type: String }) accessor addHoursEmployee = ''
  @property({ type: String }) accessor addHoursStart = ''
  @property({ type: String }) accessor addHoursEnd = ''
  @property({ type: String }) accessor addHoursReason = ''

  favoriteNames: Set<string> = new Set()
  private materialPickerLoadToken = 0
  private materialPickerSearchTimer: ReturnType<typeof setTimeout> | undefined
  materialBaseline='[]'
  detailBaseline=''
  get materialState(){return JSON.stringify({materials:this.sanitizedMaterials,discountPercent:this.normalizedMaterialDiscountPercent})}
  get jobDirty(){return Boolean(this.newNoteText.trim())||this.materialState!==this.materialBaseline||(this.editingDetails&&JSON.stringify([this.detailName.trim(),this.detailDescription.trim(),this.detailPlace?.id||'',this.detailCustomerId])!==this.detailBaseline)}
  get customerOptions(){return [['','Geen klant gekoppeld'],...Object.entries(this.companies||{}).filter(([,company])=>(company.relationshipType||'customer')==='customer').sort(([,left],[,right])=>(left.name||'').localeCompare(right.name||'','nl')).map(([id,company])=>[id,company.name||'Naamloze klant'])] as Array<[string,string]>}
  disconnectedCallback(){this.billingRequest?.abort();this.closeMaterialPickerPanel();setUnsavedChanges('job',false);super.disconnectedCallback()}

  static styles = [
    css`
      :host {
        display: flex;
        flex-direction: column;
        width: 100%;
        min-height: 100%;
        max-width: 1180px;
        padding: 22px;
        box-sizing: border-box;
        gap: 14px;
      }

      .details-panel,
      .section-panel {
        display: flex;
        flex-direction: column;
        gap: 14px;
        width: 100%;
        padding: 18px;
        border-radius: var(--app-radius-panel);
        background: var(--app-panel);
        border: 1px solid var(--app-border);
        box-shadow: var(--app-shadow-soft);
        box-sizing: border-box;
      }

      .section-title,
      .hours-group strong,
      .note-meta,
      h4 {
        margin: 0;
      }

      .section-title {
        font-size: 1.15rem;
      }

      .hours-list,
      .notes-list {
        display: flex;
        flex-direction: column;
        gap: 12px;
      }

      .hours-group,
      .note-item {
        display: flex;
        flex-direction: column;
        gap: 8px;
        padding: 14px;
        border-radius: 18px;
        background: color-mix(in srgb, var(--app-panel-strong) 95%, white 5%);
        border: 1px solid color-mix(in srgb, var(--app-border) 84%, transparent 16%);
      }

      .materials-panel {
        display: flex;
        flex-direction: column;
        gap: 10px;
      }

      .materials-print-document {
        display: none;
      }

      .materials-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 10px;
        flex-wrap: wrap;
      }

      .materials-header-meta {
        display: flex;
        align-items: center;
        gap: 10px;
        flex-wrap: wrap;
      }

      .materials-total-inline {
        color: var(--muted-color, var(--md-sys-color-on-surface-variant));
        font-size: 0.92rem;
      }

      .materials-toggle,
      .materials-add,
      .materials-save {
        border: 1px solid color-mix(in srgb, var(--app-border) 84%, transparent 16%);
        background: color-mix(in srgb, var(--md-sys-color-surface) 94%, white 6%);
        color: var(--md-sys-color-on-surface);
        border-radius: 999px;
        padding: 8px 12px;
        font: inherit;
        cursor: pointer;
      }

      .materials-save {
        background: var(--app-accent);
        color: var(--md-sys-color-on-primary);
      }

      .materials-pricing {
        display: grid;
        grid-template-columns: minmax(0, 1fr) minmax(120px, .55fr) minmax(150px, .7fr);
        gap: 9px;
        padding: 13px;
        border: 1px solid color-mix(in srgb, var(--app-accent) 24%, var(--app-border));
        border-radius: 14px;
        background: color-mix(in srgb, var(--app-accent) 6%, var(--app-panel-strong));
      }

      .materials-price-field {
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        gap: 6px;
        min-width: 0;
      }

      .materials-price-field > span {
        color: var(--md-sys-color-on-surface-variant);
        font-size: .68rem;
        font-weight: 700;
      }

      .materials-subtotal strong {
        font-size: 1rem;
      }

      .materials-price-field input {
        width: 100%;
        min-height: 40px;
        padding: 0 10px;
        box-sizing: border-box;
        border: 1px solid var(--app-border);
        border-radius: 10px;
        background: var(--app-panel);
        color: var(--md-sys-color-on-surface);
        font: inherit;
        font-variant-numeric: tabular-nums;
      }

      .materials-discounted-total input {
        border-color: color-mix(in srgb, var(--app-accent) 48%, var(--app-border));
        color: var(--app-accent);
        font-weight: 750;
      }

      .small-materials-control {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 14px;
        padding: 13px 14px;
        border: 1px solid color-mix(in srgb, var(--app-accent) 30%, var(--app-border));
        border-radius: 14px;
        background: color-mix(in srgb, var(--app-accent) 7%, var(--app-panel-strong));
      }

      .small-materials-copy {
        display: flex;
        flex-direction: column;
        gap: 3px;
      }

      .small-materials-copy span {
        color: var(--md-sys-color-on-surface-variant);
        font-size: 0.76rem;
      }

      .small-materials-options {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
        justify-content: flex-end;
      }

      .small-materials-options button,
      .small-materials-remove {
        min-height: 36px;
        padding: 0 11px;
        border: 1px solid var(--app-border);
        border-radius: 10px;
        background: var(--app-panel-strong);
        color: var(--md-sys-color-on-surface);
        font: inherit;
        font-size: 0.78rem;
        font-weight: 750;
        cursor: pointer;
      }

      .small-materials-options button[aria-pressed='true'] {
        border-color: var(--app-accent);
        background: var(--app-accent);
        color: var(--md-sys-color-on-primary);
      }

      .small-materials-amount {
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 70px;
        color: var(--app-accent);
        font-size: 0.82rem;
        font-weight: 600;
        text-align: right;
      }

      .small-materials-clear {
        padding: 2px 0;
        border: 0;
        background: transparent;
        color: var(--md-sys-color-on-surface-variant);
        font: inherit;
        font-size: 0.74rem;
        font-weight: 700;
        text-decoration: underline;
        text-underline-offset: 3px;
        cursor: pointer;
      }

      .materials-row {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        grid-template-areas:
          'product actions'
          'fields fields';
        gap: 11px 12px;
        align-items: start;
        padding: 13px;
        border: 1px solid color-mix(in srgb, var(--app-border) 88%, transparent 12%);
        border-radius: 14px;
        background: color-mix(in srgb, var(--app-panel-strong) 96%, white 4%);
      }

      .material-input-wrap {
        grid-area: product;
        display: flex;
        flex-direction: column;
        gap: 4px;
        min-width: 0;
      }

      .material-fields {
        grid-area: fields;
        display: grid;
        grid-template-columns: minmax(80px, 0.65fr) minmax(110px, 1fr) minmax(110px, 0.85fr);
        gap: 8px;
      }

      .material-field {
        display: flex;
        flex-direction: column;
        gap: 5px;
        min-width: 0;
      }

      .material-field-label {
        color: var(--md-sys-color-on-surface-variant);
        font-size: 0.66rem;
        font-weight: 700;
      }

      .materials-actions {
        display: flex;
        gap: 7px;
        flex-wrap: wrap;
      }

      .material-row-actions {
        grid-area: actions;
        display: flex;
        align-items: center;
        gap: 6px;
      }

      .material-row-actions button {
        min-height: 40px;
        padding: 0 11px;
        border: 1px solid var(--app-border);
        border-radius: 11px;
        background: var(--app-panel-strong);
        color: var(--md-sys-color-on-surface);
        font: inherit;
        font-size: 0.78rem;
        font-weight: 700;
        cursor: pointer;
      }

      .material-favorite {
        width: 42px;
        flex: none;
        color: var(--app-accent) !important;
        font-size: 1.05rem !important;
      }

      .materials-row input {
        width: 100%;
        padding: 10px 12px;
        border-radius: 12px;
        border: 1px solid color-mix(in srgb, var(--app-border) 84%, transparent 16%);
        background: color-mix(in srgb, var(--app-panel-strong) 95%, white 5%);
        color: var(--md-sys-color-on-surface);
        box-sizing: border-box;
      }

      .material-meta {
        min-height: 1.1em;
        font-size: 0.75rem;
        color: var(--md-sys-color-on-surface-variant);
        line-height: 1.35;
        overflow-wrap: anywhere;
      }

      .material-placement {
        display: inline-flex;
        align-items: center;
        align-self: flex-start;
        gap: 7px;
        min-height: 28px;
        color: var(--md-sys-color-on-surface-variant);
        font-size: .75rem;
        cursor: pointer;
      }

      .material-placement input[type="checkbox"] {
        width: 16px;
        height: 16px;
        margin: 0;
        padding: 0;
        accent-color: var(--app-accent);
      }
      .material-placement input[type="number"] { width:5rem; min-height:32px; padding:3px 6px; }

      .material-picker-backdrop {
        position: fixed;
        inset: 0;
        z-index: 1300;
        background: color-mix(in srgb, black 42%, transparent 58%);
        backdrop-filter: blur(2px);
      }

      .material-picker {
        position: absolute;
        top: 0;
        right: 0;
        bottom: 0;
        width: min(480px, calc(100vw - 24px));
        display: flex;
        flex-direction: column;
        background: var(--md-sys-color-surface, var(--app-panel));
        border-left: 1px solid var(--app-border);
        box-shadow: -18px 0 48px rgb(0 0 0 / 28%);
      }

      .material-picker-header {
        display: flex;
        justify-content: space-between;
        align-items: flex-start;
        gap: 16px;
        padding: 20px 20px 12px;
      }

      .material-picker-header h3,
      .material-picker-header p,
      .material-picker-section h4,
      .material-picker-empty {
        margin: 0;
      }

      .material-picker-header p {
        margin-top: 4px;
        color: var(--md-sys-color-on-surface-variant);
        font-size: 0.82rem;
        line-height: 1.4;
      }

      .material-picker-close {
        width: 40px;
        height: 40px;
        flex: none;
        border: 1px solid var(--app-border);
        border-radius: 12px;
        background: var(--app-panel-strong);
        color: var(--md-sys-color-on-surface);
        font: inherit;
        cursor: pointer;
      }

      .material-picker-tools {
        display: flex;
        flex-direction: column;
        gap: 10px;
        padding: 0 20px 14px;
        border-bottom: 1px solid var(--app-border);
      }

      .material-picker-search,
      .cart-import textarea,
      .cart-import select,
      .picker-quantity {
        box-sizing: border-box;
        border: 1px solid color-mix(in srgb, var(--app-border) 86%, transparent 14%);
        background: var(--app-panel-strong);
        color: var(--md-sys-color-on-surface);
        font: inherit;
      }

      .material-picker-search {
        width: 100%;
        min-height: 46px;
        padding: 0 14px;
        border-radius: 14px;
      }

      .material-picker-actions {
        display: flex;
        gap: 8px;
        flex-wrap: wrap;
      }

      .picker-secondary,
      .picker-add,
      .cart-import-button {
        min-height: 38px;
        padding: 0 12px;
        border-radius: 11px;
        border: 1px solid color-mix(in srgb, var(--app-border) 86%, transparent 14%);
        background: var(--app-panel-strong);
        color: var(--md-sys-color-on-surface);
        font: inherit;
        font-size: 0.82rem;
        font-weight: 650;
        cursor: pointer;
      }

      .picker-add,
      .cart-import-button {
        background: var(--app-accent);
        color: var(--md-sys-color-on-primary);
        border-color: var(--app-accent-strong);
      }

      .material-picker-message {
        padding: 9px 11px;
        border-radius: 10px;
        background: color-mix(in srgb, var(--app-accent) 12%, var(--app-panel-strong) 88%);
        color: var(--md-sys-color-on-surface);
        font-size: 0.8rem;
      }

      .material-picker-body {
        flex: 1;
        min-height: 0;
        overflow-y: auto;
        overscroll-behavior: contain;
        padding: 16px 20px 28px;
      }

      .material-picker-footer {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 12px 20px;
        border-top: 1px solid var(--app-border);
        background: color-mix(in srgb, var(--md-sys-color-surface) 94%, var(--app-panel) 6%);
      }

      .material-picker-footer span {
        color: var(--md-sys-color-on-surface-variant);
        font-size: 0.78rem;
      }

      .material-picker-save {
        min-height: 42px;
        padding: 0 16px;
        border: 1px solid var(--app-accent-strong);
        border-radius: 12px;
        background: var(--app-accent);
        color: var(--md-sys-color-on-primary);
        font: inherit;
        font-weight: 700;
        cursor: pointer;
      }

      .material-picker-section {
        display: flex;
        flex-direction: column;
        gap: 10px;
      }

      .material-picker-section h4 {
        font-size: 0.92rem;
      }

      .picker-product-list {
        display: flex;
        flex-direction: column;
        gap: 8px;
      }

      .picker-product {
        display: grid;
        grid-template-columns: 54px minmax(0, 1fr) 58px auto;
        gap: 9px;
        align-items: center;
        padding: 10px;
        border: 1px solid color-mix(in srgb, var(--app-border) 86%, transparent 14%);
        border-radius: 14px;
        background: color-mix(in srgb, var(--app-panel-strong) 94%, white 6%);
      }

      .picker-product-image {
        width: 54px;
        height: 54px;
        object-fit: contain;
        border-radius: 9px;
        background: white;
      }

      .picker-product-placeholder {
        display: grid;
        place-items: center;
        width: 54px;
        height: 54px;
        border-radius: 9px;
        background: color-mix(in srgb, var(--app-accent) 10%, var(--app-panel) 90%);
        color: var(--app-accent);
        font-weight: 800;
      }

      .picker-product-info {
        min-width: 0;
      }

      .picker-product-name {
        font-size: 0.83rem;
        font-weight: 700;
        line-height: 1.25;
      }

      .picker-product-meta {
        margin-top: 4px;
        color: var(--md-sys-color-on-surface-variant);
        font-size: 0.72rem;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .picker-quantity {
        width: 58px;
        height: 38px;
        padding: 0 6px;
        border-radius: 10px;
        text-align: center;
      }

      .material-picker-empty {
        padding: 28px 10px;
        color: var(--md-sys-color-on-surface-variant);
        text-align: center;
      }

      .cart-import {
        margin-top: 14px;
        padding-top: 14px;
        border-top: 1px solid var(--app-border);
      }

      .cart-import summary {
        cursor: pointer;
        font-weight: 700;
      }

      .cart-import-content {
        display: flex;
        flex-direction: column;
        gap: 9px;
        padding-top: 10px;
      }

      .cart-import-help,
      .cart-import-unmatched {
        color: var(--md-sys-color-on-surface-variant);
        font-size: 0.77rem;
        line-height: 1.4;
      }

      .cart-import select {
        min-height: 40px;
        padding: 0 10px;
        border-radius: 11px;
      }

      .cart-import textarea {
        width: 100%;
        min-height: 110px;
        resize: vertical;
        padding: 10px;
        border-radius: 11px;
      }

      .cart-import-file {
        font-size: 0.78rem;
      }

      .cart-import-unmatched {
        padding: 9px;
        border-radius: 10px;
        background: color-mix(in srgb, var(--md-sys-color-error) 10%, var(--app-panel-strong) 90%);
      }

      .hours-user-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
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
        color: var(--muted-color, var(--md-sys-color-on-surface-variant));
        font-size: 0.92rem;
      }

      .hours-user-toggle {
        border: 1px solid color-mix(in srgb, var(--app-border) 84%, transparent 16%);
        background: color-mix(in srgb, var(--md-sys-color-surface) 94%, white 6%);
        color: var(--md-sys-color-on-surface);
        border-radius: 999px;
        padding: 8px 12px;
        font: inherit;
        cursor: pointer;
      }

      .hours-total {
        display: flex;
        justify-content: space-between;
        align-items: center;
        padding: 12px 14px;
        border-radius: 14px;
        background: color-mix(in srgb, var(--app-accent) 12%, var(--app-panel-strong) 88%);
        border: 1px solid color-mix(in srgb, var(--app-accent) 28%, var(--app-border) 72%);
        font-weight: 600;
      }

      .hour-entry {
        display: flex;
        flex-direction: column;
        gap: 9px;
      }

      .hour-entry-main {
        display: grid;
        grid-template-columns: minmax(210px, 1fr) minmax(64px, auto) minmax(92px, auto) auto;
        align-items: center;
        gap: 10px;
      }

      .hour-range {
        min-width: 0;
      }

      .hour-duration,
      .hour-source {
        white-space: nowrap;
      }

      .hour-duration {
        text-align: right;
      }

      .hour-source {
        justify-self: end;
        padding: 4px 8px;
        border-radius: 999px;
        background: color-mix(in srgb, var(--app-border) 42%, transparent);
        color: var(--md-sys-color-on-surface-variant);
        font-size: .68rem;
        font-weight: 700;
      }

      .hour-future-warning {
        padding: 8px 10px;
        border: 1px solid color-mix(in srgb, #f0a13a 54%, var(--app-border));
        border-radius: 10px;
        background: color-mix(in srgb, #f0a13a 10%, var(--app-panel-strong));
        color: color-mix(in srgb, #f0a13a 82%, white);
        font-size: 0.76rem;
        font-weight: 750;
        line-height: 1.4;
      }
      .hour-edit { justify-self:end; display:inline-flex; align-items:center; gap:5px; min-height:32px; padding:0 10px; border:1px solid var(--app-border); border-radius:9px; background:var(--app-panel-strong); color:var(--app-accent); font:inherit; font-size:.7rem; font-weight:700; cursor:pointer; }
      .hour-edit custom-icon { width:15px; height:15px; }
      .correction-form { display:grid; grid-template-columns:1fr 1fr; gap:9px; padding:12px; border:1px solid var(--app-border); border-radius:var(--app-radius-control); background:var(--app-panel-strong); }
      .correction-form label { display:flex; flex-direction:column; gap:5px; font-size:.68rem; }
      .correction-form input { min-width:0; height:38px; padding:0 9px; border:1px solid var(--app-border); border-radius:9px; background:var(--app-panel); color:inherit; font:inherit; }
      .correction-reason { grid-column:1/-1; }
      .correction-actions { grid-column:1/-1; display:flex; justify-content:flex-end; gap:7px; }
      .correction-actions button { min-height:36px; padding:0 11px; border:1px solid var(--app-border); border-radius:9px; background:var(--app-panel); color:inherit; font:inherit; cursor:pointer; }
      .correction-actions .save { border-color:var(--app-accent-strong); background:var(--app-accent); color:var(--md-sys-color-on-primary); }
      .hour-audit {
        display: flex;
        align-items: flex-start;
        gap: 8px;
        padding: 8px 10px;
        border-radius: 10px;
        background: color-mix(in srgb, var(--app-accent) 7%, transparent);
        color: var(--md-sys-color-on-surface-variant);
        font-size: .7rem;
        line-height: 1.4;
      }
      .hour-audit custom-icon { width:16px; height:16px; flex:none; color:var(--app-accent); }
      .hour-audit strong { display:block; color:var(--md-sys-color-on-surface); font-size:.7rem; }
      .admin-hour-form { display:grid; grid-template-columns:minmax(160px,1fr) 1fr 1fr; gap:10px; padding:14px; border:1px solid color-mix(in srgb,var(--app-accent) 34%,var(--app-border)); border-radius:var(--app-radius-control); background:var(--app-panel-strong); }
      .admin-hour-form label { display:flex; flex-direction:column; gap:6px; color:var(--md-sys-color-on-surface-variant); font-size:.72rem; font-weight:600; }
      .admin-hour-form input,.admin-hour-form select { min-width:0; height:40px; padding:0 10px; border:1px solid var(--app-border); border-radius:9px; background:var(--app-panel); color:var(--md-sys-color-on-surface); font:inherit; box-sizing:border-box; }
      .admin-hour-reason { grid-column:1/-1; }
      .admin-hour-actions { grid-column:1/-1; display:flex; justify-content:flex-end; gap:8px; }
      .admin-hour-actions button { min-height:38px; padding:0 12px; border:1px solid var(--app-border); border-radius:9px; background:var(--app-panel); color:inherit; font:inherit; cursor:pointer; }
      .admin-hour-actions .save { border-color:var(--app-accent-strong); background:var(--app-accent); color:var(--md-sys-color-on-primary); }

      .note-meta {
        font-size: 12px;
        color: var(--muted-color, var(--md-sys-color-on-surface-variant));
      }

      button.primary {
        border: 1px solid var(--app-accent-strong);
        background: var(--app-accent);
        color: var(--md-sys-color-on-primary);
        border-radius: var(--app-radius-control);
        padding: 12px 18px;
        font: inherit;
        cursor: pointer;
        width: fit-content;
      }

      .job-hero {
        position: relative;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 20px;
        width: 100%;
        padding: 22px 24px;
        box-sizing: border-box;
        overflow: hidden;
        border: 1px solid var(--app-border);
        border-radius: var(--app-radius-panel);
        background:
          radial-gradient(circle at 92% 10%, color-mix(in srgb, var(--app-accent) 13%, transparent 87%), transparent 32%),
          linear-gradient(145deg, var(--app-panel-strong), var(--app-panel));
        box-shadow: var(--app-shadow-soft);
      }

      .job-hero::before {
        content: '';
        position: absolute;
        inset: 0 auto 0 0;
        width: 4px;
        background: var(--app-accent);
      }

      .job-identity {
        display: flex;
        align-items: center;
        gap: 16px;
        min-width: 0;
      }

      .job-icon {
        display: grid;
        place-items: center;
        width: 52px;
        height: 52px;
        flex: none;
        border-radius: 15px;
        color: var(--app-accent);
        background: var(--app-accent-soft);
        --custom-icon-color: var(--app-accent);
        --custom-icon-size: 28px;
      }

      .job-copy {
        min-width: 0;
      }

      .job-kicker {
        display: inline-flex;
        margin-bottom: 5px;
        color: var(--app-accent);
        font-size: 0.72rem;
        font-weight: 500;
        letter-spacing: 0;
      }

      .job-title,
      .job-subtitle,
      .section-heading h2,
      .section-heading p,
      .stat-label,
      .stat-value {
        margin: 0;
      }

      .job-title {
        font-size: clamp(1.65rem, 3vw, 2.3rem);
        line-height: 1.05;
        letter-spacing: -0.025em;
      }

      .job-subtitle {
        margin-top: 6px;
        max-width: 62ch;
        overflow: hidden;
        color: var(--md-sys-color-on-surface-variant);
        font-size: 0.9rem;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .ghost-button,
      .section-action,
      .details-cancel,
      .details-save {
        min-height: 40px;
        padding: 0 14px;
        border-radius: 12px;
        border: 1px solid var(--app-border);
        background: var(--app-panel-strong);
        color: var(--md-sys-color-on-surface);
        font: inherit;
        font-size: 0.83rem;
        font-weight: 700;
        cursor: pointer;
      }

      a.section-action {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        text-decoration: none;
      }

      a.section-action custom-icon {
        width: 17px;
        height: 17px;
      }

      .job-actions {
        display: flex;
        align-items: center;
        justify-content: flex-end;
        gap: 8px;
        flex-wrap: wrap;
      }

      .details-save,
      .section-action.primary-action {
        border-color: var(--app-accent-strong);
        background: var(--app-accent);
        color: var(--md-sys-color-on-primary);
      }

      .details-panel {
        gap: 12px;
        padding: 18px 20px;
        border-radius: 18px;
        box-shadow: var(--app-shadow-soft);
      }

      .details-form {
        display: grid;
        grid-template-columns: minmax(180px, 0.8fr) minmax(260px, 1.2fr);
        gap: 12px;
      }

      .details-place {
        grid-column: 1 / -1;
      }

      .details-field {
        display: flex;
        flex-direction: column;
        gap: 6px;
        color: var(--md-sys-color-on-surface-variant);
        font-size: 0.75rem;
        font-weight: 700;
      }

      .details-field input,
      .details-field select {
        min-height: 44px;
        padding: 0 12px;
        border: 1px solid var(--app-border);
        border-radius: 11px;
        background: var(--app-panel-strong);
        color: var(--md-sys-color-on-surface);
        font: inherit;
      }

      .details-actions {
        display: flex;
        justify-content: flex-end;
        gap: 8px;
      }

      .stats-grid {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 10px;
        width: 100%;
      }

      .stat-card {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        min-width: 0;
        padding: 15px 17px;
        border: 1px solid var(--app-border);
        border-radius: 16px;
        background: color-mix(in srgb, var(--app-panel) 96%, white 4%);
      }

      .section-nav{position:sticky;z-index:20;top:0;display:flex;gap:6px;padding:7px;border:1px solid var(--app-border);border-radius:14px;background:color-mix(in srgb,var(--md-sys-color-surface) 92%,transparent);backdrop-filter:blur(16px);box-shadow:var(--app-shadow-soft)}.section-nav button{display:inline-flex;align-items:center;gap:6px;min-height:36px;padding:0 11px;border:0;border-radius:9px;background:transparent;color:var(--md-sys-color-on-surface-variant);font:inherit;font-size:.76rem;font-weight:700}.section-nav button:hover,.section-nav button:focus-visible{background:var(--app-accent-soft);color:var(--app-accent);outline:0}.section-nav custom-icon{--custom-icon-color:currentColor;--custom-icon-size:17px}.section-panel{scroll-margin-top:64px}

      .stat-copy {
        display: flex;
        flex-direction: column;
        gap: 3px;
      }

      .stat-label {
        color: var(--md-sys-color-on-surface-variant);
        font-size: 0.72rem;
        font-weight: 700;
        letter-spacing: 0;
      }

      .stat-value {
        font-size: 1.3rem;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
      }

      .stat-icon {
        display: grid;
        place-items: center;
        width: 38px;
        height: 38px;
        flex: none;
        border-radius: 11px;
        color: var(--app-accent);
        background: var(--app-accent-soft);
        --custom-icon-color: var(--app-accent);
        --custom-icon-size: 21px;
      }

      .job-content-grid {
        display: grid;
        grid-template-columns: minmax(0, 1.35fr) minmax(280px, 0.65fr);
        align-items: start;
        gap: 14px;
        width: 100%;
      }

      .main-column,
      .side-column {
        display: flex;
        flex-direction: column;
        gap: 14px;
        min-width: 0;
      }

      .section-panel {
        gap: 15px;
        padding: 20px;
        border-radius: 18px;
        box-shadow: var(--app-shadow-soft);
      }

      .section-heading {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 12px;
      }

      .section-heading h2 {
        font-size: 1.05rem;
      }

      .section-heading p {
        margin-top: 4px;
        color: var(--md-sys-color-on-surface-variant);
        font-size: 0.78rem;
      }

      .hours-group,
      .note-item {
        padding: 12px 13px;
        border-radius: 13px;
        box-shadow: none;
      }

      .hours-user-toggle {
        min-height: 34px;
        padding: 0 11px;
        border-radius: 10px;
        font-size: 0.76rem;
      }

      .hour-entry {
        padding-top: 8px;
        border-top: 1px solid var(--app-border);
        color: var(--md-sys-color-on-surface-variant);
        font-size: 0.78rem;
      }

      .materials-header {
        align-items: flex-start;
      }

      .materials-header-meta {
        flex-direction: column;
        align-items: flex-start;
        gap: 4px;
      }

      .materials-total-inline {
        font-size: 0.78rem;
      }

      .materials-toggle,
      .materials-add,
      .materials-save {
        min-height: 38px;
        padding: 0 13px;
        border-radius: 11px;
        font-size: 0.8rem;
        font-weight: 700;
      }

      .notes-list {
        gap: 8px;
      }

      .notes-empty {
        padding: 18px 12px;
        border: 1px dashed var(--app-border);
        border-radius: 13px;
        color: var(--md-sys-color-on-surface-variant);
        font-size: 0.82rem;
        text-align: center;
      }

      .note-meta {
        font-size: 0.7rem;
      }

      .note-composer {
        display: flex;
        flex-direction: column;
        gap: 8px;
      }

      .note-composer textarea {
        width: 100%;
        min-height: 86px;
        padding: 11px 12px;
        resize: vertical;
        box-sizing: border-box;
        border: 1px solid var(--app-border);
        border-radius: 12px;
        background: var(--app-panel-strong);
        color: var(--md-sys-color-on-surface);
        font: inherit;
      }

      .note-composer button.primary {
        min-height: 40px;
        padding: 0 14px;
        border-radius: 11px;
        font-size: 0.82rem;
        font-weight: 700;
      }

      @media (max-width: 920px) {
        .job-content-grid {
          grid-template-columns: 1fr;
        }

        .side-column {
          order: 2;
        }
      }

      @media (max-width: 720px) {
        :host {
          padding: 12px;
        }

        .details-panel,
        .section-panel {
          padding: 16px;
          border-radius: var(--app-radius-panel);
        }

        .job-hero {
          align-items: stretch;
          flex-direction: column;
          padding: 18px;
          border-radius: 19px;
        }

        .job-identity {
          align-items: flex-start;
        }

        .job-actions {
          display: grid;
          grid-template-columns: minmax(0, 1fr) auto;
          width: 100%;
        }

        .job-actions .section-action {
          justify-content: center;
        }

        .job-icon {
          width: 44px;
          height: 44px;
        }

        .job-subtitle {
          white-space: normal;
        }

        .ghost-button {
          min-width: 42px;
          padding: 0 10px;
        }

        .details-form {
          grid-template-columns: 1fr;
        }

        .stats-grid {
          grid-template-columns: 1fr;
        }

        .stat-card {
          padding: 12px 14px;
        }

        .section-heading {
          align-items: center;
        }

        .hour-entry-main {
          grid-template-columns: 1fr auto;
          align-items: start;
        }

        .hour-range {
          grid-column: 1 / -1;
        }

        .hour-duration {
          text-align: left;
        }

        .hour-source,
        .hour-edit {
          justify-self: end;
        }

        .admin-hour-form {
          grid-template-columns: 1fr;
        }

        .admin-hour-reason,
        .admin-hour-actions {
          grid-column: 1;
        }

        .materials-row {
          grid-template-columns: 1fr;
          grid-template-areas:
            'product'
            'fields'
            'actions';
        }

        .material-fields {
          grid-template-columns: 1fr 1fr;
        }

        .material-field:last-child {
          grid-column: 1 / -1;
        }

        .materials-pricing {
          grid-template-columns: 1fr 1fr;
        }

        .materials-subtotal {
          grid-column: 1 / -1;
        }

        .materials-header {
          flex-direction: column;
          align-items: stretch;
        }

        .materials-actions {
          display: grid;
          grid-template-columns: 1fr 1fr;
          width: 100%;
        }

        .materials-actions > :only-child {
          grid-column: 1 / -1;
        }

        .materials-actions button {
          width: 100%;
        }

        .small-materials-control {
          align-items: flex-start;
          flex-direction: column;
        }

        .small-materials-options {
          width: 100%;
          display: grid;
          grid-template-columns: repeat(3, 1fr);
        }

        .small-materials-options button {
          padding: 0 8px;
        }

        .small-materials-amount {
          grid-column: 1 / -1;
          width: 100%;
          text-align: left;
        }

        .material-row-actions {
          grid-area: actions;
          display: grid;
          grid-template-columns: 44px 1fr;
        }

        .material-row-actions button {
          width: 100%;
        }

        .material-picker-backdrop {
          display: flex;
          align-items: flex-end;
        }

        .material-picker {
          position: relative;
          width: 100%;
          height: min(88dvh, 820px);
          border-left: none;
          border-top: 1px solid var(--app-border);
          border-radius: var(--app-radius-dialog) var(--app-radius-dialog) 0 0;
          box-shadow: 0 -18px 48px rgb(0 0 0 / 28%);
        }

        .material-picker-header {
          padding: 16px 14px 10px;
        }

        .material-picker-tools {
          padding: 0 14px 12px;
        }

        .material-picker-body {
          padding: 14px 14px 24px;
        }

        .material-picker-footer {
          padding: 10px 14px max(10px, env(safe-area-inset-bottom));
        }

        .picker-product {
          grid-template-columns: 46px minmax(0, 1fr) 52px;
        }

        .picker-product-image,
        .picker-product-placeholder {
          width: 46px;
          height: 46px;
        }

        .picker-add {
          grid-column: 2 / -1;
        }

        button.primary {
          width: 100%;
        }
      }

      @media print {
        :host {
          display: block;
          width: auto;
          max-width: none;
          height: auto;
          padding: 0;
          color: #1d1d1d;
          background: #fff;
          font-family: Arial, sans-serif;
          -webkit-print-color-adjust: exact;
          print-color-adjust: exact;
        }

        :host > :not(.materials-print-document) {
          display: none !important;
        }

        .materials-print-document {
          display: block;
        }

        .materials-print-header {
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
          gap: 32px;
          padding-bottom: 18px;
          border-bottom: 3px solid #a85427;
        }

        .materials-print-kicker {
          display: block;
          margin-bottom: 5px;
          color: #a85427;
          font-size: 9px;
          font-weight: 700;
          letter-spacing: 0.14em;
          text-transform: uppercase;
        }

        .materials-print-header h1,
        .materials-print-header p {
          margin: 0;
        }

        .materials-print-header h1 {
          font-size: 24px;
          line-height: 1.15;
        }

        .materials-print-header p {
          margin-top: 5px;
          color: #606060;
          font-size: 11px;
        }

        .materials-print-date {
          color: #555;
          font-size: 10px;
          text-align: right;
          white-space: nowrap;
        }

        .materials-print-table {
          width: 100%;
          margin-top: 24px;
          border-collapse: collapse;
          font-size: 10px;
        }

        .materials-print-table th {
          padding: 8px 7px;
          border-bottom: 1px solid #777;
          color: #555;
          font-size: 8px;
          letter-spacing: 0.08em;
          text-align: left;
          text-transform: uppercase;
        }

        .materials-print-table td {
          padding: 10px 7px;
          border-bottom: 1px solid #ddd;
          vertical-align: top;
        }

        .materials-print-table tr {
          break-inside: avoid;
        }

        .materials-print-table .number,
        .materials-print-table th.number {
          text-align: right;
        }

        .materials-print-check {
          width: 12px;
          height: 12px;
          border: 1px solid #777;
          border-radius: 2px;
        }

        .materials-print-description strong,
        .materials-print-description span {
          display: block;
        }

        .materials-print-description span {
          margin-top: 3px;
          color: #666;
          font-size: 9px;
        }

        .materials-print-total {
          display: flex;
          justify-content: flex-end;
          gap: 22px;
          margin-top: 18px;
          padding-top: 10px;
          border-top: 2px solid #a85427;
          font-size: 13px;
        }

        .materials-print-summary {
          width: 260px;
          margin: 18px 0 0 auto;
          border-top: 1px solid #777;
        }

        .materials-print-summary-row {
          display: flex;
          justify-content: space-between;
          gap: 20px;
          padding: 5px 2px;
          font-size: 10px;
        }

        .materials-print-summary-row.total {
          margin-top: 5px;
          padding-top: 10px;
          border-top: 2px solid #a85427;
          font-size: 13px;
        }

        .materials-print-footer {
          margin-top: 36px;
          padding-top: 9px;
          border-top: 1px solid #ddd;
          color: #777;
          font-size: 8px;
          text-align: center;
        }
      }
      @media screen {
        .job-hero { padding:6px 0 12px; border:0; border-bottom:1px solid var(--app-border); border-radius:0; background:none; box-shadow:none; }
        .job-hero::before { display:none; }
        .job-icon, .stat-icon { color:var(--app-accent-label); }
        .job-icon { width:40px; height:40px; border-radius:8px; --custom-icon-size:21px; }
        .job-title { font-size:clamp(1.35rem,3vw,1.8rem); letter-spacing:-.02em; }
        .job-kicker { color:var(--app-accent-label); }
        .stats-grid { gap:0; padding:4px; box-sizing:border-box; border:1px solid var(--app-border); border-radius:var(--app-radius-panel); background:var(--app-panel); }
        .stat-card { padding:8px 12px; border:0; border-radius:0; background:none; }
        .stat-card + .stat-card { border-left:1px solid var(--app-border); }
        .stat-value { font-size:1.15rem; }
        .stats-grid .stat-icon { display:none; }
        .job-content-grid { grid-template-columns:minmax(0,1fr); }
        .main-column, .side-column { display:contents; }
        .section-panel[hidden] { display:none; }
        .section-panel { box-shadow:none; min-width:0; }
        .section-nav { position:static; display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); background:none; backdrop-filter:none; box-shadow:none; padding:0; gap:4px; border:0; border-bottom:1px solid var(--app-border); border-radius:0; }
        .section-nav button { min-width:0; min-height:44px; justify-content:center; padding:0 6px; border-radius:0; border-bottom:2px solid transparent; }
        .section-nav button[aria-selected=true] { color:var(--app-accent-label); border-bottom-color:currentColor; background:none; }
        .section-nav button:focus-visible { outline:2px solid var(--app-accent-label); outline-offset:-2px; }
        .tab-count { padding:1px 6px; border-radius:9px; background:var(--app-panel-strong); font-variant-numeric:tabular-nums; }
        .material-save-bar { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:10px; padding:10px 12px; border:1px solid var(--app-border); border-radius:12px; background:var(--md-sys-color-surface); }
        .material-save-bar.dirty { position:sticky; bottom:var(--app-content-dock, 12px); z-index:2; }
        .material-save-bar span { color:var(--md-sys-color-on-surface-variant); font-size:.8rem; }
        .material-save-bar .materials-save { margin:0; width:auto; min-height:42px; }
        .material-save-bar .materials-save:disabled { opacity:.58; cursor:default; }
      }
      @media screen and (max-width: 580px) {
        .job-hero { padding:4px 0 12px; gap:12px; }
        .stats-grid { grid-template-columns:repeat(3,minmax(0,1fr)); }
        .stat-card { padding:7px; }
        .stat-label { font-size:.66rem; overflow-wrap:anywhere; }
        .stat-value { font-size:1rem; }
        .section-nav custom-icon, .stats-grid .stat-icon { display:none; }
        .material-save-bar .materials-save { flex:1 0 100%; }
      }
      @media screen and (min-width:581px) and (max-width:720px) {
        .stats-grid { grid-template-columns:repeat(3,minmax(0,1fr)); }
      }
      .section-nav.with-billing { grid-template-columns:repeat(4,minmax(0,1fr)); }
      .open-items .stat-card { min-width:0; color:inherit; font:inherit; text-align:left; cursor:pointer; }
      .open-items .stat-card:hover { background:var(--app-panel-strong); }
      .open-items .stat-card:focus-visible { outline:2px solid var(--app-accent); outline-offset:-2px; }
      .open-items .stat-value { display:block; overflow-wrap:anywhere; }
      .billing-review p { color:var(--md-sys-color-on-surface-variant); }
      .billing-metrics { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); margin:0; gap:8px; }
      @media(min-width:700px) { .billing-metrics { grid-template-columns:repeat(4,minmax(0,1fr)); } }
      .billing-metrics div,.billing-warning { border:1px solid var(--app-border); border-radius:12px; padding:10px; }
      .billing-metrics dt { font-size:.75rem; overflow-wrap:anywhere; }
      .billing-metrics dd { margin:5px 0 0; font-weight:650; }
      .billing-warning { background:var(--app-accent-soft); }
      .billing-warning h3 { margin:0; }
      .billing-warning a { color:var(--app-accent-label); text-underline-offset:3px; }
    `
  ]

  async onChange(propertyKey: string): Promise<void> {
    if (propertyKey === 'job') {
      const params = new URLSearchParams(globalThis.location.href.split('?')[1] || '')
      const selected = params.get('selected')
      if (!selected) {
        this.hours = {}
        this.users = {}
        this.openUsers = {}
        return
      }
      if (this.selectedJobId !== selected) {
        this.receivedNotes = []
        this.newNoteText = ''
        this.noteAttempt = undefined
        const tab = params.get('tab')
        this.activeSection = tab === 'materials' || tab === 'notes' || (tab === 'billing' && this.user?.roles?.includes('admin')) ? tab : 'hours'
        this.openMaterials = this.activeSection === 'materials'
      }
      this.selectedJobId = selected
      this.billingReview = undefined
      if (this.job) void this.loadBillingReview()
      this.materials = this.normalizeMaterials(this.job?.materials)
      this.materialDiscountPercent = this.clampMaterialDiscount(this.job?.materialDiscountPercent)
      this.materialBaseline=this.materialState
      this.editingDetails = false
      this.detailName = this.job?.name || ''
      this.detailDescription = this.job?.description || ''
      this.detailPlace = this.job?.place
      this.detailPlaceValue = this.job?.place?.displayName || this.job?.place?.formattedAddress || ''
      this.detailCustomerId = this.job?.customerId || ''
      this.detailBaseline=JSON.stringify([this.detailName.trim(),this.detailDescription.trim(),this.detailPlace?.id||'',this.detailCustomerId])
      await this.loadMaterialSuggestions()

      try {
        this.hours = await api.getJobHours(selected)

        const nextUsers: Record<string, User> = {}
        const userIds = Object.keys(this.hours)

        for (const userId of userIds) {
          try {
            nextUsers[userId] = await api.getUser(userId)
          } catch (error) {
            console.error(`Failed to load user ${userId}:`, error)
          }
        }

        this.users = nextUsers
        this.openUsers = {}
      } catch (error) {
        console.error('Failed to load hours:', error)
        this.hours = {}
        this.users = {}
        this.openUsers = {}
      }
    }
    queueMicrotask(()=>{if(this.isConnected)setUnsavedChanges('job',this.jobDirty)})
  }

  async loadBillingReview() {
    this.billingRequest?.abort()
    if (!this.selectedJobId || !this.user?.roles?.includes('admin')) return
    const request = this.billingRequest = new AbortController()
    this.billingError = ''
    try {
      const review = await api.getJobBillingReview(this.selectedJobId, request.signal)
      if (!request.signal.aborted) this.billingReview = review
    } catch (error) {
      if (!request.signal.aborted) this.billingError = error instanceof Error ? error.message : 'Facturatie kon niet geladen worden.'
    }
  }

  selectJobSection(section: JobView['activeSection'], focus = false) {
    this.activeSection = section
    if (section === 'materials') this.openMaterials = true
    if (section === 'billing') void this.loadBillingReview()
    if (focus) requestAnimationFrame(() => this.shadowRoot?.getElementById('tab-' + section)?.focus())
  }

  renderBillingReview() {
    const billing = this.billingReview
    const money = new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR' })
    return html`<section class="section-panel billing-review" id="job-billing" role="tabpanel"
      aria-labelledby="tab-billing" ?hidden=${this.activeSection !== 'billing'}>
      <div class="section-heading"><div><h2>Facturatiecheck</h2><p>Uren op concept zijn gereserveerd, maar nog niet definitief gefactureerd. Deze controle wijzigt niets.</p></div>
        <button type="button" class="ghost-button" @click=${() => void this.loadBillingReview()}>Vernieuwen</button></div>
      ${this.billingError ? html`<p role="alert">${this.billingError}</p>` : ''}
      ${billing ? html`
        <dl class="billing-metrics">
          <div><dt>Geregistreerd</dt><dd>${msToTime(billing.hours.registeredMs)}</dd></div>
          <div><dt>Op concept</dt><dd>${msToTime(billing.hours.draftMs ?? 0)}</dd></div>
          <div><dt>Definitief / eerder geboekt</dt><dd>${msToTime(billing.hours.invoicedMs)}</dd></div>
          <div><dt>Nog te factureren</dt><dd>${msToTime(billing.hours.remainingMs)}</dd></div>
        </dl>
        ${billing.hours.openCount ? html`<p>${billing.hours.openCount} open registratie(s) tellen pas mee na checkout.</p>` : ''}
        <p><strong>Materiaal nog te factureren:</strong> ${billing.materials.remainingCount} regels · ${money.format(billing.materials.remainingNet)} excl. btw</p>
        ${billing.warnings.length ? html`<div class="billing-warning">
          <h3>Geboekte uren zonder werkbedrag</h3>
          <p>Controleer of deze uren bewust niet zijn aangerekend. Er is niets aangepast.</p>
          <ul>${billing.warnings.map((row) => html`<li><a href=${`#!/invoice?selected=${encodeURIComponent(row.invoiceId)}`}>${row.name}</a> · ${msToTime(row.durationMs)}</li>`)}</ul>
        </div>` : html`<p>Geen facturen met geboekte uren zonder werkbedrag gevonden.</p>`}
      ` : !this.billingError ? html`<p role="status">Facturatie laden…</p>` : ''}
    </section>`
  }

  normalizeMaterials(value: MaterialLine[] | undefined): MaterialDraft[] {
    if (!Array.isArray(value)) return [{ name: '', quantity: 1, unit: '', unitPrice: undefined }]

    const normalized = value
      .map((material) => ({
        name: material.name || '',
        quantity: Number(material.quantity) > 0 ? Number(material.quantity) : 1,
        ...(material.kind !== 'small-materials' ? placementFields(Number(material.quantity), placedMaterialQuantity(material)) : {}),
        unit: material.unit || '',
        unitPrice: material.unitPrice !== undefined ? Number(material.unitPrice) : undefined,
        kind: material.kind,
        smallMaterialAmount:
          (material.smallMaterialAmount ??
            Number((material as MaterialLine & { percentage?: number }).percentage)) ||
          undefined,
        articleNumber: material.articleNumber,
        productNumber: material.productNumber,
        packagingQuantity: material.packagingQuantity,
        description: material.description,
        image: material.image,
        technicalData: material.technicalData
      }))
      .filter((material) => material.name.trim().length > 0)

    return normalized.length > 0 ? normalized : [{ name: '', quantity: 1, unit: '', unitPrice: undefined }]
  }

  resetMaterials() {
    this.materials = [{ name: '', quantity: 1, unit: '', unitPrice: undefined }]
  }

  addMaterialRow = () => {
    const hasEmptyRow = this.materials.some(
      (material) => material.kind !== 'small-materials' && !material.name.trim()
    )
    if (hasEmptyRow) {
      this.openMaterials = true
      return
    }
    this.materials = [...this.materials, { name: '', quantity: 1, unit: '', unitPrice: undefined }]
  }

  async openMaterialPickerPanel() {
    this.materialPickerOpen = true
    this.materialPickerMessage = ''
    this.cartImportUnmatched = []
    await this.loadMaterialPickerProducts()
  }

  closeMaterialPickerPanel() {
    this.materialPickerLoadToken++
    this.materialPickerOpen = false
    if (this.materialPickerSearchTimer) clearTimeout(this.materialPickerSearchTimer)
  }

  handleMaterialPickerSearch(event: Event) {
    this.materialPickerQuery = (event.target as HTMLInputElement).value
    this.materialPickerLoadToken++
    this.materialPickerLoading = true
    if (this.materialPickerSearchTimer) clearTimeout(this.materialPickerSearchTimer)
    this.materialPickerSearchTimer = setTimeout(() => void this.loadMaterialPickerProducts(), 220)
  }

  async loadMaterialPickerProducts() {
    const token = ++this.materialPickerLoadToken
    const query = this.materialPickerQuery.trim()
    this.materialPickerLoading = true
    this.materialPickerMessage = ''
    try {
      let response = await api.getShopProducts(query || undefined, {
        limit: 24,
        offset: 0,
        popular: !query
      })
      if (token !== this.materialPickerLoadToken) return
      if (!query && response.products.length === 0) {
        response = await api.getShopProducts(undefined, { limit: 24, offset: 0 })
      }
      if (token !== this.materialPickerLoadToken) return
      this.materialPickerProducts = response.products || []
    } catch (error) {
      if (token !== this.materialPickerLoadToken) return
      console.error('Failed to load shop materials:', error)
      this.materialPickerProducts = []
      this.materialPickerMessage = 'De shopmaterialen konden niet geladen worden.'
    } finally {
      if (token === this.materialPickerLoadToken) this.materialPickerLoading = false
    }
  }

  getMaterialPickerQuantity(productId: string): number {
    return this.materialPickerQuantities.get(productId) || 1
  }

  setMaterialPickerQuantity(productId: string, value: number) {
    const quantities = new Map(this.materialPickerQuantities)
    quantities.set(productId, Number.isFinite(value) && value > 0 ? value : 1)
    this.materialPickerQuantities = quantities
  }

  mergeMaterials(incoming: MaterialLine[]) {
    const surcharge = this.materials.find((material) => material.kind === 'small-materials')
    const current = this.materials.filter((material) => material.kind !== 'small-materials' && material.name.trim())
    const drafts: MaterialDraft[] = incoming.map((material) => ({ ...material, placed: undefined, placedQuantity: undefined, unit: material.unit || '' }))
    const merged = mergeMaterialRows(current, drafts)
    if (surcharge) merged.push(surcharge)
    this.materials = merged.length ? merged : [{ name: '', quantity: 1, unit: '', unitPrice: undefined }]
  }

  addShopProduct(product: ShopProduct) {
    const material: MaterialLine = {
      name: product.name,
      quantity: this.getMaterialPickerQuantity(product.id),
      unit: product.unit,
      unitPrice: product.price,
      articleNumber: product.articleNumber,
      productNumber: product.productNumber,
      packagingQuantity: product.packagingQuantity,
      description: product.description,
      image: product.image,
      technicalData: product.technicalData
    }
    this.mergeMaterials([material])
    void api.addToHistory(material)
    this.materialPickerMessage = `${material.quantity} × ${material.name} toegevoegd. Sla de materiaallijst nog op.`
    this.setMaterialPickerQuantity(product.id, 1)
  }

  addManualMaterialFromPicker() {
    this.addMaterialRow()
    this.openMaterials = true
    this.closeMaterialPickerPanel()
  }

  async handleCartImportFile(event: Event) {
    const file = (event.target as HTMLInputElement).files?.[0]
    if (!file) return
    if (file.size > 1_000_000) {
      this.materialPickerMessage = 'Het importbestand mag maximaal 1 MB groot zijn.'
      return
    }
    this.cartImportText = await file.text()
  }

  async importSupplierCart() {
    if (this.cartImporting) return
    const text = this.cartImportText.trim()
    if (!text) {
      this.materialPickerMessage = 'Plak winkelwagenregels of kies eerst een CSV/TXT-bestand.'
      return
    }
    this.cartImporting = true
    const source = this.cartImportSource
    this.cartImportUnmatched = []
    try {
      const result = await api.importShopCart(source, text)
      if (!this.isConnected) return
      this.mergeMaterials(result.materials)
      result.materials.forEach((material) => void api.addToHistory(material).catch(() => undefined))
      this.cartImportUnmatched = result.unmatched || []
      this.materialPickerMessage = `${result.materials.length} materiaalregels uit ${source === 'desco' ? 'Desco' : 'Alelek'} toegevoegd. Sla de materiaallijst nog op.`
    } catch (error) {
      console.error('Failed to import supplier cart:', error)
      this.materialPickerMessage = 'De winkelwagen kon niet geïmporteerd worden.'
    } finally {
      this.cartImporting = false
    }
  }

  removeMaterialRow = (index: number) => {
    this.materials = this.materials.filter((_, currentIndex) => currentIndex !== index)
    if (this.materials.length === 0) this.resetMaterials()
  }

  setPlacedQuantity(index: number, quantity: number) {
    this.materials = this.materials.map((row, i) => i === index ? { ...row, ...placementFields(row.quantity, quantity) } : row)
  }

  updateMaterialField<K extends keyof MaterialDraft>(index: number, key: K, value: MaterialDraft[K]) {
    this.materials = this.materials.map((material, currentIndex) => {
      if (currentIndex !== index || material[key] === value) return material
      const physicalChange = key === 'name' || key === 'quantity' || key === 'unit'
      return { ...material, ...(physicalChange ? { placed: undefined, placedQuantity: undefined } : {}), [key]: value }
    })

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

  private downloadWarehouseList() {
    if (!this.selectedJobId) return
    const lines = this.sanitizedMaterials
      .filter(material => material.kind !== 'small-materials')
      .map(material => ({
        name: material.name,
        codes: [...new Set([material.articleNumber, material.productNumber].flatMap(code => code?.trim() ? [code.trim()] : []))],
        quantity: material.quantity,
        unit: material.unit ?? ''
      }))
    if (!lines.length || lines.length > 200) return showToast('Een magazijnwerflijst bevat 1 tot 200 materiaalregels.')
    const list = { version: 1, job: this.selectedJobId, name: this.job?.name || this.selectedJobId, lines }
    const url = URL.createObjectURL(new Blob([JSON.stringify(list)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'keepit-werflijst.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  get sanitizedMaterials(): MaterialLine[] {
    const normalized: MaterialLine[] = []

    for (const material of this.materials) {
      if (material.kind === 'small-materials') continue
      const name = material.name.trim()
      if (!name) continue

      const quantity = Number(material.quantity)
      const unitPrice = material.unitPrice === undefined ? undefined : Number(material.unitPrice)

      normalized.push({
        name,
        ...placementFields(quantity, placedMaterialQuantity(material)),
        quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : 1,
        unit: material.unit.trim() || undefined,
        unitPrice: unitPrice !== undefined && Number.isFinite(unitPrice) && unitPrice >= 0 ? unitPrice : undefined,
        articleNumber: material.articleNumber,
        productNumber: material.productNumber,
        packagingQuantity: material.packagingQuantity,
        description: material.description,
        image: material.image,
        technicalData: material.technicalData
      })
    }

    const amount = this.smallMaterialsAmount
    if (amount > 0) {
      normalized.push({
        name: `Klein materiaal (+ €${amount.toFixed(2)})`,
        quantity: 1,
        unit: 'toeslag',
        unitPrice: amount,
        kind: 'small-materials',
        smallMaterialAmount: amount,
        description: 'Vaste toeslag voor klein materiaal'
      })
    }

    return normalized
  }

  get smallMaterialsAmount(): number {
    const material = this.materials.find((item) => item.kind === 'small-materials')
    const amount = Number(material?.smallMaterialAmount ?? material?.unitPrice)
    return [15, 20, 25].includes(amount) ? amount : 0
  }

  setSmallMaterialsAmount(amount: number) {
    const regularMaterials = this.materials.filter((material) => material.kind !== 'small-materials')
    const firstEmptyIndex = regularMaterials.findIndex((material) => !material.name.trim())
    const deduplicatedMaterials = regularMaterials.filter(
      (material, index) => material.name.trim() || index === firstEmptyIndex
    )
    this.materials = [
      ...deduplicatedMaterials,
      {
        name: `Klein materiaal (+ €${amount.toFixed(2)})`,
        quantity: 1,
        unit: 'toeslag',
        unitPrice: amount,
        kind: 'small-materials',
        smallMaterialAmount: amount
      }
    ]
    this.openMaterials = true
  }

  removeSmallMaterials() {
    this.materials = this.materials.filter((material) => material.kind !== 'small-materials')
    if (this.materials.length === 0) this.resetMaterials()
  }

  get materialsTotal(): number {
    return this.sanitizedMaterials.reduce((sum, material) => {
      const unitPrice = material.unitPrice || 0
      return sum + unitPrice * material.quantity
    }, 0)
  }

  clampMaterialDiscount(value: unknown): number {
    const discount = Number(value)
    if (!Number.isFinite(discount)) return 0
    return Math.min(100, Math.max(0, discount))
  }

  get normalizedMaterialDiscountPercent(): number {
    return Math.round(this.clampMaterialDiscount(this.materialDiscountPercent) * 10_000) / 10_000
  }

  get discountedMaterialsTotal(): number {
    return this.materialsTotal * (1 - this.normalizedMaterialDiscountPercent / 100)
  }

  updateMaterialDiscountPercent(value: number) {
    this.materialDiscountPercent = this.clampMaterialDiscount(value)
  }

  updateDiscountedMaterialsTotal(value: number) {
    if (this.materialsTotal <= 0) {
      this.materialDiscountPercent = 0
      return
    }
    const discountedTotal = Math.min(this.materialsTotal, Math.max(0, Number.isFinite(value) ? value : 0))
    this.materialDiscountPercent = ((this.materialsTotal - discountedTotal) / this.materialsTotal) * 100
  }

  get materialsSummary(): string {
    const count = this.sanitizedMaterials.length
    const total = this.normalizedMaterialDiscountPercent > 0
      ? `${currencyFormatter.format(this.materialsTotal)} → ${currencyFormatter.format(this.discountedMaterialsTotal)}`
      : currencyFormatter.format(this.materialsTotal)
    return `${count} ${count === 1 ? 'regel' : 'regels'} · ${total}`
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

  async loadMaterialSuggestions() {
    try {
      const suggestions = await api.getInvoiceMaterials()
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
      this.requestRender()
    } catch (error) {
      console.error('Failed to refresh favorites:', error)
    }
  }

  toggleMaterials() {
    this.openMaterials = !this.openMaterials
  }

  async saveMaterials(closePicker = false) {
    if (!this.selectedJobId) return showToast('De job kon niet bepaald worden.')

    try {
      const updated = await api.updateJob(this.selectedJobId, {
        materials: this.sanitizedMaterials,
        materialDiscountPercent: this.normalizedMaterialDiscountPercent,
        expectedMaterialsUpdatedAt: this.job?.updatedAt ?? ''
      })
      this.job = updated
      this.materialBaseline=this.materialState
      setUnsavedChanges('job',false)
      if (closePicker) this.closeMaterialPickerPanel()
      this.requestRender()
      showToast('Materialen opgeslagen.')
    } catch (error) {
      console.error('Failed to save materials:', error)
      showToast(error instanceof Error && !(error instanceof TypeError)
        ? error.message
        : 'De materialen konden niet opgeslagen worden.')
    }
  }

  startEditingDetails() {
    this.detailName = this.job?.name || ''
    this.detailDescription = this.job?.description || ''
    this.detailPlace = this.job?.place
    this.detailPlaceValue = this.job?.place?.displayName || this.job?.place?.formattedAddress || ''
    this.detailCustomerId = this.job?.customerId || ''
    this.editingDetails = true
  }

  cancelEditingDetails() {
    this.editingDetails = false
    this.detailName = this.job?.name || ''
    this.detailDescription = this.job?.description || ''
    this.detailPlace = this.job?.place
    this.detailPlaceValue = this.job?.place?.displayName || this.job?.place?.formattedAddress || ''
    this.detailCustomerId = this.job?.customerId || ''
  }

  async saveJobDetails() {
    const name = this.detailName.trim()
    if (!this.selectedJobId || !name || !this.detailPlace?.id) {
      showToast('Vul een jobnaam in en kies een geldig werfadres.')
      return
    }
    this.savingDetails = true
    try {
      this.job = await api.updateJob(this.selectedJobId, {
        name,
        description: this.detailDescription.trim(),
        place: this.detailPlace,
        customerId: this.detailCustomerId || null
      })
      this.editingDetails = false
      this.detailBaseline=JSON.stringify([this.detailName.trim(),this.detailDescription.trim(),this.detailPlace.id,this.detailCustomerId])
      setUnsavedChanges('job',this.jobDirty)
      this.requestRender()
      showToast('Jobgegevens opgeslagen.')
    } catch (error) {
      console.error('Failed to save job details:', error)
      showToast('De jobgegevens konden niet opgeslagen worden.')
    } finally {
      this.savingDetails = false
    }
  }

  toggleUserHours(userId: string) {
    this.openUsers = {
      ...this.openUsers,
      [userId]: !this.openUsers[userId]
    }
  }

  getFutureTimeWarning(prestation: Prestation): string {
    if (!this.user?.roles?.includes('admin')) return ''

    const checkin = Number(prestation.checkin)
    const checkout = Number(prestation.checkout)
    const serverCheckin = Number(prestation.serverCheckin)
    const serverCheckout = Number(prestation.serverCheckout)
    const futureCheckin =
      Number.isFinite(checkin) && Number.isFinite(serverCheckin) && checkin > serverCheckin
    const futureCheckout =
      Number.isFinite(checkout) && Number.isFinite(serverCheckout) && checkout > serverCheckout

    if (futureCheckin && futureCheckout) {
      return 'De ingegeven check-in en checkout lagen na het moment van indienen.'
    }
    if (futureCheckin) return 'De ingegeven check-in lag na het moment van indienen.'
    if (futureCheckout) return 'De ingegeven checkout lag na het moment van indienen.'
    return ''
  }

  getLongDurationWarning(prestation: Prestation): string {
    if (!this.user?.roles?.includes('admin')) return ''
    const duration = getPrestationDuration(prestation)
    if (!Number.isFinite(duration) || duration <= STANDARD_WORKDAY_LIMIT_MS) return ''
    return 'Ongebruikelijk lange registratie: meer dan 12 uur. Controleer de tijden.'
  }

  toLocalDateTime(value?: number) {
    if (!value || !Number.isFinite(value)) return ''
    const date = new Date(value - new Date(value).getTimezoneOffset() * 60_000)
    return date.toISOString().slice(0, 16)
  }

  openAddHours() {
    const employees = Object.entries(this.users || {}).filter(([, employee]) => employee.invited !== true)
    if (!employees.length) return showToast('Er zijn nog geen geregistreerde medewerkers beschikbaar.')
    const end = new Date()
    end.setSeconds(0, 0)
    const start = new Date(end.getTime() - 8 * 60 * 60 * 1000)
    this.addHoursEmployee = employees[0][0]
    this.addHoursStart = this.toLocalDateTime(start.getTime())
    this.addHoursEnd = this.toLocalDateTime(end.getTime())
    this.addHoursReason = ''
    this.addingHours = true
  }

  closeAddHours() {
    if (this.savingAddedHours) return
    this.addingHours = false
    this.addHoursReason = ''
  }

  async saveAddedHours() {
    if (this.savingAddedHours) return
    const checkin = new Date(this.addHoursStart).getTime()
    const checkout = new Date(this.addHoursEnd).getTime()
    const reason = this.addHoursReason.trim()
    if (!this.selectedJobId || !this.addHoursEmployee || !Number.isFinite(checkin) || !Number.isFinite(checkout) || checkout <= checkin) {
      return showToast('Controleer de medewerker en begin- en eindtijd.')
    }
    if (reason.length < 3) return showToast('Geef kort aan waarom je deze uren toevoegt.')

    this.savingAddedHours = true
    try {
      const created = await api.addHoursForEmployee(this.selectedJobId, this.addHoursEmployee, { checkin, checkout, reason })
      this.hours = {
        ...this.hours,
        [this.addHoursEmployee]: [...(this.hours[this.addHoursEmployee] || []), created]
          .sort((left, right) => Number(left.checkin) - Number(right.checkin))
      }
      this.openUsers = { ...this.openUsers, [this.addHoursEmployee]: true }
      this.addingHours = false
      this.addHoursReason = ''
      void this.loadBillingReview()
      showToast('Uren toegevoegd voor de medewerker.')
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'De uren konden niet toegevoegd worden.')
    } finally {
      this.savingAddedHours = false
    }
  }

  startHourCorrection(userId: string, prestation: Prestation) {
    if (!prestation.id || this.correctingHours) return
    this.correctionId = prestation.id
    this.correctionUserId = userId
    this.correctionStart = this.toLocalDateTime(Number(prestation.checkin))
    this.correctionEnd = this.toLocalDateTime(Number(prestation.checkout))
    this.correctionReason = ''
  }

  cancelHourCorrection() {
    this.correctionId = ''
    this.correctionUserId = ''
    this.correctionReason = ''
  }

  async saveHourCorrection() {
    if (this.correctingHours) return
    const jobId = this.selectedJobId
    const userId = this.correctionUserId
    const id = this.correctionId
    const checkin = new Date(this.correctionStart).getTime()
    const checkout = this.correctionEnd ? new Date(this.correctionEnd).getTime() : undefined
    if (!this.selectedJobId || !this.correctionId || !this.correctionUserId || !Number.isFinite(checkin) || (checkout !== undefined && (!Number.isFinite(checkout) || checkout < checkin))) return showToast('Controleer de begin- en eindtijd.')
    if (this.correctionReason.trim().length < 3) return showToast('Geef kort aan waarom je de uren corrigeert.')
    this.correctingHours = true
    try {
      const updated = await api.correctHours(jobId, userId, id, { checkin, checkout, reason: this.correctionReason.trim() })
      if (!this.isConnected || this.selectedJobId !== jobId) return
      this.hours = { ...this.hours, [userId]: (this.hours[userId] || []).map((item) => item.id === id ? updated : item)
        .sort((left, right) => Number(left.checkin) - Number(right.checkin)) }
      void this.loadBillingReview()
      this.cancelHourCorrection()
      showToast('Uren gecorrigeerd en vastgelegd in het auditlog.')
    } catch (error) {
      console.error(error)
      showToast(error instanceof Error ? error.message : 'De urencorrectie kon niet opgeslagen worden.')
    } finally { this.correctingHours = false }
  }

  @property({ type: Object, consumes: true }) accessor job: Job | undefined = undefined

  @property({ type: String }) accessor newNoteText = ''

  @property({ type: Boolean }) accessor savingNote = false
  @property({ type: Array }) accessor receivedNotes: JobNote[] = []
  private noteAttempt?: { jobId: string; text: string; id: string }

  get currentNotes() {
    const notes = new Map((this.job?.notes || []).map((note) => [note.id, note]))
    for (const note of this.receivedNotes) notes.set(note.id, note)
    return [...notes.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  }

  async _addNote() {
    if (!this.job || this.savingNote) return
    const text = this.newNoteText.trim()
    if (!text) return showToast('Vul eerst een notitie in.')
    if (text.length > 4000) return showToast('Een notitie mag maximaal 4000 tekens bevatten.')
    const jobId = this.selectedJobId
    if (!jobId) return showToast('De job kon niet bepaald worden.')

    if (this.noteAttempt?.jobId !== jobId || this.noteAttempt.text !== text) {
      this.noteAttempt = { jobId, text, id: crypto.randomUUID() }
    }
    this.savingNote = true
    try {
      const { notes } = await api.addJobNote(jobId, this.noteAttempt.id, text)
      if (!this.isConnected || this.selectedJobId !== jobId) return
      this.receivedNotes = notes
      if (this.newNoteText.trim() === text) this.newNoteText = ''
      this.noteAttempt = undefined
      showToast('Notitie toegevoegd.')
    } catch (error) {
      if (this.isConnected) showToast(error instanceof Error ? error.message : 'De notitie kon niet bewaard worden.')
    } finally {
      this.savingNote = false
    }
  }

  renderMaterialPicker() {
    const isSearching = Boolean(this.materialPickerQuery.trim())
    return html`
      <div
        class="material-picker-backdrop"
        @click=${(event: Event) => {
          if (event.target === event.currentTarget) this.closeMaterialPickerPanel()
        }}>
        <aside
          class="material-picker"
          role="dialog"
          aria-modal="true"
          aria-label="Materiaal uit de shop toevoegen">
          <div class="material-picker-header">
            <div>
              <h3>Materiaal toevoegen</h3>
              <p>Kies vaak gebruikt materiaal of zoek in de volledige Desco- en Alelek-catalogus.</p>
            </div>
            <button
              type="button"
              class="material-picker-close"
              aria-label="Sluiten"
              @click=${() => this.closeMaterialPickerPanel()}>
              ✕
            </button>
          </div>

          <div class="material-picker-tools">
            <input
              class="material-picker-search"
              type="search"
              autocomplete="off"
              placeholder="Zoek naam, artikel- of productnummer..."
              .value=${this.materialPickerQuery}
              @input=${(event: Event) => this.handleMaterialPickerSearch(event)} />
            <div class="material-picker-actions">
              <button
                type="button"
                class="picker-secondary"
                @click=${() => this.addManualMaterialFromPicker()}>
                Handmatig invoeren
              </button>
            </div>
            ${this.materialPickerMessage
              ? html`<div
                  class="material-picker-message"
                  role="status">
                  ${this.materialPickerMessage}
                </div>`
              : null}
          </div>

          <div class="material-picker-body">
            <section class="material-picker-section">
              <h4>${isSearching ? 'Zoekresultaten' : 'Meest gebruikt'}</h4>
              ${this.materialPickerLoading
                ? html`<p class="material-picker-empty">Materialen laden...</p>`
                : this.materialPickerProducts.length
                  ? html`<div class="picker-product-list">
                      ${this.materialPickerProducts.map(
                        (product) => html`
                          <article class="picker-product">
                            ${product.image
                              ? html`<img
                                  class="picker-product-image"
                                  src=${product.image}
                                  alt=""
                                  loading="lazy" />`
                              : html`<div class="picker-product-placeholder">${product.source === 'desco' ? 'D' : 'A'}</div>`}
                            <div class="picker-product-info">
                              <div class="picker-product-name">${product.name}</div>
                              <div class="picker-product-meta">
                                ${product.source === 'desco' ? 'Desco' : 'Alelek'}
                                ${product.articleNumber ? ` · ${product.articleNumber}` : ''} · €${product.price.toFixed(2)}
                              </div>
                            </div>
                            <input
                              class="picker-quantity"
                              type="number"
                              min="0.01"
                              step="0.01"
                              aria-label=${`Aantal ${product.name}`}
                              .value=${String(this.getMaterialPickerQuantity(product.id))}
                              @input=${(event: Event) =>
                                this.setMaterialPickerQuantity(
                                  product.id,
                                  Number((event.target as HTMLInputElement).value || 1)
                                )} />
                            <button
                              type="button"
                              class="picker-add"
                              @click=${() => this.addShopProduct(product)}>
                              Toevoegen
                            </button>
                          </article>
                        `
                      )}
                    </div>`
                  : html`<p class="material-picker-empty">
                      ${isSearching ? 'Geen shopmaterialen gevonden.' : 'Nog geen vaak gebruikte materialen.'}
                    </p>`}
            </section>

            <details class="cart-import">
              <summary>Winkelwagen van Desco of Alelek importeren</summary>
              <div class="cart-import-content">
                <p class="cart-import-help">
                  Exporteer of kopieer de winkelwagen en plak de regels hieronder. CSV met kolommen zoals
                  artikelnummer, omschrijving en aantal wordt automatisch herkend.
                </p>
                <select
                  aria-label="Leverancier van winkelwagen"
                  .value=${this.cartImportSource}
                  @change=${(event: Event) => {
                    this.cartImportSource = (event.target as HTMLSelectElement).value as 'desco' | 'alelek'
                  }}>
                  <option value="desco">Desco</option>
                  <option value="alelek">Alelek</option>
                </select>
                <input
                  class="cart-import-file"
                  type="file"
                  accept=".csv,.txt,text/csv,text/plain"
                  @change=${(event: Event) => void this.handleCartImportFile(event)} />
                <textarea
                  placeholder="Artikelnummer; Omschrijving; Aantal"
                  .value=${this.cartImportText}
                  @input=${(event: Event) => {
                    this.cartImportText = (event.target as HTMLTextAreaElement).value
                  }}></textarea>
                <button
                  type="button"
                  class="cart-import-button"
                  ?disabled=${this.cartImporting}
                  @click=${() => void this.importSupplierCart()}>
                  ${this.cartImporting ? 'Importeren...' : 'Winkelwagen importeren'}
                </button>
                ${this.cartImportUnmatched.length
                  ? html`<div class="cart-import-unmatched">
                      ${this.cartImportUnmatched.length} regels niet herkend:<br />
                      ${this.cartImportUnmatched.slice(0, 5).join(' · ')}
                    </div>`
                  : null}
              </div>
            </details>
          </div>
          <div class="material-picker-footer">
            <span>${this.materialsSummary}</span>
            <button
              type="button"
              class="material-picker-save"
              @click=${() => void this.saveMaterials(true)}>
              Opslaan en sluiten
            </button>
          </div>
        </aside>
      </div>
    `
  }

  renderMaterialsPrintDocument() {
    const materials = this.sanitizedMaterials
    const address = this.job?.place?.formattedAddress || this.job?.description || 'Geen adres beschikbaar'
    const printedAt = new Intl.DateTimeFormat('nl-BE', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    }).format(new Date())

    return html`
      <article class="materials-print-document" aria-hidden="true">
        <header class="materials-print-header">
          <div>
            <span class="materials-print-kicker">Materiaallijst</span>
            <h1>${this.job?.name || 'Job'}</h1>
            <p>${address}</p>
          </div>
          <div class="materials-print-date">Afgedrukt op<br /><strong>${printedAt}</strong></div>
        </header>

        <table class="materials-print-table">
          <thead>
            <tr>
              <th aria-label="Afvinken"></th>
              <th>Materiaal</th>
              <th class="number">Aantal</th>
              <th>Eenheid</th>
              <th class="number">Eenheidsprijs</th>
              <th class="number">Totaal</th>
            </tr>
          </thead>
          <tbody>
            ${materials.map((material) => {
              const reference = [
                material.articleNumber ? `ART: ${material.articleNumber}` : '',
                material.productNumber ? `PROD: ${material.productNumber}` : ''
              ]
                .filter(Boolean)
                .join(' · ')
              const unitPrice = material.unitPrice
              return html`
                <tr>
                  <td><div class="materials-print-check"></div></td>
                  <td class="materials-print-description">
                    <strong>${material.name}</strong>
                    ${reference ? html`<span>${reference}</span>` : null}
                  </td>
                  <td class="number">${material.quantity}</td>
                  <td>${material.unit || '—'}</td>
                  <td class="number">${unitPrice === undefined ? '—' : currencyFormatter.format(unitPrice)}</td>
                  <td class="number">
                    ${unitPrice === undefined ? '—' : currencyFormatter.format(material.quantity * unitPrice)}
                  </td>
                </tr>
              `
            })}
          </tbody>
        </table>

        <div class="materials-print-summary">
          <div class="materials-print-summary-row">
            <span>Subtotaal</span>
            <strong>${currencyFormatter.format(this.materialsTotal)}</strong>
          </div>
          ${this.normalizedMaterialDiscountPercent > 0
            ? html`<div class="materials-print-summary-row">
                <span>Korting (${this.normalizedMaterialDiscountPercent.toLocaleString('nl-BE', { maximumFractionDigits: 2 })}%)</span>
                <strong>− ${currencyFormatter.format(this.materialsTotal - this.discountedMaterialsTotal)}</strong>
              </div>`
            : null}
          <div class="materials-print-summary-row total">
            <span>Totaal na korting</span>
            <strong>${currencyFormatter.format(this.discountedMaterialsTotal)}</strong>
          </div>
        </div>
        <footer class="materials-print-footer">${materials.length} materiaalregels · ${this.job?.name || 'Job'}</footer>
      </article>
    `
  }

  render() {
    if (!this.job) return html`<loading-view></loading-view>`
    const job = this.job
    const customer = job.customerId ? this.companies?.[job.customerId] : undefined
    const totalDurationMs = Object.values(this.hours)
      .flatMap((prestations) => prestations)
      .reduce((sum, prestation) => {
        const duration = getPrestationDuration(prestation)
        return Number.isFinite(duration) ? sum + duration : sum
      }, 0)
    const admin = this.user?.roles?.includes('admin') === true
    const needsReview = (row: Prestation) => !row.checkout || Boolean(this.getFutureTimeWarning(row) || this.getLongDurationWarning(row))
    const reviewCount = Object.values(this.hours).flat().filter(needsReview).length
    const remainingMaterials = materialPlacementRows(job.materials).remaining.length
    const tabs = [
      { id: 'hours', icon: 'schedule', label: 'Uren', count: Object.values(this.hours).flat().length },
      { id: 'materials', icon: 'inventory2', label: 'Materialen', count: this.sanitizedMaterials.length },
      { id: 'notes', icon: 'notes', label: 'Notities', count: this.currentNotes.length },
      ...(admin ? [{ id: 'billing' as const, icon: 'receipt', label: 'Facturatie', count: this.billingReview?.warnings.length }] : [])
    ] as const
    const materialDirty = this.materialState !== this.materialBaseline

    return html`
      ${this.renderMaterialsPrintDocument()}
      <header class="job-hero">
        <div class="job-identity">
          <div class="job-icon"><custom-icon icon="work"></custom-icon></div>
          <div class="job-copy">
            <span class="job-kicker">Joboverzicht</span>
            <h1 class="job-title">${job.name}</h1>
            <p class="job-subtitle">
              ${[customer?.name, job.description, job.place?.formattedAddress].filter(Boolean).join(' · ') ||
              'Geen omschrijving toegevoegd'}
            </p>
          </div>
        </div>
        <div class="job-actions">
          ${this.user?.roles?.includes('admin')
            ? html`<a
                class="section-action primary-action"
                href=${`#!/invoices?create=1&job=${encodeURIComponent(this.selectedJobId)}`}>
                <custom-icon icon="receipt"></custom-icon>
                Factuur maken
              </a>`
            : null}
          <button
            type="button"
            class="ghost-button"
            @click=${() => (this.editingDetails ? this.cancelEditingDetails() : this.startEditingDetails())}>
            ${this.editingDetails ? 'Annuleren' : 'Bewerken'}
          </button>
        </div>
      </header>

      ${this.editingDetails
        ? html`<section class="details-panel">
            <div class="details-form">
              <label class="details-field">
                Jobnaam
                <input
                  type="text"
                  .value=${this.detailName}
                  @input=${(event: Event) => {
                    this.detailName = (event.target as HTMLInputElement).value
                  }} />
              </label>
              <label class="details-field">
                Klant
                <select
                  .value=${this.detailCustomerId}
                  @change=${(event: Event) => {
                    this.detailCustomerId = (event.target as HTMLSelectElement).value
                  }}>
                  ${this.customerOptions.map(([id, name]) => html`<option value=${id}>${name}</option>`)}
                </select>
              </label>
              <div class="details-place">
                <data-input
                  label="place"
                  type="place"
                  current-location
                  .value=${this.detailPlaceValue}
                  .place=${this.detailPlace}
                  @data-input-changed=${(event: CustomEvent) => {
                    this.detailPlaceValue = event.detail.value
                    this.detailPlace = event.detail.place
                  }}></data-input>
              </div>
              <label class="details-field">
                Omschrijving
                <input
                  type="text"
                  .value=${this.detailDescription}
                  @input=${(event: Event) => {
                    this.detailDescription = (event.target as HTMLInputElement).value
                  }} />
              </label>
            </div>
            <div class="details-actions">
              <button
                type="button"
                class="details-cancel"
                @click=${() => this.cancelEditingDetails()}>
                Annuleren
              </button>
              <button
                type="button"
                class="details-save"
                ?disabled=${this.savingDetails || !this.detailName.trim()}
                @click=${() => void this.saveJobDetails()}>
                ${this.savingDetails ? 'Opslaan...' : 'Wijzigingen opslaan'}
              </button>
            </div>
          </section>`
        : null}

      ${admin ? html`<section class="stats-grid open-items" aria-label="Open op deze job">
        <button type="button" class="stat-card" @click=${() => {
          this.openUsers = Object.fromEntries(Object.entries(this.hours).filter(([, rows]) => rows.some(needsReview)).map(([id]) => [id, true]))
          this.selectJobSection('hours', true)
        }}><span class="stat-copy"><span class="stat-label">Uren te controleren</span><strong class="stat-value">${reviewCount}</strong></span></button>
        <button type="button" class="stat-card" @click=${() => this.selectJobSection('materials', true)}>
          <span class="stat-copy"><span class="stat-label">Materiaal nog te plaatsen</span><strong class="stat-value">${remainingMaterials} ${remainingMaterials === 1 ? 'regel' : 'regels'}</strong></span></button>
        <button type="button" class="stat-card" @click=${() => this.selectJobSection('billing', true)}>
          <span class="stat-copy"><span class="stat-label">Nog te factureren</span>
            <strong class="stat-value">${this.billingReview ? `${msToTime(this.billingReview.hours.remainingMs)} · ${this.billingReview.materials.remainingCount} regels` : this.billingError ? 'Niet geladen' : 'Laden…'}</strong>
          </span></button>
      </section>` : html`<section class="stats-grid" aria-label="Jobsamenvatting">
        <div class="stat-card">
          <div class="stat-copy"><span class="stat-label">Gewerkte tijd</span><strong class="stat-value">${msToTime(totalDurationMs)}</strong></div>
          <span class="stat-icon"><custom-icon icon="schedule"></custom-icon></span>
        </div>
        <div class="stat-card">
          <div class="stat-copy"><span class="stat-label">Medewerkers</span><strong class="stat-value">${Object.keys(this.hours).length}</strong></div>
          <span class="stat-icon"><custom-icon icon="group"></custom-icon></span>
        </div>
        <div class="stat-card">
          <div class="stat-copy"><span class="stat-label">Materialen</span><strong class="stat-value">${this.sanitizedMaterials.length}</strong></div>
          <span class="stat-icon"><custom-icon icon="inventory2"></custom-icon></span>
        </div>
      </section>`}

      <div class=${`section-nav ${admin ? 'with-billing' : ''}`} role="tablist" aria-label="Jobsecties">
        ${tabs.map(({ id, icon, label, count }, index) => html`
          <button type="button" role="tab" id=${'tab-' + id} aria-controls=${'job-' + id}
            aria-selected=${this.activeSection === id ? 'true' : 'false'} tabindex=${this.activeSection === id ? 0 : -1}
            @click=${() => this.selectJobSection(id)}
            @keydown=${(event: KeyboardEvent) => {
              const target = { ArrowRight: (index + 1) % tabs.length, ArrowLeft: (index + tabs.length - 1) % tabs.length, Home: 0, End: tabs.length - 1 }[event.key]
              if (target === undefined) return
              event.preventDefault()
              const button = this.shadowRoot?.getElementById('tab-' + tabs[target].id)
              button?.click()
              button?.focus()
            }}><custom-icon icon=${icon}></custom-icon><span>${label}</span>${count === undefined || (id === 'billing' && count === 0) ? '' : html`<span class="tab-count">${count}</span>`}</button>
        `)}
      </div>

      <div class="job-content-grid">
        <div class="main-column">
      ${admin ? this.renderBillingReview() : ''}
      <section class="section-panel" id="job-hours" role="tabpanel" aria-labelledby="tab-hours" ?hidden=${this.activeSection !== 'hours'}>
        <div class="section-heading">
          <div><h2>Uren</h2><p>Registraties per medewerker</p></div>
          ${this.user?.roles?.includes('admin') ? html`<button type="button" class="section-action primary-action" @click=${()=>this.addingHours?this.closeAddHours():this.openAddHours()}>${this.addingHours?'Annuleren':'Uren toevoegen'}</button>` : null}
        </div>
        ${this.addingHours ? html`<section class="admin-hour-form" aria-label="Uren voor medewerker toevoegen"><label>Medewerker<select .value=${this.addHoursEmployee} @change=${(event:Event)=>(this.addHoursEmployee=(event.target as HTMLSelectElement).value)}>${Object.entries(this.users||{}).filter(([,employee])=>employee.invited!==true).map(([id,employee])=>html`<option value=${id}>${employee.name||employee.email||id}</option>`)}</select></label><label>Begin<input type="datetime-local" .value=${this.addHoursStart} @input=${(event:Event)=>(this.addHoursStart=(event.target as HTMLInputElement).value)} /></label><label>Einde<input type="datetime-local" .value=${this.addHoursEnd} @input=${(event:Event)=>(this.addHoursEnd=(event.target as HTMLInputElement).value)} /></label><label class="admin-hour-reason">Reden<input maxlength="500" placeholder="Bijvoorbeeld: vergeten in te checken" .value=${this.addHoursReason} @input=${(event:Event)=>(this.addHoursReason=(event.target as HTMLInputElement).value)} /></label><div class="admin-hour-actions"><button type="button" ?disabled=${this.savingAddedHours} @click=${()=>this.closeAddHours()}>Annuleren</button><button type="button" class="save" ?disabled=${this.savingAddedHours} @click=${()=>this.saveAddedHours()}>${this.savingAddedHours?'Opslaan…':'Uren opslaan'}</button></div></section>` : null}
        <div class="hours-list">
          ${Object.keys(this.hours).length
            ? Object.entries(this.hours).map(([userId, prestations]) => {
                const userTotal = prestations.reduce((sum, prestation) => {
                  const duration = getPrestationDuration(prestation)
                  return Number.isFinite(duration) ? sum + duration : sum
                }, 0)
                const isOpen = Boolean(this.openUsers[userId])

                return html`<div class="hours-group">
                  <div class="hours-user-header">
                    <div class="hours-user-title">
                      <strong>${this.users[userId]?.name || userId}</strong>
                      <span class="hours-user-total">${msToTime(userTotal)}</span>
                    </div>
                    <button
                      type="button"
                      class="hours-user-toggle"
                      @click=${() => this.toggleUserHours(userId)}>
                      ${isOpen ? 'Verberg uren' : 'Toon uren'}
                    </button>
                  </div>
                  ${isOpen
                    ? html`<div class="hours-list">
                        ${prestations.map(
                          (prestation) => {
                            const futureTimeWarning = this.getFutureTimeWarning(prestation)
                            const longDurationWarning = this.getLongDurationWarning(prestation)
                            return html`<div class="hour-entry">
                              <div class="hour-entry-main">
                                <span class="hour-range"
                                  >${formatPrestationRange(
                                    Number(prestation.checkin),
                                    Number(prestation.checkout)
                                  )}</span
                                >
                                <span class="hour-duration">${msToTime(getPrestationDuration(prestation))}</span>
                                <small class="hour-source">${prestation.source === 'offline-sync' ? 'Offline' : prestation.source === 'admin' ? 'Admin' : prestation.source === 'legacy' ? 'Historiek' : 'Manueel'}</small>
                                ${this.user?.roles?.includes('admin') && prestation.id && !prestation.invoiceId ? html`<button class="hour-edit" @click=${() => this.startHourCorrection(userId, prestation)}><custom-icon icon="edit"></custom-icon>Corrigeren</button>` : null}
                              </div>
                              ${prestation.adminEntry ? html`<div class="hour-audit"><custom-icon icon="admin_panel_settings"></custom-icon><span><strong>Door admin toegevoegd</strong>${prestation.adminEntry.reason}</span></div>` : null}
                              ${prestation.corrections?.length ? html`<div class="hour-audit"><custom-icon icon="history"></custom-icon><span><strong>${prestation.corrections.length} ${prestation.corrections.length === 1 ? 'correctie' : 'correcties'}</strong>Laatste reden: ${prestation.corrections.at(-1)?.reason}</span></div>` : null}
                              ${this.correctionId === prestation.id ? html`<div class="correction-form"><label>Begin<input type="datetime-local" .value=${this.correctionStart} @input=${(event:Event)=>(this.correctionStart=(event.target as HTMLInputElement).value)} /></label><label>Einde<input type="datetime-local" .value=${this.correctionEnd} @input=${(event:Event)=>(this.correctionEnd=(event.target as HTMLInputElement).value)} /></label><label class="correction-reason">Reden<input maxlength="500" placeholder="Waarom worden deze uren aangepast?" .value=${this.correctionReason} @input=${(event:Event)=>(this.correctionReason=(event.target as HTMLInputElement).value)} /></label><div class="correction-actions"><button @click=${()=>this.cancelHourCorrection()}>Annuleren</button><button class="save" ?disabled=${this.correctingHours} @click=${()=>this.saveHourCorrection()}>${this.correctingHours?'Opslaan…':'Correctie opslaan'}</button></div></div>` : null}
                              ${futureTimeWarning
                                ? html`<div class="hour-future-warning" role="status">
                                    ⚠ ${futureTimeWarning}
                                  </div>`
                                : null}
                              ${longDurationWarning
                                ? html`<div class="hour-future-warning" role="status">
                                    ⚠ ${longDurationWarning}
                                  </div>`
                                : null}
                            </div>`
                          }
                        )}
                      </div>`
                    : null}
                </div>`
              })
            : html`<div class="hours-group">Nog geen geregistreerde uren.</div>`}
        </div>
      </section>

      <section class="section-panel" id="job-materials" role="tabpanel" aria-labelledby="tab-materials" ?hidden=${this.activeSection !== 'materials'}>
        <div class="materials-header">
          <div class="materials-header-meta">
            <h4 class="section-title">Materialen</h4>
            <span class="materials-total-inline">${this.materialsSummary}</span>
          </div>
          <div class="materials-actions">
            <button
              type="button"
              class="materials-toggle"
              ?disabled=${this.sanitizedMaterials.length === 0}
              @click=${() => globalThis.print()}>
              Lijst afdrukken
            </button>
            <button type="button" class="materials-toggle"
              ?disabled=${!this.sanitizedMaterials.some(material => material.kind !== 'small-materials')}
              @click=${() => this.downloadWarehouseList()}>
              Werflijst voor Magazijn
            </button>
            <button
              type="button"
              class="section-action primary-action"
              aria-label="Materiaal toevoegen"
              @click=${() => void this.openMaterialPickerPanel()}>
              Toevoegen
            </button>
          </div>
        </div>

        ${this.openMaterials
          ? html`
              <datalist id="job-material-suggestions">
                ${this.materialSuggestions.map(
                  (suggestion) =>
                    html`<option
                      value=${suggestion.name}
                      label=${this.getMaterialSuggestionLabel(suggestion)}></option>`
                )}
              </datalist>

              <div class="small-materials-control">
                <div class="small-materials-copy">
                  <strong>Klein materiaal</strong>
                  <span>Voeg een vast bedrag toe voor klein verbruiksmateriaal.</span>
                </div>
                <div class="small-materials-options" aria-label="Bedrag klein materiaal">
                  ${[15, 20, 25].map(
                    (amount) => html`
                      <button
                        type="button"
                        aria-pressed=${this.smallMaterialsAmount === amount ? 'true' : 'false'}
                        @click=${() => this.setSmallMaterialsAmount(amount)}>
                        + €${amount}
                      </button>
                    `
                  )}
                  <span class="small-materials-amount">
                    ${this.smallMaterialsAmount
                      ? html`
                          € ${this.smallMaterialsAmount.toFixed(2)} toegevoegd
                          <button
                            type="button"
                            class="small-materials-clear"
                            @click=${() => this.removeSmallMaterials()}>
                            Wissen
                          </button>
                        `
                      : 'Niet gekozen'}
                  </span>
                </div>
              </div>

              ${this.materials.map(
                (material, index) =>
                  material.kind === 'small-materials'
                    ? null
                    : html`
                  <div class="materials-row">
                    <div class="material-input-wrap">
                      <input
                        type="text"
                        list="job-material-suggestions"
                        placeholder="Materiaal"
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
                      ${material.name.trim() ? html`<label class="material-placement">
                        <input type="checkbox" .checked=${material.placed === true}
                          aria-label=${`${material.name}: geplaatst`}
                          @change=${(event: Event) => {
                            const input = event.target as HTMLInputElement
                            this.setPlacedQuantity(index, input.checked ? material.quantity : 0)
                          }} />
                        Geplaatst · bewaren met de materiaallijst
                      </label>
                      ${material.quantity > 1 ? html`<label class="material-placement">Aantal geplaatst
                        <input type="number" step="any" min="0" max=${material.quantity} .value=${String(placedMaterialQuantity(material))}
                          aria-label=${`Geplaatst aantal: ${material.name}`}
                          @change=${(event: Event) => {
                            const input = event.target as HTMLInputElement
                            if (input.validity.valid && Number.isFinite(input.valueAsNumber)) this.setPlacedQuantity(index, input.valueAsNumber)
                            else input.value = String(placedMaterialQuantity(material))
                          }} />
                      </label>` : ''}` : null}
                    </div>
                    <div class="material-row-actions">
                      <button
                        type="button"
                        class="material-favorite"
                        aria-label=${this.favoriteNames.has(material.name)
                          ? 'Uit favorieten verwijderen'
                          : 'Toevoegen aan favorieten'}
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
                    <div class="material-fields">
                      <label class="material-field">
                        <span class="material-field-label">Aantal</span>
                        <input
                          type="number"
                          min="0.01"
                          step="0.01"
                          .value=${String(material.quantity)}
                          @input=${(event: Event) => {
                            const input = event.target as HTMLInputElement
                            this.updateMaterialField(index, 'quantity', Number(input.value || 0))
                          }} />
                      </label>
                      <label class="material-field">
                        <span class="material-field-label">Eenheid</span>
                        <input
                          type="text"
                          placeholder="Stuk(s)"
                          .value=${material.unit}
                          @input=${(event: Event) => {
                            const input = event.target as HTMLInputElement
                            this.updateMaterialField(index, 'unit', input.value)
                          }} />
                      </label>
                      <label class="material-field">
                        <span class="material-field-label">Prijs per eenheid</span>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          placeholder="€ 0,00"
                          .value=${material.unitPrice === undefined ? '' : String(material.unitPrice)}
                          @input=${(event: Event) => {
                            const input = event.target as HTMLInputElement
                            this.updateMaterialField(
                              index,
                              'unitPrice',
                              input.value === '' ? undefined : Number(input.value)
                            )
                          }} />
                      </label>
                    </div>
                  </div>
                `
              )}

              <div class="materials-pricing" aria-label="Materiaalkorting">
                <div class="materials-price-field materials-subtotal">
                  <span>Subtotaal materialen</span>
                  <strong>${currencyFormatter.format(this.materialsTotal)}</strong>
                </div>
                <label class="materials-price-field">
                  <span>Korting (%)</span>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.01"
                    .value=${String(Math.round(this.normalizedMaterialDiscountPercent * 100) / 100)}
                    @change=${(event: Event) =>
                      this.updateMaterialDiscountPercent(Number((event.target as HTMLInputElement).value || 0))} />
                </label>
                <label class="materials-price-field materials-discounted-total">
                  <span>Totaal na korting</span>
                  <input
                    type="number"
                    min="0"
                    max=${String(this.materialsTotal)}
                    step="0.01"
                    ?disabled=${this.materialsTotal <= 0}
                    .value=${this.discountedMaterialsTotal.toFixed(2)}
                    @change=${(event: Event) =>
                      this.updateDiscountedMaterialsTotal(Number((event.target as HTMLInputElement).value || 0))} />
                </label>
              </div>

              <div class=${materialDirty ? 'material-save-bar dirty' : 'material-save-bar'}>
                <span>${materialDirty ? 'Niet-opgeslagen wijzigingen' : 'Geen wijzigingen'}</span>
                <button type="button" class="materials-save" ?disabled=${!materialDirty} @click=${() => this.saveMaterials()}>
                  Materialen opslaan
                </button>
              </div>
            `
          : null}
      </section>

        </div>
        <div class="side-column">

      <section class="section-panel" id="job-notes" role="tabpanel" aria-labelledby="tab-notes" ?hidden=${this.activeSection !== 'notes'}>
        <div class="section-heading">
          <div><h2>Notities</h2><p>Afspraken en werfinfo</p></div>
        </div>
        <div class="notes-list">
          ${this.currentNotes.length === 0
            ? html`<div class="notes-empty">Nog geen notities voor deze job.</div>`
            : html`${this.currentNotes.map(
                (n) =>
                  html`<div class="note-item">
                    <div class="note-meta">
                      ${new Date(n.createdAt).toLocaleString('nl-BE')}${n.authorName ? ' — ' + n.authorName : ''}
                    </div>
                    <div>${n.text}</div>
                  </div>`
              )}`}
        </div>

        <div class="note-composer">
          <textarea
            maxlength="4000"
            aria-label="Nieuwe jobnotitie"
            placeholder="Schrijf een korte notitie..."
            .value=${this.newNoteText}
            @input=${(event: Event) => {
              this.newNoteText = (event.target as HTMLTextAreaElement).value
            }}></textarea>
          <button
            class="primary"
            ?disabled=${this.savingNote || !this.newNoteText.trim()}
            @click=${this._addNote.bind(this)}>
            ${this.savingNote ? 'Notitie opslaan…' : 'Notitie toevoegen'}
          </button>
        </div>
      </section>
        </div>
      </div>

      ${this.materialPickerOpen ? this.renderMaterialPicker() : null}
    `
  }
}

customElements.define('job-view', JobView)
