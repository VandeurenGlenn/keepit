import { LiteElement, html, css, property } from '@vandeurenglenn/lite'
import '@vandeurenglenn/lite-elements/icon.js'
import type { Companies, Invoice, Jobs, MaterialLine } from '../../types/index.js'
import { api } from '../api/client.js'
import { showToast } from '../helpers/toast.js'
import { setUnsavedChanges } from '../helpers/unsaved-changes.js'
import { confirmAction } from '../helpers/confirmation.js'
import { allocateMaterialDiscount, materialSubtotal, type MaterialDiscountContext } from '../../helpers/material-discount.js'
import { invoiceDocument } from '../../helpers/invoice-document.js'
import { canSetInvoiceHourlyRate, invoiceDuration, invoiceLaborAmount, millisecondsPerHour, parseHourlyRate } from '../../helpers/invoice-labor.js'

const euro = new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR' })
const quantities = new Intl.NumberFormat('nl-BE', { maximumFractionDigits: 6 })
const invoiceKindLabel = (kind?: Invoice['kind']) => kind === 'interim' ? 'Tussenfactuur' : kind === 'final' ? 'Eindfactuur' : 'Factuur'

export class InvoiceView extends LiteElement {
  @property({ type: Object, consumes: true }) accessor invoice: Invoice & { editMaterialDiscount?: MaterialDiscountContext }
  @property({ type: Object, consumes: true }) accessor jobs: Jobs = {}
  @property({ type: Object, consumes: true }) accessor companies: Companies = {}
  @property({ type: String }) accessor name = ''
  @property({ type: String }) accessor description = ''
  @property({ type: String }) accessor notes = ''
  @property({ type: String }) accessor hourlyRateDraft = ''
  @property({ type: Boolean }) accessor saving = false
  @property({ type: String }) accessor status = ''
  @property({ type: Array }) accessor materialDraft: MaterialLine[] = []
  @property({ type: Boolean }) accessor preview = false
  syncedInvoice = ''

