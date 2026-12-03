/**
 * What HR Core asks for and shows depending on the country of an
 * employment's legal entity. HR Core holds facts, never rules: the leave and
 * time rules of a country live in the country packs of Leave and Time
 * (country-rule-packs.md). A legal entity without a country, or in a country
 * not named here, gets none of these.
 */

/** Countries whose statutory leave minimum HR Core shows as a hint on working time: Germany's § 3 BUrlG formula (PQ2). */
const STATUTORY_LEAVE_HINT: readonly string[] = ['DE']

export function showsStatutoryLeave(country: string | null | undefined): boolean {
  return Boolean(country && STATUTORY_LEAVE_HINT.includes(country))
}
