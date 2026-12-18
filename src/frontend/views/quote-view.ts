import { LiteElement,html,css,property } from '@vandeurenglenn/lite'
import '@vandeurenglenn/lite-elements/icon.js'
import type { Jobs,MaterialLine,Quote,QuoteStatus,ShopProduct } from '../../types/index.js'
import { api } from '../api/client.js'
import { showToast } from '../helpers/toast.js'
import { setUnsavedChanges } from '../helpers/unsaved-changes.js'
import { mergeMaterialRows } from '../helpers/material-merge.js'
import { parseQuoteLaborPricing, quoteHourlyLaborAmount } from '../../helpers/quote-labor.js'
const labels:Record<QuoteStatus,string>={draft:'Concept',sent:'Verzonden',approved:'Goedgekeurd',rejected:'Afgewezen'}
const euro=new Intl.NumberFormat('nl-BE',{style:'currency',currency:'EUR'})
const hoursFormat = new Intl.NumberFormat('nl-BE', { maximumFractionDigits: 2 })
export class QuoteView extends LiteElement{
 @property({type:Object}) accessor jobs:Jobs={};@property({type:Object}) accessor quote:Quote|undefined
 @property({type:String}) accessor name=`Offerte ${new Date().toLocaleDateString('nl-BE')}`;@property({type:String}) accessor selectedJob='';@property({type:String}) accessor status:QuoteStatus='draft';@property({type:String}) accessor notes='';@property({type:String}) accessor validUntil='';@property({type:Array}) accessor materials:MaterialLine[]=[]
 @property({type:Number}) accessor fixedLaborAmount=0;@property({type:Number}) accessor discountAmount=0;@property({type:Number}) accessor vatRate=21
 @property({ type: String }) accessor laborMode: 'hours' | 'fixed' = 'hours'
 @property({ type: String }) accessor laborHours = ''
 @property({ type: String }) accessor laborRate = ''
 @property({type:String}) accessor description='';@property({type:Number}) accessor quantity=1;@property({type:Number}) accessor unitPrice=0;@property({type:Boolean}) accessor saving=false;@property({type:String}) accessor message=''
 @property({type:Boolean}) accessor pickerOpen=false;@property({type:String}) accessor pickerQuery='';@property({type:Array}) accessor products:ShopProduct[]=[];@property({type:Boolean}) accessor pickerLoading=false;@property({type:Object}) accessor quantities:Record<string,number>={};@property({type:String}) accessor importSource:'desco'|'alelek'='desco';@property({type:String}) accessor importText='';@property({type:Boolean}) accessor importing=false;@property({type:Array}) accessor unmatched:string[]=[]
 synced='';timer?:ReturnType<typeof setTimeout>;token=0;previousFocus?:HTMLElement
 static styles=[css`:host{display:flex;flex-direction:column;width:100%;max-width:1180px;gap:16px;padding:22px;box-sizing:border-box}h1,h2,h3,h4,p{margin:0}button,input,select,textarea{font:inherit}.print-document{display:none}.header,.panel{border:1px solid var(--app-border);border-radius:var(--app-radius-panel);background:var(--app-panel);box-shadow:var(--app-shadow-soft)}.header{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:18px 20px}.heading,.actions{display:flex;align-items:center;gap:10px}.back{display:grid;place-items:center;width:40px;height:40px;border:1px solid var(--app-border);border-radius:var(--app-radius-control);color:inherit}.eyebrow{color:var(--app-accent);font-size:.7rem}.title{display:flex;align-items:center;gap:8px;flex-wrap:wrap}h1{font-size:1.55rem;font-weight:600}.subtitle{margin-top:4px;color:var(--md-sys-color-on-surface-variant);font-size:.76rem}.dirty{padding:4px 8px;border-radius:999px;background:color-mix(in srgb,#f0a13a 13%,transparent);color:#d98b2e;font-size:.64rem}.button{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:42px;padding:0 13px;border:1px solid var(--app-border);border-radius:var(--app-radius-control);background:var(--app-panel-strong);color:inherit;font-weight:600;cursor:pointer}.button.primary{border-color:var(--app-accent-strong);background:var(--app-accent);color:var(--md-sys-color-on-primary)}.button:disabled{opacity:.5;cursor:default}.message{padding:10px 12px;border-radius:var(--app-radius-control);background:var(--app-accent-soft);color:var(--app-accent);font-size:.76rem}.layout{display:grid;grid-template-columns:310px minmax(0,1fr);gap:16px;align-items:start}.panel{padding:18px}.settings{display:flex;flex-direction:column;gap:12px;position:sticky;top:16px}.field{display:flex;flex-direction:column;gap:6px;color:var(--md-sys-color-on-surface-variant);font-size:.7rem;font-weight:600}.field input,.field select,.field textarea,.manual input{width:100%;box-sizing:border-box;border:1px solid var(--app-border);border-radius:var(--app-radius-control);background:var(--app-panel-strong);color:inherit}.field input,.field select,.manual input{height:42px;padding:0 10px}.field textarea{min-height:82px;padding:10px;resize:vertical}.financials{display:grid;grid-template-columns:1fr 1fr;gap:8px;padding-top:4px}.financials .field:last-child{grid-column:1/-1}.quote-head{display:flex;justify-content:space-between;gap:12px;padding-bottom:14px;border-bottom:1px solid var(--app-border)}.quote-head h2{font-size:1rem}.quote-head p{margin-top:4px;color:var(--md-sys-color-on-surface-variant);font-size:.72rem}.amount{color:var(--app-accent);font-size:1.25rem}.material-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:15px 0 8px}.material-head h3{font-size:.9rem}.manual{display:grid;grid-template-columns:minmax(0,1fr) 72px 100px 42px;gap:8px;padding-bottom:12px}.lines{border-top:1px solid var(--app-border)}.line{display:grid;grid-template-columns:minmax(0,1fr) 72px 100px 90px 34px;gap:8px;align-items:center;padding:10px 0;border-bottom:1px solid var(--app-border);font-size:.75rem}.line-name{min-width:0}.line-name strong,.line-name small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.line-name small{margin-top:3px;color:var(--md-sys-color-on-surface-variant);font-size:.64rem}.line input{width:100%;height:36px;box-sizing:border-box;padding:0 7px;border:1px solid var(--app-border);border-radius:9px;background:var(--app-panel-strong);color:inherit}.money{text-align:right}.delete{display:grid;place-items:center;width:32px;height:32px;border:0;border-radius:9px;background:transparent;color:var(--md-sys-color-on-surface-variant);cursor:pointer}.empty{padding:36px;text-align:center;color:var(--md-sys-color-on-surface-variant);font-size:.78rem}.totals{width:min(310px,100%);margin:14px 0 0 auto}.total-line{display:flex;justify-content:space-between;padding:5px 0;color:var(--md-sys-color-on-surface-variant);font-size:.74rem}.total-line.grand{margin-top:4px;padding-top:10px;border-top:1px solid var(--app-border);color:inherit;font-size:.9rem}.layer{position:fixed;z-index:1200;inset:0;background:rgb(0 0 0/.5)}.picker{position:absolute;inset:0 0 0 auto;display:flex;flex-direction:column;width:min(560px,94vw);background:var(--md-sys-color-surface);border-left:1px solid var(--app-border)}.picker-head{display:flex;justify-content:space-between;gap:12px;padding:18px;border-bottom:1px solid var(--app-border)}.picker-head h3{font-size:1rem}.picker-head p{margin-top:4px;color:var(--md-sys-color-on-surface-variant);font-size:.72rem}.close{width:36px;height:36px;border:1px solid var(--app-border);border-radius:10px;background:transparent;color:inherit}.tools{padding:14px}.tools input{width:100%;height:43px;padding:0 12px;box-sizing:border-box;border:1px solid var(--app-border);border-radius:var(--app-radius-control);background:var(--app-panel);color:inherit}.picker-body{flex:1;overflow:auto;padding:0 14px 14px}.products{display:flex;flex-direction:column;gap:7px}.product{display:grid;grid-template-columns:42px minmax(0,1fr) 60px auto;gap:9px;align-items:center;padding:9px;border:1px solid var(--app-border);border-radius:var(--app-radius-control);background:var(--app-panel)}.product img,.placeholder{width:42px;height:42px;object-fit:contain;border-radius:9px;background:var(--app-panel-strong)}.placeholder{display:grid;place-items:center;color:var(--app-accent)}.product-copy{min-width:0}.product-copy strong,.product-copy small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.product-copy strong{font-size:.76rem}.product-copy small{margin-top:3px;color:var(--md-sys-color-on-surface-variant);font-size:.64rem}.product input{width:60px;height:35px;box-sizing:border-box}.product button{min-height:35px;border:1px solid var(--app-accent-strong);border-radius:9px;background:var(--app-accent);color:var(--md-sys-color-on-primary)}.import{margin-top:14px;padding-top:12px;border-top:1px solid var(--app-border)}.import summary{font-size:.75rem;cursor:pointer}.import-grid{display:flex;flex-direction:column;gap:8px;margin-top:10px}.import-grid select,.import-grid textarea{width:100%;box-sizing:border-box;border:1px solid var(--app-border);border-radius:var(--app-radius-control);background:var(--app-panel);color:inherit}.import-grid select{height:40px}.import-grid textarea{min-height:80px;padding:9px}.picker-foot{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:14px;border-top:1px solid var(--app-border);font-size:.72rem}button:focus-visible,a:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible{outline:2px solid var(--app-accent);outline-offset:2px}@media(max-width:820px){:host{padding:12px}.header{padding:14px}.layout{grid-template-columns:1fr}.settings{position:static}.picker{inset:auto 0 0;width:100%;height:min(88vh,760px);border-radius:var(--app-radius-dialog) var(--app-radius-dialog) 0 0}.line{grid-template-columns:minmax(0,1fr) 65px 34px}.line .price,.line>.money{grid-column:1/3}.line>.money{text-align:left}.product{grid-template-columns:40px minmax(0,1fr) 55px}.product button{grid-column:2/4}}@media(max-width:520px){.manual{grid-template-columns:1fr 1fr}.manual input:first-child{grid-column:1/-1}.material-head{align-items:stretch;flex-direction:column}.material-head .button{width:100%}.financials{grid-template-columns:1fr}.financials .field:last-child{grid-column:auto}}@media print{:host{display:block;width:auto;max-width:none;padding:0;color:#1b1b1b;background:#fff;font-family:Arial,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}.header,.layout,.message,.layer{display:none!important}.print-document{display:block}.print-head{display:flex;align-items:flex-start;justify-content:space-between;gap:28px;padding-bottom:18px;border-bottom:3px solid #a85427}.print-brand{width:120px;height:62px;object-fit:contain;object-position:left center}.print-title{text-align:right}.print-kicker{display:block;margin-bottom:5px;color:#a85427;font-size:10px;font-weight:700;letter-spacing:.16em;text-transform:uppercase}.print-title h1{max-width:420px;font-size:24px;line-height:1.15}.print-meta{display:grid;grid-template-columns:1.5fr 1fr;gap:16px 32px;margin:24px 0 28px}.print-meta-block{display:flex;flex-direction:column;gap:3px;min-width:0}.print-meta-block.wide{grid-row:span 2}.print-label{color:#6a6a6a;font-size:9px;font-weight:700;letter-spacing:.1em;text-transform:uppercase}.print-meta-block strong{font-size:12px}.print-meta-block span:not(.print-label){font-size:11px;line-height:1.45}.print-table{width:100%;border-collapse:collapse;font-size:10px}.print-table th{padding:9px 7px;border-bottom:1px solid #777;color:#555;font-size:8px;letter-spacing:.08em;text-align:left;text-transform:uppercase}.print-table th:nth-child(n+2),.print-table td:nth-child(n+2){text-align:right}.print-table td{padding:9px 7px;border-bottom:1px solid #ddd;vertical-align:top}.print-table tr{break-inside:avoid}.print-description strong,.print-description span{display:block}.print-description span{margin-top:2px;color:#666;font-size:9px}.print-empty{padding:24px!important;text-align:center!important;color:#777}.print-summary{display:grid;grid-template-columns:minmax(0,1fr) 245px;gap:28px;margin-top:22px;break-inside:avoid}.print-notes h2{margin-bottom:7px;font-size:11px}.print-notes p{white-space:pre-wrap;color:#555;font-size:10px;line-height:1.55}.print-totals{border-top:1px solid #777}.print-total{display:flex;justify-content:space-between;gap:16px;padding:5px 2px;font-size:10px}.print-total.grand{margin-top:5px;padding-top:10px;border-top:2px solid #a85427;font-size:14px}.print-footer{margin-top:42px;padding-top:10px;border-top:1px solid #ddd;color:#777;font-size:8px;text-align:center}}`]
 connectedCallback(){super.connectedCallback();queueMicrotask(()=>this.syncQuote())}
 quoteMarker(quote:Quote){return quote.id||`${quote.createdAt||''}:${quote.updatedAt||''}:${quote.name}`}
 syncQuote(quote=this.quote){if(quote&&this.quoteMarker(quote)!==this.synced)this.load(quote)}
 onChange(key:string,value:unknown){if(key==='quote'&&value)this.syncQuote(value as Quote);queueMicrotask(()=>{if(this.isConnected)setUnsavedChanges('quote',this.dirty)})}
 disconnectedCallback(){this.token++;clearTimeout(this.timer);setUnsavedChanges('quote',false);super.disconnectedCallback()}
 load(q:Quote){this.synced=this.quoteMarker(q);this.name=q.name;this.selectedJob=q.jobId;this.status=q.status;this.notes=q.notes||'';this.validUntil=q.validUntil||'';this.materials=structuredClone(q.materials||[]);this.fixedLaborAmount=q.laborAmount||0;this.laborMode=q.laborPricing||!q.laborAmount?'hours':'fixed';this.laborHours=q.laborPricing?String(q.laborPricing.hours).replace('.',','):'';this.laborRate=q.laborPricing?String(q.laborPricing.hourlyRate).replace('.',','):'';this.discountAmount=q.discountAmount||0;this.vatRate=q.vatRate??21}

