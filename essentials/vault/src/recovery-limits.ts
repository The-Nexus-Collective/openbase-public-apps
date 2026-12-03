export const DELETED_LIST_LIMIT = 500
export const HISTORY_SCAN_LIMIT = 500
export const HISTORY_VERSION_LIMIT = 100

export type HistoryTruncation = 'scan' | 'display' | null

export async function boundedDeleted<T>(list: (limit: number, offset: number) => Promise<T[]>): Promise<{ items: T[]; hasMore: boolean }> {
  const items = await list(DELETED_LIST_LIMIT, 0)
  const hasMore = items.length === DELETED_LIST_LIMIT && (await list(1, DELETED_LIST_LIMIT)).length > 0
  return { items, hasMore }
}

export function boundedHistory<T>(entriesScanned: number, oldestFirst: T[]): { versions: T[]; truncation: HistoryTruncation } {
  const truncation = entriesScanned >= HISTORY_SCAN_LIMIT ? 'scan' : oldestFirst.length > HISTORY_VERSION_LIMIT ? 'display' : null
  return { versions: oldestFirst.slice(-HISTORY_VERSION_LIMIT).reverse(), truncation }
}

// During deployment newer clients can still receive an older response with
// no truncation metadata. Do not silently present an ambiguous limit as full.
export function historyTruncation(reported: HistoryTruncation | undefined, versions: Array<{ version: number }>, currentVersion: number): HistoryTruncation {
  if (reported !== undefined) return reported
  if (versions.length && versions[0]!.version < currentVersion) return 'scan'
  return versions.length >= HISTORY_VERSION_LIMIT ? 'display' : null
}
