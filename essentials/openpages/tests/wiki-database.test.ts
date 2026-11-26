import { describe, expect, it } from 'vitest'
import { as, newPage, people } from './helpers'

type Made = { id: string }
type Turned = { database: string; moved: string[]; kept: string[] }
type Queried = { properties: { id: string; name: string; type: string }[]; views: { name: string }[]; rows: { id: string; values: Record<string, unknown> }[] }

const employee = as('employee')

describe('wiki as a database', () => {
  it('makes a database with Owner, Verification and views, moving the pages inside with their owner and verification', async () => {
    const wiki = await newPage('Handbook', undefined, { by: employee })
    const [leaf, branch] = await Promise.all(['Holidays', 'Onboarding'].map(async (title) => (await employee.action<Made>('createPage', { parent: wiki.id, title })).id))
    await employee.action('createPage', { parent: branch!, title: 'First day' })
    await employee.action('turnIntoWiki', { page: wiki.id, on: true })
    await employee.action('setPageOwner', { page: leaf, owner: people.colleague.id })
    await employee.action('verifyPage', { page: leaf })
    const turned = await employee.action<Turned>('turnIntoWiki', { page: wiki.id, on: true, database: true, names: { owner: 'Verantwortlich', all: 'Alle Seiten' } })
    expect([turned.moved, turned.kept]).toEqual([[leaf], [branch]])
    const q = await employee.action<Queried>('queryView', { database: turned.database })
    expect(q.properties.map((p) => [p.name, p.type])).toEqual([['Verantwortlich', 'person'], ['Verification', 'verification'], ['Last edited time', 'edited']])
    expect(q.views.map((v) => v.name)).toEqual(['Alle Seiten', 'My pages', 'Verified'])
    const [owner, verification] = q.properties
    expect(q.rows.map((r) => [r.id, r.values[owner!.id], (r.values[verification!.id] as { by?: string } | null)?.by])).toEqual([[leaf, [people.colleague.id], people.employee.id]])
    expect(await employee.collection('pages').get(leaf!)).toMatchObject({ kind: 'row', parent: turned.database })
    expect((await employee.action<{ wiki: { root: { id: string } } | null }>('pageView', { id: branch })).wiki?.root.id).toBe(wiki.id)
  })
})
