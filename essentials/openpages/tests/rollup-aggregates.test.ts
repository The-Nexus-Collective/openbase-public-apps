import { describe, expect, it } from 'vitest'
import { rollupFits, rollupValue } from '../server/computed'
import { computedNumberText } from '../shared/property-look'
import type { DatabaseProperty, DatabaseSchema, RollupAggregate } from '../openbase.app'

const linkedProps: DatabaseProperty[] = [
  { id: 'n', name: 'Amount', type: 'number', slot: 'number1' },
  { id: 'd', name: 'Due', type: 'date', slot: 'date1' },
  { id: 'c', name: 'Done', type: 'checkbox', slot: 'checkbox1' },
  { id: 't', name: 'Tags', type: 'multi', slot: 'multi1', options: [{ id: 'o1', label: 'Red', color: null }, { id: 'o2', label: 'Blue', color: null }] },
]
const rows = new Map([
  ['a', { title: 'A', values: { n: 1, d: { start: '2026-01-01' }, c: true, t: ['o1'] } }],
  ['b', { title: 'B', values: { n: 4, d: { start: '2026-01-11' }, c: false, t: ['o1', 'o2'] } }],
  ['c', { title: 'A', values: { n: 10, d: null, c: true, t: [] } }],
  ['e', { title: '', values: {} }],
])
const schema: DatabaseSchema = { properties: [{ id: 'rel', name: 'Links', type: 'relation', slot: 'relation1', relation: 'db2' }] }
const roll = (property: string, aggregate: RollupAggregate) =>
  rollupValue(schema, { id: 'r', name: 'R', type: 'rollup', slot: '', rollup: { relation: 'rel', property, aggregate } }, { id: 'x', title: 'x', values: { rel: ['a', 'b', 'c', 'e'] } }, { schema: { properties: linkedProps }, rows, unread: new Set() })

describe('rollup calculations', () => {
  it('counts unique, empty and not empty values', () => {
    expect(roll('title', 'countUnique')).toBe(2)
    expect(roll('t', 'countUnique')).toBe(2)
    expect(roll('n', 'countEmpty')).toBe(1)
    expect(roll('n', 'countNotEmpty')).toBe(3)
  })

  it('gives empty and not empty as a share in percent', () => {
    expect(roll('d', 'percentEmpty')).toBe(50)
    expect(roll('title', 'percentNotEmpty')).toBe(75)
  })

  it('shows each value once', () => {
    expect(roll('t', 'unique')).toBe('Red, Blue')
  })

  it('works out the median and range of numbers', () => {
    expect(roll('n', 'median')).toBe(4)
    expect(roll('n', 'range')).toBe(9)
  })

  it('works out the days a date range spans', () => {
    expect(roll('d', 'dateRange')).toBe(10)
  })

  it('counts checked and unchecked boxes', () => {
    expect(roll('c', 'checked')).toBe(2)
    expect(roll('c', 'unchecked')).toBe(2)
    expect(roll('c', 'percentChecked')).toBe(50)
    expect(roll('c', 'percentUnchecked')).toBe(50)
  })

  it('offers each calculation only on properties it fits', () => {
    const [n, d, c] = linkedProps as [DatabaseProperty, DatabaseProperty, DatabaseProperty]
    expect([rollupFits(n, 'median'), rollupFits(d, 'median'), rollupFits(d, 'dateRange'), rollupFits(c, 'checked'), rollupFits(n, 'checked'), rollupFits('title', 'countUnique')]).toEqual([true, false, true, true, false, true])
  })

  it('shows a share with a percent sign and a range in days, in the reader’s language', () => {
    const percent: DatabaseProperty = { id: 'r', name: 'R', type: 'rollup', slot: '', rollup: { relation: 'rel', property: 'c', aggregate: 'percentChecked' } }
    const range: DatabaseProperty = { ...percent, rollup: { relation: 'rel', property: 'd', aggregate: 'dateRange' } }
    expect(computedNumberText(percent, 50, 'en')).toBe('50%')
    expect(computedNumberText(range, 10, 'de')).toBe('10 Tage')
  })
})
