import { reachesAgeOn28February } from './countries'
import { addDays, dateOf, daysInMonth } from './dates'

/**
 * Age bands: what apps with rules for young workers need to know about a
 * person's age, without the date of birth (T7, L15). `under` is the lowest of
 * these ages the person has not reached yet; null from 18 on.
 */
export const AGE_LIMITS = [15, 16, 17, 18] as const
export type AgeLimit = (typeof AGE_LIMITS)[number]

export type AgeBand = { from: string; to: string; under: AgeLimit | null }

/** At most this many days in one answer, as for planned days. */
export const AGE_BAND_DAYS = 366

/**
 * The day someone born on `birth` reaches `years`: their birthday that year. Someone born on 29 February reaches it, in a
 * year without one, on the day the country of their legal entity gives (`reachesAgeOn28February`): 28 February in Poland,
 * 1 March elsewhere and without a country.
 */
export function ageReachedOn(birth: string, years: number, country?: string | null): string {
  const year = Number(birth.slice(0, 4)) + years
  const month = Number(birth.slice(5, 7))
  const day = Number(birth.slice(8, 10))
  const last = daysInMonth(year, month)
  if (day <= last) return dateOf(year, month, day)
  return reachesAgeOn28February(country) ? dateOf(year, month, last) : addDays(dateOf(year, month, last), 1)
}

/** The band of one day. */
export function underOn(birth: string, date: string, country?: string | null): AgeLimit | null {
  return AGE_LIMITS.find((years) => date < ageReachedOn(birth, years, country)) ?? null
}

/** The days from `from` to `to` (both included) in runs of the same band, in order. */
export function ageBandsOf(birth: string, from: string, to: string, country?: string | null): AgeBand[] {
  const changes = AGE_LIMITS.map((years) => ageReachedOn(birth, years, country)).filter((d) => d > from && d <= to)
  const starts = [from, ...changes]
  return starts.map((start, i) => ({ from: start, to: i + 1 < starts.length ? addDays(starts[i + 1]!, -1) : to, under: underOn(birth, start, country) }))
}
