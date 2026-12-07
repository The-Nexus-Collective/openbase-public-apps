import { beforeAll, describe, expect, it } from 'vitest'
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
const upload = (by: ReturnType<typeof as>, name: string) => by.files.upload(picture(), { collection: 'assets', field: 'file', name })

async function attach(by: ReturnType<typeof as>, page: string, file: FileRef): Promise<string> {
  return (await by.action<{ id: string }>('attachAsset', { page, file })).id
}

let ids: Entered = { own: '', company: '' }
beforeAll(async () => {
  ids = await employee.action<Entered>('enter', {})
})

const create = async (parent: string, title: string) => (await employee.action<Made>('createPage', { parent, title })).id

describe('how a page looks and is kept', () => {
  it('[S87] sets an icon on the page', async () => {
    const page = await create(ids.company, 'Shift Handbook')
    await employee.action('setPageLook', { id: page, icon: '📘' })
    expect((await colleague.action<Viewed>('pageView', { id: page })).look).toMatchObject({ icon: '📘', iconImage: null, cover: null })
  })

  it('[S87] sets a picture as icon and a cover placed on the page', async () => {
    const [page, coverFile, badgeFile] = await Promise.all([create(ids.company, 'Shift Handbook'), upload(employee, 'cover.png'), upload(employee, 'badge.png')])
    const [cover, badge] = await Promise.all([attach(employee, page, coverFile), attach(employee, page, badgeFile), employee.action('setPageLook', { id: page, icon: '📘' })])
    await employee.action('setPageLook', { id: page, cover, iconImage: badge })
    const looked = await colleague.action<Viewed>('pageView', { id: page })
    expect(looked.look.icon).toBeNull()
    expect(looked.look.cover?.id).toBe(looked.assets.find((a) => a.name === 'cover.png')?.id)
    expect(looked.look.iconImage?.id).toBe(looked.assets.find((a) => a.name === 'badge.png')?.id)
  })

  it('[S87] takes the icon and the cover away again', async () => {
    const [page, coverFile] = await Promise.all([create(ids.company, 'Shift Handbook'), upload(employee, 'cover.png')])
    const cover = await attach(employee, page, coverFile)
    await employee.action('setPageLook', { id: page, icon: '📘', cover })
    await employee.action('setPageLook', { id: page, removeCover: true, icon: '' })
    expect((await employee.action<Viewed>('pageView', { id: page })).look).toEqual({ icon: null, iconImage: null, cover: null, coverY: null })
  })

  it('[S88] takes no look from someone who may not change the page, nor a picture of another page', async () => {
    const [page, other, viewed, file] = await Promise.all([
      create(ids.company, 'Shift Handbook'),
      create(ids.company, 'Gate Codes'),
      create(ids.own, 'Reading List'),
      upload(employee, 'elsewhere.png'),
    ])
    const [, elsewhere] = await Promise.all([employee.action('sharePage', { id: viewed, viewers: [people.colleague.id] }), attach(employee, other, file)])
    await Promise.all([
      expect(colleague.action('setPageLook', { id: viewed, icon: '🔥' })).rejects.toMatchObject({ status: 403 }),
      expect(colleague.action('setPageOptions', { id: viewed, locked: true })).rejects.toMatchObject({ status: 403 }),
      expect(member.action('setPageLook', { id: viewed, icon: '🔥' })).rejects.toMatchObject({ status: 404 }),
      expect(employee.action('setPageLook', { id: page, cover: elsewhere })).rejects.toMatchObject({ status: 409 }),
      expect(employee.action('setPageLook', { id: page, icon: 'abcdefghij' })).rejects.toMatchObject({ status: 409 }),
    ])
  })

  it('[S89] keeps a locked page from being changed, and keeps its width and text size', async () => {
    const [page, file] = await Promise.all([create(ids.company, 'Shift Handbook'), upload(employee, 'late.png')])
    await employee.action('setPageOptions', { id: page, fullWidth: true, smallText: true, locked: true })
    const [locked] = await Promise.all([
      colleague.action<Viewed>('pageView', { id: page }),
      expect(employee.action('editPage', { id: page, body: 'Changed' })).rejects.toMatchObject({ status: 409 }),
      expect(colleague.action('renamePage', { id: page, title: 'Other' })).rejects.toMatchObject({ status: 409 }),
      expect(employee.action('setPageLook', { id: page, icon: '🔥' })).rejects.toMatchObject({ status: 409 }),
      expect(employee.action('attachAsset', { page, file })).rejects.toMatchObject({ status: 409 }),
      expect(employee.action('revertPage', { page, number: 1 })).rejects.toMatchObject({ status: 409 }),
      expect(member.action('setPageOptions', { id: ids.own, locked: true })).rejects.toMatchObject({ status: 404 }),
    ])
    expect(locked.page).toMatchObject({ fullWidth: true, smallText: true, locked: true })
  })

  it('[S89] changes the text size of a locked page', async () => {
    const page = await create(ids.company, 'Shift Handbook')
    await employee.action('setPageOptions', { id: page, fullWidth: true, smallText: true, locked: true })
    await employee.action('setPageOptions', { id: page, smallText: false })
    await employee.action('setPageOptions', { id: page, smallText: true })
  })

  it('[S89] lets a page be changed once it is unlocked, keeping its width', async () => {
    const page = await create(ids.company, 'Shift Handbook')
    await employee.action('setPageOptions', { id: page, fullWidth: true, smallText: true, locked: true })
    await colleague.action('setPageOptions', { id: page, locked: false })
    await employee.action('editPage', { id: page, body: 'Arrive ten minutes early.' })
    expect((await employee.action<Viewed>('pageView', { id: page })).page).toMatchObject({ locked: false, fullWidth: true, body: 'Arrive ten minutes early.' })
  })

  it('[S89] keeps the font of a page', async () => {
    const page = await create(ids.company, 'Shift Handbook')
    expect((await employee.action<{ font: string }>('setPageOptions', { id: page, font: 'serif' })).font).toBe('serif')
    const [serif] = await Promise.all([
      colleague.action<Viewed & { page: { font: string } }>('pageView', { id: page }),
      expect(employee.action('setPageOptions', { id: page, font: 'comic' })).rejects.toThrow(),
    ])
    expect(serif.page.font).toBe('serif')
  })

  it('[S162] keeps per page how backlinks and page discussions show, as Customize page does, for whoever may change it', async () => {
    type Shown = { page: { showBacklinks: string; showDiscussions: string } }
    const [page, viewed] = await Promise.all([create(ids.company, 'Visitor Parking'), create(ids.own, 'Parking Permits')])
    const [shown] = await Promise.all([colleague.action<Shown>('pageView', { id: page }), employee.action('sharePage', { id: viewed, viewers: [people.colleague.id] })])
    expect(shown.page).toMatchObject({ showBacklinks: 'popover', showDiscussions: 'expanded' })

    const [set] = await Promise.all([
      employee.action('setPageOptions', { id: page, showBacklinks: 'expanded', showDiscussions: 'off' }),
      expect(colleague.action('setPageOptions', { id: viewed, showBacklinks: 'off' })).rejects.toMatchObject({ status: 403 }),
    ])
    expect(set).toMatchObject({ showBacklinks: 'expanded', showDiscussions: 'off' })
    await employee.action('setPageOptions', { id: page, smallText: true })
    expect((await colleague.action<Shown>('pageView', { id: page })).page).toMatchObject({ showBacklinks: 'expanded', showDiscussions: 'off' })
  })

  it('[S162] changes how page discussions show and keeps how backlinks show', async () => {
    type Shown = { page: { showBacklinks: string; showDiscussions: string } }
    const page = await create(ids.company, 'Visitor Parking')
    await employee.action('setPageOptions', { id: page, showBacklinks: 'expanded', showDiscussions: 'off' })
    await employee.action('setPageOptions', { id: page, showDiscussions: 'popover' })
    const [after] = await Promise.all([
      colleague.action<Shown>('pageView', { id: page }),
      expect(employee.action('setPageOptions', { id: page, showBacklinks: 'sometimes' })).rejects.toThrow(),
    ])
    expect(after.page).toMatchObject({ showBacklinks: 'expanded', showDiscussions: 'popover' })
  })

  it('[S162] keeps per page the floating contents and inline comments, as Customize page does', async () => {
    type Appearance = { page: { floatingToc: boolean; inlineComments: boolean } }
    const page = await create(ids.company, 'Visitor Parking')
    expect((await colleague.action<Appearance>('pageView', { id: page })).page).toMatchObject({ floatingToc: true, inlineComments: true })
    expect(await employee.action('setPageOptions', { id: page, floatingToc: false, inlineComments: false })).toMatchObject({ floatingToc: false, inlineComments: false })
    await employee.action('setPageOptions', { id: page, fullWidth: true })
    expect((await colleague.action<Appearance>('pageView', { id: page })).page).toMatchObject({ floatingToc: false, inlineComments: false })
  })

  it('[S162] turns inline comments back on and keeps the floating contents', async () => {
    type Appearance = { page: { floatingToc: boolean; inlineComments: boolean } }
    const page = await create(ids.company, 'Visitor Parking')
    await employee.action('setPageOptions', { id: page, floatingToc: false, inlineComments: false })
    await employee.action('setPageOptions', { id: page, inlineComments: true })
    expect((await colleague.action<Appearance>('pageView', { id: page })).page).toMatchObject({ floatingToc: false, inlineComments: true })
  })

  it('[S90] copies a page next to it with what it says, its pictures and its look', async () => {
    const [page, file] = await Promise.all([create(ids.company, 'Shift Handbook'), upload(employee, 'front.png')])
    const [cover] = await Promise.all([attach(employee, page, file), employee.action('setPageOptions', { id: page, fullWidth: true })])
    await employee.action('setPageLook', { id: page, icon: '📘', cover })
    await employee.action('editPage', { id: page, body: `Arrive ten minutes early.\n\n![Front](file:${file.id})` })

    const alone = await employee.action<Made>('duplicatePage', { id: page, title: 'Shift Handbook (copy)' })
    const [copy, original] = await Promise.all([employee.action<Viewed>('pageView', { id: alone.id }), employee.action<Viewed>('pageView', { id: page })])
    expect(original.look.cover?.id).toBe(file.id)
    expect(copy.page).toMatchObject({ title: 'Shift Handbook (copy)', fullWidth: true, locked: false, parent: ids.company })
    expect(copy.look.cover?.id).not.toBe(file.id)
    expect(copy.page.body).toBe(`Arrive ten minutes early.\n\n![Front](file:${copy.look.cover?.id})`)
    expect(copy.look.icon).toBe('📘')
    expect(copy.look.cover?.name).toBe('front.png')
    expect(copy.assets.map((a) => a.name).sort()).toEqual(original.assets.map((a) => a.name).sort())
  })

  it('[S90] copies a page without the pages inside it unless asked', async () => {
    const page = await create(ids.company, 'Gate Rota')
    await create(page, 'Night Shift')
    const alone = await employee.action<Made>('duplicatePage', { id: page, title: 'Gate Rota (copy)' })
    expect(await employee.collection('pages').list({ where: { parent: alone.id, status: 'active' } })).toHaveLength(0)
  })

  it('[S90] copies the pages inside a page with what they say when asked, and leaves the originals where they are', async () => {
    const page = await create(ids.company, 'Gate Rota')
    const inside = await create(page, 'Night Shift')
    await employee.action('editPage', { id: inside, body: 'Lock the gate.' })
    const deep = await employee.action<Made>('duplicatePage', { id: page, title: 'Gate Rota 2', children: true })
    const [[child], original] = await Promise.all([employee.collection('pages').list({ where: { parent: deep.id, status: 'active' } }), employee.collection('pages').get(inside)])
    expect(child).toMatchObject({ title: 'Night Shift', body: 'Lock the gate.' })
    expect(original?.parent).toBe(page)
  })

  it('[S91] copies nothing for someone who may not add pages to the place, and no space', async () => {
    const own = await create(ids.own, 'Private Plan')
    await employee.action('sharePage', { id: own, viewers: [people.colleague.id] })
    await Promise.all([
      expect(colleague.action('duplicatePage', { id: own, title: 'Mine now' })).rejects.toMatchObject({ status: 404 }),
      expect(member.action('duplicatePage', { id: own, title: 'Mine now' })).rejects.toMatchObject({ status: 404 }),
      expect(employee.action('duplicatePage', { id: ids.own, title: 'Private 2' })).rejects.toMatchObject({ status: 409 }),
    ])
  })
})

