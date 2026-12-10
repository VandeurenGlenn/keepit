import { Router } from '@koa/router'
import type { Context, Next } from 'koa'
import { jobs, jobsStore, hours, hoursStore, invoices, users, usersStore } from './../database/database.js'
import { Prestation, WorkLocation } from '../../types/index.js'
import { verifyJobLocation } from '../helpers/geo.js'
import { findNearbyPlace, findPlaceLocation } from '../helpers/places.js'
import { findActiveWorkSession, findOpenPrestationId, hasOverlappingWorkSession, resolveWorkSessionId } from '../helpers/work-sessions.js'
import { createKeyedQueue } from '../helpers/keyed-queue.js'
import { getBillableJobHours, linkedInvoiceHours } from '../helpers/invoice-hours.js'
import { otherJobInvoices } from '../helpers/billable-materials.js'

const router = new Router({
  prefix: '/api/hours'
})
const queueWorkChange = createKeyedQueue()
const serializeOwnWork = (ctx: Context, next: Next) => queueWorkChange(ctx.state.userid, next)
const serializeEmployeeWork = (ctx: Context, next: Next) => queueWorkChange(ctx.params.userId, next)
const unsavedWork = new Set<string>()

async function persistWorkChange(userId: string) {
  unsavedWork.add(userId)
  const results = await Promise.allSettled([jobsStore.put(jobs), hoursStore.put(hours), usersStore.put(users)])
  const failure = results.find((result) => result.status === 'rejected')
  if (failure) throw failure.reason
  unsavedWork.delete(userId)
}

type CheckinBody = {
  job?: string
  checkin?: number | string
  location?: WorkLocation
  source?: Prestation['source']
  clientRequestId?: string
}

type CheckoutBody = {
  job?: string
  checkout?: number | string
  location?: WorkLocation
  prestationId?: string
  clientRequestId?: string
}

const allowedSources: NonNullable<Prestation['source']>[] = ['manual', 'offline-sync', 'admin']

const getOpenPrestationId = (userId: string, jobId: string): string | undefined => {
  return findOpenPrestationId(
    users[userId]?.currentPrestationId,
    jobId,
    jobs[jobId]?.hours?.[userId] || [],
    hours[userId] || {}
  )
}

const reconcileUserWorkSession = (userId: string): boolean => {
  const user = users[userId]
  if (!user) return false

  const active = findActiveWorkSession(user.currentPrestationId, hours[userId] || {})
  const currentJob = active?.prestation.jobId
  const currentPrestationId = active?.id
  if (user.currentJob === currentJob && user.currentPrestationId === currentPrestationId) return false

  user.currentJob = currentJob
  user.currentPrestationId = currentPrestationId
  return true
}

const toLocation = (value: WorkLocation | undefined): WorkLocation | undefined => {
  if (!value) return undefined
  const latitude = Number(value.latitude)
  const longitude = Number(value.longitude)
  const accuracy = value.accuracy === undefined ? undefined : Number(value.accuracy)
  const capturedAt = Number(value.capturedAt)
  if (
    !Number.isFinite(latitude) ||
    latitude < -90 ||
    latitude > 90 ||
    !Number.isFinite(longitude) ||
    longitude < -180 ||
    longitude > 180 ||
    !Number.isFinite(capturedAt) ||
    (accuracy !== undefined && (!Number.isFinite(accuracy) || accuracy < 0))
  ) {
    return undefined
  }
  return { latitude, longitude, accuracy, capturedAt }
}

const toTimestamp = (value: number | string | undefined): number => {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
    const dateParsed = new Date(value).getTime()
    if (!Number.isNaN(dateParsed)) return dateParsed
  }
  return Number.NaN
}

const getJobLocation = async (
  jobId: string
): Promise<Pick<WorkLocation, 'latitude' | 'longitude'> | undefined> => {
  const place = jobs[jobId]?.place
  const latitude = Number(place?.location?.latitude)
  const longitude = Number(place?.location?.longitude)
  if (Number.isFinite(latitude) && Number.isFinite(longitude)) return { latitude, longitude }
  if (!place?.id) return undefined

  const resolved = await findPlaceLocation(place.id)
  if (resolved) place.location = resolved
  return resolved
}

const prestationForRoles = (prestation: Prestation, roles: string[] = []): Prestation => {
  if (roles.includes('admin')) return prestation
  const { checkinLocationVerification, checkoutLocationVerification, ...visiblePrestation } = prestation
  return visiblePrestation
}

