import { Router } from '@koa/router'
import { opendir, mkdir } from 'fs/promises'
import { relative, sep } from 'node:path'
import { invoices, invoicesStore, hours, hoursStore, companies, jobs, quotes } from '../database/database.js'
import multer from '@koa/multer'
import { Invoice, MaterialLine } from '../../types/index.js'
import { hasPostalAddress } from '../../helpers/place-address.js'
import { getBillableJobHours, linkedInvoiceHours } from '../helpers/invoice-hours.js'
import { invoiceDuration, invoiceLaborAmount, normalizeHourlyRate, selectInvoiceHours } from '../../helpers/invoice-labor.js'
import { requireAdmin } from '../helpers/admin-access.js'
import { hasRole } from '../helpers/roles.js'
import { readDescoCatalog, syncDescoCatalogWithTracking } from '../helpers/desco.js'
import {
  readAlelekCatalog,
  syncAlelekCatalogWithTracking,
  syncAlelekCatalogViaScraperWithTracking
} from '../helpers/alelek.js'
import { shouldSyncAlelek, shouldSyncDesco } from '../helpers/sync-tracker.js'
import {
  addToHistory,
  addToFavorites,
  removeFromFavorites,
  getFavorites,
  getHistory,
  isFavorite
} from '../helpers/material-preferences.js'
import { databasePath } from '../helpers/paths.js'
import { collectRemainingMaterials, findMaterialOverbilling, otherJobInvoices } from '../helpers/billable-materials.js'
import { normalizeInvoiceMaterials } from '../helpers/invoice-materials.js'
import { allocateMaterialDiscount, materialDiscountContext, materialSubtotal } from '../../helpers/material-discount.js'
import { findQuoteInvoiceId } from '../helpers/quote-invoices.js'
import { createKeyedQueue } from '../helpers/keyed-queue.js'

const upload = multer({
  storage: multer.diskStorage({
    filename: (req, file, cb) => {
      cb(null, file.originalname)
    },
    destination: async (req, file, cb) => {
      const dir = databasePath('invoices', new Date().getFullYear().toString(), 'images')
      try {
        const dirent = await opendir(dir)
        await dirent.close()
      } catch (error) {
        await mkdir(dir, { recursive: true })
      }
      cb(null, dir)
    }
  }),
  limits: {
    fileSize: 20 * 1024 * 1024 // 10 MB
  }
})

const router = new Router({
  prefix: '/api/invoices'
})



type ForceSyncContext = {
  query: Record<string, unknown>
  request: {
    body?: unknown
  }
}

const isForceSync = (ctx: ForceSyncContext): boolean => {
  const queryForce = typeof ctx.query.force === 'string' ? ctx.query.force.toLowerCase() : ''
  if (queryForce === '1' || queryForce === 'true' || queryForce === 'yes') return true

  const body = (ctx.request.body || {}) as { force?: unknown }
  return body.force === true || body.force === 'true' || body.force === '1'
}

router.get('/', requireAdmin, async (ctx) => {
  ctx.body = invoices
  ctx.status = 200
  ctx.set('Content-Type', 'application/json')
})

router.get('/billable/:jobId', requireAdmin, async (ctx) => {
  const jobId = ctx.params.jobId
  if (!jobs[jobId]) {
    ctx.status = 404
    ctx.body = { error: 'Job niet gevonden.' }
    return
  }
  const others = otherJobInvoices(invoices, jobId)
  ctx.body = {
    materials: collectRemainingMaterials(jobs[jobId].materials, others.flatMap((invoice) => invoice.materials || [])),
    materialDiscount: materialDiscountContext(jobs[jobId].materialDiscountPercent, others)
  }
})

