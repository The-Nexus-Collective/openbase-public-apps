import { describe, expect, it } from 'vitest'
import { as, prepared } from './helpers'

type Made = { id: string }
type Sidebar = { views: { id: string; name: string; database: { id: string; title: string }; rows: { id: string; title: string }[]; total: number }[] }

const employee = as('employee')
const member = as('member')
let entered: Promise<{ own: string; company: string }> | undefined
const places = () => (entered ??= employee.action<{ own: string; company: string }>('enter', {}))

describe('database views in the sidebar', () => {
  const tasks = prepared(async () => {
    const { company, own } = await places()
    const [db, secret] = await Promise.all([
      employee.action<Made>('createDatabase', { parent: company, title: 'Tasks' }).then((m) => m.id),
      employee.action<Made>('createDatabase', { parent: own, title: 'Secret' }).then((m) => m.id),
    ])
    const [view, hidden] = await Promise.all([
      employee.action<Made>('createView', { database: db, name: 'Board', type: 'board' }),
      employee.action<Made>('createView', { database: secret, name: 'Mine', type: 'table' }),
      employee.action('addRow', { database: db, title: 'Write' }),
      employee.action('addRow', { database: db, title: 'Ship' }),
    ])
    return { view, hidden }
  })

  it('reads the rows of each view the person keeps in the sidebar, as the view keeps them, and leaves out what they may not read', async () => {
    const { view, hidden } = tasks

    const read = await employee.action<Sidebar>('sidebarViews', { views: [view.id, hidden.id, view.id, '00000000-0000-4000-8000-000000000000'] })
    expect(read.views.map((v) => [v.id, v.name, v.database.title, v.total])).toEqual([
      [view.id, 'Board', 'Tasks', 2],
      [hidden.id, 'Mine', 'Secret', 0],
    ])
    expect(read.views[0]!.rows.map((r) => r.title).sort()).toEqual(['Ship', 'Write'])

    const [other] = await Promise.all([
      member.action<Sidebar>('sidebarViews', { views: [view.id, hidden.id] }),
      expect(employee.action('sidebarViews', { views: ['not an id'] })).rejects.toMatchObject({ status: 422 }),
      expect(employee.action('sidebarViews', { views: Array.from({ length: 21 }, () => view.id) })).rejects.toMatchObject({ status: 422 }),
    ])
    expect(other.views.map((v) => v.id)).toEqual([view.id])
  })

  const prices = prepared(async () => {
    const { company } = await places()
    const db = (await employee.action<Made>('createDatabase', { parent: company, title: 'Prices', setup: { properties: [{ name: 'Price', type: 'number' }], views: [] } })).id
    const [price, double] = await Promise.all([
      employee.action<{ properties: { id: string; name: string }[] }>('queryView', { database: db }).then((q) => q.properties.find((p) => p.name === 'Price')!.id),
      employee.action<Made>('addProperty', { database: db, name: 'Double', type: 'formula', formula: 'prop("Price") * 2' }).then((p) => p.id),
    ])
    await Promise.all(([['Apples', 3], ['Pears', 1], ['Plums', 5], ['Figs', 4]] as const).map(([title, n]) => employee.action('addRow', { database: db, title, values: { [price]: n } })))
    const [dear, named, mine] = await Promise.all([
      employee.action<Made>('createView', { database: db, name: 'Dear', type: 'table', filters: [{ property: double, op: 'gt', value: 4 }], sorts: [{ property: double, direction: 'desc' }] }),
      employee.action<Made>('createView', { database: db, name: 'By name', type: 'list', sorts: [{ property: 'title', direction: 'asc' }] }),
      employee.action<Made>('createView', { database: db, name: 'Mine', type: 'table' }),
    ])
    await employee.action('setMyView', { view: mine.id, filters: [{ property: price, op: 'lt', value: 4 }], sorts: [{ property: double, direction: 'asc' }] })
    return { db, dear, named, mine }
  })

  it('keeps the rows and their order of views that filter and sort by a formula, a title or the person\'s own filter, as the view itself reads them', async () => {
    const { db, dear, named, mine } = prices

    const [read, ...views] = await Promise.all([employee.action<Sidebar>('sidebarViews', { views: [dear.id, named.id, mine.id] }), ...[dear, named, mine].map((v) => employee.action<{ rows: { title: string }[] }>('queryView', { database: db, view: v.id }))])
    expect(read.views.map((v) => [v.name, v.total, v.rows.map((r) => r.title)])).toEqual([
      ['Dear', 3, ['Plums', 'Figs', 'Apples']],
      ['By name', 4, ['Apples', 'Figs', 'Pears', 'Plums']],
      ['Mine', 2, ['Pears', 'Apples']],
    ])
    expect(read.views.map((v) => v.rows.map((r) => r.title))).toEqual(views.map((v) => v.rows.map((r) => r.title)))
  })
})

describe('sidebar shortcuts', () => {
  type Keys = { keys: string[] }

  it('[S551] keeps each person their own shortcuts, New page and New database until they change them', async () => {
    await employee.action('setShortcuts', { keys: ['library', 'p:abc'] })
    const [mine, theirs] = await Promise.all([employee.action<Keys>('shortcuts', {}), member.action<Keys>('shortcuts', {})])
    expect(mine.keys).toEqual(['library', 'p:abc'])
    expect(theirs.keys).toEqual(['page', 'database'])
    await employee.action('setShortcuts', { reset: true })
    expect((await employee.action<Keys>('shortcuts', {})).keys).toEqual(['page', 'database'])
  })

  it('[S552] refuses a 26th shortcut and one it does not know', async () => {
    const keys = Array.from({ length: 26 }, (_, i) => `p:page-${i}`)
    await Promise.all([
      expect(member.action('setShortcuts', { keys })).rejects.toMatchObject({ status: 422 }),
      expect(member.action('setShortcuts', { keys: ['agent'] })).rejects.toMatchObject({ status: 422 }),
    ])
    expect((await member.action<Keys>('setShortcuts', { keys: keys.slice(0, 25) })).keys).toHaveLength(25)
  })
})