 get laborPricing() {
   return this.laborMode === 'hours' ? parseQuoteLaborPricing(this.laborHours, this.laborRate) : undefined
 }

 get laborAmount() {
   const pricing = this.laborPricing
   return this.laborMode === 'fixed' ? this.fixedLaborAmount : pricing ? quoteHourlyLaborAmount(pricing) : 0
 }

 get laborDirty() {
   const original = this.quote?.laborPricing
   if (this.laborMode === 'fixed') return !!original || this.fixedLaborAmount !== (this.quote?.laborAmount || 0)
   if (!original) return Boolean(this.quote?.laborAmount || this.laborHours.trim() || this.laborRate.trim())
   const draft = this.laborPricing
   return draft?.hours !== original.hours || draft?.hourlyRate !== original.hourlyRate
 }
 get materialTotal(){return this.materials.reduce((sum,item)=>sum+item.quantity*(item.unitPrice||0),0)}get subtotal(){return this.materialTotal+this.laborAmount}get net(){return Math.max(0,this.subtotal-this.discountAmount)}get vat(){return this.net*this.vatRate/100}get total(){return this.net+this.vat}
 get dirty(){if(!this.quote)return Boolean(this.selectedJob||this.materials.length||this.notes||this.laborHours.trim()||this.laborRate.trim()||this.laborAmount||this.discountAmount);return this.name.trim()!==this.quote.name||this.selectedJob!==this.quote.jobId||this.status!==this.quote.status||this.notes.trim()!==(this.quote.notes||'')||this.validUntil!==(this.quote.validUntil||'')||this.laborDirty||this.discountAmount!==(this.quote.discountAmount||0)||this.vatRate!==(this.quote.vatRate??21)||JSON.stringify(this.materials)!==JSON.stringify(this.quote.materials||[])}
 merge(incoming:MaterialLine[]){this.materials=mergeMaterialRows(this.materials,incoming)}
 addManual(){const name=this.description.trim();if(!name||this.quantity<=0||this.unitPrice<0)return showToast('Controleer omschrijving, aantal en prijs.');this.merge([{name,quantity:this.quantity,unitPrice:this.unitPrice}]);this.description='';this.quantity=1;this.unitPrice=0}
 update(index:number,key:'quantity'|'unitPrice',value:number){this.materials=this.materials.map((item,current)=>current===index?{...item,[key]:Number.isFinite(value)&&value>=0?value:0}:item)}
 async save(){
   if(this.saving)return
   if(!this.name.trim()||!this.selectedJob)return showToast('Geef een naam en kies een job.')
   const laborPricing = this.laborPricing
   if(this.laborMode === 'hours' && !laborPricing && (this.laborHours.trim() || this.laborRate.trim())) {
     return showToast('Vul het aantal uren én het uurtarief in, met maximaal twee decimalen.')
   }
   this.saving=true
   this.message=''
   const route=location.hash
   const input={name:this.name.trim(),jobId:this.selectedJob,status:this.status,materials:this.materials,notes:this.notes.trim(),validUntil:this.validUntil,laborPricing:laborPricing || null,laborAmount:this.laborAmount,discountAmount:this.discountAmount,vatRate:this.vatRate}
   try{
     const saved=this.quote?.id?await api.updateQuote(this.quote.id,input):await api.createQuote(input)
     if(!this.isConnected||location.hash!==route)return
     this.quote=saved
     this.load(saved)
     setUnsavedChanges('quote',false)
     this.message='Offerte opgeslagen.'
     if(!new URLSearchParams(route.split('?')[1]).get('selected')){
       history.replaceState(null,'',`#!/quote?selected=${encodeURIComponent(saved.id)}`)
       this.dispatchEvent(new Event('quote-url-replaced'))
     }
   }catch(error){
     this.message=error instanceof Error?`Opslaan mislukt: ${error.message}`:'Opslaan mislukt.'
   }finally{this.saving=false}
 }
 async openPicker(){this.previousFocus=document.activeElement as HTMLElement;this.pickerOpen=true;requestAnimationFrame(()=>this.shadowRoot?.querySelector<HTMLInputElement>('.tools input')?.focus());await this.loadProducts()}
 closePicker(){this.pickerOpen=false;this.token++;clearTimeout(this.timer);requestAnimationFrame(()=>this.previousFocus?.focus())}
 search(event:Event){this.pickerQuery=(event.target as HTMLInputElement).value;this.token++;this.pickerLoading=true;if(this.timer)clearTimeout(this.timer);this.timer=setTimeout(()=>void this.loadProducts(),220)}
 async loadProducts(){const token=++this.token;this.pickerLoading=true;try{const result=await api.getShopProducts(this.pickerQuery.trim()||undefined,{limit:24,popular:!this.pickerQuery.trim()});if(token===this.token)this.products=result.products}catch(error){if(token!==this.token)return;this.products=[];console.error(error);showToast('Materialen laden mislukt.')}finally{if(token===this.token)this.pickerLoading=false}}
 addProduct(product:ShopProduct){const quantity=this.quantities[product.id]||1;this.merge([{name:product.name,quantity,unit:product.unit,unitPrice:product.price,articleNumber:product.articleNumber,productNumber:product.productNumber,packagingQuantity:product.packagingQuantity,description:product.description,image:product.image}]);void api.addToHistory({name:product.name,quantity,unit:product.unit,unitPrice:product.price,articleNumber:product.articleNumber});showToast(`${product.name} toegevoegd.`)}
 async importCart(){if(!this.importText.trim())return showToast('Plak eerst winkelwagenregels.');this.importing=true;try{const result=await api.importShopCart(this.importSource,this.importText.trim());this.merge(result.materials);this.unmatched=result.unmatched;showToast(`${result.materials.length} regels geïmporteerd.`)}catch(error){console.error(error);showToast('Importeren mislukt.')}finally{this.importing=false}}
 pickerKey(event:KeyboardEvent){if(event.key==='Escape'){event.preventDefault();this.closePicker();return}if(event.key!=='Tab')return;const items=Array.from(this.shadowRoot?.querySelectorAll<HTMLElement>('.picker button,.picker input,.picker select,.picker textarea,.picker summary')||[]).filter(item=>!item.hasAttribute('disabled'));if(!items.length)return;const first=items[0],last=items.at(-1)!;if(event.shiftKey&&this.shadowRoot?.activeElement===first){event.preventDefault();last.focus()}else if(!event.shiftKey&&this.shadowRoot?.activeElement===last){event.preventDefault();first.focus()}}
 formatDate(value?:string){if(!value)return '—';const date=new Date(value.length===10?`${value}T12:00:00`:value);return Number.isFinite(date.getTime())?date.toLocaleDateString('nl-BE'):'—'}
 renderPrintDocument(){const job=this.jobs[this.selectedJob];const date=this.quote?.createdAt||new Date().toISOString();const reference=this.quote?.id?String(this.quote.id).slice(0,8).toUpperCase():'CONCEPT';return html`<article class="print-document" aria-hidden="true"><header class="print-head"><img class="print-brand" src="/assets/dimac.svg" alt="Dimac" /><div class="print-title"><span class="print-kicker">Offerte</span><h1>${this.name||'Naamloze offerte'}</h1></div></header><section class="print-meta"><div class="print-meta-block wide"><span class="print-label">Klant / werf</span><strong>${job?.name||'Nog geen job geselecteerd'}</strong><span>${job?.place?.formattedAddress||'Adres niet beschikbaar'}</span></div><div class="print-meta-block"><span class="print-label">Offertedatum</span><strong>${this.formatDate(date)}</strong></div><div class="print-meta-block"><span class="print-label">Geldig tot</span><strong>${this.formatDate(this.validUntil)}</strong></div><div class="print-meta-block"><span class="print-label">Referentie</span><strong>${reference}</strong></div><div class="print-meta-block"><span class="print-label">Status</span><strong>${labels[this.status]}</strong></div></section><table class="print-table"><thead><tr><th>Omschrijving</th><th>Aantal</th><th>Eenheidsprijs</th><th>Totaal</th></tr></thead><tbody>${this.materials.map(item=>html`<tr><td class="print-description"><strong>${item.name}</strong>${item.articleNumber||item.description?html`<span>${item.articleNumber||item.description}</span>`:''}</td><td>${item.quantity}${item.unit?` ${item.unit}`:''}</td><td>${euro.format(item.unitPrice||0)}</td><td>${euro.format(item.quantity*(item.unitPrice||0))}</td></tr>`)}${(this.laborAmount>0||this.laborPricing)?html`<tr><td class="print-description"><strong>Werkuren en uitvoering</strong></td><td>${this.laborPricing ? `${hoursFormat.format(this.laborPricing.hours)} u` : 1}</td><td>${euro.format(this.laborPricing?.hourlyRate ?? this.laborAmount)}</td><td>${euro.format(this.laborAmount)}</td></tr>`:''}${!this.materials.length&&!this.laborAmount&&!this.laborPricing?html`<tr><td class="print-empty" colspan="4">Nog geen offertelijnen.</td></tr>`:''}</tbody></table><section class="print-summary"><div class="print-notes">${this.notes?html`<h2>Opmerkingen</h2><p>${this.notes}</p>`:''}</div><div class="print-totals"><div class="print-total"><span>Subtotaal</span><strong>${euro.format(this.subtotal)}</strong></div>${this.discountAmount?html`<div class="print-total"><span>Korting</span><strong>− ${euro.format(this.discountAmount)}</strong></div>`:''}<div class="print-total"><span>Btw (${this.vatRate}%)</span><strong>${euro.format(this.vat)}</strong></div><div class="print-total grand"><span>Totaal</span><strong>${euro.format(this.total)}</strong></div></div></section><footer class="print-footer">Deze offerte is geldig tot ${this.formatDate(this.validUntil)}.</footer></article>`}
 renderPicker(){return html`<div class="layer" @click=${(event:Event)=>{if(event.target===event.currentTarget)this.closePicker()}}><aside class="picker" role="dialog" aria-modal="true" aria-label="Materiaal toevoegen" @keydown=${(event:KeyboardEvent)=>this.pickerKey(event)}><header class="picker-head"><div><h3>Materiaal toevoegen</h3><p>Zoek in Desco en Alelek of kies een vaak gebruikt artikel.</p></div><button class="close" aria-label="Sluiten" @click=${()=>this.closePicker()}><custom-icon icon="close"></custom-icon></button></header><div class="tools"><input type="search" aria-label="Materiaal zoeken" placeholder="Zoek naam, merk of artikelnummer…" .value=${this.pickerQuery} @input=${(event:Event)=>this.search(event)} /></div><div class="picker-body">${this.pickerLoading?html`<div class="empty">Materialen laden…</div>`:this.products.length?html`<div class="products">${this.products.map(product=>html`<article class="product">${product.image?html`<img src=${product.image} alt="" loading="lazy" />`:html`<span class="placeholder">${product.source==='desco'?'D':'A'}</span>`}<div class="product-copy"><strong>${product.name}</strong><small>${product.articleNumber||product.productNumber||product.source} · ${euro.format(product.price)}</small></div><input type="number" min="1" aria-label=${`Aantal ${product.name}`} .value=${String(this.quantities[product.id]||1)} @input=${(event:Event)=>(this.quantities={...this.quantities,[product.id]:Math.max(1,Number((event.target as HTMLInputElement).value)||1)})} /><button @click=${()=>this.addProduct(product)}>Toevoegen</button></article>`)}</div>`:html`<div class="empty">Geen materialen gevonden.</div>`}<details class="import"><summary>Winkelwagen importeren</summary><div class="import-grid"><select aria-label="Leverancier" .value=${this.importSource} @change=${(event:Event)=>(this.importSource=(event.target as HTMLSelectElement).value as 'desco'|'alelek')}><option value="desco">Desco</option><option value="alelek">Alelek</option></select><textarea aria-label="Winkelwagenregels" placeholder="Plak artikelnummer, omschrijving en aantal…" .value=${this.importText} @input=${(event:Event)=>(this.importText=(event.target as HTMLTextAreaElement).value)}></textarea><button class="button" ?disabled=${this.importing} @click=${()=>this.importCart()}>${this.importing?'Importeren…':'Importeren'}</button>${this.unmatched.length?html`<p>${this.unmatched.length} regels niet herkend.</p>`:''}</div></details></div><footer class="picker-foot"><span>${this.materials.length} regels · ${euro.format(this.total)}</span><button class="button primary" @click=${()=>this.closePicker()}>Klaar</button></footer></aside></div>`}
 render() {
   const job = this.jobs[this.selectedJob]
   const jobs = Object.entries(this.jobs || {}).filter(([id, item]) => id === this.selectedJob || (item.status !== 'completed' && !item.archivedAt))
   const read = (event: Event) => (event.target as HTMLInputElement).value
   const money = (event: Event) => Math.max(0, Number(read(event)) || 0)
   return html`
     ${this.renderPrintDocument()}
     <header class="header">
       <div class="heading">
         <a class="back" href="#!/quotes" aria-label="Terug naar offertes"><custom-icon icon="arrow_back"></custom-icon></a>
         <div class="heading-copy">
           <span class="eyebrow">${this.quote ? labels[this.status] : 'Nieuwe offerte'}</span>
           <h1>${this.name || 'Naamloze offerte'}</h1>
           <p class="subtitle">${job?.name || 'Nog geen job geselecteerd'}</p>
         </div>
       </div>
       <div class="actions">
         <button class="button print" aria-label="Offerte afdrukken" @click=${() => window.print()}><custom-icon icon="print"></custom-icon></button>
         <button class="button primary" ?disabled=${this.saving || !this.dirty} @click=${() => this.save()}><custom-icon icon="save"></custom-icon>${this.saving ? 'Opslaan…' : 'Opslaan'}</button>
       </div>
     </header>
     ${this.message ? html`<div class="message" role="status">${this.message}</div>` : ''}
     <section class="layout">
       <aside class="panel settings" aria-labelledby="quote-details">
         <h2 id="quote-details">Offertegegevens</h2>
         <label class="field">Offertenaam<input .value=${this.name} @input=${(event: Event) => { this.name = read(event) }}></label>
         <label class="field">Job<select @change=${(event: Event) => { this.selectedJob = read(event) }}>
           <option value="" ?selected=${!this.selectedJob}>Kies een job</option>${jobs.map(([id, item]) => html`<option value=${id} ?selected=${id === this.selectedJob}>${item.name}</option>`)}
         </select></label>
         <div class="details-pair">
           <label class="field">Status<select @change=${(event: Event) => { this.status = read(event) as QuoteStatus }}>${Object.entries(labels).map(([value, label]) => html`<option value=${value} ?selected=${value === this.status}>${label}</option>`)}</select></label>
           <label class="field">Geldig tot<input type="date" .value=${this.validUntil} @input=${(event: Event) => { this.validUntil = read(event) }}></label>
         </div>
         <div class="quote-labor" role="group" aria-labelledby="quote-labor-title">
           <h3 id="quote-labor-title">Werk</h3>
           <label class="field">Berekening<select @change=${(event: Event) => { this.laborMode = read(event) === 'fixed' ? 'fixed' : 'hours' }}>
             <option value="hours" ?selected=${this.laborMode === 'hours'}>Uren × uurtarief</option>
             <option value="fixed" ?selected=${this.laborMode === 'fixed'}>Vast werkbedrag</option>
           </select></label>
           ${this.laborMode === 'hours' ? html`<div class="details-pair">
             <label class="field">Aantal uren<input type="text" inputmode="decimal" placeholder="bv. 3,5" .value=${this.laborHours} @input=${(event: Event) => { this.laborHours = read(event) }}></label>
             <label class="field">Uurtarief (€/uur)<input type="text" inputmode="decimal" placeholder="bv. 65,00" .value=${this.laborRate} @input=${(event: Event) => { this.laborRate = read(event) }}></label>
           </div>` : html`<label class="field">Werkbedrag (€)<input type="number" min="0" step="0.01" .value=${String(this.fixedLaborAmount)} @input=${(event: Event) => { this.fixedLaborAmount = money(event) }}></label>`}
           <div class="total-line"><span>Werk excl. btw</span><strong aria-live="polite">${euro.format(this.laborAmount)}</strong></div>
         </div>
         <details class="quote-extra" ?open=${Boolean(this.quote?.notes || this.quote?.discountAmount || (this.quote?.vatRate ?? 21) !== 21)}>
           <summary>Korting, btw en notities</summary>
           <div class="financials">
             <label class="field">Vaste korting (€)<input type="number" min="0" step="0.01" .value=${String(this.discountAmount)} @input=${(event: Event) => { this.discountAmount = money(event) }}></label>
             <label class="field">Btw (%)<input type="number" min="0" max="100" step="0.01" .value=${String(this.vatRate)} @input=${(event: Event) => { this.vatRate = Math.min(100, money(event)) }}></label>
           </div>
           <label class="field">Notities<textarea .value=${this.notes} @input=${(event: Event) => { this.notes = (event.target as HTMLTextAreaElement).value }}></textarea></label>
         </details>
       </aside>
       <section class="panel material-panel" aria-labelledby="quote-material">
         <div class="quote-head">
           <div><h2 id="quote-material">Materialen</h2><p>${this.materials.length} ${this.materials.length === 1 ? 'regel' : 'regels'}</p></div>
           <button type="button" class="button" @click=${() => this.openPicker()}><custom-icon icon="add_shopping_cart"></custom-icon>Materiaal kiezen</button>
         </div>
         <details class="manual-details"><summary>Vrije materiaalregel toevoegen</summary>
           <div class="manual">
             <label class="field">Omschrijving<input .value=${this.description} @input=${(event: Event) => { this.description = read(event) }}></label>
             <label class="field">Aantal<input type="number" min="0.01" step="any" .value=${String(this.quantity)} @input=${(event: Event) => { this.quantity = Number(read(event)) }}></label>
             <label class="field">Stukprijs (€)<input type="number" min="0" step="0.01" .value=${String(this.unitPrice)} @input=${(event: Event) => { this.unitPrice = Number(read(event)) }}></label>
             <button type="button" class="button" aria-label="Regel toevoegen" @click=${() => this.addManual()}><custom-icon icon="add"></custom-icon></button>
           </div>
         </details>
         ${this.materials.length ? html`<div class="lines">${this.materials.map((item, index) => html`<div class="line">
           <div class="line-name"><strong>${item.name}</strong><small>${[item.articleNumber, item.unit].filter(Boolean).join(' · ') || 'Vrije regel'}</small></div>
           <label class="field">Aantal<input type="number" min="0.01" step="any" aria-label=${`Aantal ${item.name}`} .value=${String(item.quantity)} @input=${(event: Event) => this.update(index, 'quantity', Number(read(event)))}></label>
           <label class="field">Stukprijs<input class="price" type="number" min="0" step="0.01" aria-label=${`Stukprijs ${item.name}`} .value=${String(item.unitPrice || 0)} @input=${(event: Event) => this.update(index, 'unitPrice', Number(read(event)))}></label>
           <strong class="money">${euro.format(item.quantity * (item.unitPrice || 0))}</strong>
           <button type="button" class="delete" aria-label=${`${item.name} verwijderen`} @click=${() => { this.materials = this.materials.filter((_, i) => i !== index) }}><custom-icon icon="delete"></custom-icon></button>
         </div>`)}</div>` : html`<div class="empty">Voeg een shopproduct of een vrije materiaalregel toe.</div>`}
         <div class="totals">
           <div class="total-line"><span>Materiaal</span><strong>${euro.format(this.materialTotal)}</strong></div>
           <div class="total-line"><span>Werk</span><strong>${euro.format(this.laborAmount)}</strong></div>
           <div class="total-line"><span>Korting</span><strong>− ${euro.format(this.discountAmount)}</strong></div>
           <div class="total-line"><span>Btw (${this.vatRate}%)</span><strong>${euro.format(this.vat)}</strong></div>
           <div class="total-line grand"><span>Totaal incl. btw</span><strong>${euro.format(this.total)}</strong></div>
         </div>
       </section>
     </section>
     ${this.pickerOpen ? this.renderPicker() : ''}
   `
 }
}
QuoteView.styles = [...QuoteView.styles, css`
  @media screen {
    .header,.panel { box-shadow:none; min-width:0; }
    .heading,.heading-copy { min-width:0; }
    .heading h1 { overflow-wrap:anywhere; }
    .back { flex:none; }
    .eyebrow { color:var(--app-accent-label); }
    .settings { position:static; }
    .settings h2 { font-size:1rem; }
    .quote-labor { display:grid; gap:9px; border-top:1px solid var(--app-border); padding-top:11px; }
    .quote-labor h3 { font-size:.92rem; }
    .details-pair { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr); gap:8px; }
    .details-pair input,.details-pair select { min-width:0; }
    .quote-extra,.manual-details { border-top:1px solid var(--app-border); }
    .quote-extra summary,.manual-details summary { padding:12px 0; cursor:pointer; color:var(--app-accent-label); font-size:.8rem; }
    .manual-details { border-top:0; }
    .quote-extra .field:has(textarea) { margin-top:10px; }
    .quote-head { align-items:center; flex-wrap:wrap; }
    .manual,.line { align-items:end; }
    .line { grid-template-columns:minmax(0,1.3fr) minmax(54px,.55fr) minmax(68px,.65fr) minmax(max-content,.5fr) 40px; }
    .line-name { align-self:center; }
    .line-name strong,.line-name small { white-space:normal; overflow-wrap:anywhere; }
    .money { align-self:center; font-variant-numeric:tabular-nums; }
    .delete { width:40px; height:40px; }
    .totals { padding:10px 12px; border:1px solid var(--app-border); border-radius:10px; box-sizing:border-box; background:var(--md-sys-color-surface); font-variant-numeric:tabular-nums; }
    .total-line.grand strong { color:var(--app-accent-label); }
  }
  @media screen and (max-width:820px) {
    .header { align-items:stretch; flex-direction:column; }
    .actions { display:grid; grid-template-columns:44px minmax(0,1fr); width:100%; }
    .actions .button { width:100%; box-sizing:border-box; }
  }
  @media screen and (max-width:620px) {
    .manual { grid-template-columns:minmax(0,1fr) minmax(0,1fr) 44px; }
    .manual .field:first-child { grid-column:1/-1; }
    .line { grid-template-columns:minmax(0,1fr) minmax(0,1fr) minmax(max-content,.85fr) 40px; }
    .line-name { grid-column:1/-1; }
    .line input,.field input,.field select,.field textarea,.tools input,.product input,.import-grid textarea,.import-grid select { font-size:16px; }
    .picker { box-sizing:border-box; }
    .picker-body { min-height:0; overscroll-behavior:contain; }
    .picker-foot { flex-wrap:wrap; padding-bottom:max(14px, env(safe-area-inset-bottom)); }
  }
`]
customElements.define('quote-view',QuoteView)
