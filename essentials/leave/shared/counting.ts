import { eachDay, round, type Day, type PlannedDay } from '../rules/core'
import type { AccountUnit } from '../rules/leave'

export type Half = 'none' | 'start' | 'end' | 'both'

/** One day of an absence: the part of the day it covers, the planned hours that are, and what it takes. */
export type CountedDay = { date: Day; share: number; hours: number; amount: number }

/** The share of each day of a period: half at the start or end where asked, else whole. */
export function shareOn(date: Day, from: Day, to: Day, half: Half): number {
  const first = date === from && (half === 'start' || half === 'both')
  const last = date === to && (half === 'end' || half === 'both')
  return first || last ? 0.5 : 1
}

/**
 * How much each day of an absence takes, neutral for every country (country-rule-packs.md, 1.1). In days: the
 * share of a working day (`hours / scheduled`, so a company half day is 0.5). In hours: the day's planned hours.
 * Holidays and days off take nothing. A type that takes nothing still lists its days, for the calendar and
 * Time.
 */
export function countDays(input: { unit: AccountUnit; plan: readonly PlannedDay[]; from: Day; to: Day; half: Half; takes: boolean }): CountedDay[] {
  const byDate = new Map(input.plan.map((d) => [d.date, d]))
  return eachDay({ from: input.from, to: input.to }).map((date) => {
    const share = shareOn(date, input.from, input.to, input.half)
    const p = byDate.get(date)
    const works = !!p && p.hours > 0 && (p.reason === 'working' || p.reason === 'company-day')
    const hours = works ? round(p.hours * share, 2) : 0
    const base = !works ? 0 : input.unit.unit === 'days' ? (p.scheduled > 0 ? p.hours / p.scheduled : 0) : p.hours
    return { date, share, hours, amount: input.takes ? round(base * share, 4) : 0 }
  })
}

/**
 * An absence counted again from `from` on: the days before stay as they were booked, those from it on follow the
 * new plan (HR Core's holidays, company days and working time as they are now). Pure, for any day.
 */
export function countFrom(input: { stored: readonly CountedDay[]; unit: AccountUnit; plan: readonly PlannedDay[]; start: Day; end: Day; half: Half; takes: boolean; from: Day }): CountedDay[] {
  const fresh = countDays({ unit: input.unit, plan: input.plan, from: input.start, to: input.end, half: input.half, takes: input.takes }).filter((d) => d.date >= input.from)
  return [...input.stored.filter((d) => d.date < input.from), ...fresh]
}

/** Whether two countings of an absence take the same on every day. */
export function sameDays(a: readonly CountedDay[], b: readonly CountedDay[]): boolean {
  return a.length === b.length && a.every((d, i) => d.date === b[i]!.date && Math.abs(d.amount - b[i]!.amount) < 1e-6 && Math.abs(d.hours - b[i]!.hours) < 1e-6)
}

/** The total an absence takes. */
export const totalOf = (days: readonly CountedDay[]) => round(days.reduce((s, d) => s + d.amount, 0), 4)
