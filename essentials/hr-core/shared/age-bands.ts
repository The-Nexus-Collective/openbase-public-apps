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
 * The day someone born on `birth` reaches `years`: their birthday that year.
 * Someone born on 29 February reaches it on 1 March in a year without one.
 * That is German law (§ 187 (2), § 188 (3) BGB); Polish law (art. 112 KC)
 * would give 28 February. The later day keeps the protection of the young one
 * day longer, which is the safe side for every country.
 */
export function ageReachedOn(birth: string, years: number): string {
  const year = Number(birth.slice(0, 4)) + years
  const month = Number(birth.slice(5, 7))
  const day = Number(birth.slice(8, 10))
  return day > daysInMonth(year, month) ? addDays(dateOf(year, month, daysInMonth(year, month)), 1) : dateOf(year, month, day)
}

/** The band of one day. */
export function underOn(birth: string, date: string): AgeLimit | null {
  return AGE_LIMITS.find((years) => date < ageReachedOn(birth, years)) ?? null
}

/** The days from `from` to `to` (both included) in runs of the same band, in order. */
export function ageBandsOf(birth: string, from: string, to: string): AgeBand[] {
  const changes = AGE_LIMITS.map((years) => ageReachedOn(birth, years)).filter((d) => d > from && d <= to)
  const starts = [from, ...changes]
  return starts.map((start, i) => ({ from: start, to: i + 1 < starts.length ? addDays(starts[i + 1]!, -1) : to, under: underOn(birth, start) }))
}
