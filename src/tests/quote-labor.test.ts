import assert from 'node:assert/strict'
import { test } from 'node:test'
import { normalizeQuoteLaborPricing, parseQuoteLaborPricing, quoteHourlyLaborAmount } from '../helpers/quote-labor.ts'

test('offerte: uren met een decimale komma worden vermenigvuldigd met het uurtarief', () => {
  const pricing = parseQuoteLaborPricing('3,5', '65,00')
  assert.deepEqual(pricing, { hours: 3.5, hourlyRate: 65 })
  assert.equal(quoteHourlyLaborAmount(pricing!), 227.5)
  assert.equal(quoteHourlyLaborAmount({ hours: 0.25, hourlyRate: 65.5 }), 16.38)
  assert.equal(quoteHourlyLaborAmount({ hours: 2, hourlyRate: 0 }), 0)
})

test('offerte: onvolledige, negatieve of te nauwkeurige uren worden geweigerd', () => {
  for (const [hours, rate] of [['', '65'], ['2', ''], ['-1', '65'], ['1,001', '65'], ['2', '65.001']]) {
    assert.equal(parseQuoteLaborPricing(hours, rate), undefined)
  }
  assert.equal(normalizeQuoteLaborPricing({ hours: '2', hourlyRate: 65 }), undefined)
  assert.equal(normalizeQuoteLaborPricing({ hours: 2, hourlyRate: Infinity }), undefined)
  assert.equal(normalizeQuoteLaborPricing(null), undefined)
})
