import { describe, expect, it } from 'vitest'
import { createTestClient } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { spendAiCall } from '../server/ai'
import type { Ctx } from '../server/engine'
import { as, client, people, settle } from './helpers'

type Entered = { own: string; company: string | null }
type Publication = { slug: string; live: boolean; indexed: boolean; pages: number; root: string }
type Published = { slug: string; title: string; body: string; inside: { slug: string; title: string }[]; above: { slug: string } | null }

const admin = client
const employee = as('employee')
const colleague = as('colleague')
const member = as('member')
const visitor = createTestClient(app, { as: 'visitor' })

async function ownPage(title: string, body: string, parent?: string) {
  const entered = await employee.action<Entered>('enter', {})
  const made = await employee.action<{ id: string }>('createPage', { parent: parent ?? entered.own, title })
  await employee.action('editPage', { id: made.id, body })
  return made.id
}

async function told(page: string) {
  const { items } = await createTestClient(app, { as: 'employee' }).notifications.list({ limit: 100 })
  return items.filter((n) => n.path === `/pages/${page}`).map((n) => n.title)
}

describe('pages on the web', () => {
  it('[S140] publishes a page with the pages inside it, without people, ids or unpublished pages, the same for members, and takes it off at once', async () => {
    const secret = await ownPage('Salary Bands Draft', 'Not for the web.')
    const secretSlug = (await employee.collection('pages').get(secret))!.slug
    const root = await ownPage('Press Kit', `Written by @[${people.colleague.name}](person:${people.colleague.id}). See [[${secretSlug}]] and [[${secretSlug}|the bands]].`)
    const child = await ownPage('Logos', 'Use the dark logo on light ground.', root)
    await employee.action('sharePage', { id: root, viewers: [people.colleague.id] })
    await expect(colleague.action('publishPage', { page: root })).rejects.toMatchObject({ status: 403 })

    const made = await employee.action<Publication>('publishPage', { page: root, children: true, indexed: false })
    expect(made.pages).toBe(2)
    expect(made.slug).toMatch(/^press-kit-[0-9a-f]{10}$/)
    const page = await visitor.action<Published>('publishedPage', { slug: made.slug })
    expect(page.body).toBe('Written by. See and the bands.')
    expect(page.inside.map((p) => p.title)).toEqual(['Logos'])
    expect(await member.action<Published>('publishedPage', { slug: made.slug })).toEqual(page)
    const kit = async () => (await visitor.collection('published').list()).filter((r) => r.title === 'Press Kit' || r.title === 'Logos')
    expect(await kit()).toEqual([])

    await employee.action('publishPage', { page: root, children: true, indexed: true })
    const listed = await kit()
    expect(listed.map((r) => r.title).sort()).toEqual(['Logos', 'Press Kit'])
    expect(JSON.stringify(listed)).not.toContain(root)
    expect(await visitor.collection('publications').list().catch(() => [])).toEqual([])
    expect(await member.collection('publications').list()).toEqual([])

    await employee.action('editPage', { id: child, body: 'Use the light logo on dark ground.' })
    await settle()
    expect((await visitor.action<Published>('publishedPage', { slug: page.inside[0]!.slug })).body).toBe('Use the light logo on dark ground.')

    await employee.action('unpublishPage', { page: child })
    await expect(visitor.action('publishedPage', { slug: made.slug })).rejects.toMatchObject({ status: 404 })
    expect(await kit()).toEqual([])
    await settle()
    expect(await employee.collection('publications').list({ where: { root } })).toEqual([])
    await employee.action('archivePage', { id: root })
  })

  it('[S141] takes a page off the web when it moves, when who may read it changes or when it is deleted, and tells who published it', async () => {
    const entered = await employee.action<Entered>('enter', {})
    const root = await ownPage('Event Recap', 'It went well.')
    const child = await ownPage('Photos', 'Many photos.', root)
    const made = await employee.action<Publication>('publishPage', { page: root, children: true })
    await expect(employee.action('publishPage', { page: child })).rejects.toMatchObject({ status: 409 })
    expect((await employee.action<{ publication: Publication | null }>('publication', { page: child })).publication).toMatchObject({ root, pages: 2 })
    const childSlug = (await visitor.action<Published>('publishedPage', { slug: made.slug })).inside[0]!.slug
    await employee.action('movePage', { id: child, parent: entered.own })
    await settle()
    await expect(visitor.action('publishedPage', { slug: childSlug })).rejects.toMatchObject({ status: 404 })
    await expect(visitor.action('publishedPage', { slug: made.slug })).resolves.toMatchObject({ inside: [] })
    expect((await told(child)).length).toBe(1)

    await employee.action('sharePage', { id: root, viewers: [people.member.id] })
    await settle()
    await expect(visitor.action('publishedPage', { slug: made.slug })).rejects.toMatchObject({ status: 404 })

    const again = await employee.action<Publication>('publishPage', { page: root })
    await employee.action('archivePage', { id: root })
    await settle()
    await expect(visitor.action('publishedPage', { slug: again.slug })).rejects.toMatchObject({ status: 404 })
  })

  it('[S144] shows of a database only what its first view shows, and writes it again when its rows change', async () => {
    const entered = await employee.action<Entered>('enter', {})
    const db = await employee.action<{ id: string; view: string }>('createDatabase', { parent: entered.own, title: 'Price List' })
    const price = await employee.action<{ id: string }>('addProperty', { database: db.id, name: 'Price', type: 'text' })
    const cost = await employee.action<{ id: string }>('addProperty', { database: db.id, name: 'Our cost', type: 'text' })
    await employee.action('addRow', { database: db.id, title: 'Tea', values: { [price.id]: '4 EUR', [cost.id]: '1 EUR' } })
    const made = await employee.action<Publication>('publishPage', { page: db.id })
    expect((await visitor.action<Published>('publishedPage', { slug: made.slug })).body).toContain('| Tea | 4 EUR | 1 EUR |')
    await employee.action('updateView', { view: db.view, shown: [price.id] })
    await employee.action('addRow', { database: db.id, title: 'Coffee', values: { [price.id]: '5 EUR' } })
    await settle()
    await client.triggers.fire('republish', `republish:${db.id}`)
    await settle()
    const body = (await visitor.action<Published>('publishedPage', { slug: made.slug })).body
    expect(body).toContain('| Tea | 4 EUR |\n| Coffee | 5 EUR |')
    expect(body).not.toContain('Our cost')
    expect(body).not.toContain('1 EUR')
  })

  it('[S145] lets admins keep publishing to themselves and take any page off the web', async () => {
    const page = await ownPage('Team Handbook', 'Be kind.')
    await expect(employee.action('setPublishSettings', { membersPublish: false })).rejects.toMatchObject({ status: 403 })
    await admin.action('setPublishSettings', { membersPublish: false })
    expect(await employee.action('publishSettings', {})).toEqual({ membersPublish: false, admin: false })
    try {
      await expect(employee.action('publishPage', { page })).rejects.toMatchObject({ status: 403 })
    } finally {
      await admin.action('setPublishSettings', { membersPublish: true })
    }
    const made = await employee.action<Publication>('publishPage', { page })
    await expect(employee.action('publishedPages', {})).rejects.toMatchObject({ status: 403 })
    const all = await admin.action<{ pages: { page: string; publisher: string }[] }>('publishedPages', {})
    expect(all.pages.find((p) => p.page === page)?.publisher).toBe(people.employee.id)
    await expect(colleague.action('unpublishPage', { page })).rejects.toMatchObject({ status: 404 })
    await admin.action('unpublishPage', { page })
    await expect(visitor.action('publishedPage', { slug: made.slug })).rejects.toMatchObject({ status: 404 })
  })
})

