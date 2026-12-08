import type { Key } from './strings'

/** The string key of a rule code a pack or the core produces: `de.G1.daily-max` → `rule_de_G1_daily_max`. A code without a string is a bug the rules test catches. */
export const ruleKey = (rule: string): Key => `rule_${rule.replace(/[.-]/g, '_')}` as Key

/** Rules whose text counts something: the data field that picks the plural form ("1 month", "3 months"). */
const COUNTED: Readonly<Record<string, string>> = { 'time.account-age': 'months', 'de.G5.free-sundays': 'free' }

/** The `count` that picks a rule text's plural form, when the text counts something. */
export function countOf(rule: string, data: Readonly<Record<string, unknown>> | null | undefined): { count?: number } {
  const field = COUNTED[rule]
  const value = field ? data?.[field] : undefined
  return typeof value === 'number' ? { count: value } : {}
}
