import { beforeAll, describe, expect, it } from 'vitest'
import { as, client, people } from './helpers'

type Entered = { own: string; company: string | null }
type Made = { id: string; title: string }
type Space = { id: string; title: string; description: string; access: string; people: number; teams: number; company: boolean }
type Spaces = { spaces: Space[]; admin: boolean }
type Hits = { hits: { page: string; title: string; by: string | null; updatedAt: string; path: string[] }[] }
type Shared = { url: string; link: { id: string } }
type Overview = {
  published: { page: string; slug: string }[]
  forms: { view: string; database: string; title: string; open: boolean }[]
  links: { page: string; title: string | null; links: number; ends: string | null; by: string[] }[]
}

const employee = as('employee')
const colleague = as('colleague')

let places: Promise<Entered> | undefined
const entered = () => (places ??= employee.action<Entered>('enter', {}))
beforeAll(async () => {
  await entered()
})

describe('library', () => {
  it('[S181] lists the shared spaces with their description, what everyone may do and how many people (members and people shared with) and teams they have; only admins and owners describe them', async () => {
    const space = await client.action<Made>('createSpace', { title: 'Field Guides Shelf', access: 'comment', description: 'How we work in the field' })
    const [, { own }] = await Promise.all([client.action('sharePage', { id: space.id, viewers: [people.colleague.id], editors: [people.employee.id] }), entered()])

    const seen = await employee.action<Spaces>('spaces', {})
    expect(seen.admin).toBe(false)
    expect(seen.spaces.find((s) => s.id === space.id)).toMatchObject({ title: 'Field Guides Shelf', description: 'How we work in the field', access: 'comment', people: 3, teams: 0, company: false })
    expect(seen.spaces.some((s) => s.company)).toBe(true)
    expect(seen.spaces.map((s) => s.id)).not.toContain(own)

    const [, described] = await Promise.all([
      expect(employee.action('describeSpace', { id: space.id, description: 'Mine now' })).rejects.toMatchObject({ status: 403 }),
      client.action('describeSpace', { id: space.id, description: '  Guides for the field crews  ' }),
      expect(client.action('describeSpace', { id: own, description: 'x' })).rejects.toMatchObject({ status: 404 }),
    ])
    expect(described).toEqual({ id: space.id, description: 'Guides for the field crews' })
    expect((await colleague.action<Spaces>('spaces', {})).spaces.find((s) => s.id === space.id)?.description).toBe('Guides for the field crews')
  })

  it('[S182] search narrows to titles only, to pages a person made and to pages changed since a time', async () => {
    const { company } = await entered()
    const [mine, theirs] = await Promise.all([
      employee.action<Made>('createPage', { parent: company!, title: 'Harbour Crane Schedule' }),
      colleague.action<Made>('createPage', { parent: company!, title: 'Loading Dock Notes' }),
    ])
    await Promise.all([
      employee.action('editPage', { id: mine.id, body: '## Cranes\n\nThe harbour cranes run from six.' }),
      colleague.action('editPage', { id: theirs.id, body: '## Dock\n\nThe harbour crane schedule moves on Fridays.' }),
    ])

    const [titles, byColleague, later, earlier] = await Promise.all([
      colleague.action<Hits>('search', { query: 'crane schedule', titleOnly: true }),
      employee.action<Hits>('search', { query: 'harbour crane schedule', by: people.colleague.id }),
      employee.action<Hits>('search', { query: 'crane schedule', titleOnly: true, since: '2999-01-01T00:00:00.000Z' }),
      employee.action<Hits>('search', { query: 'crane schedule', titleOnly: true, since: '2000-01-01T00:00:00.000Z' }),
    ])
    expect(titles.hits.map((h) => h.page)).toEqual([mine.id])
    expect(titles.hits[0]).toMatchObject({ title: 'Harbour Crane Schedule', by: people.employee.id })
    expect(Date.parse(titles.hits[0]!.updatedAt)).not.toBeNaN()

    expect(byColleague.hits.map((h) => h.page)).toContain(theirs.id)
    expect(byColleague.hits.map((h) => h.page)).not.toContain(mine.id)

    expect(later.hits).toEqual([])
    expect(earlier.hits.map((h) => h.page)).toEqual([mine.id])
  })

  it('[S183] shows admins every page on the web, every form open to anyone and every page with an open share link, and nobody else', async () => {
    const { own } = await entered()
    const [page, db] = await Promise.all([
      employee.action<Made>('createPage', { parent: own, title: 'Supplier Price Sheet' }),
      employee.action<Made>('createDatabase', { parent: own, title: 'Supplier Requests' }),
    ])
    const openForm = async () => {
      const view = await employee.action<Made>('createView', { database: db.id, name: 'Request form', type: 'form' })
      const form = (await employee.action<{ form: { id: string } | null }>('queryView', { database: db.id, view: view.id })).form!
      await employee.action('setForm', { form: form.id, title: 'Ask a supplier', audience: 'anyone' })
    }
    await Promise.all([
      employee.action<Shared>('createShareLink', { page: page.id }),
      employee.action<Shared>('createShareLink', { page: page.id, expiresAt: '2999-01-01T00:00:00.000Z' }),
      openForm(),
    ])

    const [, seen] = await Promise.all([expect(employee.action('publicPages', {})).rejects.toMatchObject({ status: 403 }), client.action<Overview>('publicPages', {})])
    expect(seen.links.find((l) => l.page === page.id)).toMatchObject({ title: null, links: 2, ends: null, by: [people.employee.id] })
    expect(seen.forms.find((f) => f.database === db.id)).toMatchObject({ title: 'Ask a supplier', open: true })
    expect(Array.isArray(seen.published)).toBe(true)
  })

  it('[S183] leaves a page off the overview once its last share link is revoked', async () => {
    const page = await employee.action<Made>('createPage', { parent: (await entered()).own, title: 'Supplier Price Sheet' })
    const [link, later] = await Promise.all([
      employee.action<Shared>('createShareLink', { page: page.id }),
      employee.action<Shared>('createShareLink', { page: page.id, expiresAt: '2999-01-01T00:00:00.000Z' }),
    ])
    await employee.action('revokeShareLink', { page: page.id, id: link.link.id })
    const seen = await client.action<Overview>('publicPages', {})
    expect(seen.links.find((l) => l.page === page.id)).toMatchObject({ links: 1, ends: '2999-01-01T00:00:00.000Z' })
    await employee.action('revokeShareLink', { page: page.id, id: later.link.id })
    expect((await client.action<Overview>('publicPages', {})).links.map((l) => l.page)).not.toContain(page.id)
  })
})

import { afterEach as zzAfter, beforeEach as zzBefore } from 'vitest'
const zzT = { t: 0 }
zzBefore(() => { zzT.t = Date.now() })
zzAfter((ctx) => { console.log(`ZZTIME ${Date.now() - zzT.t} ${ctx.task.name}`) })
