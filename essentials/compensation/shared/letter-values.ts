/**
 * The values Compensation fills into a reward letter template (Till, 2026-12-10): one key per placeholder, each
 * formatted in the person's language. Template authors put these keys as value fields of their template.
 */
import type { Money } from '@openbase/app-sdk'
import { difference, percentOf } from './cycles'
import { cents, effectiveYearly, fromCents, type PayInterval } from './pay'

export const PLACEHOLDERS = [
  'person.name',
  'employer.name',
  'cycle.name',
  'letter.date',
  'effective.date',
  'pay.before',
  'pay.after',
  'pay.raisePercent',
  'pay.raiseAmount',
  'job.new',
  'bonus.target',
  'bonus.oneTime',
  'rating',
  'pay.currency',
  'ote.before',
  'ote.after',
  'split.base',
  'split.bonus',
] as const
export type Placeholder = (typeof PLACEHOLDERS)[number]

export type LetterInput = {
  person: string
  employer: string
  cycle: string
  made: string
  effectiveDate: string | null
  base: Money | null
  newBase: Money | null
  interval: string | null
  newJobName: string | null
  newTargetBonus: Money | null
  oneTime: Money | null
  rating?: string | null
  paymentsPerYear?: number | null
  weeklyHours?: number | null
  targetBonus?: Money | null
  targetRecurrence?: string | null
}

const TIMES: Record<string, number> = { monthly: 12, quarterly: 4, 'half-yearly': 2, yearly: 1 }

/**
 * On-target earnings a year as paid: base pay for a year plus the target bonus for a year, and the base share in
 * percent; null without base pay or with a target in another currency.
 */
export function onTarget(base: Money | null, interval: string | null, paymentsPerYear: number | null | undefined, weeklyHours: number | null | undefined, target: Money | null, recurrence: string | null | undefined): { total: Money; baseShare: number } | null {
  if (!base || !interval) return null
  const yearly = effectiveYearly({ amount: base, interval: interval as PayInterval, paymentsPerYear: paymentsPerYear ?? null }, { weeklyHours: weeklyHours ?? null })
  if (!yearly || (target && target.currency !== yearly.currency)) return null
  const bonus = target ? cents(target.amount) * (TIMES[recurrence ?? 'yearly'] ?? 1) : 0
  const total = cents(yearly.amount) + bonus
  return { total: { amount: fromCents(total), currency: yearly.currency }, baseShare: total > 0 ? Math.round((cents(yearly.amount) / total) * 1000) / 10 : 100 }
}

/** Every placeholder's value in `language`; empty where the change has none, e.g. no new job. */
export function letterValues(r: LetterInput, language: string, per: (interval: string) => string): Record<Placeholder, string> {
  const amount = (m: Money | null) => (m ? new Intl.NumberFormat(language, { style: 'currency', currency: m.currency }).format(Number(m.amount)) : '')
  const day = (d: string | null) => (d ? new Intl.DateTimeFormat(language, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`)) : '')
  const both = r.base && r.newBase && r.base.currency === r.newBase.currency && Number(r.base.amount) > 0 ? { base: r.base, newBase: r.newBase } : null
  const interval = r.interval ? ` ${per(r.interval)}` : ''
  const target = r.newTargetBonus ?? r.targetBonus ?? null
  const before = r.targetBonus ? onTarget(r.base, r.interval, r.paymentsPerYear, r.weeklyHours, r.targetBonus, r.targetRecurrence) : null
  const after = target ? onTarget(r.newBase ?? r.base, r.interval, r.paymentsPerYear, r.weeklyHours, target, r.targetRecurrence) : null
  const pct = (x: number) => `${new Intl.NumberFormat(language, { maximumFractionDigits: 1 }).format(x)}\u00a0%`
  return {
    'person.name': r.person,
    'employer.name': r.employer,
    'cycle.name': r.cycle,
    'letter.date': day(r.made),
    'effective.date': day(r.effectiveDate),
    'pay.before': r.base ? amount(r.base) + interval : '',
    'pay.after': r.newBase ? amount(r.newBase) + interval : '',
    'pay.raisePercent': both ? `${new Intl.NumberFormat(language, { maximumFractionDigits: 1 }).format(percentOf(both.base, both.newBase))}\u00a0%` : '',
    'pay.raiseAmount': both ? amount(difference(both.base, both.newBase)) + interval : '',
    'job.new': r.newJobName ?? '',
    'bonus.target': amount(r.newTargetBonus),
    'bonus.oneTime': amount(r.oneTime),
    rating: r.rating ?? '',
    'pay.currency': (r.newBase ?? r.base)?.currency ?? '',
    'ote.before': before ? amount(before.total) : '',
    'ote.after': after ? amount(after.total) : '',
    'split.base': after && target ? pct(after.baseShare) : '',
    'split.bonus': after && target ? pct(Math.round((100 - after.baseShare) * 10) / 10) : '',
  }
}

/** The keys a template marks as needed that this letter leaves empty: shown to HR in the preview. */
export function missingValues(template: { values: { key: string; required: boolean }[] }, values: Record<string, string>): string[] {
  return template.values.filter((v) => v.required && !values[v.key]?.trim()).map((v) => v.key)
}

/** The keys a template asks for that Compensation does not fill: the template expects another app's values. */
export function unknownKeys(template: { values: { key: string }[] }): string[] {
  return template.values.map((v) => v.key).filter((k) => !(PLACEHOLDERS as readonly string[]).includes(k))
}
