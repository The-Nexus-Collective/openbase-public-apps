import { describe, expect, it } from 'vitest'
import { chartOf, cleanChart, fitChart } from '../server/chart'
import type { DatabaseSchema } from '../openbase.app'

const schema: DatabaseSchema = {
  properties: [
    { id: 'p1', name: 'Stage', type: 'status', slot: 'select1', options: [{ id: 'a', label: 'Todo', color: 'gray', group: 'todo' }, { id: 'b', label: 'Done', color: 'green', group: 'done' }] },
    { id: 'p2', name: 'Points', type: 'number', slot: 'number1' },
    { id: 'p3', name: 'Made', type: 'created', slot: '' },
    { id: 'p4', name: 'Owner', type: 'person', slot: 'person1' },
    { id: 'p5', name: 'Note', type: 'text', slot: 'text1' },
  ],
}
const day = (iso: string) => iso.slice(0, 10)
const rows = [
  { values: { p1: 'a', p2: 2, p3: '2026-11-23T10:00:00Z', p4: ['x', 'y'], p5: ' alpha ' } },
  { values: { p1: 'b', p2: 4, p3: '2026-11-30T09:00:00Z', p4: ['y'], p5: 'alpha' } },
  { values: { p1: null, p2: { error: 'bad' }, p3: '2026-12-15T09:00:00Z', p4: [], p5: '' } },
]

describe('charts', () => {
  it('starts on the status, groups by week from Monday, fills the weeks between and works out min and max', () => {
    expect(fitChart(schema, null)).toMatchObject({ groupBy: 'p1', measure: 'count', kind: 'column' })
    const weeks = chartOf(schema, cleanChart(schema, { groupBy: 'p3', step: 'week', measure: 'max', of: 'p2' }, null), rows, day)
    expect(weeks.groups.map((g) => [g.id, g.value, g.rows])).toEqual([['2026-11-23', 2, 1], ['2026-11-30', 4, 1], ['2026-12-07', 0, 0], ['2026-12-14', 0, 1]])
    expect(chartOf(schema, cleanChart(schema, { groupBy: 'p3', step: 'year', measure: 'min', of: 'p2' }, null), rows, day).groups.map((g) => [g.id, g.value])).toEqual([['2026', 2]])
  })

  it('counts a row under each person and trims text, and keeps groups apart from rows with no value', () => {
    const owners = chartOf(schema, cleanChart(schema, { groupBy: 'p4' }, null), rows, day)
    expect(owners.groups.map((g) => [g.id, g.rows])).toEqual([['x', 1], ['y', 2], ['__none', 1]])
    const notes = chartOf(schema, cleanChart(schema, { groupBy: 'p5', order: 'desc' }, null), rows, day)
    expect(notes.groups.map((g) => [g.id, g.rows])).toEqual([['alpha', 2], ['__none', 1]])
  })

  it('refuses a measure without a number and keeps what it was given before', () => {
    expect(() => cleanChart(schema, { measure: 'sum' }, null)).toThrow(/number property/)
    expect(() => cleanChart(schema, { groupBy: 'p2' }, null)).toThrow()
    const before = cleanChart(schema, { kind: 'donut', legend: false }, null)
    expect(cleanChart(schema, { labels: true }, before)).toMatchObject({ kind: 'donut', legend: false, labels: true })
    expect(fitChart(schema, { ...before, measure: 'sum', of: 'gone' })).toMatchObject({ measure: 'count', of: null })
  })
})
