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
