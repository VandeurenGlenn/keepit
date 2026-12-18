import { Router } from '@koa/router'
import { companies, hours, jobs, jobsStore, planning } from './../database/database.js'
import { Place } from '../../types/index.js'
import { hasRole } from '../helpers/roles.js'
import { jobArchiveBlockers } from '../helpers/business-links.js'
import { isGpsPoint, isValidJobPlace, makeGpsPoint } from '../../helpers/place-address.js'

const router = new Router({
  prefix: '/api/jobs'
})

router.get('/', async (ctx) => {
  ctx.body = jobs
  ctx.status = 200
  ctx.set('Content-Type', 'application/json')
})

router.post('/', async (ctx) => {
  if (!hasRole(ctx.state.userid, 'admin')) { ctx.status = 403; ctx.body = { error: 'Alleen admins kunnen jobs aanmaken' }; return }
  const body = (ctx.request.body || {}) as {
    name?: string
    description?: string
    place?: Place
    customerId?: string
    uuid?: string
  }

  const { name, description, place } = body
  const customerId = String(body.customerId || '').trim()

  if (!name || !isValidJobPlace(place)) {
    ctx.status = 400
    ctx.body = { error: 'Vul een naam in en kies een werfadres of een gps-punt.' }
    return
  }
  if (customerId && (!Object.hasOwn(companies, customerId) || companies[customerId].relationshipType === 'supplier')) {
    ctx.status = 400
    ctx.body = { error: 'Kies een geldige klant.' }
    return
  }

  const uuid = body.uuid || crypto.randomUUID()

  const job = {
    name,
    description: description || '',
    hours: {},
    materials: [],
    place: isGpsPoint(place) ? makeGpsPoint(place.location!) : place,
    ...(customerId ? { customerId } : {}),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  }
  jobs[uuid] = job

  await jobsStore.put(jobs)

  ctx.body = { uuid, content: job }
  ctx.status = 201
  ctx.set('Content-Type', 'application/json')
})

router.delete('/:uuid', async (ctx) => {
  if (!hasRole(ctx.state.userid, 'admin')) { ctx.status = 403; ctx.body = { error: 'Alleen admins kunnen jobs archiveren' }; return }
  const uuid = ctx.params.uuid
  if (!uuid) {
    ctx.status = 400
    ctx.body = { error: 'UUID is required' }
    return
  }
  if (!jobs[uuid]) { ctx.status = 404; ctx.body = { error: 'Job not found' }; return }
  const blockers = jobArchiveBlockers(uuid, hours, planning)
  if (blockers.length) {
    ctx.status = 409
    ctx.body = { error: `Deze job kan nog niet worden gearchiveerd: ${blockers.map((issue) => issue.message).join(' · ')}.` }
    return
  }
  jobs[uuid].status = 'completed'
  jobs[uuid].archivedAt = new Date().toISOString()
  jobs[uuid].updatedAt = new Date().toISOString()
  await jobsStore.put(jobs)
  ctx.body = jobs[uuid]
})

export default router.routes()
