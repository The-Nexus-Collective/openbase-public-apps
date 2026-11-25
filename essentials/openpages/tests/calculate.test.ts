import { describe, expect, it } from 'vitest'
import { calcInput, calculate } from '../server/calculate'
import { excerptOf } from '../server/database'
import { calculationsFor } from '../shared/calculations'
import type { DatabaseProperty } from '../openbase.app'

const prop = (type: DatabaseProperty['type']) => ({ id: 'p', name: 'P', type }) as DatabaseProperty

describe('calculations', () => {
  it('counts all, values, unique values, empty and filled, and their shares', () => {
    const values = [['a', 'b'], ['a'], null, 'c'].map((v) => calcInput(prop('multi'), v))
    expect(calculate('countAll', values)).toEqual({ kind: 'count', value: 4 })
    expect(calculate('countValues', values)).toEqual({ kind: 'count', value: 4 })
    expect(calculate('countUnique', values)).toEqual({ kind: 'count', value: 3 })
    expect(calculate('countEmpty', values)).toEqual({ kind: 'count', value: 1 })
    expect(calculate('countNotEmpty', values)).toEqual({ kind: 'count', value: 3 })
    expect(calculate('percentEmpty', values)).toEqual({ kind: 'percent', value: 0.25 })
    expect(calculate('percentNotEmpty', [])).toEqual({ kind: 'percent', value: 0 })
  })

  it('sums, averages, takes the median, the smallest, the largest and the range of numbers', () => {
    const xs = [4, 1, null, 7, 10]
    expect(calculate('sum', xs)).toEqual({ kind: 'number', value: 22 })
    expect(calculate('average', xs)).toEqual({ kind: 'number', value: 5.5 })
    expect(calculate('median', xs)).toEqual({ kind: 'number', value: 5.5 })
    expect(calculate('median', [3, 1, 2])).toEqual({ kind: 'number', value: 2 })
    expect(calculate('min', xs)).toEqual({ kind: 'number', value: 1 })
    expect(calculate('max', xs)).toEqual({ kind: 'number', value: 10 })
    expect(calculate('range', xs)).toEqual({ kind: 'number', value: 9 })
    expect(calculate('average', [null])).toBeNull()
    expect(calculate('sum', [null])).toEqual({ kind: 'number', value: 0 })
  })

  it('finds the earliest and latest date and the days between them, from date ranges too', () => {
    const dates = [{ start: '2026-12-10', end: '2026-12-12' }, null, { start: '2026-11-30', end: null }].map((v) => calcInput(prop('date'), v))
    expect(calculate('earliest', dates)).toEqual({ kind: 'date', from: '2026-11-30' })
    expect(calculate('latest', dates)).toEqual({ kind: 'date', from: '2026-12-10' })
    expect(calculate('dateRange', dates)).toEqual({ kind: 'dateRange', from: '2026-11-30', to: '2026-12-10', value: 10 })
    expect(calculate('earliest', [null])).toBeNull()
  })

  it('counts checked and unchecked boxes and their shares', () => {
    const boxes = [true, false, null, true].map((v) => calcInput(prop('checkbox'), v))
    expect(calculate('checked', boxes)).toEqual({ kind: 'count', value: 2 })
    expect(calculate('unchecked', boxes)).toEqual({ kind: 'count', value: 2 })
    expect(calculate('percentChecked', boxes)).toEqual({ kind: 'percent', value: 0.5 })
    expect(calculate('percentUnchecked', boxes)).toEqual({ kind: 'percent', value: 0.5 })
  })

  it('offers number, date and checkbox calculations only to those types, and none to buttons', () => {
    expect(calculationsFor('number')).toContain('median')
    expect(calculationsFor('text')).not.toContain('sum')
    expect(calculationsFor('created')).toContain('dateRange')
    expect(calculationsFor('checkbox')).toEqual(['countAll', 'checked', 'unchecked', 'percentChecked', 'percentUnchecked'])
    expect(calculationsFor('button')).toEqual([])
    expect(calculationsFor('title')).toContain('countUnique')
  })

  it('takes the start of a page text without markdown marks as a card excerpt', () => {
    expect(excerptOf('# Plan\n\n![x](file:1) Ship the **first** [draft](https://example.com).')).toBe('Plan Ship the first draft.')
    expect(excerptOf(null)).toBe('')
    expect(excerptOf('a'.repeat(500))).toHaveLength(240)
  })
})