describe('favourites and recent pages', () => {
  it('[S92] keeps favourites for each person alone, newest first', async () => {
    const [a, b] = await Promise.all([create(ids.company, 'Menu Plan'), create(ids.company, 'Supplier List')])
    await employee.action('favorite', { page: b, on: true })
    await employee.action('favorite', { page: b, on: true })
    await employee.action('favorite', { page: a, on: true })
    const [favorites, employeeView, colleagueView, colleagueFavorites] = await Promise.all([
      employee.action<Listed>('favorites', {}),
      employee.action<Viewed>('pageView', { id: a }),
      colleague.action<Viewed>('pageView', { id: a }),
      colleague.action<Listed>('favorites', {}),
      expect(colleague.collection('favorites').list({ where: { page: a } })).resolves.toEqual([]),
    ])
    expect(favorites.pages.map((p) => p.id).filter((id) => id === a || id === b)).toEqual([b, a])
    expect(employeeView).not.toHaveProperty('favorite')
    expect(colleagueView.page.title).toBe('Menu Plan')
    expect(colleagueFavorites.pages.map((p) => p.id)).not.toContain(a)
  })

  it('[S92] takes a page out of the favourites', async () => {
    const [a, b] = await Promise.all([create(ids.company, 'Menu Plan'), create(ids.company, 'Supplier List')])
    await Promise.all([employee.action('favorite', { page: b, on: true }), employee.action('favorite', { page: a, on: true })])
    await employee.action('favorite', { page: b, on: false })
    expect((await employee.action<Listed>('favorites', {})).pages.map((p) => p.id).filter((id) => id === a || id === b)).toEqual([a])
  })

  it('[S92] keeps recent pages for each person alone, newest first', async () => {
    const [a, b] = await Promise.all([create(ids.company, 'Menu Plan'), create(ids.company, 'Supplier List')])
    await employee.action('visit', { page: a })
    await employee.action('visit', { page: b })
    await employee.action('visit', { page: a })
    const [mine, theirs] = await Promise.all([employee.action<Listed>('recent', {}), colleague.action<Listed>('recent', {})])
    expect(mine.pages.map((p) => p.id).slice(0, 2)).toEqual([a, b])
    expect(theirs.pages.map((p) => p.id)).not.toContain(b)
  })

  it('names the page the person opened last when they enter, so the app opens it in one call', async () => {
    const a = await create(ids.company, 'Opened First')
    const b = await create(ids.company, 'Opened Last')
    await employee.action('visit', { page: a })
    await employee.action('visit', { page: b })
    expect((await employee.action<{ first: string | null }>('enter', {})).first).toBe(b)
    await employee.action('archivePage', { id: b })
    expect((await employee.action<{ first: string | null }>('enter', {})).first).toBe(a)
  })

  it('[S93] lists no page the person may no longer read, and keeps none of a page they cannot read', async () => {
    const secret = await create(ids.own, 'Salary Notes')
    await employee.action('sharePage', { id: secret, viewers: [people.colleague.id] })
    await Promise.all([
      colleague.action('visit', { page: secret }),
      colleague.action('favorite', { page: secret, on: true }),
      expect(member.action('visit', { page: secret })).rejects.toMatchObject({ status: 404 }),
      expect(member.action('favorite', { page: secret, on: true })).rejects.toMatchObject({ status: 404 }),
    ])
    expect((await colleague.action<Listed>('recent', {})).pages.map((p) => p.id)).toContain(secret)
    await employee.action('sharePage', { id: secret, viewers: [] })
    const [recent, favorites] = await Promise.all([colleague.action<Listed>('recent', {}), colleague.action<Listed>('favorites', {})])
    expect(recent.pages.map((p) => p.id)).not.toContain(secret)
    expect(favorites.pages.map((p) => p.id)).not.toContain(secret)
  })

  it('[S93] lists no page that was deleted', async () => {
    const a = await create(ids.company, 'Menu Plan')
    await Promise.all([employee.action('visit', { page: a }), employee.action('favorite', { page: a, on: true })])
    await employee.action('archivePage', { id: a })
    const [recent, favorites] = await Promise.all([employee.action<Listed>('recent', {}), employee.action<Listed>('favorites', {})])
    expect(recent.pages.map((p) => p.id)).not.toContain(a)
    expect(favorites.pages.map((p) => p.id)).not.toContain(a)
  })
})

