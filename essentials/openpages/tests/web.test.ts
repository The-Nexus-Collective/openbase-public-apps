import { beforeAll, describe, expect, it } from 'vitest'
import { createTestClient } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { spendAiCall } from '../server/ai'
import type { Ctx } from '../server/engine'
import { as, client, people, settle } from './helpers'

type Entered = { own: string; company: string | null }
type Publication = { slug: string; live: boolean; indexed: boolean; pages: number; root: string }
type Published = { slug: string; title: string; body: string; inside: { slug: string; title: string }[]; above: { slug: string } | null }
type Made = { id: string; slug: string }

const admin = client
const employee = as('employee')
const colleague = as('colleague')
const member = as('member')
const visitor = createTestClient(app, { as: 'visitor' })

let entered: Promise<Entered> | undefined
const places = () => (entered ??= employee.action<Entered>('enter', {}))
beforeAll(async () => {
  await places()
})

async function newPage(title: string, parent?: string) {
  return employee.action<Made>('createPage', { parent: parent ?? (await places()).own, title })
}

async function ownPage(title: string, body: string, parent?: string) {
  const made = await newPage(title, parent)
  await employee.action('editPage', { id: made.id, body })
  return made.id
}

async function told(page: string) {
  const { items } = await createTestClient(app, { as: 'employee' }).notifications.list({ limit: 100 })
  return items.filter((n) => n.path === `/pages/${page}`).map((n) => n.title)
}

const kit = async () => (await visitor.collection('published').list()).filter((r) => r.title === 'Press Kit' || r.title === 'Logos')

