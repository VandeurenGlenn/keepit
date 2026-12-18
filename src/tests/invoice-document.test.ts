import assert from 'node:assert/strict'
import test from 'node:test'
import { invoiceDocument } from '../helpers/invoice-document.ts'
import type { Invoice } from '../types/index.js'

test('klantafdruk gebruikt bewaarde klantgegevens en bevat geen interne notities of bijlagen', () => {
  const invoice = { name: 'Werf', description: 'Klantomschrijving', notes: 'NIET AFDRUKKEN', invoiceImages: ['prive.jpg'],
    billingCustomer: { name: 'Oude klantnaam' }, materials: [{ name: 'Kabel', quantity: 3, unitPrice: 3 }],
    laborAmount: 60, jobMaterialDiscountAmount: 0.9, discountAmount: 8, vatRate: 21, status: 'draft'
  } as Invoice
  const output = invoiceDocument(invoice, { name: 'Intussen gewijzigd' })
  assert.equal(output.customer?.name, 'Oude klantnaam')
  assert.equal(output.description, 'Klantomschrijving')
  assert.equal(output.net, 60.1)
  assert.equal(output.vat, 12.62)
  assert.equal(output.total, 72.72)
  assert.equal(JSON.stringify(output).includes('NIET AFDRUKKEN'), false)
  assert.equal(JSON.stringify(output).includes('prive.jpg'), false)
  assert.equal(invoiceDocument({ ...invoice, description: invoice.notes }).description, undefined)
})
