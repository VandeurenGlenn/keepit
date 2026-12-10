import assert from 'node:assert/strict'
import test from 'node:test'
import type { Job, PlanningEntry } from '../types/index.js'
import { workdayPlan } from '../helpers/workday.ts'
import { planningDraftFields, planningDraftInterval } from '../helpers/planning-draft.ts'

const now = Date.parse('2026-12-10T09:00:00Z')
const jobs = { a: {} as Job, b: {} as Job, archived: { archivedAt: '2026-11-01' } as Job }
const slot = (id: string, jobId: string, start: number, end: number, userIds = ['me']) => ({
  id, jobId, userIds, start: new Date(now + start * 60_000).toISOString(), end: new Date(now + end * 60_000).toISOString()
}) as PlanningEntry

test('werkdag slaat afgelopen en afgesloten jobs over, toont de actieve werf en wat daarna gepland staat', () => {
  const entries = [
    slot('next', 'b', 60, 120), slot('active', 'a', -10, 30), slot('past', 'a', -120, -60),
    slot('wrong', 'archived', 0, 60), slot('colleague', 'b', -20, 40, ['other'])
  ]
  assert.equal(workdayPlan(entries, jobs, 'me', now).focus?.id, 'active')
  assert.equal(workdayPlan(entries, jobs, 'me', now, 'a').next?.id, 'next')
  assert.equal(workdayPlan(entries, jobs, 'me', now, 'missing').focus, undefined)
  assert.equal(workdayPlan(entries, jobs, 'other', now).focus?.id, 'colleague')
})

test('planningkopie neemt een volgende einddag over zonder de dag of medewerkers van het origineel te wijzigen', () => {
  const source = {
    jobId: 'a', userIds: ['me'], notes: 'Sleutels bij de klant',
    start: new Date(2026, 11, 10, 22, 30).toISOString(), end: new Date(2026, 11, 11, 6, 15).toISOString()
  }
  const draft = planningDraftFields(source)
  assert.equal(draft.endDayOffset, 1)
  assert.equal(draft.notes, source.notes)
  assert.notEqual(draft.userIds, source.userIds)
  assert.deepEqual(planningDraftInterval('2026-12-16', draft.startTime, draft.endTime, draft.endDayOffset), {
    start: new Date(2026, 11, 16, 22, 30).toISOString(), end: new Date(2026, 11, 17, 6, 15).toISOString()
  })
  assert.equal(planningDraftInterval('', draft.startTime, draft.endTime), undefined)
  assert.equal(planningDraftInterval('2026-02-31', '08:00', '09:00'), undefined)
})
