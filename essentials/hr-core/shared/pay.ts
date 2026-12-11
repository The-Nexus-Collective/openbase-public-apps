import type { Money } from '@openbase/app-sdk'

/**
 * Which managers of a legal entity's people read their pay: none, the line
 * manager, or everyone above in the reporting line. A company decides; in
 * many, managers negotiate raises with their team and need it.
 */
export const PAY_FOR_MANAGERS = ['none', 'line', 'chain'] as const
export type PayForManagers = (typeof PAY_FOR_MANAGERS)[number]

/** A base pay is a monthly or yearly salary, or an hourly wage. */
export const PAY_INTERVALS = ['month', 'year', 'hour'] as const
export type PayInterval = (typeof PAY_INTERVALS)[number]

/** Why the base pay changed; `hire` is the first entry of an employment. */
export const PAY_REASONS = ['hire', 'raise', 'promotion', 'pay-scale', 'working-time', 'correction', 'other'] as const
export type PayReason = (typeof PAY_REASONS)[number]

/**
 * Parts of pay beyond the base: paid with it every month, quarter, half year
 * or year, or once. A `target-bonus` is the bonus agreed for full target
 * achievement (NachwG § 2 (1) no. 7), a term, not a payment: what is paid out
 * is a `bonus` (Compensation C10, decided 2026-12-10).
 */
export const COMPONENT_KINDS = ['allowance', 'benefit', 'company-car', 'bonus', 'commission', 'special-payment', 'target-bonus', 'other'] as const
export type ComponentKind = (typeof COMPONENT_KINDS)[number]

/**
 * How often a component is paid. A quarterly, half-yearly or yearly one is
 * paid in the month of its first day and every three, six or twelve months
 * after it.
 */
export const RECURRENCES = ['monthly', 'quarterly', 'half-yearly', 'yearly', 'once'] as const
export type Recurrence = (typeof RECURRENCES)[number]

/** Monthly salaries a year: 12, or up to 15 with a 13th and 14th month salary paid as such. */
export const MIN_PAYMENTS = 12
export const MAX_PAYMENTS = 15

/** Weeks a year an hourly wage is counted over for the yearly figure. */
export const WEEKS_A_YEAR = 52

const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/

/** An amount as entered: a positive decimal with at most two places, kept as text so nothing is rounded. */
export function amountIssue(amount: string, field = 'amount'): string | null {
  if (!AMOUNT.test(amount) || Number(amount) <= 0) return `${field}: a positive amount with at most two decimals, e.g. "4250.00"`
  return null
}

/** Two places, the way amounts are kept. */
export const asAmount = (n: number) => (Math.round(n * 100) / 100).toFixed(2)

/**
 * The base pay for a year: a monthly salary times the payments a year, a
 * yearly salary as it is, an hourly wage times the weekly hours of the day
 * times 52. Null for an hourly wage without weekly hours.
 */
export function yearlyOf(pay: { amount: Money; interval: PayInterval; paymentsPerYear?: number | null }, weeklyHours?: number | null): Money | null {
  const n = Number(pay.amount.amount)
  if (pay.interval === 'year') return { amount: asAmount(n), currency: pay.amount.currency }
  if (pay.interval === 'month') return { amount: asAmount(n * (pay.paymentsPerYear ?? MIN_PAYMENTS)), currency: pay.amount.currency }
  if (weeklyHours === null || weeklyHours === undefined) return null
  return { amount: asAmount(n * weeklyHours * WEEKS_A_YEAR), currency: pay.amount.currency }
}

/** Payments a year of each recurrence; a one-time payment is not counted. */
const PAYMENTS_A_YEAR: Record<Recurrence, number> = { monthly: 12, quarterly: 4, 'half-yearly': 2, yearly: 1, once: 0 }

/** Kinds that are agreed terms, never paid as such, so not counted as money paid. */
export const UNPAID_KINDS: readonly ComponentKind[] = ['target-bonus']

