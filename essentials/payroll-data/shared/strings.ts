import { defineStrings, type StringKey, type StringVars } from '@openbase/app-sdk'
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

/** The label of a master-data field, e.g. `taxId` → `field_taxId`. */
export const fieldKey = (key: string) => `field_${key}` as Key

/** The string of an enum value; categories use their own strings, a spouse's confession the confession's; `other` is `otherValue`, since a key ending in `_other` is a plural form. */
export const optionKey = (key: string, value: string): Key =>
  key === 'category' ? categoryKey(value) : (`option_${key === 'spouseConfession' ? 'confession' : key}_${value === 'other' ? 'otherValue' : value.replace(/[.-]/g, '_')}` as Key)

/** The label of a master-data area, e.g. `bank` → `area_bank`. */
export const areaKey = (area: string) => `area_${area}` as Key

const SOURCE: Record<string, unknown> = strings.table(strings.source) ?? {}
const named = (key: string): key is Key => key in SOURCE

/**
 * The fields a check or a list names, as the reader reads them (OPEN-292): payroll master data as `area.key`
 * ("Tax: Tax ID"), HR Core's personal details by their key ("Date of birth"). The names are the ones the forms
 * show; a key with no string stays as it came. Takes the list as the checks keep it, comma-separated, or as an array.
 */
export function fieldsText(t: (key: Key) => string, fields: string | readonly string[]): string {
  const list = typeof fields === 'string' ? fields.split(',') : fields
  return list
    .map((f) => f.trim())
    .filter(Boolean)
    .map((f) => {
      const dot = f.indexOf('.')
      if (dot < 0) return named(personalKey(f)) ? t(personalKey(f)) : f
      const area = f.slice(0, dot)
      const key = f.slice(dot + 1)
      return `${named(areaKey(area)) ? t(areaKey(area)) : area}: ${named(fieldKey(key)) ? t(fieldKey(key)) : key}`
    })
    .join('; ')
}

/** A month (YYYY-MM) as the language writes it, e.g. "November 2026" or "listopad 2026"; anything else as it is. */
export function monthText(month: string, language: string): string {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return month
  return new Intl.DateTimeFormat(language, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-15T12:00:00Z`))
}

/** One string in every shipped language, with what goes into it written for each: a month in that language's words. */
export function inEveryLanguage(key: Key, vars: (language: string) => StringVars): Record<string, string> {
  return Object.fromEntries(strings.languages.map((language) => [language, strings.for(language)(key, vars(language))]))
}

/** A value that goes into a sentence for the reader: a day or a month in their language's words, a number in their format. */
export function dataText(value: unknown, language: string): string {
  if (typeof value === 'number') return new Intl.NumberFormat(language, { maximumFractionDigits: 2 }).format(value)
  const text = String(value ?? '')
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${text}T12:00:00Z`))
  return monthText(text, language)
}

/** The legal source of a law value of a country pack in the reader's language, e.g. `de.minijob.limit` from 2026-01-01 → `lawSource_de_minijob_limit_20260101`. */
export const lawSourceKey = (key: string, validFrom: string) => `lawSource_${key.replace(/[.-]/g, '_')}_${validFrom.replace(/-/g, '')}` as Key

/** An entry of a list the law names, e.g. the pay items left out of the Polish minimum wage; the German sectors read as the employer's sector choice. */
export const listItemKey = (valueKey: string, item: string): Key =>
  valueKey === 'de.ss.immediateSectors' ? optionKey('sector', item) : (`listValue_${item.replace(/[.-]/g, '_')}` as Key)