  static styles = [css`
    :host{display:flex;flex-direction:column;width:100%;max-width:1100px;min-height:100%;gap:16px;padding:22px;box-sizing:border-box}h1,h2,h3,p{margin:0}button,input,textarea{font:inherit}.page-header{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:18px 20px;border:1px solid var(--app-border);border-radius:var(--app-radius-panel);background:var(--app-panel);box-shadow:var(--app-shadow-soft)}.heading{display:flex;align-items:center;gap:13px;min-width:0}.header-actions{display:flex;align-items:center;gap:8px}.back,.secondary{display:grid;place-items:center;width:40px;height:40px;flex:none;border:1px solid var(--app-border);border-radius:var(--app-radius-control);background:var(--app-panel-strong);color:var(--md-sys-color-on-surface);text-decoration:none;cursor:pointer}.back custom-icon,.secondary custom-icon{--custom-icon-color:currentColor;--custom-icon-size:20px}.eyebrow{color:var(--app-accent);font-size:.72rem;font-weight:500}.title-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}h1{margin-top:3px;overflow:hidden;font-size:1.65rem;font-weight:600;line-height:1.12;text-overflow:ellipsis;white-space:nowrap}.subtitle{margin-top:5px;color:var(--md-sys-color-on-surface-variant);font-size:.8rem}.dirty{display:inline-flex;padding:4px 8px;border-radius:999px;background:color-mix(in srgb,#f0a13a 13%,transparent);color:#d98b2e;font-size:.66rem;font-weight:650}.primary{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:42px;padding:0 14px;border:1px solid var(--app-accent-strong);border-radius:var(--app-radius-control);background:var(--app-accent);color:var(--md-sys-color-on-primary);font-weight:600;cursor:pointer}.primary:disabled{opacity:.55;cursor:default}.primary custom-icon{--custom-icon-color:currentColor;--custom-icon-size:18px}.layout{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(280px,.75fr);gap:16px;align-items:start}.panel{display:flex;flex-direction:column;gap:15px;padding:18px;border:1px solid var(--app-border);border-radius:var(--app-radius-panel);background:var(--app-panel);box-shadow:var(--app-shadow-soft)}.panel h2{font-size:.95rem;font-weight:600}.fields{display:grid;grid-template-columns:1fr 1fr;gap:12px}.field{display:flex;flex-direction:column;gap:6px;color:var(--md-sys-color-on-surface-variant);font-size:.72rem;font-weight:600}.field.wide{grid-column:1/-1}input,textarea{width:100%;box-sizing:border-box;border:1px solid var(--app-border);border-radius:var(--app-radius-control);background:var(--app-panel-strong);color:var(--md-sys-color-on-surface)}input{height:43px;padding:0 11px}textarea{min-height:90px;padding:11px;resize:vertical}.actions{display:flex;align-items:center;justify-content:flex-end;gap:10px}.status{margin-right:auto;color:var(--app-success);font-size:.75rem;font-weight:600}.meta-grid{display:grid;grid-template-columns:1fr 1fr;gap:9px}.meta{padding:11px;border:1px solid var(--app-border);border-radius:var(--app-radius-control);background:var(--app-panel-strong)}.meta span,.meta strong{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.meta span{color:var(--md-sys-color-on-surface-variant);font-size:.66rem}.meta strong{margin-top:4px;font-size:.78rem;font-weight:600}.summary{display:flex;justify-content:space-between;gap:12px;padding:11px 0;border-bottom:1px solid var(--app-border);font-size:.78rem}.summary:last-child{border-bottom:0}.summary span{color:var(--md-sys-color-on-surface-variant)}.summary strong{font-weight:600}.summary.total{margin-top:2px;color:var(--app-accent);font-size:.88rem}.summary.total span{color:inherit}.gallery{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.gallery img{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:var(--app-radius-control);border:1px solid var(--app-border)}.empty{padding:24px;border:1px dashed var(--app-border);border-radius:var(--app-radius-control);color:var(--md-sys-color-on-surface-variant);font-size:.78rem;text-align:center}button:focus-visible,a:focus-visible,input:focus-visible,textarea:focus-visible{outline:2px solid var(--app-accent);outline-offset:2px}@media(max-width:760px){:host{padding:12px}.page-header{padding:14px}.layout{grid-template-columns:1fr}.fields{grid-template-columns:1fr}.field.wide{grid-column:auto}.primary .label{display:none}.header-actions .primary{width:42px;padding:0}}@media(max-width:420px){.meta-grid{grid-template-columns:1fr}.title-row{display:block}.dirty{margin-top:6px}}@media print{.back,.header-actions,.actions{display:none!important}.page-header,.panel{box-shadow:none}.layout{grid-template-columns:1fr 320px}input,textarea{border:0;background:transparent}.gallery{display:none}}
    .gallery .secondary { display:flex; justify-content:center; width:auto; height:auto; min-height:44px; padding:8px; text-align:center; }
    .summary.total { color:var(--app-accent-label); font-variant-numeric:tabular-nums; }
    .material-lines { width:100%; table-layout:fixed; border-collapse:collapse; font-size:.82rem; }
    .material-lines th,.material-lines td { padding:9px 7px; border-bottom:1px solid var(--app-border); text-align:left; vertical-align:top; overflow-wrap:anywhere; }
    .material-lines thead th { color:var(--md-sys-color-on-surface-variant); font-weight:550; }
    .material-lines th:first-child { width:39%; }
    .material-lines :is(th,td):not(:first-child) { text-align:right; font-variant-numeric:tabular-nums; }
    .material-lines tbody th { font-weight:600; }
    .material-lines small { display:block; font-size:.72rem; color:var(--md-sys-color-on-surface-variant); }
    .material-lines tfoot th,.material-lines tfoot td { font-weight:650; border-bottom:0; }
    @media screen and (max-width:520px) {
      .material-lines { display:block; }
      .material-lines thead { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); }
      .material-lines :is(tbody,tfoot) { display:block; }
      .material-lines tr { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:6px; border-bottom:1px solid var(--app-border); padding:8px 0; }
      .material-lines :is(th,td) { padding:0; border:0; }
      .material-lines th:first-child { width:auto; grid-column:1/-1; }
      .material-lines :is(th,td):not(:first-child) { text-align:left; }
      .material-lines tbody td::before { content:attr(data-label); display:block; color:var(--md-sys-color-on-surface-variant); font-size:.66rem; }
      .material-lines tfoot tr { display:flex; justify-content:space-between; border:0; }
    }
    @media print { .material-lines tr { break-inside:avoid; } }
    @media print { .rate-editor { display:none; } }
    .customer-document { display:none; color:#191919; background:#fff; padding:24px; border-radius:12px; }
    .customer-document.preview { display:block; }
    .customer-document > header { border-bottom:2px solid #a34a15; padding:0 0 15px; margin-bottom:16px; }
    .customer-document h2,.customer-document p { margin:0 0 8px; overflow-wrap:anywhere; }
    .customer-document .panel { padding:0; border:0; background:#fff; box-shadow:none; }
    .customer-document :is(.material-lines th,.material-lines small,.summary span,.summary.total) { color:#191919; }
    .customer-document .totals { width:min(310px,100%); margin:14px 0 0 auto; break-inside:avoid; }
    .customer-document .summary { border-color:#ddd; }
    .material-editor { display:grid; gap:9px; }
    .material-editor-line { display:grid; gap:8px; grid-template-columns:minmax(0,2fr) minmax(65px,1fr) minmax(70px,1fr) minmax(85px,1fr) auto; align-items:end; }
    .material-editor-line button { align-self:end; }
    .screen { display:flex; flex-direction:column; gap:16px; }
    .screen[hidden] { display:none; }
    .secondary.text { width:auto; min-width:40px; padding:0 9px; }
    @media(max-width:600px) {
      .layout,.fields { grid-template-columns:minmax(0,1fr); }
      .screen,.panel,.heading,.heading > div,.material-editor-line > * { min-width:0; }
      .material-editor-line { grid-template-columns:repeat(3,minmax(0,1fr)); padding-bottom:10px; border-bottom:1px solid var(--app-border); }
      .material-editor-line > :first-child { grid-column:1/-1; }
      .page-header,.actions,.header-actions { flex-wrap:wrap; }
      .heading { width:100%; }
      .heading h1 { white-space:normal; overflow-wrap:anywhere; }
      input,textarea { font-size:16px; }
    }
    @media print {
      :host { display:block; width:100%; min-height:0; max-width:none; padding:0; }
      .page-header,.screen { display:none !important; }
      .customer-document { display:block !important; padding:0; border-radius:0; }
    }
    @media(max-width:420px) { .gallery{grid-template-columns:minmax(0,1fr)} }
  `]

