import { describe, expect, it } from 'vitest'
import { as } from './helpers'
import { dateGroup, numberGroup, sortGroups } from '../server/database'

type Property = { id: string; options?: { id: string; label: string }[] }
type Group = { id: string; label: string; rows: { title: string }[] }
type Queried = { groups: Group[] | null; sections: { value: string; rows: string[] }[] | null }

const employee = as('employee')

describe('grouping by more kinds of property', () => {
  it('puts dates into relative, week, month and year groups', () => {
    expect(dateGroup('2026-12-02', 'relative', '2026-12-01')).toBe('tomorrow')
    expect(dateGroup('2026-11-20', 'relative', '2026-12-01')).toBe('last30')
    expect(dateGroup('2026-12-03', 'week', '2026-12-01')).toBe('2026-11-30')
    expect(dateGroup('2026-12-03', 'month', '2026-12-01')).toBe('2026-12')
    expect(dateGroup('2026-12-03', 'year', '2026-12-01')).toBe('2026')
  })

  it('puts numbers into ranges of the step', () => {
    expect(numberGroup(17, 10)).toBe('10')
    expect(numberGroup(-3, 5)).toBe('-5')
    expect(numberGroup(0.35, 0.1)).toBe('0.3')
  })

  it('sorts groups alphabetically, in reverse or in the order people set, with no value first', () => {
    const groups = [{ id: '__none', label: '' }, { id: 'b', label: 'Beta' }, { id: 'a', label: 'alpha' }]
    expect(sortGroups(groups, { groupSort: 'asc' }).map((g) => g.id)).toEqual(['__none', 'a', 'b'])
    expect(sortGroups(groups, { groupSort: 'desc' }).map((g) => g.id)).toEqual(['__none', 'b', 'a'])
    expect(sortGroups(groups, { groupOrder: ['a', '__none'] }).map((g) => g.id)).toEqual(['a', '__none', 'b'])
  })

  it('groups a board by multi-select, a row in each of its options, and a list by the month of a date', async () => {
    const { own } = await employee.action<{ own: string }>('enter', {})
    const db = (await employee.action<{ id: string }>('createDatabase', { parent: own, title: 'Tags board' })).id
    const [tags, when] = await Promise.all([
      employee.action<Property>('addProperty', { database: db, name: 'Tags', type: 'multi', options: [{ label: 'Red' }, { label: 'Blue' }] }),
      employee.action<Property>('addProperty', { database: db, name: 'When', type: 'date' }).then((p) => p.id),
    ])
    const [red, blue] = tags.options!.map((o) => o.id)
    const [row, board, list] = await Promise.all([
      employee.action<{ id: string }>('addRow', { database: db, title: 'Both', values: { [tags.id]: [red, blue], [when]: '2026-03-14' } }),
      employee.action<{ id: string }>('createView', { database: db, name: 'Board', type: 'board', groupBy: tags.id, display: { groupSort: 'asc' } }),
      employee.action<{ id: string }>('createView', { database: db, name: 'By month', type: 'list', groupBy: when, display: { groupDate: 'month' } }),
    ])
    const [byTag, byMonth] = await Promise.all([
      employee.action<Queried>('queryView', { database: db, view: board.id }),
      employee.action<Queried>('queryView', { database: db, view: list.id }),
    ])
    expect(byTag.groups!.map((g) => [g.label, g.rows.map((r) => r.title)])).toEqual([['', []], ['Blue', ['Both']], ['Red', ['Both']]])
    expect(byMonth.sections!.map((s) => [s.value, s.rows])).toEqual([['__none', []], ['2026-03', [row.id]]])
  })
})
