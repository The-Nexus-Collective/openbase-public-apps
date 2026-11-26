import { describe, expect, it } from 'vitest'
import { chartOf, cleanChart, fitChart } from '../server/chart'
import type { DatabaseSchema } from '../openbase.app'

const schema: DatabaseSchema = {
  properties: [
    { id: 'p1', name: 'Kind', type: 'select', slot: 'select1', options: [{ id: 'a', label: 'A', color: 'red' }, { id: 'b', label: 'B', color: null }] },
    { id: 'p2', name: 'Done', type: 'checkbox', slot: 'checkbox1' },
    { id: 'p3', name: 'Points', type: 'number', slot: 'number1' },
  ],
}
const day = (iso: string) => iso.slice(0, 10)
const rows = [
  { id: 'r1', values: { p1: 'a', p2: true, p3: 1 } },
  { id: 'r2', values: { p1: 'a', p2: false, p3: 2 } },
  { id: 'r3', values: { p1: 'b', p2: true, p3: 4 } },
]

describe('stacked and coloured charts', () => {
  it('splits each group by a second property, in the order of its values, and adds the parts up when cumulative', () => {
    const chart = chartOf(schema, cleanChart(schema, { groupBy: 'p1', stackBy: 'p2', measure: 'sum', of: 'p3' }, null), rows, day)
    expect(chart.stacks!.map((s) => s.id)).toEqual(['false', 'true'])
    expect(chart.groups.map((g) => [g.id, g.value, g.parts])).toEqual([['a', 3, [2, 1]], ['b', 4, [0, 4]]])
    const running = chartOf(schema, cleanChart(schema, { groupBy: 'p1', stackBy: 'p2', cumulative: true }, null), rows, day)
    expect(running.groups.map((g) => g.parts)).toEqual([[1, 1], [1, 2]])
  })

  it('keeps a palette and colouring by value, and refuses stacking by the grouping itself', () => {
    expect(cleanChart(schema, { groupBy: 'p1', palette: 'colorful', byValue: true }, null)).toMatchObject({ palette: 'colorful', byValue: true })
    expect(() => cleanChart(schema, { palette: 'neon' }, null)).toThrow(/colour/)
    expect(() => cleanChart(schema, { groupBy: 'p1', stackBy: 'p1' }, null)).toThrow(/another property/)
    expect(() => cleanChart(schema, { stackBy: 'p3' }, null)).toThrow(/stacks/)
    expect(fitChart(schema, { ...cleanChart(schema, { groupBy: 'p1', stackBy: 'p2' }, null), stackBy: 'gone' }).stackBy).toBeNull()
    expect(chartOf(schema, cleanChart(schema, { kind: 'donut', groupBy: 'p1', stackBy: 'p2' }, null), rows, day).stacks).toBeUndefined()
  })
})