  onChange(propertyKey: string, value: unknown) {
    if (propertyKey === 'invoice' && value) this.syncInvoice(value as Invoice)
    queueMicrotask(() => setUnsavedChanges('invoice', this.dirty))
  }

  disconnectedCallback() { setUnsavedChanges('invoice', false); super.disconnectedCallback() }

  syncInvoice(invoice: Invoice) {
    const marker = `${location.hash}:${invoice.createdAt}:${invoice.updatedAt}`
    if (marker === this.syncedInvoice) return
    this.syncedInvoice = marker
    this.name = invoice.name || ''
    this.description = invoice.description || ''
    this.notes = invoice.notes || ''
    this.hourlyRateDraft = invoice.hourlyRate === undefined ? '' : String(invoice.hourlyRate).replace('.', ',')
    this.materialDraft = (invoice.materials || []).map((line) => ({ ...line }))
    this.status = ''
  }

  get dirty() {
    if (!this.invoice || this.invoice.status === 'finalized') return false
    return this.name.trim() !== (this.invoice.name || '') ||
      this.description !== (this.invoice.description || '') ||
      this.notes !== (this.invoice.notes || '') || this.hourlyRateChanged || this.materialsChanged
  }

  get materialsChanged() {
    return this.invoice?.status === 'draft' && JSON.stringify(this.materialDraft) !== JSON.stringify(this.invoice.materials || [])
  }

  patchMaterial(index: number, patch: Partial<MaterialLine>) {
    this.materialDraft = this.materialDraft.map((row, i) => i === index ? { ...row, ...patch } : row)
  }