const PIXEL = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))
const fileIn = (body: string) => /\(file:([0-9A-Za-z-]+)\)/.exec(body)?.[1] ?? null

describe('pictures and pages that come later', () => {
  it('[S148] shows visitors copies of the pictures a published page shows, follows the pictures of the page and lets the copies go with the page', async () => {
    const page = await ownPage('Booth Layout', 'Plan below.')
    const file = await employee.files.upload(new Blob([PIXEL], { type: 'image/png' }), { collection: 'assets', field: 'file', name: 'booth.png' })
    await employee.action('attachAsset', { page, file })
    await employee.action('editPage', { id: page, body: `Plan below.\n\n![booth](file:${file.id})` })
    const made = await employee.action<Publication>('publishPage', { page, indexed: true })
    const shown = await visitor.action<Published>('publishedPage', { slug: made.slug })
    const copy = fileIn(shown.body)
    expect(copy).toBeTruthy()
    expect(copy).not.toBe(file.id)
    expect((await member.files.download(copy!)).size).toBe(PIXEL.length)
    await expect(member.files.download(file.id)).rejects.toBeTruthy()

    await employee.action('editPage', { id: page, body: `Plan below, again.\n\n![booth](file:${file.id})` })
    await settle()
    expect(fileIn((await visitor.action<Published>('publishedPage', { slug: made.slug })).body)).toBe(copy)

    await employee.action('editPage', { id: page, body: 'No plan any more.' })
    await settle()
    expect(fileIn((await visitor.action<Published>('publishedPage', { slug: made.slug })).body)).toBeNull()
    await employee.action('unpublishPage', { page })
    await settle()
    await expect(member.files.download(copy!)).rejects.toBeTruthy()
  })

  async function publishedGuide(title: string) {
    const root = await ownPage(title, 'Start here.')
    await employee.action('sharePage', { id: root, editors: [people.colleague.id] })
    const made = await employee.action<Publication>('publishPage', { page: root, children: true, indexed: false })
    const shown = async () => (await visitor.action<Published>('publishedPage', { slug: made.slug })).inside.map((p) => p.title).sort()
    await settle()
    return { root, shown }
  }

  it('[S149] puts pages made in a page published with the pages inside it on the web once they have a title, credits who added them, and keeps pages taken off the web off', async () => {
    const { root, shown } = await publishedGuide('Field Guide')
    const blank = await employee.action<{ id: string }>('createPage', { parent: root, title: 'Untitled' })
    await settle()
    expect(await shown()).toEqual([])
    await employee.action('renamePage', { id: blank.id, title: 'Birds' })
    await settle()
    expect(await shown()).toEqual(['Birds'])

    const owls = await colleague.action<{ id: string }>('createPage', { parent: root, title: 'Owls' })
    await settle()
    expect(await shown()).toEqual(['Birds', 'Owls'])
    expect((await colleague.collection('publications').list({ where: { page: owls.id } }))[0]?.publisher).toBe(people.colleague.id)
    const colleagueTold = (await createTestClient(app, { as: 'colleague' }).notifications.list({ limit: 100 })).items.filter((n) => n.path === `/pages/${owls.id}`)
    expect(colleagueTold.length).toBe(1)
    expect((await told(owls.id)).length).toBe(1)
    await colleague.action('unpublishPage', { page: owls.id })
    await settle()
    expect(await shown()).toEqual(['Birds'])
    await employee.action('unpublishPage', { page: root })
  })

  it('puts a page moved into a page published with the pages inside it on the web, and keeps one moved out and back off', async () => {
    const entered = await employee.action<Entered>('enter', {})
    const { root, shown } = await publishedGuide('Bird Guide')
    const nest = (await employee.action<{ id: string }>('createPage', { parent: root, title: 'Nests' })).id
    await settle()
    const loose = await ownPage('Trees', 'Oak and ash.', entered.own)
    await employee.action('movePage', { id: loose, parent: root })
    await settle()
    expect(await shown()).toEqual(['Nests', 'Trees'])
    await employee.action('movePage', { id: nest, parent: entered.own })
    await settle()
    await employee.action('movePage', { id: nest, parent: root })
    await settle()
    expect(await shown()).toEqual(['Trees'])
    await employee.action('unpublishPage', { page: root })
  })

  it('puts no new page on the web inside a page published alone, nor while members may not publish', async () => {
    const { root, shown } = await publishedGuide('Plant Guide')
    const alone = await ownPage('Single Sheet', 'Only this.')
    const single = await employee.action<Publication>('publishPage', { page: alone, indexed: false })
    await employee.action('createPage', { parent: alone, title: 'Not on the web' })
    await admin.action('setPublishSettings', { membersPublish: false })
    try {
      await employee.action('createPage', { parent: root, title: 'Mushrooms' })
      await settle()
    } finally {
      await admin.action('setPublishSettings', { membersPublish: true })
    }
    expect((await visitor.action<Published>('publishedPage', { slug: single.slug })).inside).toEqual([])
    expect(await shown()).toEqual([])
    await employee.action('unpublishPage', { page: root })
    await employee.action('unpublishPage', { page: alone })
  })
})

