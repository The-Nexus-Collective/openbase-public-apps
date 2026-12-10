/**
 * The values Compensation fills into a reward letter template (Till, 2026-12-10): one key per placeholder, each
 * formatted in the person's language. Template authors put these keys as value fields of their template.
 */
import type { Money } from '@openbase/app-sdk'
import { difference, percentOf } from './cycles'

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
}

/** Every placeholder's value in `language`; empty where the change has none, e.g. no new job. */
export function letterValues(r: LetterInput, language: string, per: (interval: string) => string): Record<Placeholder, string> {
  const amount = (m: Money | null) => (m ? new Intl.NumberFormat(language, { style: 'currency', currency: m.currency }).format(Number(m.amount)) : '')
  const day = (d: string | null) => (d ? new Intl.DateTimeFormat(language, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`)) : '')
  const both = r.base && r.newBase && r.base.currency === r.newBase.currency && Number(r.base.amount) > 0 ? { base: r.base, newBase: r.newBase } : null
  const interval = r.interval ? ` ${per(r.interval)}` : ''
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
