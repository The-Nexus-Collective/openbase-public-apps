import { isDay } from './core'

/**
 * The payroll master data a country asks for, as field definitions the core
 * checks and the screens draw (P2: country fields show only for that
 * country's employments). A pack names its fields; a new country is a new
 * list, never a new column.
 */

/** The parts of a person's payroll master data, each dated on its own (PD31, PL49). */
export const AREAS = ['category', 'tax', 'insurance', 'bank', 'family'] as const
export type Area = (typeof AREAS)[number]

/** Format checks a field can ask for; each has a test. */
export const CHECKS = ['iban', 'bic', 'de-tax-id', 'de-sv-number', 'de-company-number', 'digits', 'pl-nip', 'pl-regon', 'pl-zus-title', 'pl-tax-office'] as const
export type Check = (typeof CHECKS)[number]

export type FieldKind = 'text' | 'enum' | 'date' | 'number' | 'boolean' | 'children' | 'members' | 'establishments'

export type FieldDef = {
  key: string
  kind: FieldKind
  /** For enum: the values, each with a string `option_<key>_<value>`. */
  values?: readonly string[]
  check?: Check
  /** For digits: how many. */
  digits?: number
  maxLength?: number
  min?: number
  max?: number
  /** Needed before the month can be closed for the person; `when` narrows it. */
  required?: boolean
  /** Shown and required only when another field of the same area has one of these values, e.g. a factor only for tax class 4. */
  when?: { field: string; is: readonly (string | boolean)[] }
  /** The person may propose it (P10); otherwise only HR enters it. */
  self?: boolean
}

export type Fields = Readonly<Record<Area, readonly FieldDef[]>>

/** One child for payroll (P5): the birth date and, in Germany, the day proof of parenthood was received; no names. */
export type Child = { birthDate: string; proofOn?: string | null }
/** A family member insured through the person (PL48, ZCNA): the form needs the name and PESEL. */
export type Member = { relation: string; name: string; birthDate: string; nationalId?: string | null }

/** A location of the legal entity with a company number of its own (DE: Betriebsnummer per establishment). */
export type Establishment = { location: string; companyNumber: string }

export const MEMBER_RELATIONS = ['child', 'spouse', 'parent', 'grandchild', 'other'] as const

/** Bank details for every country: IBAN checked by mod 97, BIC by its form, a different account holder at most 25 characters (DATEV). */
export const BANK_FIELDS: readonly FieldDef[] = [
  { key: 'iban', kind: 'text', check: 'iban', required: true, self: true, maxLength: 42 },
  { key: 'bic', kind: 'text', check: 'bic', self: true, maxLength: 11 },
  { key: 'holder', kind: 'text', self: true, maxLength: 25 },
]

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

const compact = (s: string) => s.replace(/[\s-]/g, '').toUpperCase()
const digitsOf = (s: string) => [...s].map(Number)

/** IBAN: two letters, two check digits, the account; mod 97 of the rearranged number is 1 (ISO 13616). */
export function validIban(raw: string): boolean {
  const s = compact(raw)
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s)) return false
  const known: Record<string, number> = { DE: 22, PL: 28, AT: 20, NL: 18, FR: 27, NO: 15 }
  if (known[s.slice(0, 2)] && s.length !== known[s.slice(0, 2)]) return false
  const moved = s.slice(4) + s.slice(0, 4)
  let rest = 0
  for (const ch of moved) {
    const n = /[A-Z]/.test(ch) ? String(ch.charCodeAt(0) - 55) : ch
    for (const d of n) rest = (rest * 10 + Number(d)) % 97
  }
  return rest === 1
}

/** An IBAN with all but the last four characters hidden, for lists. */
export const maskIban = (raw: string): string => {
  const s = compact(raw)
  return s.length > 4 ? `${s.slice(0, 2)}•• •••• ${s.slice(-4)}` : '••••'
}

/** The German tax ID: eleven digits, not starting with 0, check digit by ISO 7064 MOD 11,10 (§ 139b AO). */
export function validDeTaxId(raw: string): boolean {
  const s = compact(raw)
  if (!/^[1-9]\d{10}$/.test(s)) return false
  let product = 10
  for (const d of digitsOf(s.slice(0, 10))) {
    let sum = (d + product) % 10
    if (sum === 0) sum = 10
    product = (sum * 2) % 11
  }
  const check = 11 - product === 10 ? 0 : 11 - product
  return check === Number(s[10])
}

/**
 * The German social security number: area (2 digits), birth date (DDMMYY),
 * the birth name's initial, serial (2 digits) and a check digit. The letter
 * counts as its two-digit place in the alphabet; the twelve digits are
 * weighted 2,1,2,5,7,1,2,1,2,1,2,1, the digit sums of the products added, the
 * total mod 10 is the check digit (DSRV; not verified against the DSRV's text).
 */