  get hourlyRateChanged() {
    if (!this.invoice || !canSetInvoiceHourlyRate(this.invoice)) return false
    const saved = this.invoice.hourlyRate === undefined ? '' : String(this.invoice.hourlyRate).replace('.', ',')
    return this.hourlyRateDraft.trim() !== saved
  }

  async save() {
    if (this.saving || this.invoice.status === 'finalized') return
    const id = new URLSearchParams(location.hash.split('?')[1] || '').get('selected')
    if (!id) return
    if (!this.name.trim()) {
      showToast('Geef de factuur een naam.')
      return
    }
    const hourlyRate = this.hourlyRateChanged ? parseHourlyRate(this.hourlyRateDraft) : undefined
    if (this.hourlyRateChanged && hourlyRate === undefined) {
      this.shadowRoot?.getElementById('edit-hourly-rate')?.focus()
      return showToast('Vul een geldig uurtarief in. Gebruik 0 als je de uren niet aanrekent.')
    }
    if (this.materialsChanged && this.materialDraft.some((line) => !line.name.trim() || !Number.isFinite(line.quantity) ||
      line.quantity <= 0 || (line.unitPrice !== undefined && (!Number.isFinite(line.unitPrice) || line.unitPrice < 0)))) {
      return showToast('Controleer de namen, aantallen en prijzen van de materialen.')
    }
    this.saving = true
    this.status = ''
    try {
      this.invoice = await api.updateInvoice(id, {
        name: this.name.trim(), description: this.description, notes: this.notes, hourlyRate,
        materials: this.materialsChanged ? this.materialDraft : undefined, expectedUpdatedAt: this.invoice.updatedAt
      })
      this.syncInvoice(this.invoice)
      setUnsavedChanges('invoice', false)
      this.status = 'Wijzigingen opgeslagen'
      showToast('Factuur opgeslagen.')
    } catch (error) {
      console.error(error)
      this.status = 'Opslaan mislukt'
      showToast(error instanceof Error ? error.message : 'De factuur kon niet opgeslagen worden.')
    } finally {
      this.saving = false
    }
  }

  async finalize() {
    const id = new URLSearchParams(location.hash.split('?')[1] || '').get('selected')
    if (!id || this.saving || this.dirty || this.invoice.status !== 'draft') return
    if (!(await confirmAction({ title: 'Factuur definitief maken?', message: 'Dit zet het bewaarde document vast. De factuur wordt niet automatisch verstuurd.', confirmLabel: 'Definitief maken' }))) return
    this.saving = true
    try {
      this.invoice = await api.updateInvoice(id, { status: 'finalized', expectedUpdatedAt: this.invoice.updatedAt })
      showToast('Factuur definitief gemaakt.')
    } catch (error) { showToast(error instanceof Error ? error.message : 'Factuur kon niet definitief worden gemaakt.') }
    finally { this.saving = false }
  }

  renderMaterialEditor() {
    return html`<section class="panel material-editor" aria-label="Materiaallijst bewerken">
      <h2>Materialen</h2>
      ${this.materialDraft.map((line, index) => html`<div class="material-editor-line">
        <label class="field">Materiaal<input .value=${line.name} ?disabled=${line.kind === 'small-materials' || this.saving}
          @input=${(event: Event) => this.patchMaterial(index, { name: (event.target as HTMLInputElement).value })}></label>
        <label class="field">Aantal<input type="number" step="any" min="0.000001" .value=${String(line.quantity || '')}
          ?disabled=${line.kind === 'small-materials' || this.saving}
          @input=${(event: Event) => this.patchMaterial(index, { quantity: (event.target as HTMLInputElement).valueAsNumber })}></label>
        <label class="field">Eenheid<input .value=${line.unit || ''} ?disabled=${line.kind === 'small-materials' || this.saving}
          @input=${(event: Event) => this.patchMaterial(index, { unit: (event.target as HTMLInputElement).value })}></label>
        <label class="field">€ per eenheid<input type="number" step="any" min="0" .value=${line.unitPrice === undefined || !Number.isFinite(line.unitPrice) ? '' : String(line.unitPrice)}
          ?disabled=${this.saving} @input=${(event: Event) => {
            const input = event.target as HTMLInputElement
            this.patchMaterial(index, { unitPrice: input.value ? input.valueAsNumber : undefined })
          }}></label>
        <button type="button" class="secondary text" aria-label=${`Verwijder ${line.name || 'materiaal'}`} ?disabled=${this.saving}
          @click=${() => { this.materialDraft = this.materialDraft.filter((_, i) => i !== index) }}><custom-icon icon="delete"></custom-icon></button>
      </div>`)}
      <button type="button" class="secondary text" ?disabled=${this.saving}
        @click=${() => { this.materialDraft = [...this.materialDraft, { name: '', quantity: 1 }] }}>Regel toevoegen</button>
    </section>`
  }