router.get('/materials', async (ctx) => {
  const company = typeof ctx.query.company === 'string' ? ctx.query.company : ''
  const includePrices = String(ctx.query.includePrices || '').toLowerCase() === 'true'

  const linesByName = new Map<string, MaterialLine>()

  const setLine = (line: MaterialLine) => {
    const name = typeof line?.name === 'string' ? line.name.trim() : ''
    if (!name) return

    const key = name.toLowerCase()
    const existing = linesByName.get(key)

    if (!existing) {
      linesByName.set(key, {
        name,
        quantity: 1,
        unit: line.unit?.trim() || undefined,
        unitPrice: typeof line.unitPrice === 'number' && Number.isFinite(line.unitPrice) ? line.unitPrice : undefined,
        articleNumber: line.articleNumber?.trim() || undefined,
        productNumber: line.productNumber?.trim() || undefined,
        packagingQuantity:
          typeof line.packagingQuantity === 'number' && Number.isFinite(line.packagingQuantity)
            ? line.packagingQuantity
            : undefined
      })
      return
    }

    linesByName.set(key, {
      ...existing,
      unit: existing.unit || line.unit?.trim() || undefined,
      unitPrice:
        existing.unitPrice ??
        (typeof line.unitPrice === 'number' && Number.isFinite(line.unitPrice) ? line.unitPrice : undefined),
      articleNumber: existing.articleNumber || line.articleNumber?.trim() || undefined,
      productNumber: existing.productNumber || line.productNumber?.trim() || undefined,
      packagingQuantity:
        existing.packagingQuantity ??
        (typeof line.packagingQuantity === 'number' && Number.isFinite(line.packagingQuantity)
          ? line.packagingQuantity
          : undefined)
    })
  }

  if (!hasRole(ctx.state.userid, 'admin') && !company) {
    for (const job of Object.values(jobs)) for (const material of job.materials || []) {
      if (material.kind !== 'small-materials') setLine(material)
    }
  }
  for (const invoice of hasRole(ctx.state.userid, 'admin') ? Object.values(invoices) : []) {
    if (company && invoice.company !== company) continue
    const materials = Array.isArray(invoice.materials) ? invoice.materials : []

    for (const material of materials) {
      setLine({
        name: typeof material?.name === 'string' ? material.name : '',
        quantity: 1,
        unit: typeof material?.unit === 'string' ? material.unit : undefined,
        unitPrice: typeof material?.unitPrice === 'number' ? material.unitPrice : undefined,
        articleNumber: typeof material?.articleNumber === 'string' ? material.articleNumber : undefined,
        productNumber: typeof material?.productNumber === 'string' ? material.productNumber : undefined,
        packagingQuantity: typeof material?.packagingQuantity === 'number' ? material.packagingQuantity : undefined
      })
    }
  }

  if (company) {
    const companyName = String(companies[company]?.name || '').toLowerCase()
    if (companyName.includes('desco')) {
      const descoCatalog = await readDescoCatalog()
      for (const item of descoCatalog.items) setLine(item)
    }

    if (companyName.includes('alelek') || companyName.includes('tecmine')) {
      const alelekCatalog = await readAlelekCatalog()
      for (const item of alelekCatalog.items) setLine(item)
    }
  }

  const lines = Array.from(linesByName.values()).sort((left, right) => left.name.localeCompare(right.name))

  ctx.body = includePrices ? lines : lines.map((line) => line.name)
  ctx.status = 200
  ctx.set('Content-Type', 'application/json')
})

router.get('/materials/desco', async (ctx) => {
  const catalog = await readDescoCatalog()
  ctx.body = catalog
  ctx.status = 200
  ctx.set('Content-Type', 'application/json')
})

router.post('/materials/desco/sync', requireAdmin, async (ctx) => {
  try {
    const forced = isForceSync(ctx)
    if (!forced && !(await shouldSyncDesco())) {
      const catalog = await readDescoCatalog()
      ctx.body = {
        ok: true,
        skipped: true,
        reason: 'Desco catalog was synced less than 7 days ago. Use ?force=true to bypass.',
        source: catalog.source,
        updatedAt: catalog.updatedAt,
        count: catalog.count
      }
      ctx.status = 200
      ctx.set('Content-Type', 'application/json')
      return
    }

    const catalog = await syncDescoCatalogWithTracking()
    ctx.body = {
      ok: true,
      forced,
      source: catalog.source,
      updatedAt: catalog.updatedAt,
      count: catalog.count
    }
    ctx.status = 200
    ctx.set('Content-Type', 'application/json')
  } catch (error) {
    ctx.body = {
      ok: false,
      error: error instanceof Error ? error.message : 'Unknown Desco sync error'
    }
    ctx.status = 502
    ctx.set('Content-Type', 'application/json')
  }
})

router.get('/materials/alelek', async (ctx) => {
  const catalog = await readAlelekCatalog()
  ctx.body = catalog
  ctx.status = 200
  ctx.set('Content-Type', 'application/json')
})

