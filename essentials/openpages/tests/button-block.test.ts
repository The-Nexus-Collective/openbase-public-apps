import { describe, expect, it } from 'vitest'
import { as, people } from './helpers'

type Made = { id: string }
type Done = { added: string[]; edited: number; notified: number }

const employee = as('employee')

describe('button block steps', () => {
  it('pressBlockButton adds a page to a database and notifies, filling in variables', async () => {
    const { company } = await employee.action<{ company: string }>('enter', {})
    const page = company
    const log = (await employee.action<Made>('createDatabase', { parent: company, title: 'Log' })).id
    const done = await employee.action<Done>('pressBlockButton', {
      page,
      block: 'press-1',
      label: 'Log it',
      variables: [{ name: 'why', kind: 'ask' }, { name: 'here', kind: 'title' }],
      steps: [
        { kind: 'addRow', database: log, title: '{{why}} on {{day}}', values: [] },
        { kind: 'notify', people: [people.colleague.id], message: '{{why}} here: {{here}}' },
      ],
      answers: { why: 'blocked' },
      today: '2026-11-26',
      press: 'press-block-1',
    })
    expect(done).toMatchObject({ notified: 1 })
    expect((await employee.collection('pages').get(done.added[0]!))?.title).toBe('blocked on {{day}}')
    const told = (await as('colleague').notifications.list({ limit: 50 })).items.filter((n) => n.path === `/pages/${page}`)
    const title = (await employee.collection('pages').get(company))?.title
    expect(told.map((n) => [n.title, n.body])).toEqual([[`Log it: ${title}`, 'blocked here: ' + title]])
  })

  it('pressBlockButton asks for confirmation first and refuses property variables', async () => {
    const { own } = await employee.action<{ own: string }>('enter', {})
    const page = (await employee.action<Made>('createPage', { parent: own, title: 'Plan' })).id
    const press = { page, block: 'b1', confirm: 'Change the icon?', steps: [{ kind: 'icon', icon: '🚀' }] }
    await expect(employee.action('pressBlockButton', press)).rejects.toMatchObject({ status: 409, message: 'Change the icon?' })
    await expect(employee.action('pressBlockButton', { page, block: 'b1', variables: [{ name: 'x', kind: 'property', property: 'p1' }], steps: [] })).rejects.toMatchObject({ status: 422 })
    await employee.action('pressBlockButton', { ...press, confirmed: true })
    expect((await employee.collection('pages').get(page))?.icon).toBe('🚀')
  })
})
