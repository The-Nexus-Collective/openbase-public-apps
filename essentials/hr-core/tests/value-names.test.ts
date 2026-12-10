import { describe, expect, it } from 'vitest'
import { createTestClient } from '@openbase/app-sdk/testing'
import { CONTRACTS } from '../contract'
import app from '../openbase.app'
import { NAMED_FIELDS, VALUE_TEXTS, valueNames, type NamedContract } from '../shared/value-names'
import { textFor } from '../src/i18n'
import { hr } from './helpers'

type Fields = Record<string, Record<string, Record<string, string>>>

const LANGUAGES = ['en', 'de', 'pl', 'nb'] as const
/** Enum fields readers never show as words: the axes HR Analytics picks for figures by gender. */
const UNNAMED = new Set(['gender-figures@1.measure', 'gender-figures@1.dimension'])

const contracts = Object.entries(CONTRACTS) as [string, (typeof CONTRACTS)[keyof typeof CONTRACTS]][]

describe('names of the values HR Core publishes (OPEN-267 #32)', () => {
  it('[S294] every contract with enum fields offers names, and its holder maps them', () => {
    for (const [key, contract] of contracts) {
      const enums = Object.entries(contract.fields).filter(([field, f]) => f.type === 'enum' && !UNNAMED.has(`${key}.${field}`))
      const held = app.contracts!.holds![key]!
      if (!enums.length) {
        expect(contract.actions.names, key).toBeUndefined()
        continue
      }
      expect(contract.actions.names, key).toMatchObject({ optional: true, apps: true })
      expect(Object.keys(NAMED_FIELDS[key as NamedContract]).sort(), key).toEqual(enums.map(([field]) => field).sort())
      expect(held.actions?.names, key).toBeTruthy()
    }
  })

  it('[S294] names every value of every field in all four languages, the same HR Core shows on its pages', () => {
    for (const key of Object.keys(NAMED_FIELDS) as NamedContract[]) {
      const { fields } = valueNames(key)
      for (const [field, named] of Object.entries(fields)) {
        expect(Object.keys(named).sort(), `${key}.${field}`).toEqual([...(CONTRACTS[key].fields[field]?.values ?? [])].sort())
        for (const [value, names] of Object.entries(named)) {
          expect(Object.keys(names).sort(), `${key}.${field}.${value}`).toEqual([...LANGUAGES].sort())
          for (const lang of LANGUAGES) expect(names[lang]?.trim(), `${key}.${field}.${value}.${lang}`).toBeTruthy()
        }
      }
    }
    const employment = valueNames('employment@1').fields
    expect(employment.relationship!.intern).toEqual({ en: 'Intern', de: 'Praktikum', pl: 'Praktykant', nb: 'Praktikant' })
    expect(employment.exitType!['mutual-agreement']!.de).toBe(textFor('de')('exitType_mutual-agreement'))
    expect(valueNames('team@1').fields.kind!.department!.pl).toBe(textFor('pl')('teamKind_department'))
    expect(valueNames('working-time@1').fields.kind!['trust-based']!.nb).toBe(textFor('nb')('kind_trust-based'))
    for (const lang of LANGUAGES) expect(Object.keys(VALUE_TEXTS[lang]).sort()).toEqual(Object.keys(VALUE_TEXTS.en).sort())
  })

  it('[S294] answers a person and an app as itself alike', async () => {
    const asPerson = await hr.action<{ fields: Fields }>('employmentNames', {})
    const asApp = await createTestClient(app, { app: 'caller' }).action<{ fields: Fields }>('employmentNames', {})
    expect(asPerson).toEqual(valueNames('employment@1'))
    expect(asApp).toEqual(asPerson)
    expect((await hr.action<{ fields: Fields }>('compensationNames', {})).fields.interval!.month!.pl).toBe('Pensja miesięczna')
    expect((await hr.action<{ fields: Fields }>('payComponentNames', {})).fields.recurrence!['half-yearly']!.de).toBe('Jedes Halbjahr')
    expect(await hr.action('teamNames', {})).toEqual(valueNames('team@1'))
    expect(await hr.action('legalEntityNames', {})).toEqual(valueNames('legal-entity@1'))
    expect(await hr.action('workingTimeNames', {})).toEqual(valueNames('working-time@1'))
    expect(await hr.action('orgAssignmentNames', {})).toEqual(valueNames('org-assignment@1'))
    expect(await hr.action('personalDetailsNames', {})).toEqual(valueNames('personal-details@1'))
    expect(await hr.action('genderFiguresNames', {})).toEqual(valueNames('gender-figures@1'))
  })
})