  renderCustomerDocument(customer?: Invoice['billingCustomer']) {
    const doc = invoiceDocument(this.invoice, customer)
    return html`<article class=${`customer-document ${this.preview ? 'preview' : ''}`} aria-label="Klantafdruk">
      <header><p>Dimac · ${invoiceKindLabel(doc.kind)}${doc.draft ? ' · Concept' : ''}</p>
        <h2>${doc.name}</h2><p>${new Date(doc.date).toLocaleDateString('nl-BE')}</p></header>
      ${doc.customer ? html`<p><strong>Klant: ${doc.customer.name}</strong></p><p>${doc.customer.address || ''}</p>` : ''}
      ${doc.description ? html`<p>${doc.description}</p>` : ''}
      ${this.renderMaterialLines(this.invoice.materials || [], doc.materialTotal, 'customer-materials')}
      <div class="totals">
        <div class="summary"><span>Werk excl. btw</span><strong>${euro.format(doc.labor)}</strong></div>
        ${doc.materialDiscount ? html`<div class="summary"><span>Materiaalkorting</span><strong>−${euro.format(doc.materialDiscount)}</strong></div>` : ''}
        ${doc.discount ? html`<div class="summary"><span>Korting</span><strong>−${euro.format(doc.discount)}</strong></div>` : ''}
        <div class="summary"><span>Subtotaal excl. btw</span><strong>${euro.format(doc.net)}</strong></div>
        <div class="summary"><span>Btw (${doc.vatRate}%)</span><strong>${euro.format(doc.vat)}</strong></div>
        <div class="summary total"><span>Totaal</span><strong>${euro.format(doc.total)}</strong></div>
      </div>
    </article>`
  }

