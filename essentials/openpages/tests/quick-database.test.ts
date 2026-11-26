import { beforeAll, describe, expect, it } from 'vitest'
import type { NewView } from '../src/canvas/editor'
import { stringsFor } from '../src/i18n'
import { planFor } from '../src/pages/quick-database'
import { as } from './helpers'

type Queried = { properties: { name: string; type: string }[]; views: { type: string; name: string; groupBy: string | null; dateBy: string | null; chart?: { kind: string } | null }[] }

const t = stringsFor('en')
const employee = as('employee')
let own = ''

beforeAll(async () => {
  own = (await employee.action<{ own: string }>('enter', {})).own
})

async function made(view: NewView): Promise<Queried> {
  const plan = planFor(t, view)
  const db = await employee.action<{ id: string; view: string }>('createDatabase', { parent: own, title: t.untitledDatabase, ...(plan.setup ? { setup: plan.setup } : { tags: plan.tags }) })
  if (plan.then) await employee.action('updateView', { view: db.view, ...plan.then })
  return employee.action<Queried>('queryView', { database: db.id })
}

describe('a database from the slash menu', () => {
  it('starts a board grouped by a status', async () => {
    const q = await made({ type: 'board' })
    expect(q.properties.map((p) => [p.name, p.type])).toEqual([['Status', 'status']])
    expect(q.views).toEqual([expect.objectContaining({ type: 'board', name: 'Board', groupBy: expect.any(String) })])
  })

  it('starts a calendar placed by a date', async () => {
    const q = await made({ type: 'calendar' })
    expect(q.views).toEqual([expect.objectContaining({ type: 'calendar', dateBy: expect.any(String) })])
  })

  it('starts a horizontal bar chart over a status', async () => {
    const q = await made({ type: 'chart', chart: 'bar' })
    expect(q.views).toEqual([expect.objectContaining({ type: 'chart', name: 'Chart', chart: expect.objectContaining({ kind: 'bar' }) })])
  })

  it('starts a form', async () => {
    const q = await made({ type: 'form' })
    expect(q.views).toEqual([expect.objectContaining({ type: 'form', name: 'Form' })])
  })
})
