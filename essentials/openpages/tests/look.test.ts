import { describe, expect, it } from 'vitest'
import type { FileRef } from '@openbase/app-sdk'
import { duplicatePage } from '../server/look'
import type { Ctx, PageState } from '../server/engine'
import { as, people } from './helpers'

type Entered = { own: string; company: string }
type Made = { id: string; title: string }
type Look = { icon: string | null; iconImage: FileRef | null; cover: FileRef | null; coverY: number | null }
type Viewed = { page: { title: string; fullWidth: boolean; smallText: boolean; locked: boolean; body: string; parent: string | null }; look: Look; favorite: boolean; assets: FileRef[] }
type Listed = { pages: { id: string; title: string; icon: string | null }[] }

const employee = as('employee')
const colleague = as('colleague')
const member = as('member')

const PIXEL = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))
const picture = () => new Blob([PIXEL], { type: 'image/png' })

async function placed(by: ReturnType<typeof as>, page: string, name: string): Promise<string> {
  const file = await by.files.upload(picture(), { collection: 'assets', field: 'file', name })
  return (await by.action<{ id: string }>('attachAsset', { page, file })).id
}

describe('how a page looks and is kept', () => {
  const handbook = async () => {
    const places = await employee.action<Entered>('enter', {})
    return { ...places, page: (await employee.action<Made>('createPage', { parent: places.company, title: 'Shift Handbook' })).id }
  }

  it('[S87] sets an icon, a picture as icon and a cover placed on the page, and takes them away again', async () => {
    const ids = await handbook()

    await employee.action('setPageLook', { id: ids.page, icon: '📘' })
    expect((await colleague.action<Viewed>('pageView', { id: ids.page })).look).toMatchObject({ icon: '📘', iconImage: null, cover: null })

    const cover = await placed(employee, ids.page, 'cover.png')
    const badge = await placed(employee, ids.page, 'badge.png')
    await employee.action('setPageLook', { id: ids.page, cover, iconImage: badge })
    const looked = await colleague.action<Viewed>('pageView', { id: ids.page })
    expect(looked.look.icon).toBeNull()
    expect(looked.look.cover?.id).toBe(looked.assets.find((a) => a.name === 'cover.png')?.id)
    expect(looked.look.iconImage?.id).toBe(looked.assets.find((a) => a.name === 'badge.png')?.id)

    await employee.action('setPageLook', { id: ids.page, removeCover: true, icon: '' })
    expect((await employee.action<Viewed>('pageView', { id: ids.page })).look).toEqual({ icon: null, iconImage: null, cover: null, coverY: null })
  })

  it('[S88] takes no look from someone who may not change the page, nor a picture of another page', async () => {
    const ids = await handbook()
    const other = (await employee.action<Made>('createPage', { parent: ids.company, title: 'Gate Codes' })).id
    const viewed = await employee.action<Made>('createPage', { parent: ids.own, title: 'Reading List' })
    await employee.action('sharePage', { id: viewed.id, viewers: [people.colleague.id] })
    await expect(colleague.action('setPageLook', { id: viewed.id, icon: '🔥' })).rejects.toMatchObject({ status: 403 })
    await expect(colleague.action('setPageOptions', { id: viewed.id, locked: true })).rejects.toMatchObject({ status: 403 })
    await expect(member.action('setPageLook', { id: viewed.id, icon: '🔥' })).rejects.toMatchObject({ status: 404 })
    const elsewhere = await placed(employee, other, 'elsewhere.png')
    await expect(employee.action('setPageLook', { id: ids.page, cover: elsewhere })).rejects.toMatchObject({ status: 409 })
    await expect(employee.action('setPageLook', { id: ids.page, icon: 'abcdefghij' })).rejects.toMatchObject({ status: 409 })
  })

  it('[S89] keeps a locked page from being changed until it is unlocked, and keeps its width and text size', async () => {
    const ids = await handbook()
    await employee.action('setPageOptions', { id: ids.page, fullWidth: true, smallText: true, locked: true })
    expect((await colleague.action<Viewed>('pageView', { id: ids.page })).page).toMatchObject({ fullWidth: true, smallText: true, locked: true })
    await expect(employee.action('editPage', { id: ids.page, body: 'Changed' })).rejects.toMatchObject({ status: 409 })
    await expect(colleague.action('renamePage', { id: ids.page, title: 'Other' })).rejects.toMatchObject({ status: 409 })
    await expect(employee.action('setPageLook', { id: ids.page, icon: '🔥' })).rejects.toMatchObject({ status: 409 })
    const file = await employee.files.upload(picture(), { collection: 'assets', field: 'file', name: 'late.png' })
    await expect(employee.action('attachAsset', { page: ids.page, file })).rejects.toMatchObject({ status: 409 })

    await expect(employee.action('revertPage', { page: ids.page, number: 1 })).rejects.toMatchObject({ status: 409 })
    await employee.action('setPageOptions', { id: ids.page, smallText: false })
    await employee.action('setPageOptions', { id: ids.page, smallText: true })
    await colleague.action('setPageOptions', { id: ids.page, locked: false })
    await employee.action('editPage', { id: ids.page, body: 'Arrive ten minutes early.' })
    expect((await employee.action<Viewed>('pageView', { id: ids.page })).page).toMatchObject({ locked: false, fullWidth: true, body: 'Arrive ten minutes early.' })
    expect((await employee.action<{ font: string }>('setPageOptions', { id: ids.page, font: 'serif' })).font).toBe('serif')
    expect((await colleague.action<Viewed & { page: { font: string } }>('pageView', { id: ids.page })).page.font).toBe('serif')
    await expect(employee.action('setPageOptions', { id: ids.page, font: 'comic' })).rejects.toThrow()
    await expect(member.action('setPageOptions', { id: ids.own, locked: true })).rejects.toMatchObject({ status: 404 })
  })

  it('[S162] keeps per page how backlinks and page discussions show, as Customize page does, for whoever may change it', async () => {
    type Shown = { page: { showBacklinks: string; showDiscussions: string } }
    const ids = await employee.action<Entered>('enter', {})
    const page = await employee.action<Made>('createPage', { parent: ids.company, title: 'Visitor Parking' })
    expect((await colleague.action<Shown>('pageView', { id: page.id })).page).toMatchObject({ showBacklinks: 'popover', showDiscussions: 'expanded' })

    expect(await employee.action('setPageOptions', { id: page.id, showBacklinks: 'expanded', showDiscussions: 'off' })).toMatchObject({ showBacklinks: 'expanded', showDiscussions: 'off' })
    await employee.action('setPageOptions', { id: page.id, smallText: true })
    expect((await colleague.action<Shown>('pageView', { id: page.id })).page).toMatchObject({ showBacklinks: 'expanded', showDiscussions: 'off' })
    await employee.action('setPageOptions', { id: page.id, showDiscussions: 'popover' })
    expect((await colleague.action<Shown>('pageView', { id: page.id })).page).toMatchObject({ showBacklinks: 'expanded', showDiscussions: 'popover' })

    await expect(employee.action('setPageOptions', { id: page.id, showBacklinks: 'sometimes' })).rejects.toThrow()

    type Appearance = { page: { floatingToc: boolean; inlineComments: boolean } }
    expect((await colleague.action<Appearance>('pageView', { id: page.id })).page).toMatchObject({ floatingToc: false, inlineComments: true })
    expect(await employee.action('setPageOptions', { id: page.id, floatingToc: true, inlineComments: false })).toMatchObject({ floatingToc: true, inlineComments: false })
    await employee.action('setPageOptions', { id: page.id, fullWidth: true })
    expect((await colleague.action<Appearance>('pageView', { id: page.id })).page).toMatchObject({ floatingToc: true, inlineComments: false })
    await employee.action('setPageOptions', { id: page.id, inlineComments: true })
    expect((await colleague.action<Appearance>('pageView', { id: page.id })).page).toMatchObject({ floatingToc: true, inlineComments: true })

    const viewed = await employee.action<Made>('createPage', { parent: ids.own, title: 'Parking Permits' })
    await employee.action('sharePage', { id: viewed.id, viewers: [people.colleague.id] })
    await expect(colleague.action('setPageOptions', { id: viewed.id, showBacklinks: 'off' })).rejects.toMatchObject({ status: 403 })
  })

  it('[S90] copies a page next to it with what it says, its pictures and its look', async () => {
    const ids = await handbook()
    await employee.action('setPageOptions', { id: ids.page, fullWidth: true })
    const cover = await placed(employee, ids.page, 'front.png')
    await employee.action('setPageLook', { id: ids.page, icon: '📘', cover })
    const front = (await employee.action<Viewed>('pageView', { id: ids.page })).look.cover!
    await employee.action('editPage', { id: ids.page, body: `Arrive ten minutes early.\n\n![Front](file:${front.id})` })

    const alone = await employee.action<Made>('duplicatePage', { id: ids.page, title: 'Shift Handbook (copy)' })
    const copy = await employee.action<Viewed>('pageView', { id: alone.id })
    expect(copy.page).toMatchObject({ title: 'Shift Handbook (copy)', fullWidth: true, locked: false, parent: ids.company })
    expect(copy.look.cover?.id).not.toBe(front.id)
    expect(copy.page.body).toBe(`Arrive ten minutes early.\n\n![Front](file:${copy.look.cover?.id})`)
    expect(copy.look.icon).toBe('📘')
    expect(copy.look.cover?.name).toBe('front.png')
    expect(copy.assets.map((a) => a.name).sort()).toEqual((await employee.action<Viewed>('pageView', { id: ids.page })).assets.map((a) => a.name).sort())
  })

  it('[S90] copies the pages inside a page with what they say only when asked, and leaves the originals where they are', async () => {
    const { company } = await employee.action<Entered>('enter', {})
    const page = (await employee.action<Made>('createPage', { parent: company, title: 'Gate Rota' })).id
    const inside = await employee.action<Made>('createPage', { parent: page, title: 'Night Shift' })
    await employee.action('editPage', { id: inside.id, body: 'Lock the gate.' })
    const alone = await employee.action<Made>('duplicatePage', { id: page, title: 'Gate Rota (copy)' })
    expect(await employee.collection('pages').list({ where: { parent: alone.id, status: 'active' } })).toHaveLength(0)
    const deep = await employee.action<Made>('duplicatePage', { id: page, title: 'Gate Rota 2', children: true })
    const [child] = await employee.collection('pages').list({ where: { parent: deep.id, status: 'active' } })
    expect(child).toMatchObject({ title: 'Night Shift', body: 'Lock the gate.' })
    expect((await employee.collection('pages').get(inside.id))?.parent).toBe(page)
  })

  it('[S91] copies nothing for someone who may not add pages to the place, and no space', async () => {
    const ids = await employee.action<Entered>('enter', {})
    const own = await employee.action<Made>('createPage', { parent: ids.own, title: 'Private Plan' })
    await employee.action('sharePage', { id: own.id, viewers: [people.colleague.id] })
    await expect(colleague.action('duplicatePage', { id: own.id, title: 'Mine now' })).rejects.toMatchObject({ status: 404 })
    await expect(member.action('duplicatePage', { id: own.id, title: 'Mine now' })).rejects.toMatchObject({ status: 404 })
    await expect(employee.action('duplicatePage', { id: ids.own, title: 'Private 2' })).rejects.toMatchObject({ status: 409 })
  })
})

