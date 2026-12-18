import assert from 'node:assert/strict'
import test from 'node:test'
import { materialPlacementRows, setMaterialPlacement } from '../helpers/material-placement.ts'
import { collectRemainingMaterials } from '../server/helpers/billable-materials.ts'
import { normalizeInvoiceMaterials } from '../server/helpers/invoice-materials.ts'
import type { MaterialLine } from '../types/index.js'

const cable = { name: 'Kabel', quantity: 15, unit: 'm', unitPrice: 3, articleNumber: 'K-15' }
const switchgear = { name: 'Automaat', quantity: 2, unit: 'stuk', unitPrice: 12, placed: true }
const surcharge: MaterialLine = { name: 'Klein materiaal', quantity: 1, unitPrice: 20, kind: 'small-materials' }

test('planning toont alleen fysieke regels die nog niet geplaatst zijn, met hun originele index', () => {
  const { remaining, placed } = materialPlacementRows([surcharge, cable, switchgear, { ...cable, name: '' }])
  assert.deepEqual(remaining, [{ material: cable, index: 1 }])
  assert.deepEqual(placed, [{ material: switchgear, index: 2 }])
})

test('status afvinken en ongedaan maken wijzigt enkel de bedoelde materiaalregel', () => {
  const materials = [surcharge, cable, switchgear]
  const updated = setMaterialPlacement(materials, 1, true)!
  assert.deepEqual(updated, [surcharge, { ...cable, placed: true }, switchgear])
  assert.deepEqual(materials, [surcharge, cable, switchgear])
  const undone = setMaterialPlacement(updated, 1, false)!
  assert.deepEqual(materialPlacementRows(undone).remaining.map((row) => row.index), [1])
  for (const index of [-1, 0, 1.5, 3]) assert.equal(setMaterialPlacement(materials, index, true), undefined)
})

test('plaatsing heeft geen effect op facturatie en wordt niet op de factuur gekopieerd', () => {
  const billed = [{ ...cable, quantity: 6 }]
  const marked = setMaterialPlacement([cable], 0, true)!
  const before = normalizeInvoiceMaterials(collectRemainingMaterials([cable], billed))
  const after = normalizeInvoiceMaterials(collectRemainingMaterials(marked, billed))
  assert.deepEqual(after, before)
  assert.equal(after[0].quantity, 9)
  assert.equal(after[0].unitPrice, 3)
  assert.equal(Object.hasOwn(after[0], 'placed'), false)
  assert.deepEqual(collectRemainingMaterials(marked, [cable]), [])
})

test('bij gedeeltelijke plaatsing blijven alleen de resterende stuks op de meeneemlijst', () => {
  const updated = setMaterialPlacement([cable], 0, 7)!
  assert.equal(updated[0].quantity, 15)
  assert.equal(updated[0].unitPrice, 3)
  const { remaining, placed } = materialPlacementRows(updated)
  assert.equal(remaining[0].material.quantity, 8)
  assert.equal(placed[0].material.quantity, 7)
  assert.equal(setMaterialPlacement(updated, 0, 16), undefined)
  assert.equal(setMaterialPlacement(updated, 0, true)?.[0].placed, true)
  assert.equal(normalizeInvoiceMaterials(updated)[0].quantity, 15)
  assert.equal(Object.hasOwn(normalizeInvoiceMaterials(updated)[0], 'placedQuantity'), false)
})
