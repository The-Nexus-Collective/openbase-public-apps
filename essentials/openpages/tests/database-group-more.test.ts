import { describe, expect, it } from 'vitest'
import { as } from './helpers'
import { dateGroup, numberGroup, sortGroups } from '../server/database'

type Property = { id: string; options?: { id: string; label: string }[] }
type Group = { id: string; label: string; rows: { title: string }[] }
type Queried = { groups: Group[] | null; sections: { value: string; rows: string[] }[] | null }

const employee = as('employee')

async function database(title: string) {
  const { own } = await employee.action<{ own: string }>('enter', {})
  return (await employee.action<{ id: string }>('createDatabase', { parent: own, title })).id
}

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

  it('groups a board by multi-select, a row in each of its options', async () => {
    const db = await database('Tags board')
    const tags = await employee.action<Property>('addProperty', { database: db, name: 'Tags', type: 'multi', options: [{ label: 'Red' }, { label: 'Blue' }] })
    const [red, blue] = tags.options!.map((o) => o.id)
    await employee.action('addRow', { database: db, title: 'Both', values: { [tags.id]: [red, blue] } })
    const board = await employee.action<{ id: string }>('createView', { database: db, name: 'Board', type: 'board', groupBy: tags.id, display: { groupSort: 'asc' } })
    const q = await employee.action<Queried>('queryView', { database: db, view: board.id })
    expect(q.groups!.map((g) => [g.label, g.rows.map((r) => r.title)])).toEqual([['', []], ['Blue', ['Both']], ['Red', ['Both']]])
  })

  it('groups a list by the month of a date', async () => {
    const db = await database('Dated list')
    const when = (await employee.action<Property>('addProperty', { database: db, name: 'When', type: 'date' })).id
    const row = await employee.action<{ id: string }>('addRow', { database: db, title: 'Launch', values: { [when]: '2026-03-14' } })
    const list = await employee.action<{ id: string }>('createView', { database: db, name: 'By month', type: 'list', groupBy: when, display: { groupDate: 'month' } })
    const q = await employee.action<Queried>('queryView', { database: db, view: list.id })
    expect(q.sections!.map((s) => [s.value, s.rows])).toEqual([['__none', []], ['2026-03', [row.id]]])
  })
})
