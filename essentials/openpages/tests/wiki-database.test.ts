import { beforeAll, describe, expect, it } from 'vitest'
import { as, home, people, prepared } from './helpers'

type Made = { id: string }
type Turned = { database: string; moved: string[]; kept: string[] }
type Queried = { properties: { id: string; name: string; type: string }[]; views: { name: string }[]; rows: { id: string; values: Record<string, unknown> }[] }

const employee = as('employee')

let place: string

describe('wiki as a database', () => {
  beforeAll(async () => {
    place = await home(employee)
  })

  const handbook = prepared(async () => {
    const wiki = (await employee.action<Made>('createPage', { parent: place, title: 'Handbook' })).id
    const [[leaf, branch]] = await Promise.all([
      Promise.all(['Holidays', 'Onboarding'].map(async (title) => (await employee.action<Made>('createPage', { parent: wiki, title })).id)),
      employee.action('turnIntoWiki', { page: wiki, on: true }),
    ])
    await Promise.all([
      employee.action('createPage', { parent: branch, title: 'First day' }),
      employee.action('setPageOwner', { page: leaf, owner: people.colleague.id }),
      employee.action('verifyPage', { page: leaf }),
    ])
    return { wiki, leaf, branch }
  })

  it('makes a database with Owner, Verification and views, moving the pages inside with their owner and verification', async () => {
    const { wiki, leaf, branch } = handbook
    const turned = await employee.action<Turned>('turnIntoWiki', { page: wiki, on: true, database: true, names: { owner: 'Verantwortlich', all: 'Alle Seiten' } })
    expect([turned.moved, turned.kept]).toEqual([[leaf], [branch]])
    const [q, moved, view] = await Promise.all([
      employee.action<Queried>('queryView', { database: turned.database }),
      employee.collection('pages').get(leaf!),
      employee.action<{ wiki: { root: { id: string } } | null }>('pageView', { id: branch }),
    ])
    expect(q.properties.map((p) => [p.name, p.type])).toEqual([['Verantwortlich', 'person'], ['Verification', 'verification'], ['Last edited time', 'edited']])
    expect(q.views.map((v) => v.name)).toEqual(['Alle Seiten', 'My pages', 'Verified'])
    const [owner, verification] = q.properties
    expect(q.rows.map((r) => [r.id, r.values[owner!.id], (r.values[verification!.id] as { by?: string } | null)?.by])).toEqual([[leaf, [people.colleague.id], people.employee.id]])
    expect(moved).toMatchObject({ kind: 'row', parent: turned.database })
    expect(view.wiki?.root.id).toBe(wiki)
  })
})
