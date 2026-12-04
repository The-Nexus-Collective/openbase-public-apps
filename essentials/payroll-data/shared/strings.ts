import { defineStrings, type StringKey } from '@openbase/app-sdk'
import de from '../strings/de.json'
import en from '../strings/en.json'
import nb from '../strings/nb.json'
import pl from '../strings/pl.json'

// English is the source; an Essential ships every platform language (ADR 0051).
export const strings = defineStrings('en', { en, de, pl, nb })

export type Key = StringKey<keyof typeof en>

/** The string of a finding code of a country pack, e.g. `de.PD17.minimum-wage` → `rule_de_PD17_minimum_wage`. */
export const ruleKey = (rule: string) => `rule_${rule.replace(/[.-]/g, '_')}` as Key

/** The label of a field of HR Core's personal details, e.g. `dateOfBirth` → `personal_dateOfBirth`. */
export const personalKey = (field: string) => `personal_${field}` as Key

/** The string of a payroll category, e.g. `de.mini-job` → `category_de_mini_job`. */
export const categoryKey = (category: string) => `category_${category.replace(/[.-]/g, '_')}` as Key
