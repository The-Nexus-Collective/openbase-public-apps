/**
 * A person's national identifier: one type and one value in their personal
 * details, sensitive like the rest of them (Till, 2026-12-03). The type
 * follows the country of the legal entities the person works for, and a
 * country without a type here shows nothing. Tax, social security, bank and
 * pension numbers are not identifiers of this kind: they belong to Payroll
 * data (ADR 0007 §8).
 */

export const NATIONAL_ID_TYPES = ['pesel'] as const
export type NationalIdType = (typeof NATIONAL_ID_TYPES)[number]

const BY_COUNTRY: Readonly<Record<string, NationalIdType>> = { PL: 'pesel' }

export function nationalIdTypeOf(country: string | null | undefined): NationalIdType | null {
  return (country && BY_COUNTRY[country]) || null
}

/** The types the countries of a person's legal entities define, each once, in a fixed order. */
export function nationalIdTypesFor(countries: readonly (string | null | undefined)[]): NationalIdType[] {
  const found = new Set(countries.map(nationalIdTypeOf).filter((t): t is NationalIdType => t !== null))
  return NATIONAL_ID_TYPES.filter((t) => found.has(t))
}

/** The value as it is kept: spaces and dashes people type for reading are dropped. */
export function normalNationalId(value: string): string {
  return value.replace(/[\s-]/g, '')
}

const PESEL_WEIGHTS = [1, 3, 7, 9, 1, 3, 7, 9, 1, 3] as const
/** The century a PESEL encodes in its month: 1800s +80, 1900s +0, 2000s +20, 2100s +40, 2200s +60. */
const PESEL_CENTURIES: readonly [number, number][] = [
  [80, 1800],
  [60, 2200],
  [40, 2100],
  [20, 2000],
  [0, 1900],
]

/** What is wrong with a PESEL, or null: eleven digits, a date of birth that exists and the check digit (Act on population records, art. 15). */
function peselIssue(value: string): string | null {
  if (!/^\d{11}$/.test(value)) return 'a PESEL has eleven digits'
  const digits = [...value].map(Number)
  const sum = PESEL_WEIGHTS.reduce((acc, w, i) => acc + w * digits[i]!, 0)
  if ((10 - (sum % 10)) % 10 !== digits[10]) return 'the check digit of this PESEL does not match'
  const coded = digits[2]! * 10 + digits[3]!
  const [offset, century] = PESEL_CENTURIES.find(([o]) => coded > o) ?? [0, 1900]
  const year = century + digits[0]! * 10 + digits[1]!
  const month = coded - offset
  const day = digits[4]! * 10 + digits[5]!
  const date = new Date(Date.UTC(year, month - 1, day))
  if (month < 1 || month > 12 || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return 'this PESEL holds no date of birth that exists'
  return null
}

/** What is wrong with a value of a type, or null. The message never repeats the value. */
export function nationalIdIssue(type: NationalIdType, value: string): string | null {
  switch (type) {
    case 'pesel':
      return peselIssue(value)
  }
}