describe('pages on the web', () => {
  it('[S140] publishes a page with the pages inside it, without people, ids or unpublished pages, the same for members, writes it again when a page inside changes, lists it once published to be found, and takes it off the web at once', async () => {
    const root = await newPage('Press Kit')
    const [, child] = await Promise.all([
      employee.action('editPage', { id: root.id, body: `Written by @[${people.colleague.name}](person:${people.colleague.id}). See [[salary-bands-draft-0123456789]] and [[salary-bands-draft-0123456789|the bands]].` }),
      newPage('Logos', root.id),
    ])
    const [, , made] = await Promise.all([
      employee.action('editPage', { id: child.id, body: 'Use the dark logo on light ground.' }),
      employee.action('sharePage', { id: root.id, viewers: [people.colleague.id] }),
      employee.action<Publication>('publishPage', { page: root.id, children: true, indexed: false }),
    ])
    expect(made.pages).toBe(2)
    expect(made.slug).toMatch(/^press-kit-[0-9a-f]{10}$/)
    const [, page, theirs, unlisted] = await Promise.all([
      expect(colleague.action('publishPage', { page: root.id })).rejects.toMatchObject({ status: 403 }),
      visitor.action<Published>('publishedPage', { slug: made.slug }),
      member.action<Published>('publishedPage', { slug: made.slug }),
      kit(),
    ])
    expect(page.body).toBe('Written by. See and the bands.')
    expect(page.inside.map((p) => p.title)).toEqual(['Logos'])
    expect(theirs).toEqual(page)
    expect(unlisted).toEqual([])

    await employee.action('editPage', { id: child.id, body: 'Use the light logo on dark ground.' })
    await settle()
    expect((await visitor.action<Published>('publishedPage', { slug: page.inside[0]!.slug })).body).toBe('Use the light logo on dark ground.')

    await employee.action('publishPage', { page: root.id, children: true, indexed: true })
    const [listed, visitorPubs, memberPubs] = await Promise.all([kit(), visitor.collection('publications').list().catch(() => []), member.collection('publications').list()])
    expect(listed.map((r) => r.title).sort()).toEqual(['Logos', 'Press Kit'])
    expect(JSON.stringify(listed)).not.toContain(root.id)
    expect(visitorPubs).toEqual([])
    expect(memberPubs).toEqual([])

    await employee.action('unpublishPage', { page: child.id })
    const [, gone] = await Promise.all([expect(visitor.action('publishedPage', { slug: made.slug })).rejects.toMatchObject({ status: 404 }), kit()])
    expect(gone).toEqual([])
    await settle()
    expect(await employee.collection('publications').list({ where: { root: root.id } })).toEqual([])
  })

  it('[S140] [S145] writes a page the editor saved on the web once its text is read out of the content, and lets admins take any page off the web', async () => {
    const page = await ownPage('Office Hours', 'Open on Mondays.')
    const made = await employee.action<Publication>('publishPage', { page })
    const envelope = { v: 1, blocks: [{ id: 'p1', type: 'paragraph', props: {}, content: [{ type: 'text', text: 'Open on Fridays.', styles: {} }], children: [] }], provenance: {} }
    const file = await employee.files.upload(new Blob([JSON.stringify(envelope)], { type: 'application/json' }), { collection: 'pages', field: 'content', name: 'page.json' })
    await employee.collection('pages').update(page, { content: file })
    await settle()
    expect((await visitor.action<Published>('publishedPage', { slug: made.slug })).body).toBe('Open on Mondays.')
    await client.triggers.fire('extract', `extract:${page}`)
    await settle()
    expect((await visitor.action<Published>('publishedPage', { slug: made.slug })).body).toBe('Open on Fridays.')

    const [, all] = await Promise.all([
      expect(employee.action('publishedPages', {})).rejects.toMatchObject({ status: 403 }),
      admin.action<{ pages: { page: string; publisher: string }[] }>('publishedPages', {}),
      expect(colleague.action('unpublishPage', { page })).rejects.toMatchObject({ status: 404 }),
    ])
    expect(all.pages.find((p) => p.page === page)?.publisher).toBe(people.employee.id)
    await admin.action('unpublishPage', { page })
    await expect(visitor.action('publishedPage', { slug: made.slug })).rejects.toMatchObject({ status: 404 })
  })

  it('[S141] takes a page off the web when it moves, and tells who published it, and when who may read it changes', async () => {
    const { own } = await places()
    const root = (await newPage('Event Recap')).id
    const child = (await newPage('Photos', root)).id
    const made = await employee.action<Publication>('publishPage', { page: root, children: true })
    const [, publication] = await Promise.all([
      expect(employee.action('publishPage', { page: child })).rejects.toMatchObject({ status: 409 }),
      employee.action<{ publication: Publication | null }>('publication', { page: child }),
      employee.action('movePage', { id: child, parent: own }),
    ])
    expect(publication.publication).toMatchObject({ root, pages: 2 })
    const childSlug = publication.publication!.slug
    await settle()
    const [, , notes] = await Promise.all([
      expect(visitor.action('publishedPage', { slug: childSlug })).rejects.toMatchObject({ status: 404 }),
      expect(visitor.action('publishedPage', { slug: made.slug })).resolves.toMatchObject({ inside: [] }),
      told(child),
    ])
    expect(notes.length).toBe(1)

    await employee.action('sharePage', { id: root, viewers: [people.member.id] })
    await settle()
    await expect(visitor.action('publishedPage', { slug: made.slug })).rejects.toMatchObject({ status: 404 })
  })

  it('[S141] puts no new page on the web inside a page published alone, and takes it off the web when it is deleted', async () => {
    const alone = (await newPage('Single Sheet')).id
    const single = await employee.action<Publication>('publishPage', { page: alone, indexed: false })
    await employee.action('createPage', { parent: alone, title: 'Not on the web' })
    await settle()
    expect((await visitor.action<Published>('publishedPage', { slug: single.slug })).inside).toEqual([])
    await employee.action('archivePage', { id: alone })
    await settle()
    await expect(visitor.action('publishedPage', { slug: single.slug })).rejects.toMatchObject({ status: 404 })
  })

  it('[S144] shows of a database only what its first view shows, and writes it again when its rows change', async () => {
    const db = await employee.action<{ id: string; view: string }>('createDatabase', { parent: (await places()).own, title: 'Price List', setup: { properties: [{ name: 'Price', type: 'text' }, { name: 'Our cost', type: 'text' }], views: [] } })
    const { properties } = await employee.action<{ properties: { id: string; name: string }[] }>('queryView', { database: db.id })
    const [price, cost] = ['Price', 'Our cost'].map((name) => properties.find((p) => p.name === name)!.id) as [string, string]
    await employee.action('addRow', { database: db.id, title: 'Tea', values: { [price]: '4 EUR', [cost]: '1 EUR' } })
    const made = await employee.action<Publication>('publishPage', { page: db.id })
    expect((await visitor.action<Published>('publishedPage', { slug: made.slug })).body).toContain('| Tea | 4 EUR | 1 EUR |')
    await Promise.all([
      employee.action('updateView', { view: db.view, shown: [price] }),
      employee.action('addRow', { database: db.id, title: 'Coffee', values: { [price]: '5 EUR' } }),
    ])
    await client.triggers.fire('republish', `republish:${db.id}`)
    await settle()
    const body = (await visitor.action<Published>('publishedPage', { slug: made.slug })).body
    expect(body).toContain('| Tea | 4 EUR |\n| Coffee | 5 EUR |')
    expect(body).not.toContain('Our cost')
    expect(body).not.toContain('1 EUR')
  })

  it('[S145] [S550] lets admins keep publishing, share links and forms for anyone to themselves, and puts no new page on the web meanwhile', async () => {
    const { own } = await places()
    const [page, db, guide] = await Promise.all([
      newPage('Team Handbook'),
      employee.action<Made>('createDatabase', { parent: own, title: 'Supplier Requests' }),
      admin.action<Entered>('enter', {}).then((e) => admin.action<Made>('createPage', { parent: e.own, title: 'Plant Guide' })),
    ])
    const [view, made] = await Promise.all([
      employee.action<Made>('createView', { database: db.id, name: 'Request form', type: 'form' }),
      admin.action<Publication>('publishPage', { page: guide.id, children: true, indexed: false }),
    ])
    const form = (await employee.action<{ form: { id: string } | null }>('queryView', { database: db.id, view: view.id })).form!
    await Promise.all([
      expect(employee.action('setPublishSettings', { membersPublish: false })).rejects.toMatchObject({ status: 403 }),
      admin.action('setPublishSettings', { membersPublish: false }),
    ])
    try {
      const [settings] = await Promise.all([
        employee.action('publishSettings', {}),
        expect(employee.action('publishPage', { page: page.id })).rejects.toMatchObject({ status: 403 }),
        expect(employee.action('createShareLink', { page: page.id })).rejects.toMatchObject({ status: 403 }),
        expect(employee.action('setForm', { form: form.id, audience: 'anyone' })).rejects.toMatchObject({ status: 403 }),
        expect(employee.action('setForm', { form: form.id, audience: 'workspace' })).resolves.toMatchObject({ audience: 'workspace' }),
        admin.action('createPage', { parent: guide.id, title: 'Mushrooms' }),
      ])
      expect(settings).toEqual({ membersPublish: false, admin: false })
      await settle()
    } finally {
      await admin.action('setPublishSettings', { membersPublish: true })
    }
    expect((await visitor.action<Published>('publishedPage', { slug: made.slug })).inside).toEqual([])
  })
})

