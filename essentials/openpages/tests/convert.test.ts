import { describe, expect, it } from 'vitest'
import type { DatabaseProperty, SelectChoice } from '../openbase.app'
import { converted, textOf } from '../server/convert'

const prop = (p: Partial<DatabaseProperty>): DatabaseProperty => ({ id: 'p', name: 'P', type: 'text', slot: 'text1', ...p })
const target = (type: DatabaseProperty['type'], slot: string, options: SelectChoice[] = []) => ({ type, slot, options })
const adder = () => {
  const made: string[] = []
  return { made, add: (label: string) => (made.push(label), `o-${label}`) }
}

describe('converting a value into another type', () => {
  it('reads every stored type as text', () => {
    expect(textOf(prop({ type: 'number', slot: 'number1' }), { number1: 12.5 })).toBe('12.5')
    expect(textOf(prop({ type: 'date', slot: 'date1' }), { date1: '2026-11-24', dateEnd1: '2026-11-26' })).toBe('2026-11-24 → 2026-11-26')
    expect(textOf(prop({ type: 'multi', slot: 'multi1', options: [{ id: 'a', label: 'Red', color: null }, { id: 'b', label: 'Blue', color: null }] }), { multi1: '|a|b|' })).toBe('Red, Blue')
    expect(textOf(prop({ type: 'checkbox', slot: 'checkbox1' }), { checkbox1: false })).toBeNull()
  })

  it('parses text into numbers, dates, checkboxes and addresses, and drops what does not fit', () => {
    const { add } = adder()
    const text = prop({ type: 'text', slot: 'text1' })
    expect(converted(text, { text1: '€ 1,200.5' }, target('number', 'number2'), add)).toEqual({ number2: 1200.5 })
    expect(converted(text, { text1: 'soon' }, target('number', 'number2'), add)).toBeNull()
    expect(converted(text, { text1: '2026-12-01 → 2026-12-03' }, target('date', 'date2'), add)).toEqual({ date2: '2026-12-01', dateEnd2: '2026-12-03' })
    expect(converted(text, { text1: 'Yes' }, target('checkbox', 'checkbox2'), add)).toEqual({ checkbox2: true })
    expect(converted(text, { text1: 'no' }, target('checkbox', 'checkbox2'), add)).toBeNull()
    expect(converted(text, { text1: 'example.org' }, target('url', 'url2'), add)).toBeNull()
    expect(converted(text, { text1: '1,5' }, target('number', 'number2'), add)).toEqual({ number2: 1.5 })
    expect(converted(text, { text1: '1.200,50' }, target('number', 'number2'), add)).toEqual({ number2: 1200.5 })
    expect(converted(text, { text1: '12,000' }, target('number', 'number2'), add)).toEqual({ number2: 12000 })
    for (const odd of ['1', '5', 'Item 3', '100', '2026-02-30']) expect(converted(text, { text1: odd }, target('date', 'date2'), add)).toBeNull()
    expect(converted(text, { text1: '24.11.2026' }, target('date', 'date2'), add)).toEqual({ date2: '2026-11-24', dateEnd2: null })
  })

  it('makes options from text, and keeps option ids between select and multi-select', () => {
    const { made, add } = adder()
    expect(converted(prop({ type: 'text', slot: 'text1' }), { text1: 'Red, Blue, Red' }, target('multi', 'multi2'), add)).toEqual({ multi2: '|o-Red|o-Blue|' })
    expect(made).toEqual(['Red', 'Blue', 'Red'])
    const select = prop({ type: 'select', slot: 'select1' })
    expect(converted(select, { select1: 'a' }, target('multi', 'multi2'), add)).toEqual({ multi2: '|a|' })
    expect(converted(prop({ type: 'multi', slot: 'multi1' }), { multi1: '|b|a|' }, target('select', 'select2'), add)).toEqual({ select2: 'b' })
    expect(converted(prop({ type: 'number', slot: 'number1' }), { number1: 0 }, target('checkbox', 'checkbox2'), add)).toBeNull()
    expect(converted(prop({ type: 'checkbox', slot: 'checkbox1' }), { checkbox1: true }, target('number', 'number2'), add)).toEqual({ number2: 1 })
  })
})