describe('favourites and recent pages', () => {
  it('[S92] keeps favourites and recent pages for each person alone, newest first', async () => {
    const ids = { ...(await employee.action<Entered>('enter', {})), a: '', b: '' }
    ids.a = (await employee.action<Made>('createPage', { parent: ids.company, title: 'Menu Plan' })).id
    ids.b = (await employee.action<Made>('createPage', { parent: ids.company, title: 'Supplier List' })).id
    await employee.action('favorite', { page: ids.b, on: true })
    await employee.action('favorite', { page: ids.b, on: true })
    await employee.action('favorite', { page: ids.a, on: true })
    const mine = async () => (await employee.action<Listed>('favorites', {})).pages.map((p) => p.id).filter((id) => id === ids.a || id === ids.b)
    expect(await mine()).toEqual([ids.b, ids.a])
    expect((await employee.action<Viewed>('pageView', { id: ids.a })).favorite).toBe(true)
    expect((await colleague.action<Viewed>('pageView', { id: ids.a })).favorite).toBe(false)
    expect((await colleague.action<Listed>('favorites', {})).pages.map((p) => p.id)).not.toContain(ids.a)
    await employee.action('favorite', { page: ids.b, on: false })
    expect(await mine()).toEqual([ids.a])

    await employee.action('visit', { page: ids.a })
    await employee.action('visit', { page: ids.b })
    await employee.action('visit', { page: ids.a })
    expect((await employee.action<Listed>('recent', {})).pages.map((p) => p.id).slice(0, 2)).toEqual([ids.a, ids.b])
    expect((await colleague.action<Listed>('recent', {})).pages.map((p) => p.id)).not.toContain(ids.b)
    await expect(colleague.collection('favorites').list({ where: { page: ids.a } })).resolves.toEqual([])
  })

  it('[S93] lists no page the person may no longer read or that was deleted, and keeps none of a page they cannot read', async () => {
    const { own, company } = await employee.action<Entered>('enter', {})
    const ids = { secret: (await employee.action<Made>('createPage', { parent: own, title: 'Salary Notes' })).id, a: (await employee.action<Made>('createPage', { parent: company, title: 'Menu Plan' })).id }
    await employee.action('sharePage', { id: ids.secret, viewers: [people.colleague.id] })
    await colleague.action('visit', { page: ids.secret })
    await colleague.action('favorite', { page: ids.secret, on: true })
    expect((await colleague.action<Listed>('recent', {})).pages.map((p) => p.id)).toContain(ids.secret)
    await employee.action('sharePage', { id: ids.secret, viewers: [] })
    expect((await colleague.action<Listed>('recent', {})).pages.map((p) => p.id)).not.toContain(ids.secret)
    expect((await colleague.action<Listed>('favorites', {})).pages.map((p) => p.id)).not.toContain(ids.secret)
    await expect(member.action('visit', { page: ids.secret })).rejects.toMatchObject({ status: 404 })
    await expect(member.action('favorite', { page: ids.secret, on: true })).rejects.toMatchObject({ status: 404 })

    await employee.action('visit', { page: ids.a })
    await employee.action('favorite', { page: ids.a, on: true })
    await employee.action('archivePage', { id: ids.a })
    expect((await employee.action<Listed>('recent', {})).pages.map((p) => p.id)).not.toContain(ids.a)
    expect((await employee.action<Listed>('favorites', {})).pages.map((p) => p.id)).not.toContain(ids.a)
  })
})