describe('the order of pages in a place', () => {
  const titles = ['Prep', 'Service', 'Cleaning']
  const order = async (place: string) => (await employee.action<{ children: { title: string }[] }>('pageView', { id: place })).children.map((c) => c.title)
  const kitchen = async () => {
    const parent = await create(ids.company, 'Kitchen')
    const made: string[] = []
    for (const title of titles) made.push(await create(parent, title))
    return { parent, made }
  }

  it('[S94] keeps new pages in the order they were made', async () => {
    const { parent } = await kitchen()
    expect(await order(parent)).toEqual(titles)
  })

  it('[S94] puts a page before another one in the same place', async () => {
    const { parent, made } = await kitchen()
    await employee.action('movePage', { id: made[2], parent, before: made[0] })
    expect(await order(parent)).toEqual(['Cleaning', 'Prep', 'Service'])
  })

  it('[S94] keeps the order when a page is put before the one already after it', async () => {
    const { parent, made } = await kitchen()
    await employee.action('movePage', { id: made[2], parent, before: made[0] })
    await employee.action('movePage', { id: made[0], parent, before: made[1] })
    expect(await order(parent)).toEqual(['Cleaning', 'Prep', 'Service'])
  })

  it('[S94] puts a page before one it was after in the same place', async () => {
    const { parent, made } = await kitchen()
    await employee.action('movePage', { id: made[2], parent, before: made[0] })
    await employee.action('movePage', { id: made[1], parent, before: made[0] })
    expect(await order(parent)).toEqual(['Cleaning', 'Service', 'Prep'])
  })

  it('[S94] puts a page before another one in a new place, and refuses a page that is not there', async () => {
    const [parent, other] = await Promise.all([create(ids.company, 'Kitchen'), create(ids.company, 'Bar')])
    const [drinks, prep, service, cleaning] = await Promise.all([create(other, 'Drinks'), create(parent, 'Prep'), create(parent, 'Service'), create(parent, 'Cleaning')])
    await employee.action('movePage', { id: cleaning, parent: other, before: drinks })
    await Promise.all([
      expect(order(other)).resolves.toEqual(['Cleaning', 'Drinks']),
      expect(employee.action('movePage', { id: service, parent: other, before: prep })).rejects.toMatchObject({ status: 409 }),
    ])
  })
})

