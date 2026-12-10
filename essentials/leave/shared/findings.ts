import type { Finding } from '../rules/core'
import { ruleKey } from './duties'
import { countryName, formatDate, formatNumber } from './format'
import type { Key } from './strings'

const DAY = /^\d{4}-\d{2}-\d{2}$/

/**
 * A finding in the reader's language: the person's name, days and numbers as their language writes them, the unit
 * as a word. A pack's data is plain values; the year stays a year, never "2.026".
 */
export function findingText(t: (key: Key, vars?: Record<string, string | number>) => string, locale: string, f: Pick<Finding, 'rule' | 'data'>, name: string): string {
  const vars: Record<string, string> = { name }
  for (const [k, v] of Object.entries(f.data)) {
    vars[k] = typeof v === 'number' ? (k === 'year' ? String(v) : formatNumber(v, locale)) : DAY.test(v) ? formatDate(v, locale) : k === 'country' ? countryName(v, locale) : v
  }
  if (f.data.unit === 'hours' || f.data.unit === 'days') {
    const count = typeof f.data.days === 'number' ? f.data.days : typeof f.data.amount === 'number' ? f.data.amount : null
    vars.unit = t(f.data.unit === 'hours' ? 'unitCount_hours' : 'unitCount_days', count === null ? {} : { count })
  }
  return t(ruleKey(f.rule) as Key, vars)
}
