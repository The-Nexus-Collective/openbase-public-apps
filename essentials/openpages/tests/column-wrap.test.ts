import { describe, expect, it } from 'vitest'
import { as } from './helpers'

type Made = { id: string }
type Queried = { view: { display: { wrapColumns?: Record<string, boolean> } } }

const employee = as('employee')

describe('wrapping one column', () => {
  it('[S502] keeps which columns of a view wrap, for the properties it has', async () => {
    const own = (await employee.action<{ own: string }>('enter', {})).own
    const db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Reading list' })).id
    const [notes, view] = await Promise.all([
      employee.action<Made>('addProperty', { database: db, name: 'Notes', type: 'text' }).then((p) => p.id),
      employee.action<Made>('createView', { database: db, name: 'All', type: 'table' }).then((v) => v.id),
    ])
    await employee.action('updateView', { view, display: { wrapColumns: { [notes]: true, title: false, gone: true } } })
    const q = await employee.action<Queried>('queryView', { database: db, view })
    expect(q.view.display.wrapColumns).toEqual({ [notes]: true, title: false })
  })
})
