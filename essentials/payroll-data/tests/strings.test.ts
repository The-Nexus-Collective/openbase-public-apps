import { checkSource, checkTranslation } from '@openbase/app-sdk'
import { describe, expect, it } from 'vitest'
import { VALUE_UNITS } from '../rules/core'
import { CHECK_RULES } from '../shared/close'
import { MAPPING_TABLES, READABLE_PARTS, REPORT_CODES } from '../shared/exports'
import { EXPORT_KINDS, EXPORT_STATUSES } from '../shared/settings'
import { CATEGORY_KEYS, PACKS, RULE_CODES } from '../rules/registry'
import { PRORATION, RELATIONSHIPS, VARIABLE_ITEMS } from '../shared/settings'
import { categoryKey, dataText, inEveryLanguage, lawSourceKey, monthText, ruleKey, strings } from '../shared/strings'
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
    expect(keys.filter((k) => !(k in en) && !(`${k}_other` in en))).toEqual([])
  })

  it('OPEN-229: the legal source of every law value reads in every language, English as the pack states it', () => {
    const rows = Object.values(PACKS).flatMap((p) => p.values)
    expect(rows.length).toBeGreaterThan(50)
    for (const r of rows) {
      const key = lawSourceKey(r.key, r.validFrom)
      expect(strings.for('en')(key), key).toBe(r.source)
      for (const language of ['de', 'pl', 'nb']) expect(strings.table(language)![key], `${language} ${key}`).toBeTruthy()
    }
    // German citations in German, the English explanations translated.
    expect(strings.for('de')(lawSourceKey('de.minijob.limit', '2026-01-01'))).toBe('§ 8 Abs. 1a SGB IV: 13,90 × 130 / 3 = 602,33, aufgerundet')
    expect(strings.for('pl')(lawSourceKey('pl.pay.payDayLatest', '2023-01-01'))).toBe('Art. 85 § 2 KP: następnego miesiąca')
  })

  it('OPEN-229: one year is not "1 Jahre", and a month reads as a month, not 2026-11', () => {
    expect(strings.for('de')('unit_years', { count: 1 })).toBe('Jahr')
    expect(strings.for('de')('unit_years', { count: 6 })).toBe('Jahre')
    expect(['rok', 'lata', 'lat'].map((_, i) => strings.for('pl')('unit_years', { count: [1, 3, 5][i]! }))).toEqual(['rok', 'lata', 'lat'])
    expect(strings.for('en')('entries', { count: 1 })).toBe('1 entry')
    expect(monthText('2026-11', 'de')).toBe('November 2026')
    expect(monthText('2026-11', 'en')).toBe('November 2026')
    expect(monthText('2026-11', 'pl')).toMatch(/^listopad/)
    expect(inEveryLanguage('remindClose', (l) => ({ name: 'Acme', month: monthText('2026-11', l) }))).toMatchObject({ de: 'November 2026 von Acme ist noch nicht abgeschlossen' })
    expect(dataText('2026-12-26', 'de')).toBe('26.12.2026')
    expect(dataText(1234.5, 'de')).toBe('1.234,5')
  })
})
