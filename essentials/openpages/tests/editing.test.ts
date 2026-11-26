import { describe, expect, it } from 'vitest'
import type { FileRef } from '@openbase/app-sdk'
import { as, people, revisionsOf } from './helpers'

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

  it('[S75] gets a page ready for the editor and leaves its text as it is', async () => {
    const { company } = await employee.action<Entered>('enter', {})
    const fresh = await employee.action<Made>('createPage', { parent: company, title: 'Gate Rota' })
    expect((await employee.collection('pages').get(fresh.id))?.content ?? null).toBeNull()
    const before = (await revisionsOf(fresh.id)).length

    const opened = await employee.action<Opened>('openPage', { id: fresh.id })
    const page = await employee.collection('pages').get(fresh.id)
    expect(page).toMatchObject({ body: '', extractedFrom: opened.content?.id, content: { id: opened.content?.id, contentType: 'application/json' } })
    const started = JSON.parse(await (await employee.files.download(opened.content!.id)).text())
    expect(started).toMatchObject({ v: 1, provenance: {}, blocks: [{ type: 'paragraph', props: {}, content: [], children: [] }] })
    expect(started.blocks).toHaveLength(1)
    expect(await revisionsOf(fresh.id)).toHaveLength(before)

    const again = await employee.action<Opened>('openPage', { id: fresh.id })
    expect(again.content?.id).toBe(opened.content?.id)
    expect(await employee.files.versions({ collection: 'pages', id: fresh.id, field: 'content' })).toHaveLength(1)
  })

  it('[S76] does not get a page ready for someone who may only view it, nor a deleted one', async () => {
    const ids = await sharedNote()
    await expect(colleague.action('openPage', { id: ids.note })).rejects.toMatchObject({ status: 403 })
    await expect(as('member').action('openPage', { id: ids.note })).rejects.toMatchObject({ status: 404 })
    expect((await employee.collection('pages').get(ids.note))?.content ?? null).toBeNull()

    const gone = await employee.action<Made>('createPage', { parent: ids.own, title: 'Old Shift Notes' })
    await employee.action('archivePage', { id: gone.id })
    await expect(employee.action('openPage', { id: gone.id })).rejects.toMatchObject({ status: 409 })
    await expect(employee.action('openPage', { id: ids.company })).rejects.toMatchObject({ status: 403 })
    expect((await employee.collection('pages').get(ids.company))?.content ?? null).toBeNull()
  })

  it('[S77] keeps a picture placed on a page with the page, for everyone who reads it', async () => {
    const ids = await sharedNote()
    const file = await employee.files.upload(picture(), { collection: 'assets', field: 'file', name: 'gate.png' })
    await employee.action('attachAsset', { page: ids.note, file })
    expect((await employee.action<Viewed>('pageView', { id: ids.note })).assets.map((a) => a.id)).toEqual([file.id])
    expect((await colleague.action<Viewed>('pageView', { id: ids.note })).assets.map((a) => a.id)).toEqual([file.id])
    expect(new Uint8Array(await (await colleague.files.download(file.id)).arrayBuffer())).toEqual(PIXEL)
    await expect(as('member').files.download(file.id)).rejects.toMatchObject({ status: 404 })
  })

  it('[S78] takes no picture for a page from someone who may only view it', async () => {
    const ids = await sharedNote()
    const file = await colleague.files.upload(picture(), { collection: 'assets', field: 'file', name: 'mine.png' })
    await expect(colleague.action('attachAsset', { page: ids.note, file })).rejects.toMatchObject({ status: 403 })
    await expect(as('member').action('attachAsset', { page: ids.note, file })).rejects.toMatchObject({ status: 404 })
    expect((await employee.action<Viewed>('pageView', { id: ids.note })).assets).toHaveLength(0)
    await expect(colleague.collection('assets').insert({ page: ids.note, file })).rejects.toMatchObject({ status: 403 })
    const forSpace = await employee.files.upload(picture(), { collection: 'assets', field: 'file', name: 'space.png' })
    await expect(employee.action('attachAsset', { page: ids.company, file: forSpace })).rejects.toMatchObject({ status: 403 })
  })

  it('[S156] loads a preview of a web address on a page and keeps its icon and picture with the page', async () => {
    const ids = await sharedNote()
    const before = (await employee.action<Viewed>('pageView', { id: ids.note })).assets.length
    const card = await employee.action<Card>('previewLink', { page: ids.note, url: 'https://shop.example/item#top' })
    expect(card).toEqual({ url: 'https://shop.example/item', title: 'Test page', description: 'The test preview of https://shop.example/item.', site: 'shop.example', icon: expect.stringMatching(/^file:/), image: expect.stringMatching(/^file:/) })
    const assets = (await colleague.action<Viewed>('pageView', { id: ids.note })).assets.map((a) => `file:${a.id}`)
    expect(assets).toHaveLength(before + 2)
    expect(assets).toEqual(expect.arrayContaining([card.icon, card.image]))
  })

  it('[S157] loads no preview for someone who may only view the page, nor for an address in a private network', async () => {
    const ids = await sharedNote()
    await expect(colleague.action('previewLink', { page: ids.note, url: 'https://shop.example/item' })).rejects.toMatchObject({ status: 403 })
    await expect(as('member').action('previewLink', { page: ids.note, url: 'https://shop.example/item' })).rejects.toMatchObject({ status: 404 })
    await expect(employee.action('previewLink', { page: ids.note, url: 'http://169.254.169.254/latest/meta-data/' })).rejects.toMatchObject({ status: 400 })
  })
})
