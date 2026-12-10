import assert from 'node:assert/strict'
import test from 'node:test'
import type { Job } from '../types/index.js'
import { canScheduleJob, planningJobOptions } from '../helpers/planning-jobs.ts'

const active = { name: 'Werf B', status: 'active' } as Job
const legacyActive = { name: 'Werf A' } as Job
const completed = { name: 'Oude werf', status: 'completed' } as Job
const archived = { name: 'Oud archief', archivedAt: '2025-01-01' } as Job
const jobs = { active, legacyActive, completed, archived }
const ids = (originalJobId?: string) => planningJobOptions(jobs, originalJobId).map(([id]) => id)

test('nieuwe planning biedt enkel actieve jobs aan, ook actieve jobs zonder status', () => {
  assert.deepEqual(ids(), ['legacyActive', 'active'])
})

test('bij bewerken blijft enkel de oorspronkelijk gekoppelde afgeronde of gearchiveerde job zichtbaar', () => {
  assert.deepEqual(ids('completed'), ['legacyActive', 'active', 'completed'])
  assert.deepEqual(ids('archived'), ['legacyActive', 'active', 'archived'])
})

test('een afgeronde job kan enkel gekoppeld blijven aan een bestaande planning in het verleden', () => {
  for (const job of [completed, archived]) {
    assert.equal(canScheduleJob(job, 80, false, 100), false)
    assert.equal(canScheduleJob(job, 80, true, 100), true)
    assert.equal(canScheduleJob(job, 120, true, 100), false)
  }
  assert.equal(canScheduleJob(active, 120, false, 100), true)
})
