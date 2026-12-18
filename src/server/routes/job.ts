import { Router } from '@koa/router'

import { companies, hours, invoices, jobs, planning, users } from './../database/database.js'
import { jobsStore } from './../database/database.js'
import { hasRole } from '../helpers/roles.js'
import { jobArchiveBlockers } from '../helpers/business-links.js'
import { appendJobNote } from '../helpers/job-notes.js'
import { setMaterialPlacement } from '../../helpers/material-placement.js'
import { requireAdmin } from '../helpers/admin-access.js'
import { jobBillingReview } from '../helpers/job-billing-review.js'
import { getBillableJobHours, linkedInvoiceHours } from '../helpers/invoice-hours.js'
import { otherJobInvoices } from '../helpers/billable-materials.js'
import type { Place } from '../../types/index.js'
import { isGpsPoint, isValidJobPlace, makeGpsPoint } from '../../helpers/place-address.js'

const router = new Router({
  prefix: '/api/job'
})

router.post('/:uuid/notes', async (ctx) => {
  const id = ctx.params.uuid
  const job = Object.hasOwn(jobs, id) ? jobs[id] : undefined
  const actor = ctx.state.userid as string
  const user = Object.hasOwn(users, actor) ? users[actor] : undefined
  if (!user) {
    ctx.status = 403
    ctx.body = { error: 'Meld je aan om een notitie toe te voegen.' }
    return
  }
  if (!job) {
    ctx.status = 404
    ctx.body = { error: 'Job niet gevonden.' }
    return
  }
  const body = (ctx.request.body || {}) as { id?: unknown; text?: unknown }
  const text = typeof body.text === 'string' ? body.text.trim() : ''
  if (typeof body.id !== 'string' || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(body.id) ||
      !text || text.length > 4000) {
    ctx.status = 400
    ctx.body = { error: 'Schrijf een notitie van maximaal 4000 tekens.' }
    return
  }
  const now = new Date().toISOString()
  const result = appendJobNote(job.notes || [], { id: body.id, text, createdAt: now, author: actor, authorName: user.name })
  if (!result) {
    ctx.status = 409
    ctx.body = { error: 'Deze notitie kon niet opnieuw worden ingediend.' }
    return
  }
  if (result.created) {
    job.notes = result.notes
    job.updatedAt = now
  }
  // Retry persistence even when the ID already exists: the previous write may have failed.
  await jobsStore.put(jobs)
  ctx.status = result.created ? 201 : 200
  ctx.body = { notes: jobs[id].notes || [] }
})

router.get('/:uuid/billing-review', requireAdmin, (ctx) => {
  const id = ctx.params.uuid
  if (!Object.hasOwn(jobs, id)) { ctx.status = 404; ctx.body = { error: 'Job niet gevonden.' }; return }
  ctx.body = jobBillingReview(id, jobs[id], hours, invoices)
})

router.get('/:uuid/completion-check', requireAdmin, (ctx) => {
  const job = Object.hasOwn(jobs, ctx.params.uuid) ? jobs[ctx.params.uuid] : undefined
  if (!job) { ctx.status = 404; ctx.body = { error: 'Job not found' }; return }
  const uninvoiced = Object.values(getBillableJobHours(hours, ctx.params.uuid, linkedInvoiceHours(otherJobInvoices(invoices, ctx.params.uuid)))).flat().length
  const blockers = jobArchiveBlockers(ctx.params.uuid, hours, planning)
  const billing = jobBillingReview(ctx.params.uuid, job, hours, invoices)
  const issues = [
    ...blockers,
    uninvoiced ? { kind: 'uninvoiced-hours' as const, message: `${uninvoiced} nog niet gefactureerde urenregistratie(s)`, blocking: false } : undefined,
    billing.warnings.length ? { kind: 'billing-review' as const, message: `${billing.warnings.length} ${billing.warnings.length === 1 ? 'factuur' : 'facturen'} met geboekte uren zonder werkbedrag. Controleer dit via Facturatie op de job.`, blocking: false } : undefined,
    billing.materials.remainingCount ? { kind: 'materials' as const, message: `${billing.materials.remainingCount} materiaalregels nog te factureren`, blocking: false } : undefined,
    !job.materials?.length ? { kind: 'materials' as const, message: 'Geen materialen geregistreerd', blocking: false } : undefined,
    !job.notes?.length ? { kind: 'notes' as const, message: 'Geen notities toegevoegd', blocking: false } : undefined,
    !job.images?.length ? { kind: 'images' as const, message: 'Geen werffoto’s toegevoegd', blocking: false } : undefined
  ].filter(Boolean)
  ctx.body = { ready: !issues.some((item) => item?.blocking), issues }
})

router.get('/:uuid', async (ctx) => {
  const uuid = ctx.params.uuid
  if (!uuid) {
    ctx.status = 400
    ctx.body = { error: 'UUID is required' }
    return
  }
  if (!jobs[uuid]) {
    ctx.status = 404
    ctx.body = { error: 'Job not found' }
    return
  }
  ctx.body = jobs[uuid]
  ctx.status = 200
  ctx.set('Content-Type', 'application/json')
})