router.get('/job/:id', async (ctx) => {
  const jobId = ctx.params.id
  const billableOnly = `${ctx.query.billableOnly || ''}`.toLowerCase() === 'true'
  const admin = users[ctx.state.userid]?.roles?.includes('admin')
  if (billableOnly && !admin) {
    ctx.status = 403
    ctx.body = { error: 'Alleen beheerders kunnen factureerbare uren bekijken.' }
    return
  }
  if (!jobId || !jobs[jobId]) {
    ctx.status = 404

    ctx.body = { error: 'Job not found' }
    return
  }
  if (billableOnly) {
    ctx.body = Object.fromEntries(Object.entries(getBillableJobHours(hours, jobId, linkedInvoiceHours(otherJobInvoices(invoices, jobId)))).map(([userId, entries]) => [
      userId, entries.map((prestation) => prestationForRoles(prestation, users[ctx.state.userid]?.roles))
    ]))
    return
  }
  const job = jobs[jobId]
  const jobHoursByUser = job.hours || {}
  const jobHours: { [userId: string]: Prestation[] } = {}
  for (const [userId, prestationIds] of Object.entries(jobHoursByUser)) {
    if (!admin && userId !== ctx.state.userid) continue
    const userHours = hours[userId] || {}
    jobHours[userId] = prestationIds
      .map((id) => userHours[id] ? ({ id, ...userHours[id] }) : undefined)
      .filter((prestation): prestation is Prestation & { id: string } => Boolean(prestation))
      .map((prestation) => prestationForRoles(prestation, users[ctx.state.userid]?.roles))
  }
  ctx.status = 200
  ctx.set('Content-Type', 'application/json')
  ctx.body = jobHours
  return
})

router.post('/job/:jobId/:userId', serializeEmployeeWork, async (ctx) => {
  const actor = users[ctx.state.userid]
  if (!actor?.roles?.includes('admin')) {
    ctx.status = 403
    ctx.body = { error: 'Alleen admins kunnen uren voor een medewerker toevoegen.' }
    return
  }

  const { jobId, userId } = ctx.params
  if (!jobs[jobId]) {
    ctx.status = 404
    ctx.body = { error: 'Job niet gevonden.' }
    return
  }
  if (!users[userId]) {
    ctx.status = 404
    ctx.body = { error: 'Medewerker niet gevonden.' }
    return
  }

  const body = (ctx.request.body || {}) as { checkin?: number | string; checkout?: number | string; reason?: string }
  const checkin = toTimestamp(body.checkin)
  const checkout = toTimestamp(body.checkout)
  const reason = typeof body.reason === 'string' ? body.reason.trim() : ''
  if (!Number.isFinite(checkin) || !Number.isFinite(checkout) || checkout <= checkin) {
    ctx.status = 400
    ctx.body = { error: 'Controleer de begin- en eindtijd.' }
    return
  }
  if (reason.length < 3 || reason.length > 500) {
    ctx.status = 400
    ctx.body = { error: 'Geef een reden van minstens 3 en maximaal 500 tekens.' }
    return
  }

  const overlaps = hasOverlappingWorkSession(hours[userId] || {}, checkin, checkout)
  if (overlaps) {
    ctx.status = 409
    ctx.body = { error: 'Deze periode overlapt met een bestaande urenregistratie van de medewerker.' }
    return
  }

  const now = Date.now()
  const prestationId = crypto.randomUUID()
  const prestation: Prestation = {
    description: '',
    checkin,
    checkout,
    serverCheckin: now,
    serverCheckout: now,
    duration: checkout - checkin,
    source: 'admin',
    jobId,
    adminEntry: {
      actorId: ctx.state.userid,
      createdAt: new Date(now).toISOString(),
      reason
    }
  }

  hours[userId] = hours[userId] || {}
  hours[userId][prestationId] = prestation
  jobs[jobId].hours = jobs[jobId].hours || {}
  jobs[jobId].hours![userId] = jobs[jobId].hours![userId] || []
  jobs[jobId].hours![userId].push(prestationId)
  jobs[jobId].updatedAt = new Date(now).toISOString()

  await Promise.all([hoursStore.put(hours), jobsStore.put(jobs)])
  ctx.status = 201
  ctx.body = { id: prestationId, ...prestation }
})

