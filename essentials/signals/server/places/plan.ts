export type PlacesSearchPair = {
  query: string
  locality: string
}

export const DEFAULT_LOCALITIES_PER_RUN = 3
export const MAX_PLACES_QUERIES = 3
export const MAX_CACHED_LOCALITIES = 40

/** Deduplicates a list of strings case-insensitively while preserving order and trimming. */
export function normalizeStringList(value: unknown, cap: number): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (!trimmed) continue
    const key = trimmed.toLocaleLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(trimmed)
    if (result.length >= cap) break
  }
  return result
}

/** Manual priority localities stay first; cached country localities fill the rotation without duplicates. */
export function buildEffectiveLocalities(manual: readonly string[], country: readonly string[]): string[] {
  return normalizeStringList([...manual, ...country], Number.MAX_SAFE_INTEGER)
}

/**
 * Locality-major search plan so every configured query is touched inside the first locality
 * before any single query can consume the run's lead cap.
 */
export function buildSearchPlan(
  queries: readonly string[],
  localities: readonly string[],
): PlacesSearchPair[] {
  const plan: PlacesSearchPair[] = []
  for (const locality of localities) {
    for (const query of queries) {
      plan.push({ query, locality })
    }
  }
  return plan
}

/** Rotates queries by one position per run so each target category takes a turn at the front. */
export function rotateQueries(
  queries: readonly string[],
  cursor: number,
): { ordered: string[]; nextCursor: number } {
  if (queries.length === 0) return { ordered: [], nextCursor: 0 }
  const start = ((Math.trunc(cursor) % queries.length) + queries.length) % queries.length
  const ordered = [...queries.slice(start), ...queries.slice(0, start)]
  return { ordered, nextCursor: (start + 1) % queries.length }
}

/** Picks a circular slice of localities and returns the cursor after the slice. */
export function nextLocalities(
  effectiveList: readonly string[],
  cursor: number,
  count: number,
): { picked: string[]; nextCursor: number } {
  if (effectiveList.length === 0) return { picked: [], nextCursor: 0 }
  const start =
    ((Math.trunc(cursor) % effectiveList.length) + effectiveList.length) % effectiveList.length
  const take = Math.max(0, Math.trunc(count))
  const nextCursor = (start + take) % effectiveList.length
  if (take === 0) return { picked: [], nextCursor: start }
  if (effectiveList.length < take) return { picked: [...effectiveList], nextCursor }

  const picked = Array.from(
    { length: take },
    (_, offset) => effectiveList[(start + offset) % effectiveList.length]!,
  )
  return { picked, nextCursor }
}

/**
 * Advances the locality cursor by the number of distinct localities actually searched in a run,
 * so a run that hits its lead cap inside locality 1 starts the next run at locality 2.
 */
export function advanceLocalityCursorBySearches(
  effectiveList: readonly string[],
  cursor: number,
  searchedLocalities: readonly string[],
): number {
  const searchedCount = Math.min(
    effectiveList.length,
    new Set(searchedLocalities.map((locality) => locality.trim()).filter(Boolean)).size,
  )
  return nextLocalities(effectiveList, cursor, searchedCount).nextCursor
}

/** Records a locality as searched once, immediately before provider I/O. */
export function recordSearchedLocality(searched: readonly string[], locality: string): string[] {
  const trimmed = locality.trim()
  if (!trimmed || searched.includes(trimmed)) return [...searched]
  return [...searched, trimmed]
}

/** Clamps per-query Places demand to 20..60 (1..3 pages of 20). */
export function placesMaxResults(requestedBudget: number): number {
  return Math.min(60, Math.max(20, Math.ceil(requestedBudget)))
}

/** Combines query rotation, locality selection, and locality-major search planning for a run. */
export function selectPlacesRunSlice(input: {
  queries: readonly string[]
  manualLocalities: readonly string[]
  cachedLocalities: readonly string[]
  queryCursor: number
  localityCursor: number
  localitiesPerRun?: number
}): {
  orderedQueries: string[]
  nextQueryCursor: number
  effectiveLocalities: string[]
  pickedLocalities: string[]
  searchPlan: PlacesSearchPair[]
} {
  const { ordered: orderedQueries, nextCursor: nextQueryCursor } = rotateQueries(
    input.queries,
    input.queryCursor,
  )
  const effectiveLocalities = buildEffectiveLocalities(input.manualLocalities, input.cachedLocalities)
  const { picked: pickedLocalities } = nextLocalities(
    effectiveLocalities,
    input.localityCursor,
    input.localitiesPerRun ?? DEFAULT_LOCALITIES_PER_RUN,
  )
  return {
    orderedQueries,
    nextQueryCursor,
    effectiveLocalities,
    pickedLocalities,
    searchPlan: buildSearchPlan(orderedQueries, pickedLocalities),
  }
}
