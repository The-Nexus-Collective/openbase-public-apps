import { describe, expect, it, vi } from 'vitest'
import { CHANGE_KINDS, DIMENSIONS } from '../shared/analytics'
import { PERIODS, REPORT_KINDS, TEMPLATE_KEYS } from '../shared/reports'
import { describeChange, exitLabel, numbers, reasonLabel, relationshipLabel } from '../src/format'
import { TERMS } from '../src/help'
import { KEYS, languageOf, textFor, titles, type Key } from '../src/i18n'

vi.mock('@openbase/app-sdk/ui', () => ({ useShellContext: () => ({ locale: 'de-DE' }) }))

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

describe('languages', () => {
  it.each([
    ['de-DE', 'de'],
    ['pl', 'pl'],
    ['nb-NO', 'nb'],
    ['nn', 'nb'],
    ['fr', 'en'],
    [null, 'en'],
  ])('the locale %s shows the app in %s', (locale, lang) => {
    expect(languageOf(locale)).toBe(lang)
  })

  it('every language has every text, none empty, with the same placeholders', () => {
    const en = textFor('en')
    for (const lang of ['de', 'pl', 'nb'] as const) {
      const t = textFor(lang)
      for (const key of KEYS) {
        expect(t(key).trim(), `${lang}.${key}`).not.toBe('')
        expect(placeholders(t(key)), `${lang}.${key}`).toEqual(placeholders(en(key)))
      }
    }
  })

  it('names every template, timeframe, kind of report and change, and dimension', () => {
    const wanted = [
      ...TEMPLATE_KEYS.flatMap((k) => [`tpl_${k}`, `tplHint_${k}`]),
      ...PERIODS.map((p) => `period_${p}`),
      ...REPORT_KINDS.map((k) => `kind_${k}`),
      ...CHANGE_KINDS.map((k) => `change_${k}`),
      ...DIMENSIONS,
    ]
    expect(wanted.filter((k) => !(KEYS as string[]).includes(k))).toEqual([])
  })

  it('says how every figure the help offers is counted: a name and the counting', () => {
    expect(TERMS.flatMap((t) => [`term_${t}`, `termText_${t}`]).filter((k) => !(KEYS as readonly string[]).includes(k))).toEqual([])
  })

  it('translates the values HR Core shares and shows one it adds later as it is', () => {
    const de = textFor('de')
    expect(exitLabel(de, 'mutual-agreement')).toBe('Aufhebungsvertrag')
    expect(exitLabel(de, null)).toBe('Nicht erfasst oder für dich nicht sichtbar')
    expect(exitLabel(de, 'sabbatical-end')).toBe('sabbatical-end')
    expect(relationshipLabel(de, 'working-student')).toBe('Werkstudent')
    expect(describeChange(de, 'de-DE', { kind: 'workingTime', from: { key: '0.8', label: '32' }, to: null }, 'from')).toBe('0,8 VZÄ, 32 Std. pro Woche')
    const raise = { kind: 'pay' as const, from: { key: '5000.00', label: 'EUR', pay: { amount: { amount: '5000.00', currency: 'EUR' }, interval: 'month', paymentsPerYear: 14, yearly: null } }, to: { key: '58.5', label: 'EUR', pay: { amount: { amount: '58.5', currency: 'EUR' }, interval: 'hour', paymentsPerYear: null, yearly: null } } }
    expect(describeChange(de, 'de-DE', raise, 'from')).toBe('5.000,00\u00a0€ pro Monat, 14-mal im Jahr')
    expect(describeChange(de, 'de-DE', raise, 'to')).toBe('58,50\u00a0€ pro Stunde')
    expect(reasonLabel(de, 'pay-scale')).toBe('Tarifanpassung')
    expect(titles('reports' as Key)).toMatchObject({ de: 'Berichte', pl: 'Raporty', nb: 'Rapporter' })
  })
})

describe('counts read right for one as for many (OPEN-229)', () => {
  it('writes the average tenure with the language’s own plural', () => {
    expect([1, 4.3, 5].map((v) => numbers('de-DE').years(v))).toEqual(['1 Jahr', '4,3 Jahre', '5 Jahre'])
    expect([1, 5].map((v) => numbers('pl').years(v))).toEqual(['1 rok', '5 lat'])
    expect(numbers('en-GB').years(1)).toBe('1 year')
  })

  it('never puts a count before a word that would need its plural', () => {
    for (const lang of ['en', 'de', 'pl', 'nb'] as const) {
      const t = textFor(lang)
      for (const key of ['peopleCount', 'changesCount', 'withoutFte'] as const) expect(t(key, { n: 1 }), `${lang} ${key}`).toMatch(/: 1\.?$/)
    }
  })
})