describe('pages change only through the actions', () => {
  it('[S95] refuses writing a page record directly, its title, lock, look, place, order or sharing', async () => {
    const page = await create(ids.company, 'Door Rota')
    await employee.action('setPageOptions', { id: page, locked: true })
    await Promise.all([
      ...[{ title: 'Changed' }, { locked: false }, { icon: '🔥' }, { parent: ids.company }, { position: 1 }, { viewers: [people.member.id] }].map((patch) =>
        expect(employee.collection('pages').update(page, patch)).rejects.toMatchObject({ status: 403 }),
      ),
      expect(employee.collection('pages').insert({ title: 'Sneaked', slug: 'sneaked', status: 'active', parent: ids.company, kind: 'page' })).rejects.toMatchObject({ status: 403 }),
    ])
    expect(await employee.collection('pages').get(page)).toMatchObject({ title: 'Door Rota', locked: true })
  })
})

describe('copies and order, at the edges', () => {
  const order = async (id: string) => (await employee.action<{ children: { title: string }[] }>('pageView', { id })).children.map((c) => c.title)

  it('[S96] puts a copy right after its page', async () => {
    const place = await create(ids.company, 'Bakery')
    const a = await create(place, 'Bread')
    await create(place, 'Cakes')
    await employee.action<Made>('duplicatePage', { id: a, title: 'Bread (copy)' })
    await Promise.all([
      expect(order(place)).resolves.toEqual(['Bread', 'Bread (copy)', 'Cakes']),
      expect(employee.action('duplicatePage', { id: a, title: 'x'.repeat(301) })).rejects.toMatchObject({ status: 400 }),
    ])
  })

  it('[S96] copies the pages inside in their order', async () => {
    const a = await create(ids.company, 'Bread')
    await create(a, 'Rye')
    await create(a, 'Wheat')
    await create(a, 'Spelt')
    const copy = await employee.action<Made>('duplicatePage', { id: a, title: 'Bread (copy)', children: true })
    expect(await order(copy.id)).toEqual(['Rye', 'Wheat', 'Spelt'])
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
    const place = await create(ids.company, 'Shelf')
    const first = await create(place, 'First')
    const [last, ...items] = await Promise.all([create(place, 'Last'), ...Array.from({ length: 3 }, (_, i) => create(place, `Item ${i}`))])
    let before = last
    for (const made of items) {
      await employee.action('movePage', { id: made, parent: place, before })
      before = made
    }
    const [view, listed] = await Promise.all([
      employee.action<{ children: { title: string }[] }>('pageView', { id: place }),
      employee.collection('pages').list({ where: { parent: place }, orderBy: { field: 'position', direction: 'asc' } }),
    ])
    expect(view.children.map((c) => c.title)).toEqual(['First', ...items.map((_, i) => `Item ${i}`).reverse(), 'Last'])
    const positions = listed.map((p) => p.position)
    expect(new Set(positions).size).toBe(positions.length)
    expect(first).toBeTruthy()
  })
})

describe('favourites of pages gone out of reach', () => {
  it('[S98] lets a person take out a favourite of a page they may no longer read', async () => {
    const page = await create(ids.own, 'Bonus Plan')
    await employee.action('sharePage', { id: page, viewers: [people.colleague.id] })
    await colleague.action('favorite', { page, on: true })
    await employee.action('sharePage', { id: page, viewers: [] })
    const [favorites, kept] = await Promise.all([colleague.action<Listed>('favorites', {}), colleague.collection('favorites').list({ where: { page } })])
    expect(favorites.pages.map((p) => p.id)).not.toContain(page)
    expect(kept).toHaveLength(1)
    await colleague.action('favorite', { page, on: false })
    expect(await colleague.collection('favorites').list({ where: { page } })).toEqual([])
  })
})
