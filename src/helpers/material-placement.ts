import type { MaterialLine } from '../types/index.js'

export const isPhysicalJobMaterial = (material?: MaterialLine): material is MaterialLine =>
  Boolean(material && material.kind !== 'small-materials' && typeof material.name === 'string' && material.name.trim())

export const placedMaterialQuantity = (material: MaterialLine): number => {
  const total = Number.isFinite(material.quantity) ? Math.max(0, material.quantity) : 0
  return material.placed === true ? total : Math.min(total, Math.max(0, Number(material.placedQuantity) || 0))
}

export const placementFields = (total: number, quantity: number) => ({
  placed: quantity > 0 && quantity === total ? true : undefined,
  placedQuantity: quantity > 0 && quantity < total ? quantity : undefined
})

export const materialPlacementRows = (materials: MaterialLine[] = []) => {
  const remaining: { material: MaterialLine; index: number }[] = []
  const placed: typeof remaining = []
  materials.forEach((material, index) => {
    if (!isPhysicalJobMaterial(material)) return
    const installed = placedMaterialQuantity(material)
    if (material.placed === true) placed.push({ material, index })
    else {
      remaining.push({ material: installed ? { ...material, quantity: Number((material.quantity - installed).toFixed(8)) } : material, index })
      if (installed) placed.push({ material: { ...material, quantity: installed }, index })
    }
  })
  return { remaining, placed }
}

export const setMaterialPlacement = (materials: MaterialLine[] = [], index: number, value: boolean | number) => {
  const row = materials[index]
  if (!Number.isInteger(index) || index < 0 || !isPhysicalJobMaterial(row)) return undefined
  const quantity = typeof value === 'boolean' ? value ? row.quantity : 0 : value
  if (!Number.isFinite(quantity) || quantity < 0 || quantity > row.quantity) return undefined
  return materials.map((material, i) => {
    if (i !== index) return material
    const { placedQuantity, ...original } = material
    const fields = placementFields(row.quantity, quantity)
    return { ...original, placed: fields.placed, ...(fields.placedQuantity && { placedQuantity: fields.placedQuantity }) }
  })
}
