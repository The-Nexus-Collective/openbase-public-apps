import type { Money } from '@openbase/app-sdk'
import type { ChangeKind, ChangeValue, Dimension, PayValue } from '../shared/analytics'
import type { Key, T } from './i18n'

/** HR Core's word for a value of one of its fields (OPEN-267 #32), or `own` while HR Core names none. */
export type NameOf = (field: string, value: string, own: string) => string
export const ownWords: NameOf = (_field, _value, own) => own

const camel = (value: string) => value.replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase())

const KNOWN_EXITS = ['resignation', 'dismissal', 'mutual-agreement', 'fixed-term-end', 'retirement', 'death', 'new-employment', 'unknown']
const KNOWN_RELATIONSHIPS = ['employee', 'managing-director', 'apprentice', 'intern', 'working-student', 'contractor']
const KNOWN_MODES = ['office', 'hybrid', 'remote']
const KNOWN_REASONS = ['hire', 'raise', 'promotion', 'pay-scale', 'working-time', 'correction', 'other']

/** HR Core may add values to its lists; one this version does not know shows as HR Core wrote it. */
export function exitLabel(t: T, value: string | null | undefined, n: NameOf = ownWords): string {
  const v = value ?? 'unknown'
  return v === 'unknown' ? t('exit_unknown') : n('exitType', v, KNOWN_EXITS.includes(v) ? t(`exit_${camel(v)}` as Key) : v)
}

export function relationshipLabel(t: T, value: string | null | undefined, n: NameOf = ownWords): string {
  if (!value) return t('none')
  return n('relationship', value, KNOWN_RELATIONSHIPS.includes(value) ? t(`rel_${camel(value)}` as Key) : value)
}

export function modeLabel(t: T, value: string | null | undefined, n: NameOf = ownWords): string {
  if (!value) return t('none')
  return n('workMode', value, KNOWN_MODES.includes(value) ? t(`mode_${value}` as Key) : value)
}

export function reasonLabel(t: T, value: string | null | undefined, n: NameOf = ownWords): string {
  if (!value) return ''
  return n('reason', value, KNOWN_REASONS.includes(value) ? t(`reason_${camel(value)}` as Key) : value)
}

/** A base pay as recorded: the amount with its interval, and for a monthly salary paid more than twelve times how often. */
export function payLabel(t: T, locale: string, pay: PayValue): string {
  const amount = numbers(locale).money(pay.amount)
  if (pay.interval === 'month') return pay.paymentsPerYear && pay.paymentsPerYear !== 12 ? t('payPerMonthTimes', { amount, n: numbers(locale).n(pay.paymentsPerYear) }) : t('payPerMonth', { amount })
  if (pay.interval === 'year') return t('payPerYear', { amount })
  if (pay.interval === 'hour') return t('payPerHour', { amount })
  return `${amount} (${pay.interval})`
}

export const dimensionLabel = (t: T, d: Dimension) => t(d)

export const changeLabel = (t: T, kind: ChangeKind) => t(`change_${kind}` as Key)

/** A value of one dimension as people read it: a name HR Core keeps, a translated value, or "None". */
export function valueLabel(t: T, dimension: Dimension, key: string | null, label: string | null, n: NameOf = ownWords): string {
  if (!key) return t('none')
  if (dimension === 'relationship') return relationshipLabel(t, key, n)
  if (dimension === 'workMode') return modeLabel(t, key, n)
  return label ?? key
}

type ChangeRow = { kind: ChangeKind; from: ChangeValue | null; to: ChangeValue | null }

/** One side of a change as people read it: for working time the FTE and weekly hours, for pay the amount and interval, else the value of what changed. */
export function describeChange(t: T, locale: string, row: ChangeRow, side: 'from' | 'to', n: NameOf = ownWords): string {
  const v = row[side]
  if (!v) return ''
  if (row.kind === 'workingTime') {
    if (v.key === null) return t('none')
    const f = numbers(locale)
    const fte = f.n(Number(v.key))
    return v.label === null ? t('fteOnly', { fte }) : t('fteHours', { fte, hours: f.n(Number(v.label)) })
  }
  if (row.kind === 'pay') return v.pay ? payLabel(t, locale, v.pay) : t('none')
  const dimension: Dimension = row.kind === 'hired' || row.kind === 'left' ? 'legalEntity' : row.kind
  return valueLabel(t, dimension, v.key, v.label, n)
}

/** A person's cost centres: the code alone without a split, else each code with its share, e.g. "4100 (60 %), 4200 (40 %)". */
export function costSplit(locale: string, shares: readonly { code: string; share: number }[]): string {
  if (shares.length <= 1) return shares[0]?.code ?? ''
  const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2 })
  return new Intl.ListFormat(locale, { style: 'narrow', type: 'unit' }).format(shares.map((c) => `${c.code} (${percent.format(c.share / 100)})`))
}

export function numbers(locale: string) {
  const plain = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 })
  const one = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
  const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 })
  const change = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero' })
  const day = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' })
  const month = new Intl.DateTimeFormat(locale, { month: 'short', year: '2-digit', timeZone: 'UTC' })
  const monthLong = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' })
  // Intl picks the plural: 1 year, 4.3 years, 1 Jahr, 4,3 Jahre, 1 rok, 4,3 roku (OPEN-229).
  const years = new Intl.NumberFormat(locale, { style: 'unit', unit: 'year', unitDisplay: 'long', maximumFractionDigits: 1 })
  return {
    n: (v: number) => plain.format(v),
    one: (v: number) => one.format(v),
    /** Years with one decimal, e.g. an average tenure. */
    years: (v: number) => years.format(v),
    percent: (v: number) => percent.format(v),
    /** A change given in percent (5.5 for 5.5 %), with its sign. */
    change: (v: number) => change.format(v / 100),
    money: (v: Money) => money(locale, v),
    /** A yearly figure in whole units of its currency, e.g. "€62,673": cents only clutter a year's pay and its medians. */
    yearly: (v: Money) => money(locale, v, true),
    day: (v: string) => day.format(new Date(`${v}T00:00:00Z`)),
    month: (v: string) => month.format(new Date(`${v}-01T00:00:00Z`)),
    /** A month in words with its year, e.g. "December 2026", for files people read. */
    monthLong: (v: string) => monthLong.format(new Date(`${v}-01T00:00:00Z`)),
  }
}

const currencies = new Map<string, Intl.NumberFormat | null>()

/** An amount in its currency in the person's language; a currency code Intl does not know shows after the number. */
function money(locale: string, v: Money, whole = false): string {
  const key = `${locale}|${v.currency}|${whole}`
  if (!currencies.has(key)) {
    try {
      currencies.set(key, new Intl.NumberFormat(locale, { style: 'currency', currency: v.currency, ...(whole ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : {}) }))
    } catch {
      currencies.set(key, null)
    }
  }
  const format = currencies.get(key)
  const n = Number(v.amount)
  return format ? format.format(n) : `${new Intl.NumberFormat(locale, { maximumFractionDigits: whole ? 0 : 2 }).format(n)} ${v.currency}`
}

/** Day and month of a birthday (`MM-DD`) in the person's language, never a year. */
export function birthdayLabel(locale: string, monthDay: string): string {
  const [m, d] = monthDay.split('-').map(Number) as [number, number]
  if (!m || !d) return monthDay
  // A leap year, so 29 February formats too; the year is not shown.
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2000, m - 1, d)))
}

/** A count by gender, or a dash where HR Core keeps it back. */
export function genderCount(locale: string, value: number | null): string {
  return value === null ? '–' : new Intl.NumberFormat(locale).format(value)
}
