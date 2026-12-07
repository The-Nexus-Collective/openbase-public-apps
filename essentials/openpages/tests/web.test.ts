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

async function pressKit() {
  const root = (await newPage('Press Kit')).id
  const child = (await newPage('Logos', root)).id
  return { root, child }
}

describe('pages on the web', () => {
  it('[S140] publishes a page with the pages inside it, without people, ids or unpublished pages, the same for members', async () => {
    const [secret, root] = await Promise.all([newPage('Salary Bands Draft'), newPage('Press Kit')])
    const [, , child] = await Promise.all([
      employee.action('editPage', { id: secret.id, body: 'Not for the web.' }),
      employee.action('editPage', { id: root.id, body: `Written by @[${people.colleague.name}](person:${people.colleague.id}). See [[${secret.slug}]] and [[${secret.slug}|the bands]].` }),
      newPage('Logos', root.id),
    ])
    const [, , made] = await Promise.all([
      employee.action('editPage', { id: child.id, body: 'Use the dark logo on light ground.' }),
      employee.action('sharePage', { id: root.id, viewers: [people.colleague.id] }),
      employee.action<Publication>('publishPage', { page: root.id, children: true, indexed: false }),
    ])
    expect(made.pages).toBe(2)
    expect(made.slug).toMatch(/^press-kit-[0-9a-f]{10}$/)
    const [, page, theirs, listed] = await Promise.all([
      expect(colleague.action('publishPage', { page: root.id })).rejects.toMatchObject({ status: 403 }),
      visitor.action<Published>('publishedPage', { slug: made.slug }),
      member.action<Published>('publishedPage', { slug: made.slug }),
      kit(),
    ])
    expect(page.body).toBe('Written by. See and the bands.')
    expect(page.inside.map((p) => p.title)).toEqual(['Logos'])
    expect(theirs).toEqual(page)
    expect(listed).toEqual([])
  })

  it('[S140] lists a page published to be found, without ids, and shows who published what to nobody else', async () => {
    const { root } = await pressKit()
    await employee.action('publishPage', { page: root, children: true, indexed: false })
    await employee.action('publishPage', { page: root, children: true, indexed: true })
    const [listed, visitorPubs, memberPubs] = await Promise.all([kit(), visitor.collection('publications').list().catch(() => []), member.collection('publications').list()])
    expect(listed.map((r) => r.title).sort()).toEqual(['Logos', 'Press Kit'])
    expect(JSON.stringify(listed)).not.toContain(root)
    expect(visitorPubs).toEqual([])
    expect(memberPubs).toEqual([])
    await employee.action('unpublishPage', { page: root })
  })

  it('[S140] writes a published page inside again when it changes', async () => {
    const root = (await newPage('Media Kit')).id
    const child = (await newPage('Icons', root)).id
    const made = await employee.action<Publication>('publishPage', { page: root, children: true, indexed: false })
    const [, page] = await Promise.all([
      employee.action('editPage', { id: child, body: 'Use the light logo on dark ground.' }),
      visitor.action<Published>('publishedPage', { slug: made.slug }),
    ])
    await settle()
    expect((await visitor.action<Published>('publishedPage', { slug: page.inside[0]!.slug })).body).toBe('Use the light logo on dark ground.')
  })

  it('[S140] writes a page the editor saved on the web once its text is read out of the content', async () => {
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
  })

  it('[S140] takes a page with the pages inside it off the web at once', async () => {
    const { root, child } = await pressKit()
    const made = await employee.action<Publication>('publishPage', { page: root, children: true, indexed: true })
    await employee.action('unpublishPage', { page: child })
    const [, listed] = await Promise.all([expect(visitor.action('publishedPage', { slug: made.slug })).rejects.toMatchObject({ status: 404 }), kit()])
    expect(listed).toEqual([])
    await settle()
    expect(await employee.collection('publications').list({ where: { root } })).toEqual([])
  })

  it('[S141] takes a page off the web when it moves, and tells who published it', async () => {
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
  })

  describe('a published page whose readers change', () => {
    const published = { root: '', slug: '' }
    beforeAll(async () => {
      published.root = (await newPage('Event Recap')).id
      published.slug = (await employee.action<Publication>('publishPage', { page: published.root })).slug
      await settle()
    })

    it('[S141] takes a page off the web when who may read it changes', async () => {
      await employee.action('sharePage', { id: published.root, viewers: [people.member.id] })
      await settle()
      await expect(visitor.action('publishedPage', { slug: published.slug })).rejects.toMatchObject({ status: 404 })
    })
  })

  it('[S141] takes a page off the web when it is deleted', async () => {
    const root = (await newPage('Event Recap')).id
    const made = await employee.action<Publication>('publishPage', { page: root })
    await employee.action('archivePage', { id: root })
    await settle()
    await expect(visitor.action('publishedPage', { slug: made.slug })).rejects.toMatchObject({ status: 404 })
  })

  async function priceList() {
    const db = await employee.action<{ id: string; view: string }>('createDatabase', { parent: (await places()).own, title: 'Price List', setup: { properties: [{ name: 'Price', type: 'text' }, { name: 'Our cost', type: 'text' }], views: [] } })
    const { properties } = await employee.action<{ properties: { id: string; name: string }[] }>('queryView', { database: db.id })
    const [price, cost] = ['Price', 'Our cost'].map((name) => properties.find((p) => p.name === name)!.id) as [string, string]
    return { db, price, cost, tea: () => employee.action('addRow', { database: db.id, title: 'Tea', values: { [price]: '4 EUR', [cost]: '1 EUR' } }) }
  }

  it('[S144] shows a database on the web as its first view shows it', async () => {
    const { db, tea } = await priceList()
    await tea()
    const made = await employee.action<Publication>('publishPage', { page: db.id })
    expect((await visitor.action<Published>('publishedPage', { slug: made.slug })).body).toContain('| Tea | 4 EUR | 1 EUR |')
  })

  it('[S144] shows of a database only what its first view shows, and writes it again when its rows change', async () => {
    const { db, price, tea } = await priceList()
    const [, made] = await Promise.all([tea(), employee.action<Publication>('publishPage', { page: db.id })])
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

  it('[S145] lets admins keep publishing to themselves', async () => {
    const page = (await newPage('Team Handbook')).id
    await Promise.all([
      expect(employee.action('setPublishSettings', { membersPublish: false })).rejects.toMatchObject({ status: 403 }),
      admin.action('setPublishSettings', { membersPublish: false }),
    ])
    try {
      const [settings] = await Promise.all([employee.action('publishSettings', {}), expect(employee.action('publishPage', { page })).rejects.toMatchObject({ status: 403 })])
      expect(settings).toEqual({ membersPublish: false, admin: false })
    } finally {
      await admin.action('setPublishSettings', { membersPublish: true })
    }
  })

  it('[S550] leaves share links and forms for anyone to admins while members may not publish', async () => {
    const { own } = await places()
    const [page, db] = await Promise.all([newPage('Supplier Notes'), employee.action<Made>('createDatabase', { parent: own, title: 'Supplier Requests' })])
    const view = await employee.action<Made>('createView', { database: db.id, name: 'Request form', type: 'form' })
    const form = (await employee.action<{ form: { id: string } | null }>('queryView', { database: db.id, view: view.id })).form!
    await admin.action('setPublishSettings', { membersPublish: false })
    try {
      await Promise.all([
        expect(employee.action('createShareLink', { page: page.id })).rejects.toMatchObject({ status: 403 }),
        expect(employee.action('setForm', { form: form.id, audience: 'anyone' })).rejects.toMatchObject({ status: 403 }),
        expect(employee.action('setForm', { form: form.id, audience: 'workspace' })).resolves.toMatchObject({ audience: 'workspace' }),
      ])
    } finally {
      await admin.action('setPublishSettings', { membersPublish: true })
    }
  })

  it('[S145] lets admins take any page off the web', async () => {
    const page = (await newPage('Team Handbook')).id
    const made = await employee.action<Publication>('publishPage', { page })
    const [, all] = await Promise.all([
      expect(employee.action('publishedPages', {})).rejects.toMatchObject({ status: 403 }),
      admin.action<{ pages: { page: string; publisher: string }[] }>('publishedPages', {}),
      expect(colleague.action('unpublishPage', { page })).rejects.toMatchObject({ status: 404 }),
    ])
    expect(all.pages.find((p) => p.page === page)?.publisher).toBe(people.employee.id)
    await admin.action('unpublishPage', { page })
    await expect(visitor.action('publishedPage', { slug: made.slug })).rejects.toMatchObject({ status: 404 })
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

  it('[S148] shows visitors copies of the pictures a published page shows', async () => {
    const { file, copy } = await boothLayout()
    const shown = await copy()
    expect(shown).toBeTruthy()
    expect(shown).not.toBe(file.id)
    const [download] = await Promise.all([member.files.download(shown!), expect(member.files.download(file.id)).rejects.toBeTruthy()])
    expect(download.size).toBe(PIXEL.length)
  })

  it('[S148] follows the pictures of the page', async () => {
    const { page, file, copy } = await boothLayout()
    const [before] = await Promise.all([copy(), employee.action('editPage', { id: page, body: `Plan below, again.\n\n![booth](file:${file.id})` })])
    await settle()
    expect(await copy()).toBe(before)
  })

  it('[S148] drops a picture the page no longer shows', async () => {
    const { page, copy } = await boothLayout()
    await employee.action('editPage', { id: page, body: 'No plan any more.' })
    await settle()
    expect(await copy()).toBeNull()
  })

  it('[S148] lets the copies go with the page', async () => {
    const { page, copy } = await boothLayout()
    const shown = await copy()
    await employee.action('unpublishPage', { page })
    await settle()
    await expect(member.files.download(shown!)).rejects.toBeTruthy()
  })

  async function publishedGuide(title: string, parent?: string) {
    const root = (await newPage(title, parent)).id
    const made = await employee.action<Publication>('publishPage', { page: root, children: true, indexed: false })
    const shown = async () => (await visitor.action<Published>('publishedPage', { slug: made.slug })).inside.map((p) => p.title).sort()
    return { root, made, shown }
  }

  it('[S149] keeps a page made in a page published with the pages inside it off the web until it has a title', async () => {
    const root = (await newPage('Field Guide')).id
    const made = await employee.action<Publication>('publishPage', { page: root, children: true, indexed: false })
    await employee.action('createPage', { parent: root, title: 'Untitled' })
    await settle()
    expect((await visitor.action<Published>('publishedPage', { slug: made.slug })).inside).toEqual([])
  })

  it('[S149] puts a page made in a page published with the pages inside it on the web once it has a title', async () => {
    const root = (await newPage('Field Guide')).id
    const made = await employee.action<Publication>('publishPage', { page: root, children: true, indexed: false })
    const blank = await employee.action<Made>('createPage', { parent: root, title: 'Untitled' })
    await settle()
    await employee.action('renamePage', { id: blank.id, title: 'Birds' })
    await settle()
    expect((await visitor.action<Published>('publishedPage', { slug: made.slug })).inside.map((p) => p.title)).toEqual(['Birds'])
  })

  async function guideWithOwls() {
    const { root, shown } = await publishedGuide('Field Guide', (await places()).company!)
    const [owls] = await Promise.all([colleague.action<Made>('createPage', { parent: root, title: 'Owls' }), newPage('Birds', root)])
    await settle()
    return { root, owls: owls.id, shown }
  }

  it('[S149] credits who added a page made in a page published with the pages inside it', async () => {
    const { owls, shown } = await guideWithOwls()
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
  })

  describe('a page taken off the web', () => {
    let guide: Awaited<ReturnType<typeof guideWithOwls>>
    beforeAll(async () => {
      guide = await guideWithOwls()
    })

    it('[S149] keeps a page taken off the web off', async () => {
      await colleague.action('unpublishPage', { page: guide.owls })
      await settle()
      expect(await guide.shown()).toEqual(['Birds'])
    })
  })

  it('puts a page moved into a page published with the pages inside it on the web', async () => {
    const [root, loose] = await Promise.all([newPage('Bird Guide').then((m) => m.id), ownPage('Trees', 'Oak and ash.')])
    const made = await employee.action<Publication>('publishPage', { page: root, children: true, indexed: false })
    await Promise.all([newPage('Nests', root), employee.action('movePage', { id: loose, parent: root })])
    await settle()
    expect((await visitor.action<Published>('publishedPage', { slug: made.slug })).inside.map((p) => p.title).sort()).toEqual(['Nests', 'Trees'])
  })

  describe('a page moved out and back', () => {
    const guide = { root: '', nest: '', slug: '' }
    beforeAll(async () => {
      guide.root = (await newPage('Bird Guide')).id
      guide.nest = (await newPage('Nests', guide.root)).id
      guide.slug = (await employee.action<Publication>('publishPage', { page: guide.root, children: true, indexed: false })).slug
    })

    it('keeps a page moved out of a page published with the pages inside it and back off the web', async () => {
      await employee.action('movePage', { id: guide.nest, parent: (await places()).own })
      await settle()
      await employee.action('movePage', { id: guide.nest, parent: guide.root })
      await settle()
      expect((await visitor.action<Published>('publishedPage', { slug: guide.slug })).inside).toEqual([])
    })
  })

  it('puts no new page on the web inside a page published alone', async () => {
    const alone = (await newPage('Single Sheet')).id
    const single = await employee.action<Publication>('publishPage', { page: alone, indexed: false })
    await employee.action('createPage', { parent: alone, title: 'Not on the web' })
    await settle()
    expect((await visitor.action<Published>('publishedPage', { slug: single.slug })).inside).toEqual([])
  })

  it('puts no new page on the web while members may not publish', async () => {
    const root = (await admin.action<Made>('createPage', { parent: (await admin.action<Entered>('enter', {})).own, title: 'Plant Guide' })).id
    const made = await admin.action<Publication>('publishPage', { page: root, children: true, indexed: false })
    await Promise.all([admin.action('setPublishSettings', { membersPublish: false }), admin.action('createPage', { parent: root, title: 'Mushrooms' })])
    try {
      await settle()
    } finally {
      await admin.action('setPublishSettings', { membersPublish: true })
    }
    expect((await visitor.action<Published>('publishedPage', { slug: made.slug })).inside).toEqual([])
  })
})

describe('writing with AI', () => {
  it('[S142] answers from the page the person may read and changes nothing', async () => {
    const [page] = await Promise.all([ownPage('Launch Notes', 'We launch on Monday.'), employee.ai.script([{ match: 'Summarize', text: 'Launch is Monday.' }])])
    const before = (await employee.collection('pages').get(page))!.version
    expect(await employee.action('writeWithAi', { page, mode: 'summarize' })).toEqual({ text: 'Launch is Monday.' })
    const [after] = await Promise.all([employee.collection('pages').get(page), expect(colleague.action('writeWithAi', { page, mode: 'continue' })).rejects.toMatchObject({ status: 404 })])
    expect(after!.version).toBe(before)
  })

  it('[S142] proofreads and edits a selection, and refuses a mode or an edit it cannot do', async () => {
    const [page] = await Promise.all([
      ownPage('Launch Plan', 'We launch on Monday.'),
      employee.ai.script([{ match: 'spelling, grammar and punctuation', text: 'We launch on Monday.' }, { match: 'as the instruction below asks', text: 'We launch on Monday!' }], { reset: true }),
    ])
    const [, proofread, edited] = await Promise.all([
      expect(employee.action('writeWithAi', { page, mode: 'translate' })).rejects.toMatchObject({ status: 422 }),
      employee.action('writeWithAi', { page, mode: 'proofread', selection: 'We lanch on monday' }),
      employee.action('writeWithAi', { page, mode: 'edit', selection: 'We launch on Monday.', instruction: 'Make it sound excited' }),
      expect(employee.action('writeWithAi', { page, mode: 'edit', selection: 'We launch on Monday.' })).rejects.toMatchObject({ status: 422 }),
    ])
    expect(proofread).toEqual({ text: 'We launch on Monday.' })
    expect(edited).toEqual({ text: 'We launch on Monday!' })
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