router.patch('/:uuid/material-placement', async (ctx) => {
  const id = ctx.params.uuid
  const job = Object.hasOwn(jobs, id) ? jobs[id] : undefined
  if (!Object.hasOwn(users, ctx.state.userid)) {
    ctx.status = 403
    ctx.body = { error: 'Meld je aan om materiaal af te vinken.' }
    return
  }
  if (!job) {
    ctx.status = 404
    ctx.body = { error: 'Job niet gevonden.' }
    return
  }
  const { index, placed, placedQuantity, expectedUpdatedAt } = (ctx.request.body || {}) as Record<string, unknown>
  const value = placedQuantity === undefined ? placed : placedQuantity
  if (typeof index !== 'number' || (typeof value !== 'boolean' && typeof value !== 'number') || typeof expectedUpdatedAt !== 'string') {
    ctx.status = 400
    ctx.body = { error: 'Ongeldige materiaalstatus.' }
    return
  }
  if (expectedUpdatedAt !== (job.updatedAt ?? '')) {
    ctx.status = 409
    ctx.body = { error: 'De job is intussen gewijzigd. Controleer de bijgewerkte lijst en probeer opnieuw.' }
    return
  }
  const materials = setMaterialPlacement(job.materials, index, value)
  if (!materials) {
    ctx.status = 400
    ctx.body = { error: 'Deze regel kan niet als geplaatst worden afgevinkt.' }
    return
  }
  // Advance the revision even for two writes within the same millisecond.
  const updatedAt = new Date(Math.max(Date.now(), (Date.parse(job.updatedAt) || 0) + 1)).toISOString()
  const updated = { ...job, materials, updatedAt }
  jobs[id] = updated
  try {
    await jobsStore.put(jobs)
  } catch {
    if (jobs[id] === updated) jobs[id] = job
    ctx.status = 500
    ctx.body = { error: 'De materiaalstatus kon niet worden opgeslagen. Probeer opnieuw.' }
    return
  }
  ctx.body = jobs[id]
})

router.patch('/:uuid', async (ctx) => {
  const uuid = ctx.params.uuid
  if (!uuid) {
    ctx.status = 400
    ctx.body = { error: 'UUID is required' }
    return
  }
  const payload = (ctx.request.body || {}) as Record<string, unknown>
  if (!jobs[uuid]) {
    ctx.status = 404
    ctx.body = { error: 'Job not found' }
    return
  }

  const allowed = hasRole(ctx.state.userid, 'admin')
    ? ['name', 'description', 'place', 'customerId', 'images', 'materials', 'materialDiscountPercent', 'status', 'archivedAt']
    : ['materials', 'materialDiscountPercent', 'images']
  if ('notes' in payload) {
    ctx.status = 409
    ctx.body = { error: 'Vernieuw Keepit om een notitie toe te voegen.' }
    return
  }
  const updates = Object.fromEntries(Object.entries(payload).filter(([key]) => allowed.includes(key)))
  if (!Object.keys(updates).length) { ctx.status = 403; ctx.body = { error: 'Geen toegelaten wijzigingen' }; return }
  if ('materials' in updates && 'expectedMaterialsUpdatedAt' in payload &&
      payload.expectedMaterialsUpdatedAt !== (jobs[uuid].updatedAt ?? '')) {
    ctx.status = 409
    ctx.body = { error: 'De job is intussen gewijzigd. Open de job opnieuw voor je de materiaallijst aanpast.' }
    return
  }
  if (updates.status === 'completed' || updates.archivedAt) {
    const blockers = jobArchiveBlockers(uuid, hours, planning)
    if (blockers.length) {
      ctx.status = 409
      ctx.body = { error: `Deze job kan nog niet worden gearchiveerd: ${blockers.map((issue) => issue.message).join(' · ')}.` }
      return
    }
  }
  if (updates.status === 'active') updates.archivedAt = undefined
  if ('place' in updates) {
    const place = updates.place as Place | undefined
    if (!isValidJobPlace(place)) {
      ctx.status = 400
      ctx.body = { error: 'Kies een geldig werfadres of een gps-punt.' }
      return
    }
    if (isGpsPoint(place)) updates.place = makeGpsPoint(place.location!)
  }
  if ('customerId' in updates) {
    const customerId = String(updates.customerId || '').trim()
    if (customerId && (!Object.hasOwn(companies, customerId) || companies[customerId].relationshipType === 'supplier')) {
      ctx.status = 400
      ctx.body = { error: 'Kies een geldige klant.' }
      return
    }
    updates.customerId = customerId || undefined
  }
  if ('materialDiscountPercent' in updates) {
    const discount = Number(updates.materialDiscountPercent)
    if (!Number.isFinite(discount) || discount < 0 || discount > 100) {
      ctx.status = 400
      ctx.body = { error: 'De materiaalkorting moet tussen 0 en 100 procent liggen.' }
      return
    }
    updates.materialDiscountPercent = discount
  }
  const updatedAt = new Date(Math.max(Date.now(), (Date.parse(jobs[uuid].updatedAt) || 0) + 1)).toISOString()
  jobs[uuid] = { ...jobs[uuid], ...updates, updatedAt }
  if (!jobs[uuid].customerId) delete jobs[uuid].customerId

  try {
    await jobsStore.put(jobs)
  } catch (err) {
    ctx.status = 500
    ctx.body = { error: 'Failed to persist job' }
    return
  }

  ctx.status = 200
  ctx.body = jobs[uuid]
})

export default router.routes()
