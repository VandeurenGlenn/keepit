import type { Invoice, InvoiceHourLine, Prestation } from '../types/index.js'

export const millisecondsPerHour = 3_600_000

export function normalizeHourlyRate(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return
  const cents = Math.round(value * 100)
  if (!Number.isSafeInteger(cents) || cents / 100 !== value) return
  return cents / 100
}

export function parseHourlyRate(value: string): number | undefined {
  const input = value.trim()
  if (!/^\d+(?:[,.]\d{1,2})?$/.test(input)) return
  return normalizeHourlyRate(Number(input.replace(',', '.')))
}

const duration = (value: number) => Number.isFinite(value) ? Math.max(0, value) : 0

export function billablePrestationDuration(prestation: Pick<Prestation, 'checkin' | 'checkout' | 'duration'>): number {
  if (typeof prestation.checkout !== 'number' || !Number.isFinite(prestation.checkout)) return 0
  return duration(Number.isFinite(prestation.duration) ? prestation.duration! : prestation.checkout - prestation.checkin)
}

export function invoiceDuration(hours?: readonly Pick<InvoiceHourLine, 'totalDuration'>[]): number {
  return (hours || []).reduce((total, row) => total + duration(row.totalDuration), 0)
}

export function invoiceLaborAmount(durationMs: number, hourlyRate: number): number {
  const cents = Math.round(hourlyRate * 100)
  return Math.round((duration(durationMs) / millisecondsPerHour) * cents) / 100
}

export function canSetInvoiceHourlyRate(invoice: Pick<Invoice, 'quoteId' | 'laborAmount' | 'hourlyRate' | 'hours'>): boolean {
  return !invoice.quoteId && invoiceDuration(invoice.hours) > 0 &&
    (invoice.hourlyRate !== undefined || !invoice.laborAmount)
}
