import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getBillableJobHours } from '../server/helpers/invoice-hours.ts'
import { billablePrestationDuration, canSetInvoiceHourlyRate, invoiceDuration, invoiceLaborAmount, normalizeHourlyRate, parseHourlyRate } from '../helpers/invoice-labor.ts'

test('uurtarief aanvaardt Belgische decimale komma en expliciet nul', () => {
  assert.equal(parseHourlyRate('65,50'), 65.5)
  assert.equal(parseHourlyRate('0'), 0)
  for (const invalid of ['', '-1', '1e3', '65,123', 'Infinity']) assert.equal(parseHourlyRate(invalid), undefined)
  for (const invalid of [null, '65', -1, 1.001, Infinity]) assert.equal(normalizeHourlyRate(invalid), undefined)
})

test('werkbedrag wordt één keer afgerond op de exacte som van factureerbare tijden', () => {
  const durationMs = invoiceDuration([{ totalDuration: 5_400_000 }, { totalDuration: 60_000 }, { totalDuration: -1 }])
  assert.equal(invoiceLaborAmount(durationMs, 65.5), 99.34)
  assert.equal(invoiceLaborAmount(durationMs, 0), 0)
  assert.equal(billablePrestationDuration({ checkin: 0, checkout: 5_400_000 }), 5_400_000)
  assert.equal(billablePrestationDuration({ checkin: 0, duration: 5_400_000 }), 0)
})

test('een factuur zonder werkbedrag kan worden gecorrigeerd zonder vaste offerteprijzen te wijzigen', () => {
  const hours = [{ userId: 'medewerker', prestationIds: ['registratie'], totalDuration: 3_600_000 }]
  assert.equal(canSetInvoiceHourlyRate({ hours }), true)
  assert.equal(canSetInvoiceHourlyRate({ hours, hourlyRate: 60, laborAmount: 60 }), true)
  assert.equal(canSetInvoiceHourlyRate({ hours, laborAmount: 100 }), false)
  assert.equal(canSetInvoiceHourlyRate({ hours, quoteId: 'offerte' }), false)
  assert.equal(canSetInvoiceHourlyRate({ hours: [] }), false)
})

test('factuursnapshot telt alleen afgesloten, nog niet gefactureerde uren van de job', () => {
  const closed = { jobId: 'werf', checkin: 0, checkout: 3_600_000 }
  const result = getBillableJobHours({ teamlid: {
    eligible: closed,
    open: { ...closed, checkout: undefined },
    invoiced: { ...closed, invoiceId: 'tussenfactuur' },
    legacy: { ...closed, invoicedAt: 123 },
    otherJob: { ...closed, jobId: 'elders' }
  } }, 'werf')
  assert.deepEqual(result, { teamlid: [{ ...closed, id: 'eligible' }] })
})
