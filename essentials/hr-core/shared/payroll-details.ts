/**
 * Fields of personal-details@1 an app may ask about as missing without
 * reading them (`missingPersonalDetails`). The disability fields are left
 * out: whether one is recorded at all is health data.
 */
export const ASKABLE_DETAILS = ['birthName', 'dateOfBirth', 'birthPlace', 'birthCountry', 'gender', 'nationality', 'nationalId', 'street', 'postalCode', 'city', 'country'] as const
export type AskableDetail = (typeof ASKABLE_DETAILS)[number]

/** The personalDetails field each askable personal-details@1 field is kept in. */
export const DETAIL_FIELDS: Readonly<Record<AskableDetail, string>> = {
  birthName: 'birthName',
  dateOfBirth: 'dateOfBirth',
  birthPlace: 'birthPlace',
  birthCountry: 'birthCountry',
  gender: 'gender',
  nationality: 'nationality',
  nationalId: 'nationalId',
  street: 'privateAddress',
  postalCode: 'privatePostalCode',
  city: 'privateCity',
  country: 'privateCountry',
}

/** The askable fields among `fields` that hold no value in `details` (all of them without a record), in the order asked. */
export function missingOf(details: Readonly<Record<string, unknown>> | null, fields: readonly AskableDetail[]): AskableDetail[] {
  return [...new Set(fields)].filter((f) => {
    const v = details?.[DETAIL_FIELDS[f]]
    return v === null || v === undefined || (typeof v === 'string' && !v.trim())
  })
}

/** At most this many months in one reachesAge range. */
export const REACHES_AGE_MONTHS = 12

/**
 * Whether a range is whole calendar months, at most twelve: from the first
 * of a month to the last day of a month. Whole months reveal at most the
 * month a person reaches an age, never the day of their birthday.
 */
export function wholeMonthsIssue(from: string, to: string): string | null {
  if (from.slice(8) !== '01') return 'from: the first day of a month'
  const [y, m, d] = to.split('-').map(Number) as [number, number, number]
  if (d !== new Date(Date.UTC(y, m, 0)).getUTCDate()) return 'to: the last day of a month'
  const months = (y - Number(from.slice(0, 4))) * 12 + (m - Number(from.slice(5, 7))) + 1
  if (months < 1) return 'to: on or after from'
  if (months > REACHES_AGE_MONTHS) return `to: at most ${REACHES_AGE_MONTHS} months after from`
  return null
}
