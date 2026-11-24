import { describe, expect, it } from 'vitest'
import { createTestClient } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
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
    expect(await visitor.collection('published').list()).toEqual([])

    await employee.action('publishPage', { page: root, children: true, indexed: true })
    const listed = await visitor.collection('published').list()
    expect(listed.map((r) => r.title).sort()).toEqual(['Logos', 'Press Kit'])
    expect(JSON.stringify(listed)).not.toContain(root)
    expect(await visitor.collection('publications').list().catch(() => [])).toEqual([])
    expect(await member.collection('publications').list()).toEqual([])

    await employee.action('editPage', { id: child, body: 'Use the light logo on dark ground.' })
    await settle()
    expect((await visitor.action<Published>('publishedPage', { slug: page.inside[0]!.slug })).body).toBe('Use the light logo on dark ground.')

    await employee.action('unpublishPage', { page: child })
    await expect(visitor.action('publishedPage', { slug: made.slug })).rejects.toMatchObject({ status: 404 })
    expect(await visitor.collection('published').list()).toEqual([])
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

describe('writing with AI', () => {
  it('[S142] answers from the page the person may read, changes nothing, and keeps each person within the hourly limit', async () => {
    const page = await ownPage('Launch Notes', 'We launch on Monday.')
    const before = (await employee.collection('pages').get(page))!.version
    await employee.ai.script([{ match: 'Summarize', text: 'Launch is Monday.' }], { reset: true })
    expect(await employee.action('writeWithAi', { page, mode: 'summarize' })).toEqual({ text: 'Launch is Monday.' })
    expect((await employee.collection('pages').get(page))!.version).toBe(before)
    await expect(employee.action('writeWithAi', { page, mode: 'translate' })).rejects.toMatchObject({ status: 422 })
    await expect(colleague.action('writeWithAi', { page, mode: 'continue' })).rejects.toMatchObject({ status: 404 })
    const used = (await employee.collection('aiCalls').list({ where: { at: { gte: new Date(Date.now() - 3_600_000).toISOString() } } as never, limit: 100 })).length
    const left = 30 - used
    for (let i = 0; i < left; i += 10) await Promise.all(Array.from({ length: Math.min(10, left - i) }, () => employee.action('writeWithAi', { page, mode: 'continue' })))
    await expect(employee.action('writeWithAi', { page, mode: 'continue' })).rejects.toMatchObject({ status: 409 })
  })
})

describe('editing on the phone', () => {
  it('[S143] keeps headings, lists and to-dos written as text', async () => {
    const page = await ownPage('Packing List', 'Start.')
    await employee.action('editPage', { id: page, body: '## Bags\n\n- [ ] Passport\n- [x] Charger\n\n1. Shirts\n2. Shoes' })
    const read = await employee.action<{ markdown: string }>('readPage', { page })
    expect(read.markdown).toContain('## Bags')
    expect(read.markdown).toContain('- [ ] Passport')
    expect(read.markdown).toContain('- [x] Charger')
    expect(read.markdown).toContain('2. Shoes')
  })
})
