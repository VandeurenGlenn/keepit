import type { Hours, Prestation } from '../../types/index.js'

export function getBillableJobHours(hours: Hours, jobId: string): Record<string, Array<Prestation & { id: string }>> {
  const rows = Object.entries(hours).map(([userId, entries]) => [
    userId,
    Object.entries(entries || {}).flatMap(([id, prestation]) =>
      prestation?.jobId === jobId && Number.isFinite(prestation.checkout) && !prestation.invoiceId && !prestation.invoicedAt
        ? [{ ...prestation, id }]
        : []
    )
  ] as const)
  return Object.fromEntries(rows.filter(([, entries]) => entries.length))
}