export function validDeSvNumber(raw: string): boolean {
  const s = compact(raw)
  if (!/^\d{8}[A-Z]\d{3}$/.test(s)) return false
  const letter = String(s.charCodeAt(8) - 64).padStart(2, '0')
  const twelve = digitsOf(s.slice(0, 8) + letter + s.slice(9, 11))
  const weights = [2, 1, 2, 5, 7, 1, 2, 1, 2, 1, 2, 1]
  const total = twelve.reduce((sum, d, i) => {
    const p = d * weights[i]!
    return sum + Math.floor(p / 10) + (p % 10)
  }, 0)
  return total % 10 === Number(s[11])
}

/** The Polish NIP: ten digits, weights 6,5,7,2,3,4,5,6,7, the sum mod 11 is the last digit. */
export function validPlNip(raw: string): boolean {
  const s = compact(raw).replace(/^PL/, '')
  if (!/^\d{10}$/.test(s)) return false
  const sum = digitsOf(s.slice(0, 9)).reduce((t, d, i) => t + d * [6, 5, 7, 2, 3, 4, 5, 6, 7][i]!, 0) % 11
  return sum !== 10 && sum === Number(s[9])
}

/** The Polish PESEL: eleven digits, weights 1,3,7,9,1,3,7,9,1,3; the last digit makes the sum end in 0. */
export function validPesel(raw: string): boolean {
  const s = compact(raw)
  if (!/^\d{11}$/.test(s)) return false
  const sum = digitsOf(s.slice(0, 10)).reduce((t, d, i) => t + d * [1, 3, 7, 9, 1, 3, 7, 9, 1, 3][i]!, 0)
  return (10 - (sum % 10)) % 10 === Number(s[10])
}

/** The Polish REGON: nine digits (weights 8,9,2,3,4,5,6,7) or fourteen (2,4,8,5,0,9,7,3,6,1,2,4,8); mod 11, 10 counts as 0. */
export function validPlRegon(raw: string): boolean {
  const s = compact(raw)
  const weights = s.length === 9 ? [8, 9, 2, 3, 4, 5, 6, 7] : s.length === 14 ? [2, 4, 8, 5, 0, 9, 7, 3, 6, 1, 2, 4, 8] : null
  if (!weights || !/^\d+$/.test(s)) return false
  const sum = digitsOf(s.slice(0, -1)).reduce((t, d, i) => t + d * weights[i]!, 0) % 11
  return (sum === 10 ? 0 : sum) === Number(s[s.length - 1])
}

/** Whether a value passes a field's check. */
export function passes(check: Check, value: string, digits?: number): boolean {
  const s = compact(value)
  switch (check) {
    case 'iban':
      return validIban(value)
    case 'bic':
      return /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(s)
    case 'de-tax-id':
      return validDeTaxId(value)
    case 'de-sv-number':
      return validDeSvNumber(value)
    case 'de-company-number':
      return /^\d{8}$/.test(s)
    case 'digits':
      return new RegExp(`^\\d{${digits ?? 1}}$`).test(s)
    case 'pl-nip':
      return validPlNip(value)
    case 'pl-regon':
      return validPlRegon(value)
    case 'pl-zus-title':
      // Four digits of the title, the pension right (0–2) and the disability degree (0–3), e.g. 011000.
      return /^\d{4}[0-2][0-3]$/.test(s)
    case 'pl-tax-office':
      return /^\d{4}$/.test(s)
  }
}

/** A value as it is kept: identifiers without spaces and in capitals, so exports and checks see one form. */
function normalise(def: FieldDef, value: string): string {
  return def.check && def.check !== 'digits' ? compact(value).replace(/^PL(?=\d{10}$)/, '') : value.trim()
}

export type Values = Record<string, unknown>

const shown = (defs: readonly FieldDef[], values: Values, def: FieldDef) => !def.when || def.when.is.includes(values[def.when.field] as string | boolean)

/**
 * Checks values of one area against its fields and answers them as they are
 * kept, with the issues found. Unknown keys and wrong shapes are issues; a
 * field whose condition does not hold is dropped. `self`: the person
 * proposes, and may only touch fields open to them.
 */
