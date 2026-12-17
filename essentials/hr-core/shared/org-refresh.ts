/**
 * The workspace refresh: reporting lines, who reads each employment, HR teams' reach and the directory follow
 * employment changes once per slot of a few seconds, at the slot's end (`orgRefresh`); the directory alone follows
 * person changes half a slot later (`directoryRefresh`), so the two never run at once.
 */
export const ORG_REFRESH_SLOT_MS = 10_000

export type RefreshTrigger = 'orgRefresh' | 'directoryRefresh'
export const REFRESH_TRIGGERS: readonly RefreshTrigger[] = ['orgRefresh', 'directoryRefresh']

/** The timer key of a refresh for the slot a moment (epoch milliseconds) falls in. */
export const orgRefreshKey = (ms: number) => `slot:${Math.floor(ms / ORG_REFRESH_SLOT_MS) * ORG_REFRESH_SLOT_MS}`

/** When a refresh of the slot a moment falls in runs: the slot's end, half a slot after it for the directory alone. */
export const orgRefreshAt = (ms: number, trigger: RefreshTrigger = 'orgRefresh') =>
  new Date((Math.floor(ms / ORG_REFRESH_SLOT_MS) + 1) * ORG_REFRESH_SLOT_MS + (trigger === 'directoryRefresh' ? ORG_REFRESH_SLOT_MS / 2 : 0))