router.patch('/job/:jobId/:userId/:prestationId', serializeEmployeeWork, async (ctx) => {
  const actor = users[ctx.state.userid]
  const isAdmin = Boolean(actor?.roles?.includes('admin'))
  const isOwnRegistration = ctx.state.userid === ctx.params.userId
  if (!isAdmin && !isOwnRegistration) {
    ctx.status = 403
    ctx.body = { error: 'Je kunt alleen je eigen uren aanpassen.' }
    return
  }
  const { jobId, userId, prestationId } = ctx.params
  const prestation = hours[userId]?.[prestationId]
  if (!jobs[jobId] || !prestation || prestation.jobId !== jobId || !jobs[jobId].hours?.[userId]?.includes(prestationId)) {
    ctx.status = 404
    ctx.body = { error: 'Urenregistratie niet gevonden.' }
    return
  }
  if (prestation.invoiceId || prestation.invoicedAt) {
    ctx.status = 409
    ctx.body = { error: 'Gefactureerde uren kunnen niet meer gewijzigd worden.' }
    return
  }
  const body = (ctx.request.body || {}) as { checkin?: number | string; checkout?: number | string; reason?: string }
  const checkin = toTimestamp(body.checkin)
  const checkout = body.checkout === undefined || body.checkout === '' ? undefined : toTimestamp(body.checkout)
  const reason = typeof body.reason === 'string' ? body.reason.trim() : ''
  if (!Number.isFinite(checkin) || (checkout !== undefined && (!Number.isFinite(checkout) || checkout < checkin))) {
    ctx.status = 400
    ctx.body = { error: 'Controleer de begin- en eindtijd.' }
    return
  }
  if (reason.length < 3 || reason.length > 500) {
    ctx.status = 400
    ctx.body = { error: 'Geef een reden van minstens 3 en maximaal 500 tekens.' }
    return
  }
  if (checkout === undefined && (jobs[jobId].archivedAt || jobs[jobId].status === 'completed')) {
    ctx.status = 409
    ctx.body = { error: 'Heropen eerst de job voordat je deze registratie zonder eindtijd opslaat.' }
    return
  }
  if (hasOverlappingWorkSession(hours[userId], checkin, checkout, prestationId)) {
    ctx.status = 409
    ctx.body = { error: 'Deze correctie overlapt met een andere urenregistratie van deze medewerker.' }
    return
  }
  const before = { checkin: prestation.checkin, checkout: prestation.checkout }
  prestation.checkin = checkin
  prestation.checkout = checkout
  prestation.duration = checkout === undefined ? 0 : checkout - checkin
  prestation.corrections = [...(prestation.corrections || []), {
    id: crypto.randomUUID(), actorId: ctx.state.userid, correctedAt: new Date().toISOString(), reason,
    before, after: { checkin, checkout }
  }]
  jobs[jobId].updatedAt = new Date().toISOString()
  const userSessionChanged = reconcileUserWorkSession(userId)
  await Promise.all([
    hoursStore.put(hours),
    jobsStore.put(jobs),
    userSessionChanged ? usersStore.put(users) : Promise.resolve()
  ])
  ctx.body = { ...prestationForRoles(prestation, actor?.roles), id: prestationId }
})

router.get('/me', async (ctx) => {
  const userId = ctx.state.userid
  const days = Math.min(90, Math.max(1, Number(ctx.query.days) || 14))
  const since = Date.now() - days * 24 * 60 * 60 * 1000
  const prestations = Object.entries(hours[userId] || {})
    .map(([id, prestation]) => ({ id, ...prestation }))
    .filter((prestation) => toTimestamp(prestation.checkin) >= since)
    .sort((a, b) => toTimestamp(b.checkin) - toTimestamp(a.checkin))

  const jobLocations = new Map<string, Pick<WorkLocation, 'latitude' | 'longitude'> | undefined>()
  await Promise.all(
    Array.from(new Set(prestations.map((prestation) => prestation.jobId).filter(Boolean))).map(async (jobId) => {
      jobLocations.set(jobId!, await getJobLocation(jobId!))
    })
  )
  let verificationAdded = false
  let placeAdded = false
  let placeLookups = 0
  for (const prestation of prestations) {
    const stored = hours[userId]?.[prestation.id]
    if (!stored || !prestation.jobId) continue
    const jobLocation = jobLocations.get(prestation.jobId)
    if (!stored.checkinLocationVerification) {
      stored.checkinLocationVerification = verifyJobLocation(stored.checkinLocation, jobLocation)
      prestation.checkinLocationVerification = stored.checkinLocationVerification
      verificationAdded = true
    }
    if (stored.checkout && !stored.checkoutLocationVerification) {
      stored.checkoutLocationVerification = verifyJobLocation(stored.checkoutLocation, jobLocation)
      prestation.checkoutLocationVerification = stored.checkoutLocationVerification
      verificationAdded = true
    }
    if (stored.checkinLocation && !stored.checkinPlace && placeLookups < 12) {
      placeLookups += 1
      stored.checkinPlace = await findNearbyPlace(stored.checkinLocation)
      prestation.checkinPlace = stored.checkinPlace
      placeAdded ||= Boolean(stored.checkinPlace)
    }
    if (stored.checkoutLocation && !stored.checkoutPlace && placeLookups < 12) {
      placeLookups += 1
      stored.checkoutPlace = await findNearbyPlace(stored.checkoutLocation)
      prestation.checkoutPlace = stored.checkoutPlace
      placeAdded ||= Boolean(stored.checkoutPlace)
    }
  }
  if (verificationAdded || placeAdded) await Promise.all([hoursStore.put(hours), jobsStore.put(jobs)])

  ctx.status = 200
  ctx.set('Content-Type', 'application/json')
  ctx.body = prestations.map((prestation) => ({
    id: prestation.id,
    ...prestationForRoles(prestation, users[userId]?.roles)
  }))
})