const PIXEL = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))
const fileIn = (body: string) => /\(file:([0-9A-Za-z-]+)\)/.exec(body)?.[1] ?? null

describe('pictures and pages that come later', () => {
  async function boothLayout() {
    const [page, file] = await Promise.all([
      newPage('Booth Layout').then((m) => m.id),
      employee.files.upload(new Blob([PIXEL], { type: 'image/png' }), { collection: 'assets', field: 'file', name: 'booth.png' }),
    ])
    await Promise.all([employee.action('attachAsset', { page, file }), employee.action('editPage', { id: page, body: `Plan below.\n\n![booth](file:${file.id})` })])
    const made = await employee.action<Publication>('publishPage', { page, indexed: true })
    const copy = async () => fileIn((await visitor.action<Published>('publishedPage', { slug: made.slug })).body)
    return { page, file, made, copy }
  }

  it('[S148] shows visitors copies of the pictures a published page shows, follows the pictures of the page and lets the copies go with the page', async () => {
    const { page, file, copy } = await boothLayout()
    const shown = await copy()
    expect(shown).toBeTruthy()
    expect(shown).not.toBe(file.id)
    const [download] = await Promise.all([
      member.files.download(shown!),
      expect(member.files.download(file.id)).rejects.toBeTruthy(),
      employee.action('editPage', { id: page, body: `Plan below, again.\n\n![booth](file:${file.id})` }),
    ])
    expect(download.size).toBe(PIXEL.length)
    await settle()
    expect(await copy()).toBe(shown)
    await employee.action('unpublishPage', { page })
    await settle()
    await expect(member.files.download(shown!)).rejects.toBeTruthy()
  })

  it('[S148] drops a picture the page no longer shows', async () => {
    const { page, copy } = await boothLayout()
    await employee.action('editPage', { id: page, body: 'No plan any more.' })
    await settle()
    expect(await copy()).toBeNull()
  })

  it('[S149] keeps a page made in a page published with the pages inside it off the web until it has a title, and puts it on the web once it has one', async () => {
    const root = (await newPage('Field Guide')).id
    const made = await employee.action<Publication>('publishPage', { page: root, children: true, indexed: false })
    const blank = await employee.action<Made>('createPage', { parent: root, title: 'Untitled' })
    await settle()
    expect((await visitor.action<Published>('publishedPage', { slug: made.slug })).inside).toEqual([])
    await employee.action('renamePage', { id: blank.id, title: 'Birds' })
    await settle()
    expect((await visitor.action<Published>('publishedPage', { slug: made.slug })).inside.map((p) => p.title)).toEqual(['Birds'])
  })

  it('[S149] credits who added a page made in a page published with the pages inside it, and keeps a page taken off the web off', async () => {
    const root = (await newPage('Field Guide', (await places()).company!)).id
    const made = await employee.action<Publication>('publishPage', { page: root, children: true, indexed: false })
    const shown = async () => (await visitor.action<Published>('publishedPage', { slug: made.slug })).inside.map((p) => p.title).sort()
    const [owls] = await Promise.all([colleague.action<Made>('createPage', { parent: root, title: 'Owls' }).then((m) => m.id), newPage('Birds', root)])
    await settle()
    const [titles, pubs, colleagueNotes, employeeNotes] = await Promise.all([
      shown(),
      colleague.collection('publications').list({ where: { page: owls } }),
      createTestClient(app, { as: 'colleague' }).notifications.list({ limit: 100 }),
      told(owls),
    ])
    expect(titles).toEqual(['Birds', 'Owls'])
    expect(pubs[0]?.publisher).toBe(people.colleague.id)
    expect(colleagueNotes.items.filter((n) => n.path === `/pages/${owls}`).length).toBe(1)
    expect(employeeNotes.length).toBe(1)

    await colleague.action('unpublishPage', { page: owls })
    await settle()
    expect(await shown()).toEqual(['Birds'])
  })

  it('puts a page moved into a page published with the pages inside it on the web, and keeps one moved out and back off', async () => {
    const [root, loose] = await Promise.all([newPage('Bird Guide').then((m) => m.id), ownPage('Trees', 'Oak and ash.')])
    const nest = (await newPage('Nests', root)).id
    const made = await employee.action<Publication>('publishPage', { page: root, children: true, indexed: false })
    await employee.action('movePage', { id: nest, parent: (await places()).own })
    await settle()
    await Promise.all([employee.action('movePage', { id: nest, parent: root }), newPage('Eggs', root), employee.action('movePage', { id: loose, parent: root })])
    await settle()
    expect((await visitor.action<Published>('publishedPage', { slug: made.slug })).inside.map((p) => p.title).sort()).toEqual(['Eggs', 'Trees'])
  })
})

