import type { QuoteLaborPricing } from '../types/index.js'

const hundredths = (value: unknown) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined
  const scaled = Math.round(value * 100)
  return Number.isSafeInteger(scaled) && scaled / 100 === value ? scaled : undefined
}

export function normalizeQuoteLaborPricing(value: unknown): QuoteLaborPricing | undefined {
  if (!value || typeof value !== 'object') return
  const { hours, hourlyRate } = value as Partial<QuoteLaborPricing>
  const hoursHundredths = hundredths(hours)
  const rateCents = hundredths(hourlyRate)
  if (hoursHundredths === undefined || rateCents === undefined ||
      !Number.isSafeInteger(hoursHundredths * rateCents)) return
  return { hours: hoursHundredths / 100, hourlyRate: rateCents / 100 }
}

export function parseQuoteLaborPricing(hours: string, rate: string): QuoteLaborPricing | undefined {
  const read = (input: string) => {
    const text = input.trim()
    return /^\d+(?:[,.]\d{1,2})?$/.test(text) ? Number(text.replace(',', '.')) : undefined
  }
  return normalizeQuoteLaborPricing({ hours: read(hours), hourlyRate: read(rate) })
}

export function quoteHourlyLaborAmount(pricing: QuoteLaborPricing): number {
  return Math.round((Math.round(pricing.hours * 100) * Math.round(pricing.hourlyRate * 100)) / 100) / 100
}
