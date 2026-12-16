import { createValues, tableProblems, type DatedValue, type Values } from './core'
import de from './de/values.json'
import eu from './eu/values.json'
import pl from './pl/values.json'

/**
 * Compensation's country packs (C16), as HR Time keeps its own: an EU base with the Directive 2023/970 values, marked
 * "directive" while a member state has not transposed them, and the German and Polish packs with today's national
 * law. A legal entity reads its country's pack and the EU base. Every row carries its source; `asOf` is the day the
 * pack was last checked against its sources.
 */
export type CompPack = { country: string; firstDay: string; asOf: string; values: readonly DatedValue[] }

export const PACKS: Record<string, CompPack> = {
  EU: { country: 'EU', firstDay: '2026-06-07', asOf: '2026-12-10', values: eu.values as DatedValue[] },
  DE: { country: 'DE', firstDay: '2017-07-06', asOf: '2026-12-10', values: de.values as DatedValue[] },
  PL: { country: 'PL', firstDay: '2017-01-01', asOf: '2026-12-10', values: pl.values as DatedValue[] },
}

/** The packs that apply to a legal entity of a country: its own, if there is one, and the EU base. */
export function packsFor(country: string | null | undefined): CompPack[] {
  const own = country ? PACKS[country.toUpperCase()] : undefined
  return own ? [own, PACKS.EU!] : [PACKS.EU!]
}

/** One table of the packs of a country, read by day. */
export function valuesFor(country: string | null | undefined): Values {
  return createValues(packsFor(country).flatMap((p) => p.values))
}

/** Every row of a country's packs with its source, for showing where a duty comes from. */
export function rowsFor(country: string | null | undefined): readonly DatedValue[] {
  return packsFor(country).flatMap((p) => p.values)
}

/** What is wrong with a pack's table (the shared checks of rules/core); empty when it is fine. */
export const problemsOf = (pack: CompPack): string[] => tableProblems({ country: pack.country, firstDay: pack.firstDay, values: pack.values, rooms: [] })
