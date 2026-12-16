import { addMonths } from './dates'

/** A degree of disability (GdB) from which a person is severely disabled in Germany (§ 2 (2) SGB IX). */
export const SEVERE_DEGREE = 50

/** Poland's degrees of disability (stopień niepełnosprawności, art. 3 of the act on vocational rehabilitation): lekki, umiarkowany, znaczny. */
export const PL_DISABILITY_CLASSES = ['mild', 'moderate', 'severe'] as const
export type PlDisabilityClass = (typeof PL_DISABILITY_CLASSES)[number]

export type DisabilityFacts = {
  disabilityDegree?: number | null
  disabilityEqualStatus?: boolean | null
  disabilityValidUntil?: string | null
  disabilitySince?: string | null
  disabilityClassPl?: string | null
}

/**
 * Whether the person is owed extra leave for a disability on `on`, and from
 * when, as Leave needs it; never the degree or the class. Germany: a degree
 * of 50 or more (§ 208 SGB IX), not equal status alone (§ 151 (3) SGB IX),
 * from the day it was recognised. Poland: a moderate or severe degree, from
 * one year after it was recognised (art. 19 of the act on vocational
 * rehabilitation). Both only while the decision is valid; nowhere else.
 * Our reading of the law, with its source.
 */
export function extraLeaveOf(country: string | null | undefined, d: DisabilityFacts | null, on: string): { entitled: boolean; since: string | null } {
  const none = { entitled: false, since: null }
  if (!d || (d.disabilityValidUntil && d.disabilityValidUntil < on)) return none
  if (country === 'DE') {
    if ((d.disabilityDegree ?? 0) < SEVERE_DEGREE) return none
    if (d.disabilitySince && d.disabilitySince > on) return none
    return { entitled: true, since: d.disabilitySince ?? null }
  }
  if (country === 'PL') {
    if (d.disabilityClassPl !== 'moderate' && d.disabilityClassPl !== 'severe') return none
    // The year runs from the recognition; without its date HR Core cannot tell, so it says no.
    if (!d.disabilitySince) return none
    const since = addMonths(d.disabilitySince, 12)
    return since <= on ? { entitled: true, since } : none
  }
  return none
}
