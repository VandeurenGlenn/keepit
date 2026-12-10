import { Router } from '@koa/router'
import { jobs, planning, planningStore, users } from '../database/database.js'
import type { PlanningEntry } from '../../types/index.js'
import { canScheduleJob } from '../../helpers/planning-jobs.js'
import { requireAdmin } from '../helpers/admin-access.js'
import { hasRole } from '../helpers/roles.js'
import {
  cancelScheduledPlanningNotification,
  notifyPlanningUsers,
  schedulePlanningNotification,
  publicPlanningEntry,
  PLANNING_NOTIFICATION_DELAY_MS
} from '../helpers/planning-notifications.js'

const router = new Router({ prefix: '/api/planning' })

type PlanningInput = Partial<Pick<PlanningEntry, 'jobId' | 'userIds' | 'start' | 'end' | 'notes'>>

const validate = (input: PlanningInput, originalJobId?: string): string | undefined => {
  if (typeof input.jobId !== 'string' || !input.jobId || !Object.hasOwn(jobs, input.jobId)) return 'Kies een geldige job'
  if (!Array.isArray(input.userIds) || input.userIds.length === 0) return 'Kies minstens één medewerker'
  if (input.userIds.some((id) => typeof id !== 'string' || !Object.hasOwn(users, id))) return 'Een geselecteerde medewerker bestaat niet meer'

  const start = Date.parse(input.start || '')
  const end = Date.parse(input.end || '')
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 'Kies een geldige begin- en eindtijd'
  if (end <= start) return 'De eindtijd moet na de begintijd liggen'
  if (!canScheduleJob(jobs[input.jobId], end, input.jobId === originalJobId)) {
    return 'Heropen deze job voordat je er nieuwe werkuren voor inplant.'
  }
  if (input.notes !== undefined && (typeof input.notes !== 'string' || input.notes.length > 1000)) return 'Notities mogen maximaal 1000 tekens bevatten'
}

router.get('/', async (ctx) => {
  const from = Date.parse(String(ctx.query.from || ''))
  const to = Date.parse(String(ctx.query.to || ''))

  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) {
    ctx.status = 400
    ctx.body = { error: 'Geef een geldige periode op' }
    return
  }

  const admin = hasRole(ctx.state.userid, 'admin')
  ctx.body = Object.values(planning)
    .filter((entry) => Date.parse(entry.start) < to && Date.parse(entry.end) > from)
    .filter((entry) => admin || entry.userIds.includes(ctx.state.userid))
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
    .map(publicPlanningEntry)
})

router.post('/', requireAdmin, async (ctx) => {
  const input = (ctx.request.body || {}) as PlanningInput & { requestId?: string }
  if (input.requestId !== undefined && (typeof input.requestId !== 'string' || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(input.requestId))) {
    ctx.status = 400
    ctx.body = { error: 'Ongeldige aanvraag-ID.' }
    return
  }
  if (input.requestId && Object.hasOwn(planning, input.requestId)) {
    const previous = planning[input.requestId]
    if (previous.createdBy !== ctx.state.userid) {
      ctx.status = 409
      ctx.body = { error: 'Deze aanvraag is al verwerkt.' }
      return
    }
    await planningStore.put(planning)
    schedulePlanningNotification(previous.id)
    ctx.body = publicPlanningEntry(previous)
    return
  }
  input.userIds = Array.isArray(input.userIds) ? [...new Set(input.userIds)] : input.userIds
  const error = validate(input)
  if (error) {
    ctx.status = 400
    ctx.body = { error }
    return
  }

  const now = new Date().toISOString()
  const id = input.requestId || crypto.randomUUID()
  const entry: PlanningEntry = {
    id,
    jobId: input.jobId!,
    userIds: input.userIds!,
    start: new Date(input.start!).toISOString(),
    end: new Date(input.end!).toISOString(),
    notes: input.notes?.trim() || undefined,
    createdAt: now,
    updatedAt: now,
    createdBy: ctx.state.userid
  }
  planning[id] = { ...entry, pendingNotification: { id: crypto.randomUUID(), dueAt: Date.now() } }
  await planningStore.put(planning)
  schedulePlanningNotification(id)
  ctx.status = 201
  ctx.body = entry
})

router.patch('/:id', requireAdmin, async (ctx) => {
  const current = planning[ctx.params.id]
  if (!current) {
    ctx.status = 404
    ctx.body = { error: 'Planning niet gevonden' }
    return
  }

  const body = (ctx.request.body || {}) as PlanningInput
  const merged: PlanningInput = { ...current, ...body }
  merged.userIds = Array.isArray(merged.userIds) ? [...new Set(merged.userIds)] : merged.userIds
  const error = validate(merged, current.jobId)
  if (error) {
    ctx.status = 400
    ctx.body = { error }
    return
  }

  const updated: PlanningEntry = {
    ...publicPlanningEntry(current),
    jobId: merged.jobId!,
    userIds: merged.userIds!,
    start: new Date(merged.start!).toISOString(),
    end: new Date(merged.end!).toISOString(),
    notes: merged.notes?.trim() || undefined,
    updatedAt: new Date().toISOString()
  }
  planning[current.id] = {
    ...updated,
    pendingNotification: {
      id: crypto.randomUUID(), dueAt: Date.now() + PLANNING_NOTIFICATION_DELAY_MS,
      previous: current.pendingNotification ? current.pendingNotification.previous : publicPlanningEntry(current)
    }
  }
  await planningStore.put(planning)
  schedulePlanningNotification(current.id)
  ctx.body = updated
})

router.delete('/:id', requireAdmin, async (ctx) => {
  if (!planning[ctx.params.id]) {
    ctx.status = 404
    ctx.body = { error: 'Planning niet gevonden' }
    return
  }
  const removed = planning[ctx.params.id]
  cancelScheduledPlanningNotification(removed.id)
  delete planning[ctx.params.id]
  await planningStore.put(planning)
  void notifyPlanningUsers(removed, 'cancelled').catch((error) => console.warn('Planning cancellation notification failed', error))
  ctx.status = 204
})

export default router.routes()
