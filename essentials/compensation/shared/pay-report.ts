/**
 * What a person is paid in the current year, for HR's export (Personio's report attributes): computed from the pay HR
 * reads, in the pay's currency, never added across currencies. Overtime payouts are Time's and not here.
 */
import type { Money } from '@openbase/app-sdk'
import { cents, effectiveYearly, fromCents, fullTimeYearly, type BasePay } from './pay'

export type PayAttributes = {
  fte: number | null
  asPaid: Money | null
  hourly: Money | null
  recurring: Money | null
  oneTime: Money | null
  bonus: Money | null
  target: Money | null
  onTarget: Money | null
  totalPayout: Money | null
}

type Part = { kind: string; amount: Money; recurrence: string; validFrom: string; validTo: string | null }
const TIMES: Record<string, number> = { monthly: 12, quarterly: 4, 'half-yearly': 2, yearly: 1 }

/**
 * The attributes on `day`: recurring components in force count for a year, one-time payments and bonuses paid from
 * 1 January to `day`; the target bonus a year (a promise, outside the total payout); FTE from weekly and full-time
 * hours. Components in another currency than base pay are left out.
 */
export function payAttributesOf(input: { base: BasePay | null; weeklyHours: number | null; fullTimeHours: number | null; components: readonly Part[]; day: string }): PayAttributes {
  const hours = { weeklyHours: input.weeklyHours, fullTimeHours: input.fullTimeHours }
  const asPaid = input.base ? effectiveYearly(input.base, hours) : null
  const fullTime = input.base ? fullTimeYearly(input.base, hours) : null
  const currency = asPaid?.currency ?? fullTime?.currency ?? null
  const year = input.day.slice(0, 4)
  const mine = input.components.filter((c) => c.amount && c.amount.currency === currency)
  const inForce = (c: Part) => c.validFrom <= input.day && (!c.validTo || c.validTo >= input.day)
  const paid = (c: Part) => c.recurrence === 'once' && c.validFrom.startsWith(`${year}-`) && c.validFrom <= input.day
  const sum = (list: Part[], each: (c: Part) => number) => list.reduce((a, c) => a + each(c), 0)
  const recurring = sum(mine.filter((c) => c.kind !== 'target-bonus' && c.recurrence !== 'once' && inForce(c)), (c) => cents(c.amount.amount) * (TIMES[c.recurrence] ?? 0))
  const oneTime = sum(mine.filter((c) => c.kind !== 'target-bonus' && paid(c)), (c) => cents(c.amount.amount))
  const bonus = sum(mine.filter((c) => c.kind === 'bonus' && (paid(c) || (c.recurrence !== 'once' && inForce(c)))), (c) => cents(c.amount.amount) * (c.recurrence === 'once' ? 1 : (TIMES[c.recurrence] ?? 0)))
  const target = sum(mine.filter((c) => c.kind === 'target-bonus' && inForce(c)), (c) => cents(c.amount.amount) * (TIMES[c.recurrence] ?? 1))
  const m = (c: number | null) => (c === null || !currency ? null : { amount: fromCents(c), currency })
  const base = asPaid ? cents(asPaid.amount) : null
  const fullHours = input.fullTimeHours ?? 40
  return {
    fte: input.weeklyHours && input.fullTimeHours ? Math.round((input.weeklyHours / input.fullTimeHours) * 1000) / 10 : null,
    asPaid,
    hourly: fullTime ? { amount: fromCents(Math.round(cents(fullTime.amount) / (fullHours * 52))), currency: fullTime.currency } : null,
    recurring: m(currency ? recurring : null),
    oneTime: m(currency ? oneTime : null),
    bonus: m(currency ? bonus : null),
    target: m(currency ? target : null),
    onTarget: m(base === null ? null : base + target),
    totalPayout: m(base === null ? null : base + recurring + oneTime),
  }
}