export function checkValues(defs: readonly FieldDef[], values: Values, opts: { self?: boolean } = {}): { values: Values; issues: string[] } {
  const issues: string[] = []
  const out: Values = {}
  const byKey = new Map(defs.map((d) => [d.key, d]))
  for (const key of Object.keys(values)) {
    const def = byKey.get(key)
    if (!def) issues.push(`${key}: not a field here`)
    else if (opts.self && !def.self) issues.push(`${key}: only HR enters it`)
  }
  for (const def of defs) {
    if (!(def.key in values)) continue
    const raw = values[def.key]
    if (raw === null || raw === '' || raw === undefined) {
      out[def.key] = null
      continue
    }
    const at = def.key
    switch (def.kind) {
      case 'text': {
        if (typeof raw !== 'string') {
          issues.push(`${at}: text`)
          break
        }
        const v = normalise(def, raw)
        if (def.maxLength && v.length > def.maxLength) issues.push(`${at}: at most ${def.maxLength} characters`)
        else if (def.check && !passes(def.check, v, def.digits)) issues.push(`${at}: not a valid ${def.check}${def.digits ? ` of ${def.digits} digits` : ''}`)
        else out[def.key] = v
        break
      }
      case 'enum':
        if (typeof raw !== 'string' || !def.values?.includes(raw)) issues.push(`${at}: one of ${def.values?.join(', ')}`)
        else out[def.key] = raw
        break
      case 'date':
        if (!isDay(raw)) issues.push(`${at}: a day as YYYY-MM-DD`)
        else out[def.key] = raw
        break
      case 'number':
        if (typeof raw !== 'number' || !Number.isFinite(raw) || (def.min !== undefined && raw < def.min) || (def.max !== undefined && raw > def.max)) issues.push(`${at}: a number from ${def.min ?? '…'} to ${def.max ?? '…'}`)
        else out[def.key] = raw
        break
      case 'boolean':
        if (typeof raw !== 'boolean') issues.push(`${at}: yes or no`)
        else out[def.key] = raw
        break
      case 'children': {
        const list = Array.isArray(raw) ? (raw as unknown[]) : null
        const ok = list?.every((c) => typeof c === 'object' && c !== null && isDay((c as Child).birthDate) && ((c as Child).proofOn == null || isDay((c as Child).proofOn)))
        if (!list || !ok || list.length > 20) issues.push(`${at}: a list of { birthDate, proofOn } with days as YYYY-MM-DD`)
        else out[def.key] = list.map((c) => ({ birthDate: (c as Child).birthDate, proofOn: (c as Child).proofOn ?? null }))
        break
      }
      case 'members': {
        const list = Array.isArray(raw) ? (raw as unknown[]) : null
        const ok = list?.every((m) => {
          const x = m as Member
          return typeof m === 'object' && m !== null && (MEMBER_RELATIONS as readonly string[]).includes(x.relation) && typeof x.name === 'string' && x.name.trim().length > 0 && x.name.length <= 200 && isDay(x.birthDate) && (x.nationalId == null || validPesel(String(x.nationalId)))
        })
        if (!list || !ok || list.length > 20) issues.push(`${at}: a list of { relation, name, birthDate, nationalId } (PESEL: 11 digits with its check digit)`)
        else out[def.key] = list.map((m) => ({ relation: (m as Member).relation, name: (m as Member).name.trim(), birthDate: (m as Member).birthDate, nationalId: (m as Member).nationalId == null ? null : compact(String((m as Member).nationalId)) }))
        break
      }
      case 'establishments': {
        const list = Array.isArray(raw) ? (raw as unknown[]) : null
        const ok = list?.every((e) => typeof e === 'object' && e !== null && typeof (e as Establishment).location === 'string' && (e as Establishment).location.length > 0 && /^\d{8}$/.test(compact(String((e as Establishment).companyNumber ?? ''))))
        if (!list || !ok || list.length > 100) issues.push(`${at}: a list of { location, companyNumber } with eight digits`)
        else out[def.key] = list.map((e) => ({ location: (e as Establishment).location, companyNumber: compact((e as Establishment).companyNumber) }))
        break
      }
    }
  }
  return { values: out, issues }
}

/** Merges a change into the values in force: null clears a field; fields whose condition no longer holds are dropped. */
export function merge(defs: readonly FieldDef[], current: Values, change: Values): Values {
  const next: Values = { ...current }
  for (const [k, v] of Object.entries(change)) {
    if (v === null) delete next[k]
    else next[k] = v
  }
  for (const def of defs) if (def.key in next && !shown(defs, next, def)) delete next[def.key]
  return next
}

/** The required fields of an area that are empty, given its values. */
export function missing(defs: readonly FieldDef[], values: Values): string[] {
  return defs.filter((d) => d.required && shown(defs, values, d) && (values[d.key] === undefined || values[d.key] === null || values[d.key] === '')).map((d) => d.key)
}

/** Whether a field is shown for the values of its area. */
export const isShown = shown