  async downloadAttachment(index: number, reference: string) {
    const id = new URLSearchParams(location.hash.split('?')[1] || '').get('selected')
    if (!id) return
    try {
      const blob = await api.downloadInvoiceAttachment(id, index)
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = reference?.split(/[\\/]/).pop() || `factuurbijlage-${index + 1}`
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch {
      showToast('De factuurbijlage kon niet worden gedownload.')
    }
  }

  renderMaterialLines(materials: MaterialLine[], subtotal: number, titleId = 'invoice-materials-title') {
    return html`<section class="panel" aria-labelledby=${titleId}>
      <h2 id=${titleId}>Materiaallijst</h2>
      ${materials.length ? html`<table class="material-lines" role="table" aria-labelledby=${titleId}>
        <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Materiaal</th><th scope="col" role="columnheader">Aantal</th><th scope="col" role="columnheader">Stukprijs excl. btw</th><th scope="col" role="columnheader">Regelbedrag excl. btw</th></tr></thead>
        <tbody role="rowgroup">${materials.map(item => {
          const reference = [item.articleNumber, item.productNumber].filter(Boolean).join(' · ')
          return html`<tr role="row">
            <th scope="row" role="rowheader">${item.name}${reference ? html`<small>${reference}</small>` : ''}</th>
            <td role="cell" data-label="Aantal">${quantities.format(item.quantity)} ${item.unit || ''}</td>
            <td role="cell" data-label="Stukprijs">${item.unitPrice === undefined ? '—' : euro.format(item.unitPrice)}</td>
            <td role="cell" data-label="Regelbedrag">${euro.format(item.quantity * (item.unitPrice || 0))}</td>
          </tr>`
        })}</tbody>
        <tfoot role="rowgroup"><tr role="row"><th scope="row" role="rowheader" colspan="3">Subtotaal materiaal excl. btw</th><td role="cell">${euro.format(subtotal)}</td></tr></tfoot>
      </table>` : html`<p class="empty">Er zijn geen materiaalregels opgeslagen op deze factuur.</p>`}
    </section>`
  }

  render() {
    if (!this.invoice) return html`<loading-view></loading-view>`
    if (!this.syncedInvoice) this.syncInvoice(this.invoice)
    const job = this.jobs?.[this.invoice.job]
    const company = this.companies?.[this.invoice.company]
    const editable = this.invoice.status !== 'finalized'
    const materials = this.invoice.status === 'draft' ? this.materialDraft : this.invoice.materials || []
    const materialTotal = materialSubtotal(materials.filter((row) => row.name && Number.isFinite(row.quantity) && Number.isFinite(row.unitPrice ?? 0)))
    const savedDocument = invoiceDocument(this.invoice)
    const hoursTotal = invoiceDuration(this.invoice.hours)
    const draftRate = parseHourlyRate(this.hourlyRateDraft)
    const rateField = editable && canSetInvoiceHourlyRate(this.invoice) ? html`<label class="field wide rate-editor">
      Uurtarief (€/uur, excl. btw)
      <input id="edit-hourly-rate" type="text" inputmode="decimal" placeholder="bv. 65,00" .value=${this.hourlyRateDraft}
        ?disabled=${this.saving} @input=${(event: Event) => { this.hourlyRateDraft = (event.target as HTMLInputElement).value }}>
      ${draftRate === undefined ? 'Vul een tarief in om de geregistreerde uren aan te rekenen.' : `Werkbedrag na opslaan: ${euro.format(invoiceLaborAmount(hoursTotal, draftRate))}`}
    </label>` : ''
    const laborAmount = this.hourlyRateChanged && draftRate !== undefined ? invoiceLaborAmount(hoursTotal, draftRate) : savedDocument.labor
    const discountAmount = Math.max(0, Number(this.invoice.discountAmount) || 0)
    const jobMaterialDiscount = this.materialsChanged && this.invoice.editMaterialDiscount ? allocateMaterialDiscount(materialTotal, this.invoice.editMaterialDiscount) : savedDocument.materialDiscount
    const netAmount = Math.max(0, materialTotal + laborAmount - discountAmount - jobMaterialDiscount)
    const vatAmount = Math.round(netAmount * savedDocument.vatRate) / 100
    const totalAmount = netAmount + vatAmount
    const images = this.invoice.invoiceImages || []
    return html`
      <header class="page-header"><div class="heading"><a class="back" href="#!/invoices" aria-label="Terug naar facturen"><custom-icon icon="arrow_back"></custom-icon></a><div><span class="eyebrow">${invoiceKindLabel(this.invoice.kind)}${this.invoice.status === 'draft' ? ' · Concept' : this.invoice.status === 'finalized' ? ' · Definitief' : ''}</span><div class="title-row"><h1>${this.name || 'Naamloze factuur'}</h1>${this.dirty ? html`<span class="dirty">Niet opgeslagen</span>` : ''}</div><p class="subtitle">${this.invoice.createdAt ? new Date(this.invoice.createdAt).toLocaleDateString('nl-BE') : 'Datum onbekend'}</p></div></div><div class="header-actions"><button class="secondary text" type="button" aria-pressed=${this.preview} @click=${() => { this.preview = !this.preview }}>${this.preview ? 'Bewerken / dossier' : 'Klantpreview'}</button><button class="secondary" aria-label="Factuur afdrukken" title="Bewaarde factuur afdrukken" @click=${()=>window.print()}><custom-icon icon="print"></custom-icon></button><button class="primary" aria-label="Factuur opslaan" ?disabled=${this.saving || !this.dirty} @click=${() => this.save()}><custom-icon icon="save"></custom-icon><span class="label">${this.saving ? 'Opslaan…' : 'Opslaan'}</span></button></div></header>
      <div class="screen" ?hidden=${this.preview}>
      <section class="layout"><div class="panel"><h2>Gegevens</h2><div class="fields">${rateField}<label class="field">Naam<input ?readonly=${!editable || this.saving} .value=${this.name} @input=${(event: Event) => (this.name = (event.target as HTMLInputElement).value)} /></label><label class="field wide">Omschrijving<textarea ?readonly=${!editable || this.saving} placeholder="Omschrijving van de factuur…" .value=${this.description} @input=${(event: Event) => (this.description = (event.target as HTMLTextAreaElement).value)}></textarea></label><label class="field wide">Interne notities<textarea ?readonly=${!editable || this.saving} placeholder="Notities voor intern gebruik…" .value=${this.notes} @input=${(event: Event) => (this.notes = (event.target as HTMLTextAreaElement).value)}></textarea></label></div><div class="actions"><span class="status" role="status">${this.status}</span>${this.invoice.status === 'draft' ? html`<button type="button" class="secondary text" ?disabled=${this.saving || this.dirty} @click=${() => void this.finalize()}>Definitief maken</button>` : ''}<button class="primary" ?disabled=${this.saving || !this.dirty} @click=${() => this.save()}>${this.saving ? 'Opslaan…' : 'Wijzigingen opslaan'}</button></div></div><aside class="panel"><h2>Overzicht</h2><div class="meta-grid"><div class="meta"><span>Type</span><strong>${invoiceKindLabel(this.invoice.kind)}</strong></div><div class="meta"><span>Job</span><strong>${job?.name || 'Niet gekoppeld'}</strong></div><div class="meta"><span>Klant</span><strong>${company?.name || 'Niet gekoppeld'}</strong></div></div><div><div class="summary"><span>Uren</span><strong>${(hoursTotal / millisecondsPerHour).toLocaleString('nl-BE', { maximumFractionDigits: 2 })} u</strong></div><div class="summary"><span>Materialen</span><strong>${materials.length} ${materials.length === 1 ? 'regel' : 'regels'}</strong></div><div class="summary"><span>Materiaal</span><strong>${euro.format(materialTotal)}</strong></div>${this.invoice.hourlyRate !== undefined ? html`<div class="summary"><span>Uurtarief excl. btw</span><strong>${euro.format(this.invoice.hourlyRate)}/u</strong></div>` : ''}${hoursTotal || laborAmount ? html`<div class="summary"><span>Werkbedrag excl. btw</span><strong>${euro.format(laborAmount)}</strong></div>` : ''}${this.invoice.jobMaterialDiscountPercent ? html`<div class="summary"><span>Materiaalkorting (${this.invoice.jobMaterialDiscountPercent}%)</span><strong>− ${euro.format(jobMaterialDiscount)}</strong></div>` : null}${discountAmount?html`<div class="summary"><span>Korting</span><strong>− ${euro.format(discountAmount)}</strong></div>`:null}${this.invoice.vatRate?html`<div class="summary"><span>Btw (${this.invoice.vatRate}%)</span><strong>${euro.format(vatAmount)}</strong></div>`:null}<div class="summary total"><span>Totaal</span><strong>${euro.format(totalAmount)}</strong></div><div class="summary"><span>Bijlagen</span><strong>${images.length}</strong></div></div>${images.length ? html`<div class="gallery">${images.map((image, index) => html`<button type="button" class="secondary" @click=${() => void this.downloadAttachment(index, image)}>Bijlage ${index + 1} downloaden</button>`)}</div>` : html`<div class="empty">Geen bijlagen bij deze factuur.</div>`}</aside></section>
      ${this.invoice.status === 'draft' ? this.renderMaterialEditor() : this.renderMaterialLines(materials, materialTotal)}
      </div>
      ${this.preview && this.dirty ? html`<p class="panel">De klantpreview toont de laatst bewaarde versie. Niet-opgeslagen wijzigingen worden niet afgedrukt.</p>` : ''}
      ${this.renderCustomerDocument(company ? { name: company.name, address: company.place?.formattedAddress } : undefined)}
    `
  }
}

customElements.define('invoice-view', InvoiceView)
