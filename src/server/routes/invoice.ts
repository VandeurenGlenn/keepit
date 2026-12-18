import { Router } from '@koa/router'
import { createReadStream } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import { sep } from 'node:path'

import { invoices, invoicesStore, jobs } from '../database/database.js'
import { collectRemainingMaterials, findMaterialOverbilling, otherJobInvoices } from '../helpers/billable-materials.js'
import { normalizeInvoiceMaterials } from '../helpers/invoice-materials.js'
import { allocateMaterialDiscount, materialDiscountContext, materialSubtotal } from '../../helpers/material-discount.js'
import { databasePath } from '../helpers/paths.js'
import { invoiceAttachmentPath } from '../helpers/invoice-attachment.js'
import { requireAdmin } from '../helpers/admin-access.js'
import { canSetInvoiceHourlyRate, invoiceDuration, invoiceLaborAmount, normalizeHourlyRate } from '../../helpers/invoice-labor.js'

const router = new Router({
  prefix: '/api/invoice'
})
router.use(requireAdmin)

router.get('/:uuid/attachment/:index', async (ctx) => {
  const index = Number(ctx.params.index)
  const invoice = Object.hasOwn(invoices, ctx.params.uuid) ? invoices[ctx.params.uuid] : undefined
  const reference = Number.isSafeInteger(index) && index >= 0 ? invoice?.invoiceImages?.[index] : undefined
  const attachment = invoiceAttachmentPath(reference)
  if (attachment) {
    try {
      const root = await realpath(databasePath('invoices'))
      const file = await realpath(databasePath('invoices', attachment.year, 'images', attachment.filename))
      if (file.startsWith(root + sep)) {
        const info = await stat(file)
        if (info.isFile()) {
          ctx.type = 'application/octet-stream'
          ctx.attachment(attachment.filename)
          ctx.length = info.size
          ctx.set('Cache-Control', 'private, no-store')
          ctx.body = createReadStream(file)
          return
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }
  ctx.status = 404
  ctx.body = { error: 'Factuurbijlage niet gevonden.' }
})


router.get('/:uuid', async (ctx) => {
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
  ctx.body = invoice.status === 'draft' ? {
    ...invoice,
    editMaterialDiscount: materialDiscountContext(invoice.jobMaterialDiscountPercent, otherJobInvoices(invoices, invoice.job, uuid))
  } : invoice
  ctx.status = 200
  ctx.set('Content-Type', 'application/json')
})

router.patch('/:uuid', async (ctx) => {
  const uuid = ctx.params.uuid
  if (!uuid) {
    ctx.status = 400
    ctx.body = { error: 'UUID is required' }
    return
  }

  if (!invoices[uuid]) {
    ctx.status = 404
    ctx.body = { error: 'Invoice not found' }
    return
  }

  const payload = (ctx.request.body || {}) as {
    name?: string
    description?: string
    notes?: string
    materials?: unknown
    hourlyRate?: unknown
    status?: unknown
    expectedUpdatedAt?: string
  }
  const current = invoices[uuid]
  if (payload.expectedUpdatedAt !== undefined && payload.expectedUpdatedAt !== current.updatedAt) {
    ctx.status = 409
    ctx.body = { error: 'De factuur is intussen gewijzigd. Vernieuw de pagina voor je verdergaat.' }
    return
  }
  if (current.status === 'finalized') {
    if (payload.status === 'finalized' && Object.keys(payload).every((key) => key === 'status' || key === 'expectedUpdatedAt')) {
      ctx.body = { content: current, uuid }
      return
    }
    ctx.status = 409
    ctx.body = { error: 'Deze factuur is definitief. Pas het bewaarde document niet rechtstreeks aan.' }
    return
  }
  if (payload.status !== undefined && (payload.status !== 'finalized' || current.status !== 'draft')) {
    ctx.status = 409
    ctx.body = { error: 'Alleen een conceptfactuur kan definitief worden gemaakt.' }
    return
  }

  const nextName = typeof payload.name === 'string' && payload.name.trim() ? payload.name.trim() : invoices[uuid].name
  const nextDescription =
    typeof payload.description === 'string' ? payload.description : invoices[uuid].description || ''
  const nextNotes = typeof payload.notes === 'string' ? payload.notes : invoices[uuid].notes || ''
  const hourlyRate = normalizeHourlyRate(payload.hourlyRate)
  if (payload.hourlyRate !== undefined) {
    if (hourlyRate === undefined) {
      ctx.status = 400
      ctx.body = { error: 'Geef een geldig uurtarief op met maximaal twee decimalen.' }
      return
    }
    if (!canSetInvoiceHourlyRate(current)) {
      ctx.status = 409
      ctx.body = { error: 'Voor deze factuur kan geen uurtarief worden ingesteld.' }
      return
    }
  }
  let nextMaterials = current.materials || []
  let jobMaterialDiscountAmount = current.jobMaterialDiscountAmount
  if (payload.materials !== undefined) {
    if (current.status !== 'draft') {
      ctx.status = 409
      ctx.body = { error: 'Materiaalregels kunnen alleen op een conceptfactuur worden gewijzigd.' }
      return
    }
    if (!Array.isArray(payload.materials)) {
      ctx.status = 400
      ctx.body = { error: 'Geef een geldige materiaallijst op.' }
      return
    }
    nextMaterials = normalizeInvoiceMaterials(payload.materials)
    if (nextMaterials.length !== payload.materials.length) {
      ctx.status = 400
      ctx.body = { error: 'Controleer de materiaalregels.' }
      return
    }
    const job = Object.hasOwn(jobs, current.job) ? jobs[current.job] : undefined
    if (!job) {
      ctx.status = 409
      ctx.body = { error: 'De gekoppelde job ontbreekt; de factureerbare materialen kunnen niet gecontroleerd worden.' }
      return
    }
    const others = otherJobInvoices(invoices, current.job, uuid)
    const jobMaterials = job.materials || []
    const overbilled = findMaterialOverbilling(nextMaterials, jobMaterials, collectRemainingMaterials(
      jobMaterials, others.flatMap((invoice) => invoice.materials || [])
    ))
    if (overbilled) {
      ctx.status = 409
      ctx.body = { error: `${overbilled.name}: je factureert meer dan er nog beschikbaar is voor deze job.` }
      return
    }
    if (current.jobMaterialDiscountPercent !== undefined) {
      jobMaterialDiscountAmount = allocateMaterialDiscount(materialSubtotal(nextMaterials), materialDiscountContext(current.jobMaterialDiscountPercent, others))
    }
  }

  invoices[uuid] = {
    ...invoices[uuid],
    name: nextName,
    description: nextDescription,
    notes: nextNotes,
    materials: nextMaterials,
    jobMaterialDiscountAmount,
    ...(payload.status === 'finalized' && { status: 'finalized' as const }),
    ...(hourlyRate !== undefined && {
      hourlyRate,
      laborAmount: invoiceLaborAmount(invoiceDuration(current.hours), hourlyRate)
    }),
    updatedAt: new Date(Math.max(Date.now(), (Date.parse(current.updatedAt) || 0) + 1)).toISOString()
  }

  await invoicesStore.put(invoices)

  ctx.body = { content: invoices[uuid].status === 'draft' ? {
    ...invoices[uuid],
    editMaterialDiscount: materialDiscountContext(invoices[uuid].jobMaterialDiscountPercent, otherJobInvoices(invoices, invoices[uuid].job, uuid))
  } : invoices[uuid], uuid }
  ctx.status = 200
  ctx.set('Content-Type', 'application/json')
})

export default router.routes()
