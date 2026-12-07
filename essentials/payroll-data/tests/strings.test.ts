import { checkSource, checkTranslation } from '@openbase/app-sdk'
import { describe, expect, it } from 'vitest'
import { VALUE_UNITS } from '../rules/core'
import { CHECK_RULES } from '../shared/close'
import { MAPPING_TABLES, READABLE_PARTS, REPORT_CODES } from '../shared/exports'
import { EXPORT_KINDS, EXPORT_STATUSES } from '../shared/settings'
import { CATEGORY_KEYS, PACKS, RULE_CODES } from '../rules/registry'
import { PRORATION, RELATIONSHIPS, VARIABLE_ITEMS } from '../shared/settings'
import { categoryKey, ruleKey, strings } from '../shared/strings'
import { optionKey } from '../src/fields'
import { neutralPack } from '../rules/neutral'
import type { FieldDef } from '../rules/fields'

const CATEGORIES_OF_LEAVE = ['paid-vacation', 'unpaid', 'sick', 'child-sick', 'maternity', 'parental', 'care', 'special', 'other']
const fieldDefs: FieldDef[] = [...Object.values(PACKS), neutralPack].flatMap((p) => [...Object.values(p.fields).flat(), ...p.employer, ...CATEGORIES_OF_LEAVE.flatMap((c) => p.questions(c))])

const PLATFORM_LANGUAGES = ['en', 'de', 'pl', 'nb']

describe('languages', () => {
  it('ships every platform language, each a complete translation of English', () => {
    expect([...strings.languages].sort()).toEqual([...PLATFORM_LANGUAGES].sort())
    const en = strings.table('en')!
    expect(checkSource(en)).toEqual([])
    for (const language of PLATFORM_LANGUAGES) expect(checkTranslation(en, strings.table(language)!, language), language).toEqual([])
  })

  it.each([
    ['de-DE', 'de'],
    ['pl', 'pl'],
    ['nb-NO', 'nb'],
    ['fr', 'en'],
    [null, 'en'],
  ])('a person reading %s sees the app in %s', (language, shown) => {
    expect(strings.for(language).language).toBe(shown)
  })

  it('page titles carry the other languages', () => {
    expect(strings.byLanguage('appName')).toMatchObject({ en: 'HR Payroll data', de: 'HR Lohndaten', pl: 'HR Dane płacowe', nb: 'HR Lønnsdata' })
  })

  it('every finding, category, country value and choice of the packs has a string in every language', () => {
    const en = strings.table('en')!
    const keys = [
      ...RULE_CODES.map(ruleKey),
      ...CHECK_RULES.map(ruleKey),
      ...CATEGORY_KEYS.map(categoryKey),
      ...Object.values(PACKS).flatMap((p) => p.values.map((v) => `value_${v.key.replace(/[.-]/g, '_')}`)),
      ...VALUE_UNITS.filter((u) => !['count', 'ratio', 'flag', 'list', 'money', 'money-per-hour', 'month-day', 'time-span'].includes(u)).map((u) => `unit_${u.replace(/-/g, '_')}`),
      ...RELATIONSHIPS.map((r) => `relationship_${r.replace(/-/g, '_')}`),
      ...VARIABLE_ITEMS.map((v) => `variable_${v.replace(/-/g, '_')}`),
      ...PRORATION.map((p) => `proration_${p.replace(/-/g, '_')}`),
      ...REPORT_CODES.map((c) => `report_${c.replace(/[.-]/g, '_')}`),
      ...EXPORT_KINDS.map((k) => `export_${k.replace(/-/g, '_')}`),
      ...EXPORT_STATUSES.map((k) => `exportStatus_${k}`),
      ...MAPPING_TABLES.map((k) => `table_${k.replace(/-/g, '_')}`),
      ...READABLE_PARTS.map((k) => `part_${k}`),
      ...fieldDefs.map((d) => `field_${d.key}`),
      ...fieldDefs.flatMap((d) => (d.kind === 'enum' && d.key !== 'category' ? (d.values ?? []).map((v) => optionKey(d.key, v)) : [])),
    ]
    expect(keys.filter((k) => !(k in en))).toEqual([])
  })
})
