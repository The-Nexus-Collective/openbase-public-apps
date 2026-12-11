/**
 * A person's pay over one calendar year, as § 11(3) EntgTranspG asks for the comparison pay: the average monthly gross
 * pay and of each pay component, counted at full time, over the months the person was employed in that year. Computed
 * in memory from pay HR reads (C4). Not legal advice.
 */
import type { Component } from './gap'
import { cents, fullTimeYearly, type BasePay, type Hours } from './pay'

type Dated = { validFrom: string; validTo?: string | null }

/** Cents a month at full time, averaged over the months counted: all pay, base pay and each component kind. */
export type MonthPay = { months: number; total: number; base: number; components: Record<string, number> }

const TIMES: Record<string, number> = { monthly: 12, quarterly: 4, 'half-yearly': 2, yearly: 1 }

function inEffect<T extends Dated>(items: readonly T[], day: string): T | null {
  return [...items].filter((i) => i.validFrom <= day && (!i.validTo || i.validTo >= day)).sort((a, b) => b.validFrom.localeCompare(a.validFrom))[0] ?? null
}

const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate()
const pad = (n: number) => String(n).padStart(2, '0')

/**
 * The average month of a calendar year at full time. A month counts when the employment ran in it and a base pay in
 * `currency` was in force on its last day (or the leaving day). Recurring components count by their share of a month,
 * one-time payments in the month they were paid; a target bonus is a promise, not pay. Part-time pay counts at full
 * time. Null when no month counts.
 */
export function averageMonth(input: {
  year: number
  currency: string
  start: string | null
  exit: string | null
  pay: readonly (BasePay & Dated)[]
  time: readonly (Hours & Dated)[]
  components: readonly Component[]
}): MonthPay | null {
  let months = 0
  let base = 0
  const byKind: Record<string, number> = {}
  for (let m = 1; m <= 12; m++) {
    const first = `${input.year}-${pad(m)}-01`
    const last = `${input.year}-${pad(m)}-${pad(lastDay(input.year, m))}`
    if (!input.start || input.start > last || (input.exit && input.exit < first)) continue
    const day = input.exit && input.exit < last ? input.exit : last
    const pay = inEffect(input.pay, day)
    if (!pay || pay.amount.currency !== input.currency) continue
    const hours: Hours = inEffect(input.time, day) ?? {}
    const yearly = fullTimeYearly(pay, hours)
    if (!yearly) continue
    months++
    base += cents(yearly.amount) / 12
    const factor = hours.weeklyHours && hours.fullTimeHours && hours.weeklyHours > 0 ? hours.fullTimeHours / hours.weeklyHours : 1
    for (const c of input.components) {
      if (c.kind === 'target-bonus' || c.amount.currency !== input.currency) continue
      const amount = cents(c.amount.amount)
      const share = c.recurrence === 'once' ? (c.validFrom >= first && c.validFrom <= last ? amount : 0) : c.validFrom <= day && (!c.validTo || c.validTo >= day) ? (amount * (TIMES[c.recurrence] ?? 0)) / 12 : 0
      if (share) byKind[c.kind] = (byKind[c.kind] ?? 0) + share * factor
    }
  }
  if (!months) return null
  const components = Object.fromEntries(Object.entries(byKind).map(([k, v]) => [k, Math.round(v / months)]))
  const avgBase = Math.round(base / months)
  return { months, base: avgBase, total: avgBase + Object.values(components).reduce((a, b) => a + b, 0), components }
}
