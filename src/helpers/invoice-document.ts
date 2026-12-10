import type { Invoice } from '../types/index.js'

const cents = (value: number | undefined) => Number.isFinite(value) ? Math.round(value! * 100) : 0

export function invoiceDocument(invoice: Invoice, fallbackCustomer?: Invoice['billingCustomer']) {
  const materials = (invoice.materials || []).map(({ name, quantity, unit, unitPrice }) => ({
    name, quantity, unit, unitPrice, amount: cents(quantity * (unitPrice || 0)) / 100
  }))
  const materialCents = cents(materials.reduce((sum, item) => sum + item.amount, 0))
  const labor = Math.max(0, cents(invoice.laborAmount))
  const discount = Math.max(0, cents(invoice.discountAmount))
  const materialDiscount = Math.max(0, cents(invoice.jobMaterialDiscountAmount))
  const net = Math.max(0, materialCents + labor - discount - materialDiscount)
  const vatRate = Math.max(0, Number(invoice.vatRate) || 0)
  const vat = Math.round(net * vatRate / 100)
  return {
    name: invoice.name, kind: invoice.kind, date: invoice.createdAt, draft: invoice.status === 'draft',
    customer: invoice.billingCustomer ?? fallbackCustomer,
    description: invoice.description?.trim() !== invoice.notes?.trim() ? invoice.description : undefined,
    materials, materialTotal: materialCents / 100, labor: labor / 100, discount: discount / 100,
    materialDiscount: materialDiscount / 100, net: net / 100, vatRate, vat: vat / 100, total: (net + vat) / 100
  }
}