router.post('/checkin', serializeOwnWork, async (ctx) => {
  const body = (ctx.request.body || {}) as CheckinBody
  const { job, checkin } = body
  const userId = ctx.state.userid
  if (!job) {
    ctx.status = 400
    ctx.body = { error: 'job is required' }
    return
  }
  if (!users[userId]) {
    ctx.status = 404
    ctx.body = { error: 'User not found' }
    return
  }
  const clientRequestId = typeof body.clientRequestId === 'string' ? body.clientRequestId.slice(0, 120) : undefined
  if (clientRequestId) {
    const existing = Object.entries(hours[userId] || {}).find(([, item]) => item.clientRequestId === clientRequestId)
    if (existing) {
      if (unsavedWork.has(userId)) await persistWorkChange(userId)
      ctx.body = { id: existing[0], ...prestationForRoles(existing[1], users[userId]?.roles) }
      return
    }
  }
  if (!jobs[job]) {
    ctx.status = 404
    ctx.body = { error: 'Job niet gevonden.' }
    return
  }
  const jobIsActive = () => Boolean(jobs[job] && jobs[job].status !== 'completed' && !jobs[job].archivedAt)
  if (!jobIsActive()) {
    ctx.status = 409
    ctx.body = { error: 'Deze job is niet meer actief.' }
    return
  }
  if (reconcileUserWorkSession(userId)) await usersStore.put(users)
  if (users[userId].currentJob) {
    ctx.status = 400
    ctx.body = {
      error: 'You need to checkout first.',
      currentJob: users[userId].currentJob,
      steps: ['checkout other job', 'checkin new job']
    }
    return
  }

  const checkinTs = toTimestamp(checkin)
  if (Number.isNaN(checkinTs)) {
    ctx.status = 400
    ctx.body = { error: 'Invalid checkin value' }
    return
  }

  const prestationId = crypto.randomUUID()
  const checkinLocation = toLocation(body.location)
  const [checkinPlace, jobLocation] = await Promise.all([
    checkinLocation ? findNearbyPlace(checkinLocation) : Promise.resolve(undefined),
    getJobLocation(job)
  ])
  if (!jobIsActive()) {
    ctx.status = 409
    ctx.body = { error: 'Deze job is niet meer actief.' }
    return
  }
  const prestation: Prestation = {
    description: '',
    duration: 0,
    checkin: checkinTs,
    serverCheckin: Date.now(),
    source: allowedSources.includes(body.source as NonNullable<Prestation['source']>) ? body.source : 'manual',
    clientRequestId,
    jobId: job,
    checkinLocation,
    checkinPlace,
    checkinLocationVerification: verifyJobLocation(checkinLocation, jobLocation)
  }

  if (!hours[userId]) {
    hours[userId] = { [prestationId]: prestation }
  } else {
    hours[userId][prestationId] = prestation
  }

  users[userId].currentJob = job
  users[userId].currentPrestationId = prestationId

  jobs[job].hours = jobs[job].hours || {}
  jobs[job].hours[userId] = jobs[job].hours[userId] || []
  jobs[job].hours[userId].push(prestationId)

  try {
    await persistWorkChange(userId)
    ctx.status = 200
    ctx.set('Content-Type', 'application/json')
    ctx.body = { id: prestationId, ...prestationForRoles(prestation, users[userId]?.roles) }
    return
  } catch (err) {
    console.error('failed to persist checkin', err)
    ctx.status = 500
    ctx.body = { error: 'failed to persist checkin' }
    return
  }
})

