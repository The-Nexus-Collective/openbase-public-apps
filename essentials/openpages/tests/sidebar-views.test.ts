import { describe, expect, it } from 'vitest'
import { as } from './helpers'

type Made = { id: string }
type Sidebar = { views: { id: string; name: string; database: { id: string; title: string }; rows: { id: string; title: string }[]; total: number }[] }

const employee = as('employee')
const member = as('member')

describe('database views in the sidebar', () => {
  it('reads the rows of each view the person keeps in the sidebar, as the view keeps them, and leaves out what they may not read', async () => {
    const { company, own } = await employee.action<{ own: string; company: string }>('enter', {})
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
