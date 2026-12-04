/** Who entered a row of master data. */
export const SOURCES = ['hr', 'person', 'import'] as const
export type Source = (typeof SOURCES)[number]

export const PROPOSAL_STATES = ['open', 'applied', 'declined', 'withdrawn', 'failed'] as const
export type ProposalState = (typeof PROPOSAL_STATES)[number]

/** One dated row of an area, as the screens and checks read it. */
export type Row = { area: string; validFrom: string; values?: Record<string, unknown> | null }

/** The values of an area in force on a day: the row with the latest `validFrom` not after it. */
export function valuesOn<R extends Row>(rows: readonly R[], area: string, on: string): R | null {
  return rows.filter((r) => r.area === area && r.validFrom <= on).sort((a, b) => b.validFrom.localeCompare(a.validFrom))[0] ?? null
}