/** A recurring component for a year: its amount times its payments a year (twelve, four, two or one); a target bonus is not paid, so 0. */
export function componentYearly(c: { amount: Money; recurrence: Recurrence; kind?: string }): number {
  if (UNPAID_KINDS.includes(c.kind as ComponentKind)) return 0
  return Number(c.amount.amount) * PAYMENTS_A_YEAR[c.recurrence]
}

/** A component given as a percent of base pay: between these, with at most two decimals. */
export const MIN_PERCENT = 0.01
export const MAX_PERCENT = 1000

/**
 * A month of base pay, what a percentage component counts from: a monthly
 * salary as it is, a yearly one divided by 12, an hourly wage times the
 * weekly hours times 52 divided by 12. Null for an hourly wage without
 * weekly hours.
 */
export function monthlyBaseOf(pay: { amount: Money; interval: PayInterval }, weeklyHours?: number | null): Money | null {
  const n = Number(pay.amount.amount)
  if (pay.interval === 'month') return { amount: asAmount(n), currency: pay.amount.currency }
  if (pay.interval === 'year') return { amount: asAmount(n / 12), currency: pay.amount.currency }
  if (weeklyHours === null || weeklyHours === undefined) return null
  return { amount: asAmount((n * weeklyHours * WEEKS_A_YEAR) / 12), currency: pay.amount.currency }
}

/** `percent` of a month of base pay, rounded to the cent. */
export function percentOf(base: Money, percent: number): Money {
  return { amount: asAmount((Number(base.amount) * percent) / 100), currency: base.currency }
}

/**
 * The day a component's amount counts from: a one-time payment's day; for a
 * recurring one today, but not before it starts nor after it ends.
 */
export function dueDayOf(c: { recurrence: Recurrence; validFrom: string; validTo?: string | null }, today: string): string {
  if (c.recurrence === 'once' || today < c.validFrom) return c.validFrom
  return c.validTo && today > c.validTo ? c.validTo : today
}

/** Change from one base pay to the next in percent, to one decimal; null across currencies, intervals or from nothing. */
export function changePercent(before: { amount: Money; interval: PayInterval } | null, after: { amount: Money; interval: PayInterval }): number | null {
  if (!before || before.interval !== after.interval || before.amount.currency !== after.amount.currency) return null
  const a = Number(before.amount.amount)
  return a > 0 ? Math.round(((Number(after.amount.amount) - a) / a) * 1000) / 10 : null
}

/** A salary band Compensation shares through `pay-range@1`: a year's base pay at full time for a job and place. */
export type PayRange = { job: string; legalEntity: string | null; location: string | null; min: Money; max: Money; validFrom: string }

/**
 * The band of a job for an employment on a day, as Compensation applies it: one for its location wins over one for its
 * legal entity, which wins over one for everywhere; among those the latest that started on or before the day.
 */
export function bandFor(ranges: readonly PayRange[], job: string, place: { legalEntity: string | null; location: string | null }, day: string): PayRange | null {
  const started = ranges.filter((r) => r.job === job && r.validFrom <= day)
  const latest = (list: PayRange[]) => [...list].sort((a, b) => b.validFrom.localeCompare(a.validFrom))[0] ?? null
  return (place.location ? latest(started.filter((r) => r.location === place.location)) : null) ?? (place.legalEntity ? latest(started.filter((r) => !r.location && r.legalEntity === place.legalEntity)) : null) ?? latest(started.filter((r) => !r.location && !r.legalEntity))
}

/** Where a year's pay at full time sits in a band, 0 % at the minimum to 100 % at the maximum, one decimal; null in another currency. */
export function bandPosition(fullTime: Money, band: { min: Money; max: Money }): number | null {
  if (fullTime.currency !== band.min.currency) return null
  const [p, min, max] = [Number(fullTime.amount), Number(band.min.amount), Number(band.max.amount)]
  return max > min ? Math.round(((p - min) / (max - min)) * 1000) / 10 : null
}
