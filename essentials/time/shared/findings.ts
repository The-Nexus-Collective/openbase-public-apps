import type { Key } from './strings'

/** The string key of a rule code a pack or the core produces: `de.G1.daily-max` → `rule_de_G1_daily_max`. A code without a string is a bug the rules test catches. */
export const ruleKey = (rule: string): Key => `rule_${rule.replace(/[.-]/g, '_')}` as Key
