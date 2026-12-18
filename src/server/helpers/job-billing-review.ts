import type { Hours, Invoices, Job, JobBillingReview } from '../../types/index.js'
import { billablePrestationDuration, invoiceHoursWithoutLabor } from '../../helpers/invoice-labor.js'
import { allocateMaterialDiscount, materialDiscountContext, materialSubtotal } from '../../helpers/material-discount.js'
import { collectRemainingMaterials, otherJobInvoices } from './billable-materials.js'
import { invoiceHourKey, linkedInvoiceHours } from './invoice-hours.js'

export function jobBillingReview(jobId: string, job: Job, hours: Hours, invoices: Invoices): JobBillingReview {
  const jobInvoices = otherJobInvoices(invoices, jobId)
  const linked = linkedInvoiceHours(jobInvoices)
  const drafts = linkedInvoiceHours(jobInvoices.filter(invoice => invoice.status === 'draft'))
  const final = linkedInvoiceHours(jobInvoices.filter(invoice => invoice.status !== 'draft'))
  const totals = { registeredMs: 0, draftMs: 0, invoicedMs: 0, remainingMs: 0, openCount: 0 }
  for (const [userId, entries] of Object.entries(hours)) {
    for (const [id, row] of Object.entries(entries || {})) {
      if (row.jobId !== jobId) continue
      if (!Number.isFinite(row.checkout)) { totals.openCount++; continue }
      const duration = billablePrestationDuration(row)
      totals.registeredMs += duration
      const key = invoiceHourKey(userId, id)
      const invoice = row.invoiceId && Object.hasOwn(invoices, row.invoiceId) ? invoices[row.invoiceId] : undefined
      if (final.has(key) || (invoice?.job === jobId && invoice.status !== 'draft')) totals.invoicedMs += duration
      else if (drafts.has(key) || (invoice?.job === jobId && invoice.status === 'draft')) totals.draftMs += duration
      else if (row.invoiceId || row.invoicedAt || linked.has(key)) totals.invoicedMs += duration
      else totals.remainingMs += duration
    }
  }
  const remaining = collectRemainingMaterials(job.materials, jobInvoices.flatMap((invoice) => invoice.materials || []))
  const subtotal = materialSubtotal(remaining)
  const net = Math.max(0, subtotal - allocateMaterialDiscount(subtotal, materialDiscountContext(job.materialDiscountPercent, jobInvoices)))
  const warnings = Object.entries(invoices).flatMap(([invoiceId, invoice]) => {
    if (invoice.job !== jobId) return []
    const durationMs = invoiceHoursWithoutLabor(invoice)
    return durationMs > 0 ? [{ invoiceId, name: invoice.name || 'Naamloze factuur', createdAt: invoice.createdAt || '', durationMs }] : []
  }).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  return { hours: totals, materials: { remainingCount: remaining.length, remainingNet: net }, warnings }
}