describe('the order of pages in a place', () => {
  it('[S94] puts a page before another one in the same place or a new one, and refuses a page that is not there', async () => {
    const company = (await employee.action<Entered>('enter', {})).company
    const parent = (await employee.action<Made>('createPage', { parent: company, title: 'Kitchen' })).id
    const titles = ['Prep', 'Service', 'Cleaning']
    const made: string[] = []
    for (const title of titles) made.push((await employee.action<Made>('createPage', { parent, title })).id)
    const order = async (place: string) => (await employee.action<{ children: { title: string }[] }>('pageView', { id: place })).children.map((c) => c.title)
    expect(await order(parent)).toEqual(titles)

    await employee.action('movePage', { id: made[2], parent, before: made[0] })
    expect(await order(parent)).toEqual(['Cleaning', 'Prep', 'Service'])
    await employee.action('movePage', { id: made[0], parent, before: made[1] })
    expect(await order(parent)).toEqual(['Cleaning', 'Prep', 'Service'])
    await employee.action('movePage', { id: made[1], parent, before: made[0] })
    expect(await order(parent)).toEqual(['Cleaning', 'Service', 'Prep'])

    const other = (await employee.action<Made>('createPage', { parent: company, title: 'Bar' })).id
    const drinks = (await employee.action<Made>('createPage', { parent: other, title: 'Drinks' })).id
    await employee.action('movePage', { id: made[2], parent: other, before: drinks })
    expect(await order(other)).toEqual(['Cleaning', 'Drinks'])
    await expect(employee.action('movePage', { id: made[1], parent: other, before: made[0] })).rejects.toMatchObject({ status: 409 })
  })
})

