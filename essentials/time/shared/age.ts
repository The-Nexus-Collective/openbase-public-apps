import type { Flag } from '../rules/core'

export type AgeBand = { from: string; to: string; under: number | null }

/**
 * HR Core's age bands as the flags the packs read (T7): `under-18` while the
 * person is not 18 yet, `under-16` while not 16. Before the first band the
 * person was at least as young, so a young first band reaches back without
 * a start; an adult last band ends nothing.
 */
export function ageFlags(bands: AgeBand[]): Flag[] {
  const sorted = [...bands].filter((b) => b.from <= b.to).sort((a, b) => (a.from < b.from ? -1 : 1))
  const out: Flag[] = []
  for (const [kind, limit] of [['under-18', 18], ['under-16', 16]] as const) {
    const young = sorted.filter((b) => b.under !== null && b.under <= limit)
    if (!young.length) continue
    const first = young[0]!
    const last = young[young.length - 1]!
    const reachesBack = first === sorted[0]
    const runsOn = last === sorted[sorted.length - 1]
    out.push({ kind, from: reachesBack ? '1900-01-01' : first.from, to: runsOn ? null : last.to })
  }
  return out
}
