import { describe, expect, it } from 'vitest'
import type { FileRef } from '@openbase/app-sdk'
import { as, people, revisionsOf, prepared } from './helpers'

type Entered = { own: string; company: string }
type Made = { id: string; slug: string }
type Opened = { content: FileRef | null }
type Viewed = { assets: FileRef[] }
type Card = { url: string; title: string; description: string; site: string; icon: string; image: string }

const employee = as('employee')
const colleague = as('colleague')

const PIXEL = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))
const picture = () => new Blob([PIXEL], { type: 'image/png' })

describe('a page in the editor', () => {
  async function sharedNote() {
    const { own, company } = await employee.action<Entered>('enter', {})
    const note = (await employee.action<Made>('createPage', { parent: own, title: 'Shift Notes' })).id
    await employee.action('sharePage', { id: note, viewers: [people.colleague.id] })
    return { own, company, note }
  }

  const fresh = prepared(async () => {
    const { company } = await employee.action<Entered>('enter', {})
    return { id: (await employee.action<Made>('createPage', { parent: company, title: 'Gate Rota' })).id }
  })

  it('[S75] gets a page ready for the editor and leaves its text as it is', async () => {
    const [made, before] = await Promise.all([employee.collection('pages').get(fresh.id), revisionsOf(fresh.id).then((r) => r.length)])
    expect(made?.content ?? null).toBeNull()

    const opened = await employee.action<Opened>('openPage', { id: fresh.id })
    const [page, started, revisions] = await Promise.all([
      employee.collection('pages').get(fresh.id),
      employee.files.download(opened.content!.id).then(async (f) => JSON.parse(await f.text())),
      revisionsOf(fresh.id),
    ])
    expect(page).toMatchObject({ body: '', extractedFrom: opened.content?.id, content: { id: opened.content?.id, contentType: 'application/json' } })
    expect(started).toMatchObject({ v: 1, provenance: {}, blocks: [{ type: 'paragraph', props: {}, content: [], children: [] }] })
    expect(started.blocks).toHaveLength(1)
    expect(revisions).toHaveLength(before)

    const again = await employee.action<Opened>('openPage', { id: fresh.id })
    expect(again.content?.id).toBe(opened.content?.id)
    expect(await employee.files.versions({ collection: 'pages', id: fresh.id, field: 'content' })).toHaveLength(1)
  })

  it('makes a page ready for the editor when it is made, if asked', async () => {
    const { company } = await employee.action<Entered>('enter', {})
    const made = await employee.action<Made & { content?: { id: string } | null }>('createPage', { parent: company, title: 'Ready Rota', ready: true })
    const page = await employee.collection('pages').get(made.id)
    expect(page?.content?.id).toBe(made.content?.id)
    const plain = await employee.action<Made>('createPage', { parent: company, title: 'Plain Rota' })
    expect(page?.version).toBe((await employee.collection('pages').get(plain.id))?.version)
    const started = JSON.parse(await (await employee.files.download(page!.content!.id)).text())
    expect(started).toMatchObject({ v: 1, blocks: [{ type: 'paragraph', content: [] }] })
    expect((await employee.action<Opened>('openPage', { id: made.id })).content?.id).toBe(page?.content?.id)
  })

  it('marks a ready page made inside another page as waiting for its Page block', async () => {
    const { own } = await employee.action<Entered>('enter', {})
    const parent = (await employee.action<Made>('createPage', { parent: own, title: 'Ready Parent' })).id
    const made = await employee.action<Made>('createPage', { parent, title: 'Ready Child', inBody: true, ready: true })
    const page = await employee.collection('pages').get(made.id)
    expect(page).toMatchObject({ unplaced: true, content: { contentType: 'application/json' } })
  })

  const viewOnly = prepared(async () => {
    const ids = await sharedNote()
    const gone = await employee.action<Made>('createPage', { parent: ids.own, title: 'Old Shift Notes' })
    await employee.action('archivePage', { id: gone.id })
    return { ...ids, gone: gone.id }
  })

  it('[S76] does not get a page ready for someone who may only view it, nor a deleted one', async () => {
    const ids = viewOnly
    await Promise.all([
      expect(colleague.action('openPage', { id: ids.note })).rejects.toMatchObject({ status: 403 }),
      expect(as('member').action('openPage', { id: ids.note })).rejects.toMatchObject({ status: 404 }),
      expect(employee.action('openPage', { id: ids.gone })).rejects.toMatchObject({ status: 409 }),
      expect(employee.action('openPage', { id: ids.company })).rejects.toMatchObject({ status: 403 }),
    ])
    const [note, company] = await Promise.all([employee.collection('pages').get(ids.note), employee.collection('pages').get(ids.company)])
    expect(note?.content ?? null).toBeNull()
    expect(company?.content ?? null).toBeNull()
  })

  const pictured = prepared(sharedNote)

  it('[S77] keeps a picture placed on a page with the page, for everyone who reads it', async () => {
    const ids = pictured
    const file = await employee.files.upload(picture(), { collection: 'assets', field: 'file', name: 'gate.png' })
    await employee.action('attachAsset', { page: ids.note, file })
    const [mine, theirs, downloaded] = await Promise.all([
      employee.action<Viewed>('pageView', { id: ids.note }),
      colleague.action<Viewed>('pageView', { id: ids.note }),
      colleague.files.download(file.id).then(async (f) => new Uint8Array(await f.arrayBuffer())),
      expect(as('member').files.download(file.id)).rejects.toMatchObject({ status: 404 }),
    ])
    expect(mine.assets.map((a) => a.id)).toEqual([file.id])
    expect(theirs.assets.map((a) => a.id)).toEqual([file.id])
    expect(downloaded).toEqual(PIXEL)
  })

  const refused = prepared(sharedNote)

  it('[S78] takes no picture for a page from someone who may only view it', async () => {
    const ids = refused
    const [file, forSpace] = await Promise.all([
      colleague.files.upload(picture(), { collection: 'assets', field: 'file', name: 'mine.png' }),
      employee.files.upload(picture(), { collection: 'assets', field: 'file', name: 'space.png' }),
    ])
    await Promise.all([
      expect(colleague.action('attachAsset', { page: ids.note, file })).rejects.toMatchObject({ status: 403 }),
      expect(as('member').action('attachAsset', { page: ids.note, file })).rejects.toMatchObject({ status: 404 }),
      expect(colleague.collection('assets').insert({ page: ids.note, file })).rejects.toMatchObject({ status: 403 }),
      expect(employee.action('attachAsset', { page: ids.company, file: forSpace })).rejects.toMatchObject({ status: 403 }),
    ])
    expect((await employee.action<Viewed>('pageView', { id: ids.note })).assets).toHaveLength(0)
  })

  const previewed = prepared(sharedNote)

  it('[S156] loads a preview of a web address on a page and keeps its icon and picture with the page', async () => {
    const ids = previewed
    const before = (await employee.action<Viewed>('pageView', { id: ids.note })).assets.length
    const card = await employee.action<Card>('previewLink', { page: ids.note, url: 'https://shop.example/item#top' })
    expect(card).toEqual({ url: 'https://shop.example/item', title: 'Test page', description: 'The test preview of https://shop.example/item.', site: 'shop.example', icon: expect.stringMatching(/^file:/), image: expect.stringMatching(/^file:/) })
    const assets = (await colleague.action<Viewed>('pageView', { id: ids.note })).assets.map((a) => `file:${a.id}`)
    expect(assets).toHaveLength(before + 2)
    expect(assets).toEqual(expect.arrayContaining([card.icon, card.image]))
  })

  const unpreviewed = prepared(sharedNote)

  it('[S157] loads no preview for someone who may only view the page, nor for an address in a private network', async () => {
    const ids = unpreviewed
    await Promise.all([
      expect(colleague.action('previewLink', { page: ids.note, url: 'https://shop.example/item' })).rejects.toMatchObject({ status: 403 }),
      expect(as('member').action('previewLink', { page: ids.note, url: 'https://shop.example/item' })).rejects.toMatchObject({ status: 404 }),
      expect(employee.action('previewLink', { page: ids.note, url: 'http://169.254.169.254/latest/meta-data/' })).rejects.toMatchObject({ status: 400 }),
    ])
  })
})