router.post('/checkout', serializeOwnWork, async (ctx) => {
  const body = (ctx.request.body || {}) as CheckoutBody
  const { job, checkout } = body
  const userId = ctx.state.userid
  const checkoutClientRequestId = typeof body.clientRequestId === 'string' ? body.clientRequestId.slice(0, 120) : undefined
  if (checkoutClientRequestId) {
    const existing = Object.entries(hours[userId] || {}).find(([, item]) => item.checkoutClientRequestId === checkoutClientRequestId)
    if (existing) {
      if (unsavedWork.has(userId)) await persistWorkChange(userId)
      ctx.body = { id: existing[0], ...prestationForRoles(existing[1], users[userId]?.roles) }
      return
    }
  }
  if (!job) {
    ctx.status = 400
    ctx.body = { error: 'job is required' }
    return
  }
  if (!users[userId]) {
    ctx.status = 404
    ctx.body = { error: 'User not found' }
    return
  }
  if (!jobs[job]) {
    ctx.status = 404
    ctx.body = { error: 'Job not found' }
    return
  }

  const prestations = jobs[job].hours?.[userId]
  if (!prestations || prestations.length === 0) {
    ctx.status = 404
    ctx.body = { error: 'Prestations not found' }
    return
  }

  const requestedPrestationId = typeof body.prestationId === 'string' ? body.prestationId : undefined
  const prestationId = requestedPrestationId
    ? resolveWorkSessionId(requestedPrestationId, job, hours[userId] || {})
    : getOpenPrestationId(userId, job)

  if (!prestationId || !prestations.includes(prestationId)) {
    ctx.status = 404
    ctx.body = { error: 'Active prestation not found' }
    return
  }

  const prestation = hours[userId]?.[prestationId]
  if (!prestation || prestation.jobId !== job) {
    ctx.status = 404
    ctx.body = { error: 'Prestation not found' }
    return
  }

  if (prestation.checkout !== undefined) {
    if (reconcileUserWorkSession(userId)) await usersStore.put(users)
    ctx.status = 200
    ctx.body = { id: prestationId, ...prestationForRoles(prestation, users[userId]?.roles) }
    return
  }
  if (users[userId].currentJob !== job) {
    ctx.status = 400
    ctx.body = { error: 'Je bent niet ingecheckt op deze job.' }
    return
  }

  const checkoutTs = toTimestamp(checkout)
  if (Number.isNaN(checkoutTs)) {
    ctx.status = 400
    ctx.body = { error: 'Invalid checkout value' }
    return
  }

  const checkinTs = toTimestamp(prestation.checkin)
  if (!Number.isNaN(checkinTs) && checkoutTs < checkinTs) {
    ctx.status = 400
    ctx.body = { error: 'Checkout cannot be before check-in' }
    return
  }

  const checkoutLocation = toLocation(body.location)
  const [checkoutPlace, jobLocation] = await Promise.all([
    checkoutLocation ? findNearbyPlace(checkoutLocation) : Promise.resolve(undefined),
    getJobLocation(job)
  ])
  prestation.checkout = checkoutTs
  prestation.serverCheckout = Date.now()
  prestation.checkoutClientRequestId = checkoutClientRequestId
  prestation.checkoutLocation = checkoutLocation
  prestation.checkoutPlace = checkoutPlace
  prestation.checkoutLocationVerification = verifyJobLocation(prestation.checkoutLocation, jobLocation)
  if (!Number.isNaN(checkinTs)) {
    prestation.duration = Math.max(0, checkoutTs - checkinTs)
  }

  reconcileUserWorkSession(userId)
  if (jobs[job]) jobs[job].updatedAt = new Date().toISOString()

  try {
    await persistWorkChange(userId)
    ctx.status = 200
    ctx.set('Content-Type', 'application/json')
    ctx.body = { id: prestationId, ...prestationForRoles(prestation, users[userId]?.roles) }
    return
  } catch (err) {
    console.error('failed to persist checkout', err)
    ctx.status = 500
    ctx.body = { error: 'failed to persist checkout' }
    return
  }
})

export default router.routes()
