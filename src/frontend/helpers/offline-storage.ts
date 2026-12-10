export type StoredAction = { id: string }

export function setWorkActionParked<T extends StoredAction & { parked?: boolean; resolved?: boolean; prestationId?: string }>(
  actions: T[], id: string, parked: boolean, resolved = false
): T[] {
  const selected = actions.find((action) => action.id === id)
  if (!selected) return actions
  const parent = selected.prestationId?.startsWith('pending:') ? selected.prestationId.slice(8) : id
  return actions.map((action) => action.id === id || action.id === parent || action.prestationId === `pending:${parent}`
    ? { ...action, parked: parked || undefined, resolved: resolved || undefined }
    : action)
}

export function completeStoredWorkAction<T extends StoredAction & { prestationId?: string }>(
  current: T[], id: string, prestationId?: string
): T[] {
  return current.filter((item) => item.id !== id).map((item) =>
    prestationId && item.prestationId === `pending:${id}` ? { ...item, prestationId } : item
  )
}

export const legacyOfflineStorageKey = 'keepit.offlineActions'
export const offlineStorageKey = (userId: string) => `keepit.offlineActions.${userId}`

export const parseStoredActions = <T extends StoredAction>(value: string | null): T[] => {
  try {
    const parsed = JSON.parse(value || '[]')
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export const claimLegacyActions = <T extends StoredAction>(storage: Storage, userId: string): number => {
  if (!userId) throw new Error('Meld je eerst aan om oude offline registraties te herstellen.')
  const legacyActions = parseStoredActions<T>(storage.getItem(legacyOfflineStorageKey))
  if (!legacyActions.length) return 0
  const key = offlineStorageKey(userId)
  const current = parseStoredActions<T>(storage.getItem(key))
  const currentIds = new Set(current.map((action) => action.id))
  storage.setItem(key, JSON.stringify([...current, ...legacyActions.filter((action) => !currentIds.has(action.id))]))
  storage.removeItem(legacyOfflineStorageKey)
  return legacyActions.length
}
