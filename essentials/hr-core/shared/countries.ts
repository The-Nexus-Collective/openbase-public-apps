/**
 * What HR Core asks for and shows depending on the country of an
 * employment's legal entity. HR Core holds facts, never rules: the leave and
 * time rules of a country live in the country packs of Leave and Time
 * (country-rule-packs.md). A legal entity without a country, or in a country
 * not named here, gets none of these.
 */

/** Countries whose statutory leave minimum HR Core shows as a hint on working time: Germany's § 3 BUrlG formula (PQ2). */
const STATUTORY_LEAVE_HINT: readonly string[] = ['DE']

/** Countries whose leave entitlement grows with leave seniority built up before the employment, which HR enters from proofs: Poland's staż urlopowy (PQ3). */
const LEAVE_SENIORITY: readonly string[] = ['PL']

export function asksLeaveSeniority(country: string | null | undefined): boolean {
  return Boolean(country && LEAVE_SENIORITY.includes(country))
}

/**
 * Countries where a public holiday on a Saturday owes everyone another day off in the same settlement period:
 * Poland, art. 130 § 2 KP (PQ10, PL30). HR Core reminds HR to set that day as a company day; Time checks it.
 */
const SATURDAY_HOLIDAY_DAY_OFF: readonly string[] = ['PL']

export function owesDayForSaturdayHoliday(country: string | null | undefined): boolean {
  return Boolean(country && SATURDAY_HOLIDAY_DAY_OFF.includes(country))
}

export function showsStatutoryLeave(country: string | null | undefined): boolean {
  return Boolean(country && STATUTORY_LEAVE_HINT.includes(country))
}

/**
 * Countries where someone born on 29 February reaches an age on 28 February in a year without one: Poland, art. 112 KC
 * (a term in years ends on the day before the date of its start, else at the end of the month). Everywhere else, and for a
 * legal entity without a country, 1 March, as German law gives (§ 187 (2), § 188 (3) BGB).
 */
const AGE_ON_28_FEBRUARY: readonly string[] = ['PL']

export function reachesAgeOn28February(country: string | null | undefined): boolean {
  return Boolean(country && AGE_ON_28_FEBRUARY.includes(country))
}
