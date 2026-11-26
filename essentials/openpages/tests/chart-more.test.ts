import { describe, expect, it } from 'vitest'
import { chartOf, cleanChart } from '../server/chart'
import type { DatabaseSchema } from '../openbase.app'

const schema: DatabaseSchema = {
  properties: [
    { id: 'p1', name: 'Kind', type: 'select', slot: 'select1', options: [{ id: 'a', label: 'A', color: null }, { id: 'b', label: 'B', color: null }, { id: 'c', label: 'C', color: null }] },
    { id: 'p2', name: 'Points', type: 'number', slot: 'number1' },
  ],
}
const day = (iso: string) => iso.slice(0, 10)
const rows = [
  { id: 'r1', values: { p1: 'a', p2: 1 } },
  { id: 'r2', values: { p1: 'a', p2: 9 } },
  { id: 'r3', values: { p1: 'a', p2: 4 } },
  { id: 'r4', values: { p1: 'b', p2: 2 } },
]
const values = (spec: Record<string, unknown>) => chartOf(schema, cleanChart(schema, { groupBy: 'p1', ...spec }, null), rows, day).groups.map((g) => [g.id, g.value])

describe('more of what a chart works out', () => {
  it('takes the median and the range of a number per group', () => {
    expect(values({ measure: 'median', of: 'p2', omitZero: true })).toEqual([['a', 4], ['b', 2]])
    expect(values({ measure: 'range', of: 'p2', hideEmpty: true })).toEqual([['a', 8], ['b', 0]])
  })

  it('leaves out groups worth zero and adds each group to the ones before', () => {
    expect(values({ omitZero: true, cumulative: true })).toEqual([['a', 3], ['b', 4]])
  })

  it('names the rows of each group, so a press on it can list them', () => {
    const chart = chartOf(schema, cleanChart(schema, { groupBy: 'p1' }, null), rows, day)
    expect(chart.groups.find((g) => g.id === 'b')?.ids).toEqual(['r4'])
  })

  it('keeps its height, grid lines, line style and axis names', () => {
    expect(cleanChart(schema, { kind: 'line', height: 'large', grid: false, smooth: true, gradient: true, xName: ' Kind ', yName: '' }, null)).toMatchObject({ height: 'large', grid: false, smooth: true, gradient: true, xName: 'Kind' })
    expect(() => cleanChart(schema, { height: 'huge' }, null)).toThrow()
  })
})
