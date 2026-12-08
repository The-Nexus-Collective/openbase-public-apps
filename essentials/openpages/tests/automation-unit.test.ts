import { describe, expect, it } from 'vitest'
import { checkSourced, filledText, sourcedValues, variablesOf, type Source } from '../server/automation-values'
import { runDays } from '../server/automations'
import { fillIn } from '../server/buttons'
import { onlySuggests, suggestedValue } from '../shared/blocks/suggestions'
import type { DatabaseProperty, DatabaseSchema } from '../openbase.app'
import type { Inline } from '../shared/blocks/types'

const points: DatabaseProperty = { id: 'p', name: 'Points', type: 'number', slot: 'number1' }
const score: DatabaseProperty = { id: 's', name: 'Score', type: 'number', slot: 'number2' }
const copy: DatabaseProperty = { id: 'c', name: 'Copy', type: 'text', slot: 'text1' }
const level: DatabaseProperty = { id: 'l', name: 'Level', type: 'select', slot: 'select1', options: [{ id: 'hi', label: 'High', color: null }, { id: 'lo', label: 'Low', color: null }] }
const schema: DatabaseSchema = { properties: [points, score, copy, level] }

describe('automation variables and formulas', () => {
  const source: Source = { schema, row: { id: 'r1', title: 'Ada', values: { p: 7 } }, vars: {} }

  it('fills values with formulas, variables and copies of the page that set it off', () => {
    const vars = variablesOf(source, [{ name: 'Double', formula: 'prop("Points") * 2' }])
    expect(vars).toEqual({ Double: 14 })
    const values = sourcedValues(
      [
        { property: 's', mode: 'formula', value: 'prop("Double") + 1' },
        { property: 'c', mode: 'copy', value: 'p' },
        { property: 'l', mode: 'formula', value: 'if(prop("Points") > 5, "High", "Low")' },
      ],
      schema,
      { ...source, vars },
    )
    expect(values).toEqual({ s: 15, c: '7', l: 'hi' })
  })

  it('names a row with {{names}} of the page that set it off', () => {
    const vars = variablesOf(source, [{ name: 'Double', formula: 'prop("Points") * 2' }])
    expect(filledText('{{title}} scored {{Double}} with {{ points }} and {{Nope}}', { ...source, vars })).toBe('Ada scored 14 with 7 and {{Nope}}')
    expect(filledText('{{title}}', null)).toBe('{{title}}')
  })

  it('refuses a formula naming no property and a copy between kinds that do not fit', () => {
    expect(() => checkSourced(schema, true, score, 'formula', 'prop("Nope") + 1', [])).toThrow(/Nope/)
    expect(() => checkSourced(schema, true, points, 'copy', 'c', [])).toThrow(/cannot be copied/)
    expect(checkSourced(schema, true, score, 'formula', 'prop("Double") + 1', ['Double'])).toBe('prop("Double") + 1')
  })
})

describe('button variables', () => {
  it('fills in the variables it knows and leaves the others', () => {
    expect(fillIn('Shipped {{what}} on {{ day }}', { what: 'Atlas' })).toBe('Shipped Atlas on {{ day }}')
  })
})

describe('days a timed automation runs', () => {
  it('runs every day from the day given, and stops at its last day', () => {
    expect(runDays({ kind: 'daily', at: '08:00' }, '2027-01-30')).toEqual(['2027-01-30', '2027-01-31', '2027-02-01'])
    expect(runDays({ kind: 'daily', at: '08:00', until: '2027-01-31' }, '2027-01-30')).toEqual(['2027-01-30', '2027-01-31'])
    expect(runDays({ kind: 'added' }, '2027-01-30')).toEqual([])
  })
})

describe('what counts as only a suggestion', () => {
  const plain = (text: string): Inline[] => [{ type: 'text', text, styles: {} }]
  const adding = (by: string): Inline[] => [
    { type: 'text', text: 'Bring two', styles: {} },
    { type: 'text', text: ' red', styles: { suggestAdd: suggestedValue({ by }) } },
    { type: 'text', text: ' chairs', styles: {} },
  ]

  it('keeps words the person suggests, and refuses a plain change or words in someone else\'s name', () => {
    expect(onlySuggests(plain('Bring two chairs'), adding('ann'), 'ann')).toBe(true)
    expect(onlySuggests(plain('Bring two chairs'), plain('Bring ten chairs'), 'ann')).toBe(false)
    expect(onlySuggests(plain('Bring two chairs'), adding('ben'), 'ann')).toBe(false)
  })
})
