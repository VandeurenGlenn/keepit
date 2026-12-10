import type { Hours, Invoice, Prestation } from '../../types/index.js'

export const invoiceHourKey = (userId: string, id: string) => JSON.stringify([userId, id])

export const linkedInvoiceHours = (invoices: readonly Invoice[]) =>
  new Set(invoices.flatMap((invoice) => (invoice.hours || []).flatMap((line) =>
    (line.prestationIds || []).map((id) => invoiceHourKey(line.userId, id)))))

export function getBillableJobHours(hours: Hours, jobId: string, linked = new Set<string>()): Record<string, Array<Prestation & { id: string }>> {
  const rows = Object.entries(hours).map(([userId, entries]) => [
    userId,
    Object.entries(entries || {}).flatMap(([id, prestation]) =>
      prestation?.jobId === jobId && Number.isFinite(prestation.checkout) && !prestation.invoiceId && !prestation.invoicedAt &&
        !linked.has(invoiceHourKey(userId, id))
        ? [{ ...prestation, id }]
        : []
    )
  ] as const)
  return Object.fromEntries(rows.filter(([, entries]) => entries.length))
}
