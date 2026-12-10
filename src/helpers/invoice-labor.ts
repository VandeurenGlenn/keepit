import type { Invoice, InvoiceHourLine, InvoiceHourSelection, Prestation } from '../types/index.js'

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

export const invoiceHoursWithoutLabor = (invoice: Pick<Invoice, 'hours' | 'laborAmount' | 'hourlyRate'>) =>
  Number(invoice.laborAmount) > 0 || invoice.hourlyRate === 0 ? 0 : invoiceDuration(invoice.hours)

export function invoiceLaborAmount(durationMs: number, hourlyRate: number): number {
  const cents = Math.round(hourlyRate * 100)
  return Math.round((duration(durationMs) / millisecondsPerHour) * cents) / 100
}

export function canSetInvoiceHourlyRate(invoice: Pick<Invoice, 'quoteId' | 'laborAmount' | 'hourlyRate' | 'hours'>): boolean {
  return !invoice.quoteId && invoiceDuration(invoice.hours) > 0 &&
    (invoice.hourlyRate !== undefined || !invoice.laborAmount)
}

export function selectInvoiceHours(
  available: Record<string, Array<Prestation & { id: string }>>, selection: unknown
): InvoiceHourLine[] | undefined {
  if (selection === undefined) return []
  if (!Array.isArray(selection)) return undefined
  const byUser = new Map<string, InvoiceHourLine>()
  const seen = new Set<string>()
  for (const row of selection as InvoiceHourSelection[]) {
    if (!row || typeof row.userId !== 'string' || typeof row.id !== 'string' || !Object.hasOwn(available, row.userId)) return
    const key = JSON.stringify([row.userId, row.id])
    const prestation = available[row.userId].find((item) => item.id === row.id)
    if (!prestation || seen.has(key) || prestation.checkin !== row.checkin || prestation.checkout !== row.checkout ||
        billablePrestationDuration(prestation) !== row.duration) return
    seen.add(key)
    const group = byUser.get(row.userId) || { userId: row.userId, prestationIds: [], totalDuration: 0 }
    group.prestationIds.push(row.id)
    group.totalDuration += row.duration
    byUser.set(row.userId, group)
  }
  return [...byUser.values()]
}