router.post('/materials/alelek/sync', requireAdmin, async (ctx) => {
  try {
    const forced = isForceSync(ctx)
    if (!forced && !(await shouldSyncAlelek())) {
      const catalog = await readAlelekCatalog()
      ctx.body = {
        ok: true,
        skipped: true,
        reason: 'Alelek catalog was synced less than 7 days ago. Use ?force=true to bypass.',
        source: catalog.source,
        updatedAt: catalog.updatedAt,
        count: catalog.count
      }
      ctx.status = 200
      ctx.set('Content-Type', 'application/json')
      return
    }

    const catalog = await syncAlelekCatalogWithTracking()
    ctx.body = {
      ok: true,
      forced,
      source: catalog.source,
      updatedAt: catalog.updatedAt,
      count: catalog.count
    }
    ctx.status = 200
    ctx.set('Content-Type', 'application/json')
  } catch (error) {
    ctx.body = {
      ok: false,
      error: error instanceof Error ? error.message : 'Unknown Alelek sync error'
    }
    ctx.status = 502
    ctx.set('Content-Type', 'application/json')
  }
})

router.post('/materials/alelek/sync-scraper', requireAdmin, async (ctx) => {
  try {
    const forced = isForceSync(ctx)
    if (!forced && !(await shouldSyncAlelek())) {
      const catalog = await readAlelekCatalog()
      ctx.body = {
        ok: true,
        skipped: true,
        reason: 'Alelek catalog was synced less than 7 days ago. Use ?force=true to bypass.',
        source: catalog.source,
        updatedAt: catalog.updatedAt,
        count: catalog.count
      }
      ctx.status = 200
      ctx.set('Content-Type', 'application/json')
      return
    }

    const body = (ctx.request.body || {}) as { categoryUrls?: string[] }
    const catalog = await syncAlelekCatalogViaScraperWithTracking(body.categoryUrls)
    ctx.body = {
      ok: true,
      forced,
      source: catalog.source,
      updatedAt: catalog.updatedAt,
      count: catalog.count
    }
    ctx.status = 200
    ctx.set('Content-Type', 'application/json')
  } catch (error) {
    ctx.body = {
      ok: false,
      error: error instanceof Error ? error.message : 'Unknown Alelek scraper error'
    }
    ctx.status = 502
    ctx.set('Content-Type', 'application/json')
  }
})

const queueQuoteConversion = createKeyedQueue()
const unsavedQuoteInvoices = new Set<string>()

function markInvoiceHours(uuid: string, invoice: Invoice): boolean {
  let changed = false
  for (const { userId, prestationIds } of invoice.hours || []) {
    for (const prestationId of prestationIds || []) {
      const prestation = hours[userId]?.[prestationId]
      if (!prestation || prestation.jobId !== invoice.job || prestation.invoiceId || prestation.invoicedAt) continue
      prestation.invoiceId = uuid
      prestation.invoicedAt = Date.parse(invoice.createdAt) || Date.now()
      changed = true
    }
  }
  return changed
}

async function saveQuoteInvoice(uuid: string) {
  unsavedQuoteInvoices.add(uuid)
  await invoicesStore.put(invoices)
  await hoursStore.put(hours)
  unsavedQuoteInvoices.delete(uuid)
}

