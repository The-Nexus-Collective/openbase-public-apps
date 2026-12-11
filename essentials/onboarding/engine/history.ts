// Shared by Onboarding and Offboarding (O1): this folder is identical in both apps, checked by scripts/essentials/shared-copies.mjs.

/**
 * One change HR made to a run that the law cares about, kept on the run (`history`), oldest first. Today: a step that
 * stops or starts holding up "Ready to start" or "Dismissal sent". `by` is the account of HR who changed it.
 */
export type RunEvent = { at: string; by: string | null; step: string; key: string; what: 'blocksOff' | 'blocksOn'; reason: string | null }

/** A run keeps its last 200 changes; older ones drop out first. */
export const HISTORY_LIMIT = 200

export const historyOf = (v: unknown): RunEvent[] => (Array.isArray(v) ? (v as RunEvent[]) : [])

/**
 * What changing whether a step blocks means (O10): a legal step that stops blocking needs a reason, since HR then lets
 * the run go on with a legal duty open. Answers the change to record, or null when `blocks` does not change it, and the
 * issue when the reason is missing.
 */
export function blockChange(step: { legal?: string | null; blocks?: boolean | null }, blocks: boolean | null | undefined, reason: string | null | undefined): { what: RunEvent['what'] | null; reason: string | null; issue: string | null } {
  const why = reason?.trim() || null
  if (blocks == null || Boolean(step.blocks) === blocks) return { what: null, reason: why, issue: null }
  if (!blocks && step.legal && !why) return { what: 'blocksOff', reason: null, issue: 'reason: why this legal step no longer holds the run up' }
  return { what: blocks ? 'blocksOn' : 'blocksOff', reason: why, issue: null }
}

/** The run's history with one more change, the oldest dropped past the limit. */
export const withEvent = (history: unknown, event: RunEvent): RunEvent[] => [...historyOf(history), event].slice(-HISTORY_LIMIT)