describe('writing with AI', () => {
  it('[S142] answers from the page the person may read and changes nothing', async () => {
    const page = await ownPage('Launch Notes', 'We launch on Monday.')
    const before = (await employee.collection('pages').get(page))!.version
    await employee.ai.script([{ match: 'Summarize', text: 'Launch is Monday.' }])
    expect(await employee.action('writeWithAi', { page, mode: 'summarize' })).toEqual({ text: 'Launch is Monday.' })
    expect((await employee.collection('pages').get(page))!.version).toBe(before)
    await expect(colleague.action('writeWithAi', { page, mode: 'continue' })).rejects.toMatchObject({ status: 404 })
  })

  it('[S142] proofreads and edits a selection, and refuses a mode or an edit it cannot do', async () => {
    const page = await ownPage('Launch Plan', 'We launch on Monday.')
    await employee.ai.script([{ match: 'spelling, grammar and punctuation', text: 'We launch on Monday.' }, { match: 'as the instruction below asks', text: 'We launch on Monday!' }], { reset: true })
    await expect(employee.action('writeWithAi', { page, mode: 'translate' })).rejects.toMatchObject({ status: 422 })
    expect(await employee.action('writeWithAi', { page, mode: 'proofread', selection: 'We lanch on monday' })).toEqual({ text: 'We launch on Monday.' })
    expect(await employee.action('writeWithAi', { page, mode: 'edit', selection: 'We launch on Monday.', instruction: 'Make it sound excited' })).toEqual({ text: 'We launch on Monday!' })
    await expect(employee.action('writeWithAi', { page, mode: 'edit', selection: 'We launch on Monday.' })).rejects.toMatchObject({ status: 422 })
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
