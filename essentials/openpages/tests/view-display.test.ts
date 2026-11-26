import { describe, expect, it } from 'vitest'
import { stringsFor } from '../src/i18n'
import { calculationOf, displayChoice, displayMenu, formatCalc, groupChange, viewGroups, type Section } from '../src/pages/view-display'
import type { DatabaseProperty } from '../openbase.app'

const t = stringsFor('en')
const date = (iso: string) => iso
const section = (id: string, count: number, extra: Partial<Section> = {}): Section => ({ id, value: id, label: id, color: 'red', count, rows: [], calculations: {}, ...extra })

describe('view display in OpenPages', () => {
  it('turns the server groups into the SDK groups with the kept collapsed, hidden and empty groups', () => {
    const sections = [section('a', 2, { calculations: { amount: { kind: 'number', value: 1234.5 } }, sections: [section('a/x', 2)] }), section('b', 0), section('c', 1)]
    const groups = viewGroups(sections, { collapsed: ['a'], hidden: ['c'], hideEmpty: true }, (s) => s.label.toUpperCase(), (c) => (c === 'red' ? '#dc2626' : undefined), (v) => formatCalc(v, t, date))
    expect(groups.map((g) => g.id)).toEqual(['a', 'c'])
    expect(groups[0]).toMatchObject({ label: 'A', color: '#dc2626', collapsed: true, hidden: false, groups: [{ id: 'a/x', label: 'A/X' }] })
    expect(groups[0]!.calculations!.amount).toMatch(/1.?234.5/)
    expect(groups[1]!.hidden).toBe(true)
  })

  it('keeps a collapse or a hide in the view display', () => {
    expect(groupChange({ collapsed: ['a'] }, { id: 'b', collapsed: true })).toEqual({ collapsed: ['a', 'b'] })
    expect(groupChange({ hidden: ['a'] }, { id: 'a', hidden: false })).toEqual({ hidden: [] })
  })

  it('formats counts, percents, dates and date ranges', () => {
    expect(formatCalc({ kind: 'count', value: 3 }, t, date)).toBe('3')
    expect(formatCalc({ kind: 'percent', value: 0.5 }, t, date)).toMatch(/50/)
    expect(formatCalc({ kind: 'date', from: '2026-12-01' }, t, date)).toBe('2026-12-01')
    expect(formatCalc({ kind: 'dateRange', value: 10 }, t, date)).toBe('10 days')
  })

  it('offers the calculations of a property to those who may change the view, and shows the chosen one to all', () => {
    const offered = calculationOf('n', 'number', { calculations: { n: 'sum' } }, { n: { kind: 'number', value: 3 } }, true, t, date)
    expect(offered).toMatchObject({ label: 'Sum', value: '3' })
    expect(offered!.menu!.some((e) => 'id' in e && e.id === 'median')).toBe(true)
    expect(calculationOf('n', 'number', { calculations: { n: 'sum' } }, { n: { kind: 'number', value: 3 } }, false, t, date)).toEqual({ label: 'Sum', value: '3' })
    expect(calculationOf('n', 'number', {}, {}, false, t, date)).toBeUndefined()
    expect(calculationOf('b', 'button', {}, {}, true, t, date)).toBeUndefined()
  })

  it('lists group, sub-group and view type settings in the view options, and turns a choice into a view change', () => {
    const props = [{ id: 's', name: 'Stage', type: 'status' }, { id: 'p', name: 'Priority', type: 'select' }] as DatabaseProperty[]
    const table = displayMenu('table', props, { groupBy: 's', subGroupBy: null, display: {} }, [{ key: 'title', label: 'Title' }], t)
    expect(table.map((e) => ('id' in e ? e.id : e.type))).toEqual(['group', 'sub', 'gsort', 'hideEmpty', 'separator', 'showTitle', 'showIcons', 'wrap', 'verticalLines', 'freeze'])
    expect(displayMenu('calendar', props, { groupBy: null, subGroupBy: null, display: { showIcons: false } }, [], t)).toEqual([{ id: 'showTitle', label: 'Show data source title', checked: true }, { id: 'showIcons', label: 'Show page icon', checked: false }])
    expect(displayMenu('chart', props, { groupBy: 's', subGroupBy: null, display: {} }, [], t).map((e) => ('id' in e ? e.id : e.type))).toEqual(['showTitle'])
    expect(displayChoice('group:p', { display: {} })).toEqual({ groupBy: 'p' })
    expect(displayChoice('sub:', { display: {} })).toEqual({ clearSubGroup: true })
    expect(displayChoice('freeze:2', { display: {} })).toEqual({ display: { frozen: 2 } })
    expect(displayChoice('table', { display: {} })).toEqual({ display: { showTable: false } })
    expect(displayChoice('wrap', { display: { wrap: true } })).toEqual({ display: { wrap: false } })
    expect(displayChoice('showTitle', { display: {} })).toEqual({ display: { showTitle: false } })
    expect(displayChoice('showIcons', { display: { showIcons: false } })).toEqual({ display: { showIcons: true } })
    expect(displayChoice('verticalLines', { display: {} })).toEqual({ display: { verticalLines: true } })
  })
})
