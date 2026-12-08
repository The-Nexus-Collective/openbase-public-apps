import { describe, expect, it } from 'vitest'
import { as, prepared } from './helpers'

type Made = { id: string }
type Queried = { rows: { id: string; title: string }[]; subRows: Record<string, { id: string; title: string }[]> }

const employee = as('employee')

const at = prepared(async () => {
  const own = (await employee.action<{ own: string }>('enter', {})).own
  const db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Launch plan' })).id
  const [{ subItems }, epic] = await Promise.all([
    employee.action<{ subItems: { property: string } }>('setSubItems', { database: db, on: true }),
    employee.action<Made>('addRow', { database: db, title: 'Epic' }).then((r) => r.id),
  ])
  await employee.action('addRow', { database: db, title: 'Task', values: { [subItems.property]: [epic] } })
  const board = (await employee.action<Made>('createView', { database: db, name: 'Board', type: 'board' })).id
  return { db, epic, board }
})

const board = () => employee.action<Queried>('queryView', { database: at.db, view: at.board })

describe('sub-items on cards', () => {
  it('[S501] shows sub-items on the card of their parent on a board', async () => {
    const q = await board()
    expect(q.rows.map((r) => r.title)).toEqual(['Epic'])
    expect(q.subRows[at.epic]?.map((r) => r.title)).toEqual(['Task'])
  })

  it('shows parents only, parents and sub-items, or sub-items only in a view', async () => {
    const titles = async (view: string) => (await employee.action<Queried>('queryView', { database: at.db, view })).rows.map((r) => r.title).sort()
    const view = (name: string) => employee.action<Made>('createView', { database: at.db, name, type: 'table', display: { subItemFilter: 'parents' } }).then((r) => r.id)
    const changed = (name: string, subItemFilter: string) => view(name).then((id) => employee.action('updateView', { view: id, display: { subItemFilter } }).then(() => titles(id)))
    const [onlyParents, onlySubs, all] = await Promise.all([
      view('Parents').then(titles),
      changed('Sub-items', 'subs'),
      changed('Both', 'both'),
      view('Wrong').then((id) => expect(employee.action('updateView', { view: id, display: { subItemFilter: 'some' } })).rejects.toMatchObject({ status: 422 })),
    ])
    expect(onlyParents).toEqual(['Epic'])
    expect(onlySubs).toEqual(['Task'])
    expect(all).toEqual(['Epic', 'Task'])
  })

  it('[S501] shows every row as its own card when sub-items are flat', async () => {
    await employee.action('setSubItems', { database: at.db, on: true, display: 'flat' })
    const q = await board()
    expect([q.rows.map((r) => r.title).sort(), q.subRows]).toEqual([['Epic', 'Task'], {}])
  })
})
