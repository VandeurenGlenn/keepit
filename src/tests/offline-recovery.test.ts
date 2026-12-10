import assert from 'node:assert/strict'
import test from 'node:test'
import { setWorkActionParked } from '../frontend/helpers/offline-storage.ts'

test('een geweigerde start en gekoppelde stop wachten samen zonder de rest te blokkeren', () => {
  const list = [
    { id: 'start', timestamp: 100 },
    { id: 'stop', prestationId: 'pending:start', timestamp: 200 },
    { id: 'next', timestamp: 300 }
  ]
  const parked = setWorkActionParked(list, 'start', true)
  assert.deepEqual(parked.filter((item) => item.parked).map((item) => item.timestamp), [100, 200])
  assert.deepEqual(parked.filter((item) => !item.parked).map((item) => item.id), ['next'])
  const resolved = setWorkActionParked(parked, 'stop', false, true)
  assert.deepEqual(resolved.filter((item) => item.resolved).map((item) => item.timestamp), [100, 200])
  assert.equal(resolved.find((item) => item.id === 'next'), list[2])
})