describe('writing with AI', () => {
  it('[S142] answers from the page the person may read and changes nothing, proofreads and edits a selection, and refuses a mode or an edit it cannot do', async () => {
    const [page] = await Promise.all([
      ownPage('Launch Notes', 'We launch on Monday.'),
      employee.ai.script(
        [
          { match: 'Summarize', text: 'Launch is Monday.' },
          { match: 'spelling, grammar and punctuation', text: 'We launch on Monday.' },
          { match: 'as the instruction below asks', text: 'We launch on Monday!' },
        ],
        { reset: true },
      ),
    ])
    const before = (await employee.collection('pages').get(page))!.version
    const [summary, proofread, edited] = await Promise.all([
      employee.action('writeWithAi', { page, mode: 'summarize' }),
      employee.action('writeWithAi', { page, mode: 'proofread', selection: 'We lanch on monday' }),
      employee.action('writeWithAi', { page, mode: 'edit', selection: 'We launch on Monday.', instruction: 'Make it sound excited' }),
      expect(employee.action('writeWithAi', { page, mode: 'translate' })).rejects.toMatchObject({ status: 422 }),
      expect(employee.action('writeWithAi', { page, mode: 'edit', selection: 'We launch on Monday.' })).rejects.toMatchObject({ status: 422 }),
      expect(colleague.action('writeWithAi', { page, mode: 'continue' })).rejects.toMatchObject({ status: 404 }),
    ])
    expect(summary).toEqual({ text: 'Launch is Monday.' })
    expect(proofread).toEqual({ text: 'We launch on Monday.' })
    expect(edited).toEqual({ text: 'We launch on Monday!' })
    expect((await employee.collection('pages').get(page))!.version).toBe(before)
  })

  it('[S142] stops a person at the hourly limit of model calls and leaves others theirs', async () => {
    type Call = { id: string; person: string; at: string }
    const now = new Date().toISOString()
    const rows: Call[] = Array.from({ length: 30 }, (_, i) => ({ id: `c${i}`, person: 'member', at: now }))
    const calls = {
      insert: async (row: Omit<Call, 'id'>) => {
        const made = { ...row, id: `c${rows.length}` }
        rows.push(made)
        return made
      },
      count: async (where: { person: string; at: { gte: string } }) => rows.filter((r) => r.person === where.person && r.at >= where.at.gte).length,
      list: async ({ where }: { where: { person: string; at: { lt: string } } }) => rows.filter((r) => r.person === where.person && r.at < where.at.lt),
      delete: async (id: string) => void rows.splice(rows.findIndex((r) => r.id === id), 1),
    }
    const ctx = { user: { id: 'member' }, db: { collection: () => calls } } as unknown as Ctx
    await expect(spendAiCall(ctx)).rejects.toMatchObject({ status: 409 })
    expect(rows.filter((r) => r.person === 'member')).toHaveLength(30)
    await expect(spendAiCall(ctx, 'employee')).resolves.toBeUndefined()
  })
})

describe('editing on the phone', () => {
  it('[S143] keeps headings, lists and to-dos written as text', async () => {
    const page = await ownPage('Packing List', '## Bags\n\n- [ ] Passport\n- [x] Charger\n\n1. Shirts\n2. Shoes')
    const read = await employee.action<{ markdown: string }>('readPage', { page })
    expect(read.markdown).toContain('## Bags')
    expect(read.markdown).toContain('- [ ] Passport')
    expect(read.markdown).toContain('- [x] Charger')
    expect(read.markdown).toContain('2. Shoes')
  })
})