router.post('/', requireAdmin, async (ctx, next) => {
  const body = ctx.request.body as { quoteId?: unknown } | undefined
  const quoteId = typeof body?.quoteId === 'string' ? body.quoteId.trim() : ''
  if (!quoteId) return next()
  ctx.state.conversionQuoteId = quoteId
  return queueQuoteConversion(quoteId, next)
}, async (ctx) => {
  const body = (ctx.request.body || {}) as {
    name?: string
    description?: string
    invoiceImages?: string[]
    company?: string
    job?: string
    user?: string
    notes?: string
    uuid?: string
    materials?: unknown
    hourSelection?: unknown
    quoteId?: string
    laborAmount?: number
    hourlyRate?: unknown
    discountAmount?: number
    vatRate?: number
    kind?: 'standard' | 'interim' | 'final'
  }
  const quoteId = ctx.state.conversionQuoteId as string | undefined
  const quote = quoteId && Object.hasOwn(quotes, quoteId) ? quotes[quoteId] : undefined
  if (quoteId && !quote) {
    ctx.status = 404
    ctx.body = { error: 'Offerte niet gevonden.' }
    return
  }
  if (quote) {
    const existingId = findQuoteInvoiceId(quoteId, quote, invoices)
    if (existingId) {
      const content = invoices[existingId]
      const repairedHours = markInvoiceHours(existingId, content)
      if (repairedHours || unsavedQuoteInvoices.has(existingId)) await saveQuoteInvoice(existingId)
      ctx.body = { content, uuid: existingId, reused: true }
      return
    }
    if (quote.status !== 'approved') {
      ctx.status = 409
      ctx.body = { error: 'Keur de offerte goed voor je ze omzet naar een factuur.' }
      return
    }
    if (!body.company || !Object.hasOwn(companies, body.company) || companies[body.company].relationshipType === 'supplier') {
      ctx.status = 400
      ctx.body = { error: 'Kies een geldige klant voor deze offerte.' }
      return
    }
    if (!Object.hasOwn(jobs, quote.jobId)) {
      ctx.status = 409
      ctx.body = { error: 'De job van deze offerte bestaat niet meer.' }
      return
    }
  }
  const { name, description, invoiceImages, company, job, user, notes } = quote ? {
    name: quote.name,
    description: quote.description || quote.name,
    invoiceImages: [],
    company: body.company,
    job: quote.jobId,
    user: ctx.state.userid,
    notes: quote.notes
  } : body
  const materials = normalizeInvoiceMaterials(quote ? quote.materials : body.materials)
  const year = new Date().getFullYear()
  if (!name || !description || !invoiceImages || !company || !job || !user) {
    ctx.status = 400
    ctx.body = { error: 'Missing required fields' }
    return
  }
  if (!Object.hasOwn(companies, company) || companies[company].relationshipType === 'supplier') {
    ctx.status = 400
    ctx.body = { error: 'Kies een geldige klant voor de factuur.' }
    return
  }
  const billingAddress = companies[company].place
  if (!hasPostalAddress(billingAddress)) {
    ctx.status = 400
    ctx.body = { error: 'Vul eerst het adres in op de klantenfiche. Een gps-punt volstaat niet voor een factuur.' }
    return
  }
  if (!Object.hasOwn(jobs, job)) {
    ctx.status = 400
    ctx.body = { error: 'Kies een bestaande job voor de factuur.' }
    return
  }
  const others = otherJobInvoices(invoices, job)
  const hoursSnapshot = quote ? [] : selectInvoiceHours(getBillableJobHours(hours, job, linkedInvoiceHours(others)), body.hourSelection)
  if (!hoursSnapshot) {
    ctx.status = 409
    ctx.body = { error: 'Een geselecteerde registratie is intussen gewijzigd of gefactureerd. Vernieuw de uren en controleer je selectie.' }
    return
  }
  const durationMs = invoiceDuration(hoursSnapshot)
  const hourlyRate = quote ? undefined : normalizeHourlyRate(body.hourlyRate)
  const fixedLaborAmount = Number(quote ? quote.laborAmount : body.laborAmount)
  const fixedLabor = Number.isFinite(fixedLaborAmount) ? Math.max(0, fixedLaborAmount) : 0
  if (!quote && body.hourlyRate !== undefined && hourlyRate === undefined) {
    ctx.status = 400
    ctx.body = { error: 'Geef een geldig uurtarief op met maximaal twee decimalen.' }
    return
  }
  if (!quote && durationMs > 0 && hourlyRate === undefined && !fixedLabor) {
    ctx.status = 400
    ctx.body = { error: 'Vul een uurtarief in voor de factureerbare uren. Vul 0 in als je ze niet aanrekent.' }
    return
  }
  const jobMaterials = jobs[job].materials || []
  const overbilled = findMaterialOverbilling(materials, jobMaterials, collectRemainingMaterials(
    jobMaterials, others.flatMap((invoice) => invoice.materials || [])
  ))
  if (overbilled) {
    ctx.status = 409
    ctx.body = { error: `${overbilled.name}: je factureert meer dan er nog beschikbaar is voor deze job.` }
    return
  }
  const materialDiscount = materialDiscountContext(jobs[job].materialDiscountPercent, others)

  const invoice: Invoice = {
    name,
    description,
    invoiceImages,
    company,
    job,
    user,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    year,
    notes,
    materials,
    hours: hoursSnapshot,
    kind: !quote && (body.kind === 'interim' || body.kind === 'final') ? body.kind : 'standard',
    status: 'draft',
    billingCustomer: { name: companies[company].name, address: billingAddress.formattedAddress },
    quoteId,
    ...(hourlyRate !== undefined && { hourlyRate }),
    laborAmount: hourlyRate === undefined ? fixedLabor : invoiceLaborAmount(durationMs, hourlyRate),
    discountAmount: Math.max(0, Number(quote ? quote.discountAmount : body.discountAmount) || 0),
    // An accepted quote has its own negotiated amounts; do not stack the job discount.
    ...(!quote && {
      jobMaterialDiscountPercent: materialDiscount.rate,
      jobMaterialDiscountAmount: allocateMaterialDiscount(materialSubtotal(materials), materialDiscount)
    }),
    vatRate: Math.min(100, Math.max(0, Number(quote ? quote.vatRate ?? 21 : body.vatRate) || 0))
  }

  const uuid = (!quote && body.uuid) || crypto.randomUUID()
  if (Object.hasOwn(invoices, uuid)) {
    ctx.status = 409
    ctx.body = { error: 'Er bestaat al een factuur met dit nummer.' }
    return
  }

  invoices[uuid] = invoice

  markInvoiceHours(uuid, invoice)
  if (quote) await saveQuoteInvoice(uuid)
  else await Promise.all([invoicesStore.put(invoices), hoursStore.put(hours)])

  ctx.body = { content: invoice, uuid }
  ctx.status = 200
  ctx.set('Content-Type', 'application/json')
})

