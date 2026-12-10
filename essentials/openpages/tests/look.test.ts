import { beforeAll, describe, expect, it } from 'vitest'
import type { FileRef } from '@openbase/app-sdk'
import { as, people, prepared } from './helpers'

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
  it('[S87] sets an icon on the page, then a picture as icon and a cover placed on the page, and takes them away again', async () => {
    const [page, coverFile, badgeFile] = await Promise.all([create(ids.company, 'Shift Handbook'), upload(employee, 'cover.png'), upload(employee, 'badge.png')])
    const [cover, badge] = await Promise.all([attach(employee, page, coverFile), attach(employee, page, badgeFile), employee.action('setPageLook', { id: page, icon: '📘' })])
    expect((await colleague.action<Viewed>('pageView', { id: page })).look).toMatchObject({ icon: '📘', iconImage: null, cover: null })
    await employee.action('setPageLook', { id: page, cover, iconImage: badge })
    const looked = await colleague.action<Viewed>('pageView', { id: page })
    expect(looked.look.icon).toBeNull()
    expect(looked.look.cover?.id).toBe(looked.assets.find((a) => a.name === 'cover.png')?.id)
    expect(looked.look.iconImage?.id).toBe(looked.assets.find((a) => a.name === 'badge.png')?.id)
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

  it('[S89] keeps a locked page from being changed, and keeps its width and text size; changes its text size; lets it be changed once unlocked; keeps its font', async () => {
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
    await employee.action('setPageOptions', { id: page, smallText: false })
    await employee.action('setPageOptions', { id: page, smallText: true })
    await colleague.action('setPageOptions', { id: page, locked: false })
    await employee.action('editPage', { id: page, body: 'Arrive ten minutes early.' })
    expect((await employee.action<{ font: string }>('setPageOptions', { id: page, font: 'serif' })).font).toBe('serif')
    const [unlocked] = await Promise.all([
      colleague.action<Viewed & { page: { font: string } }>('pageView', { id: page }),
      expect(employee.action('setPageOptions', { id: page, font: 'comic' })).rejects.toThrow(),
    ])
    expect(unlocked.page).toMatchObject({ locked: false, fullWidth: true, smallText: true, body: 'Arrive ten minutes early.', font: 'serif' })
  })

  it('[S162] keeps per page how backlinks and page discussions show, the floating contents and inline comments, as Customize page does, for whoever may change it', async () => {
    type Shown = { page: { showBacklinks: string; showDiscussions: string; floatingToc: boolean; inlineComments: boolean } }
    const [page, viewed] = await Promise.all([create(ids.company, 'Visitor Parking'), create(ids.own, 'Parking Permits')])
    const [shown] = await Promise.all([colleague.action<Shown>('pageView', { id: page }), employee.action('sharePage', { id: viewed, viewers: [people.colleague.id] })])
    expect(shown.page).toMatchObject({ showBacklinks: 'popover', showDiscussions: 'expanded', floatingToc: true, inlineComments: true })

    const [set] = await Promise.all([
      employee.action('setPageOptions', { id: page, showBacklinks: 'expanded', showDiscussions: 'off', floatingToc: false, inlineComments: false }),
      expect(colleague.action('setPageOptions', { id: viewed, showBacklinks: 'off' })).rejects.toMatchObject({ status: 403 }),
    ])
    expect(set).toMatchObject({ showBacklinks: 'expanded', showDiscussions: 'off', floatingToc: false, inlineComments: false })
    await employee.action('setPageOptions', { id: page, smallText: true })
    expect((await colleague.action<Shown>('pageView', { id: page })).page).toMatchObject({ showBacklinks: 'expanded', showDiscussions: 'off', floatingToc: false, inlineComments: false })

    await employee.action('setPageOptions', { id: page, showDiscussions: 'popover', inlineComments: true })
    const [after] = await Promise.all([
      colleague.action<Shown>('pageView', { id: page }),
      expect(employee.action('setPageOptions', { id: page, showBacklinks: 'sometimes' })).rejects.toThrow(),
    ])
    expect(after.page).toMatchObject({ showBacklinks: 'expanded', showDiscussions: 'popover', floatingToc: false, inlineComments: true })
  })

  const handbook = prepared(async () => {
    const [page, file] = await Promise.all([create(ids.company, 'Shift Handbook'), upload(employee, 'front.png')])
    const [cover] = await Promise.all([attach(employee, page, file), employee.action('setPageOptions', { id: page, fullWidth: true })])
    await employee.action('setPageLook', { id: page, icon: '📘', cover })
    await employee.action('editPage', { id: page, body: `Arrive ten minutes early.\n\n![Front](file:${file.id})` })
    return { page, file }
  })

  it('[S90] copies a page next to it with what it says, its pictures and its look', async () => {
    const { page, file } = handbook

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

  const rota = prepared(async () => {
    const page = await create(ids.company, 'Gate Rota')
    const inside = await create(page, 'Rye')
    await Promise.all([create(page, 'Wheat').then(() => create(page, 'Spelt')), employee.action('editPage', { id: inside, body: 'Lock the gate.' })])
    return { page, inside }
  })

  it('[S90] [S96] copies a page without the pages inside it unless asked, and with what they say in their order when asked, leaving the originals where they are', async () => {
    const { page, inside } = rota
    const [alone, deep] = await Promise.all([
      employee.action<Made>('duplicatePage', { id: page, title: 'Gate Rota (copy)' }),
      employee.action<Made>('duplicatePage', { id: page, title: 'Gate Rota 2', children: true }),
    ])
    const [none, children, view, original] = await Promise.all([
      employee.collection('pages').list({ where: { parent: alone.id, status: 'active' } }),
      employee.collection('pages').list({ where: { parent: deep.id, status: 'active' } }),
      employee.action<{ children: { title: string }[] }>('pageView', { id: deep.id }),
      employee.collection('pages').get(inside),
    ])
    expect(none).toHaveLength(0)
    expect(view.children.map((c) => c.title)).toEqual(['Rye', 'Wheat', 'Spelt'])
    expect(children.find((c) => c.title === 'Rye')).toMatchObject({ body: 'Lock the gate.' })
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
  it('[S92] keeps favourites for each person alone, newest first, and takes a page out of them', async () => {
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
    await employee.action('favorite', { page: b, on: false })
    expect((await employee.action<Listed>('favorites', {})).pages.map((p) => p.id).filter((id) => id === a || id === b)).toEqual([a])
  })

  it('[S92] [S93] keeps recent pages for each person alone, newest first, names the page opened last when they enter so the app opens it in one call, and lists no page that was deleted', async () => {
    const [a, b] = await Promise.all([create(ids.company, 'Opened First'), create(ids.company, 'Opened Last')])
    await employee.action('visit', { page: a })
    await employee.action('visit', { page: b })
    await Promise.all([employee.action('visit', { page: a }), employee.action('favorite', { page: a, on: true })])
    const [entered, mine, theirs] = await Promise.all([
      employee.action<{ first: string | null }>('enter', {}),
      employee.action<Listed>('recent', {}),
      colleague.action<Listed>('recent', {}),
    ])
    expect(entered.first).toBe(a)
    expect(mine.pages.map((p) => p.id).slice(0, 2)).toEqual([a, b])
    expect(theirs.pages.map((p) => p.id)).not.toContain(b)
    await employee.action('archivePage', { id: a })
    const [again, recent, favorites] = await Promise.all([
      employee.action<{ first: string | null }>('enter', {}),
      employee.action<Listed>('recent', {}),
      employee.action<Listed>('favorites', {}),
    ])
    expect(again.first).toBe(b)
    expect(recent.pages.map((p) => p.id)).not.toContain(a)
    expect(favorites.pages.map((p) => p.id)).not.toContain(a)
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

})

describe('the order of pages in a place', () => {
  const titles = ['Prep', 'Service', 'Cleaning']
  const order = async (place: string) => (await employee.action<{ children: { title: string }[] }>('pageView', { id: place })).children.map((c) => c.title)
  const kitchen = prepared(async () => {
    const parent = await create(ids.company, 'Kitchen')
    const made: string[] = []
    for (const title of titles) made.push(await create(parent, title))
    return { parent, made }
  })

  it('[S94] keeps new pages in the order they were made, puts a page before another one in the same place, before the one already after it and before one it was after', async () => {
    const { parent, made } = kitchen
    expect(await order(parent)).toEqual(titles)
    await employee.action('movePage', { id: made[2], parent, before: made[0] })
    expect(await order(parent)).toEqual(['Cleaning', 'Prep', 'Service'])
    await employee.action('movePage', { id: made[0], parent, before: made[1] })
    expect(await order(parent)).toEqual(['Cleaning', 'Prep', 'Service'])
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

  const shelf = prepared(async () => {
    const place = await create(ids.company, 'Shelf')
    const first = await create(place, 'First')
    const [last, ...items] = await Promise.all([create(place, 'Last'), ...Array.from({ length: 3 }, (_, i) => create(place, `Item ${i}`))])
    return { place, first, last, items }
  })

  it('[S97] keeps the order of pages dragged one before the other between the same two pages', async () => {
    const { place, first, last, items } = shelf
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