describe('pages change only through the actions', () => {
  it('[S95] refuses writing a page record directly, its title, lock, look, place, order or sharing', async () => {
    const company = (await employee.action<Entered>('enter', {})).company
    const page = await employee.action<Made>('createPage', { parent: company, title: 'Door Rota' })
    await employee.action('setPageOptions', { id: page.id, locked: true })
    for (const patch of [{ title: 'Changed' }, { locked: false }, { icon: '🔥' }, { parent: company }, { position: 1 }, { viewers: [people.member.id] }]) {
      await expect(employee.collection('pages').update(page.id, patch)).rejects.toMatchObject({ status: 403 })
    }
    await expect(employee.collection('pages').insert({ title: 'Sneaked', slug: 'sneaked', status: 'active', parent: company, kind: 'page' })).rejects.toMatchObject({ status: 403 })
    expect(await employee.collection('pages').get(page.id)).toMatchObject({ title: 'Door Rota', locked: true })
  })
})

describe('copies and order, at the edges', () => {
  it('[S96] puts a copy right after its page, in the order of the pages inside', async () => {
    const company = (await employee.action<Entered>('enter', {})).company
    const place = (await employee.action<Made>('createPage', { parent: company, title: 'Bakery' })).id
    const [a, b] = [(await employee.action<Made>('createPage', { parent: place, title: 'Bread' })).id, (await employee.action<Made>('createPage', { parent: place, title: 'Cakes' })).id]
    for (const title of ['Rye', 'Wheat', 'Spelt']) await employee.action('createPage', { parent: a, title })
    const order = async (id: string) => (await employee.action<{ children: { title: string }[] }>('pageView', { id })).children.map((c) => c.title)

    const copy = await employee.action<Made>('duplicatePage', { id: a, title: 'Bread (copy)', children: true })
    expect(await order(place)).toEqual(['Bread', 'Bread (copy)', 'Cakes'])
    expect(await order(copy.id)).toEqual(['Rye', 'Wheat', 'Spelt'])
    expect(b).toBeTruthy()

    await expect(employee.action('duplicatePage', { id: a, title: 'x'.repeat(301) })).rejects.toMatchObject({ status: 400 })
  })

  it('[S96] copies nothing when there are too many pages inside', async () => {
    const written: string[] = []
    const pages = {
      list: async ({ where }: { where: { parent: string } }) => (where.parent === 'recipes' ? Array.from({ length: 50 }, (_, i) => ({ id: `r${i}`, title: `Recipe ${i}`, status: 'active', parent: 'recipes', position: i })) : []),
      insert: async () => written.push('insert'),
      update: async () => written.push('update'),
    }
    const ctx = { db: { collection: () => pages } } as unknown as Ctx
    const page = { id: 'recipes', title: 'Recipes', status: 'active', kind: null, parent: 'bakery' } as unknown as PageState
    await expect(duplicatePage(ctx, page, { title: 'Recipes (copy)', children: true, database: async () => null })).rejects.toMatchObject({ status: 409 })
    expect(written).toEqual([])
  })

  it('[S97] keeps the order of pages dragged one before the other between the same two pages', async () => {
    const company = (await employee.action<Entered>('enter', {})).company
    const place = (await employee.action<Made>('createPage', { parent: company, title: 'Shelf' })).id
    const first = (await employee.action<Made>('createPage', { parent: place, title: 'First' })).id
    const last = (await employee.action<Made>('createPage', { parent: place, title: 'Last' })).id
    const items = await Promise.all(Array.from({ length: 3 }, async (_, i) => (await employee.action<Made>('createPage', { parent: place, title: `Item ${i}` })).id))
    let before = last
    for (const made of items) {
      await employee.action('movePage', { id: made, parent: place, before })
      before = made
    }
    const shown = (await employee.action<{ children: { title: string }[] }>('pageView', { id: place })).children.map((c) => c.title)
    expect(shown).toEqual(['First', ...items.map((_, i) => `Item ${i}`).reverse(), 'Last'])
    const positions = (await employee.collection('pages').list({ where: { parent: place }, orderBy: { field: 'position', direction: 'asc' } })).map((p) => p.position)
    expect(new Set(positions).size).toBe(positions.length)
    expect(first).toBeTruthy()
  })
})

describe('favourites of pages gone out of reach', () => {
  it('[S98] lets a person take out a favourite of a page they may no longer read', async () => {
    const { own } = await employee.action<Entered>('enter', {})
    const page = (await employee.action<Made>('createPage', { parent: own, title: 'Bonus Plan' })).id
    await employee.action('sharePage', { id: page, viewers: [people.colleague.id] })
    await colleague.action('favorite', { page, on: true })
    await employee.action('sharePage', { id: page, viewers: [] })
    expect((await colleague.action<Listed>('favorites', {})).pages.map((p) => p.id)).not.toContain(page)
    expect(await colleague.collection('favorites').list({ where: { page } })).toHaveLength(1)
    await colleague.action('favorite', { page, on: false })
    expect(await colleague.collection('favorites').list({ where: { page } })).toEqual([])
  })
})