router.delete('/:uuid', requireAdmin, async (ctx) => {
  const uuid = ctx.params.uuid
  if (!uuid) {
    ctx.status = 400
    ctx.body = { error: 'UUID is required' }
    return
  }
  const invoice = invoices[uuid]
  if (!invoice) {
    ctx.status = 404
    ctx.body = { error: 'Factuur niet gevonden.' }
    return
  }
  if (invoice.status === 'finalized') {
    ctx.status = 409
    ctx.body = { error: 'Een definitieve factuur kan niet verwijderd worden.' }
    return
  }
  for (const line of invoice.hours || []) {
    for (const prestationId of line.prestationIds || []) {
      const prestation = hours[line.userId]?.[prestationId]
      if (prestation?.invoiceId !== uuid) continue
      delete prestation.invoiceId
      delete prestation.invoicedAt
    }
  }
  delete invoices[uuid]
  unsavedQuoteInvoices.delete(uuid)
  await Promise.all([invoicesStore.put(invoices), hoursStore.put(hours)])
  ctx.status = 204
})

router.post('/upload', requireAdmin, upload.array('files'), async (ctx) => {
  const files = (ctx.files || []) as Array<{ path: string }>
  if (!files || files.length === 0) {
    ctx.status = 400
    ctx.body = { error: 'No files uploaded' }
    return
  }
  ctx.body = files.map((file) => relative(databasePath('invoices'), file.path).split(sep).join('/'))
  ctx.status = 200
  ctx.set('Content-Type', 'application/json')
})

// Favorites endpoints
router.get('/preferences/favorites', async (ctx) => {
  ctx.body = await getFavorites()
})

router.post('/preferences/favorites', async (ctx) => {
  const material = ctx.request.body as MaterialLine
  if (!material?.name) {
    ctx.status = 400
    ctx.body = { error: 'Material name required' }
    return
  }
  await addToFavorites(material)
  ctx.status = 201
})

router.delete('/preferences/favorites/:name', async (ctx) => {
  const { name } = ctx.params
  if (!name) {
    ctx.status = 400
    ctx.body = { error: 'Name required' }
    return
  }
  await removeFromFavorites(decodeURIComponent(name))
  ctx.status = 204
})

router.get('/preferences/favorites/check/:name', async (ctx) => {
  const { name } = ctx.params
  if (!name) {
    ctx.status = 400
    ctx.body = { error: 'Name required' }
    return
  }
  ctx.body = { isFavorite: await isFavorite(decodeURIComponent(name)) }
})

// History endpoints
router.get('/preferences/history', async (ctx) => {
  ctx.body = await getHistory()
})

router.post('/preferences/history', async (ctx) => {
  const material = ctx.request.body as MaterialLine
  if (!material?.name) {
    ctx.status = 400
    ctx.body = { error: 'Material name required' }
    return
  }
  await addToHistory(material)
  ctx.status = 201
})

export default router.routes()
