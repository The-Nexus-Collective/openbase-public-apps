import { describe, expect, it } from 'vitest'
import { as, client, people } from './helpers'

type Entered = { own: string; company: string }
type Made = { id: string; slug: string; parent: string | null; status: string }

const employee = as('employee')
const colleague = as('colleague')
const member = as('member')
const manager = as('manager')

describe('moving, deleting and placing pages', () => {
  async function launchPlan() {
    const { own, company } = await employee.action<Entered>('enter', {})
    const plan = (await employee.action<Made>('createPage', { parent: own, title: 'Launch Plan' })).id
    const budget = (await employee.action<Made>('createPage', { parent: plan, title: 'Launch Budget' })).id
    return { own, company, plan, budget }
  }

  async function movedPlan() {
    const ids = await launchPlan()
    await employee.action('movePage', { id: ids.plan, parent: ids.company })
    return ids
  }

  it('[S51] moves a page with everything inside it, which then follows its new place', async () => {
    const ids = await launchPlan()
    expect(await member.collection('pages').get(ids.budget)).toBeNull()

    const moved = await employee.action<Made>('movePage', { id: ids.plan, parent: ids.company })
    expect(moved.parent).toBe(ids.company)
    expect((await member.collection('pages').get(ids.plan))?.title).toBe('Launch Plan')
    expect((await member.collection('pages').get(ids.budget))?.title).toBe('Launch Budget')
  })

  it('[S52] refuses a move into a place the person may not change, below itself, or of a space', async () => {
    const ids = await movedPlan()
    const handbook = (await client.action<Made>('createSpace', { title: 'Policies To Read', access: 'view' })).id
    await expect(member.action('movePage', { id: ids.plan, parent: handbook })).rejects.toMatchObject({ status: 403 })
    await expect(colleague.action('movePage', { id: ids.plan, parent: ids.own })).rejects.toMatchObject({ status: 404 })
    await expect(employee.action('movePage', { id: ids.plan, parent: ids.budget })).rejects.toMatchObject({ status: 400 })
    await expect(client.action('movePage', { id: handbook, parent: ids.company })).rejects.toMatchObject({ status: 409 })
    expect((await employee.collection('pages').get(ids.plan))?.parent).toBe(ids.company)
  })

  it('[S53] deletes a page with every page inside it and restores them together', async () => {
    const ids = await movedPlan()
    const deleted = await employee.action<Made>('archivePage', { id: ids.plan })
    expect(deleted.status).toBe('archived')
    const gone = await employee.collection('pages').list({ where: { trashRoot: ids.plan } })
    expect(gone.map((p) => p.id).sort()).toEqual([ids.plan, ids.budget].sort())
    expect(gone.every((p) => p.status === 'archived')).toBe(true)
    expect(gone.filter((p) => p.trashedAt).map((p) => p.id)).toEqual([ids.plan])
    const tree = await employee.action<{ nodes: { id: string }[] }>('tree', {})
    expect(tree.nodes.some((n) => n.id === ids.plan || n.id === ids.budget)).toBe(false)

    const restored = await member.action<Made>('restorePage', { id: ids.plan })
    expect(restored.status).toBe('active')
    const back = await employee.collection('pages').get(ids.budget)
    expect(back).toMatchObject({ status: 'active', parent: ids.plan })
    expect(back?.trashRoot ?? null).toBeNull()
    await expect(member.action('restorePage', { id: ids.plan })).rejects.toMatchObject({ status: 409 })
  })

  it('[S54] restores a page only after the page it sits in, and never deletes the spaces people rely on', async () => {
    const ids = await movedPlan()
    await employee.action('archivePage', { id: ids.budget })
    await employee.action('archivePage', { id: ids.plan })
    await expect(employee.action('restorePage', { id: ids.budget })).rejects.toMatchObject({ status: 409 })
    await employee.action('restorePage', { id: ids.plan })
    expect((await employee.collection('pages').get(ids.budget))?.status).toBe('archived')
    await employee.action('restorePage', { id: ids.budget })
    expect((await employee.collection('pages').get(ids.budget))?.status).toBe('active')

    await expect(client.action('archivePage', { id: ids.company })).rejects.toMatchObject({ status: 409 })
    await expect(employee.action('archivePage', { id: ids.own })).rejects.toMatchObject({ status: 409 })
    expect((await employee.collection('pages').get(ids.plan))?.status).toBe('active')
  })

  it('[S57] gives a title whose slug another person holds privately a page of its own, without touching theirs', async () => {
    const ids = await employee.action<Entered>('enter', {})
    const secret = await employee.action<Made>('createPage', { parent: ids.own, title: 'Pay Grade Bands' })
    await employee.action('editPage', { id: secret.id, body: '## Bands\n\nBand C starts at 61,000.' })
    expect(secret.slug).toBe('pay-grade-bands')

    const open = await manager.action<Made>('createPage', { parent: ids.company, title: 'Pay Grade Bands' })
    expect(open.slug).toMatch(/^pay-grade-bands-[0-9a-f]{4}$/)
    expect(open.id).not.toBe(secret.id)
    expect((await employee.collection('pages').get(secret.id))?.body).toContain('61,000')
    expect(await manager.collection('pages').get(secret.id)).toBeNull()
  })
})

type Trash = { pages: { id: string; title: string; trashedBy: string | null; space: { id: string } | null; parent: { id: string; title: string } | null; restorable: boolean }[]; total: number; people: string[]; spaces: { id: string }[] }

describe('deleted pages: finding them and bringing them back elsewhere', () => {
  async function trashed() {
    const { own, company } = await employee.action<Entered>('enter', {})
    const room = (await employee.action<Made>('createPage', { parent: company, title: 'Archive Room' })).id
    const shelf = (await employee.action<Made>('createPage', { parent: room, title: 'Shelf Plan' })).id
    const rota = (await colleague.action<Made>('createPage', { parent: company, title: 'Coffee Rota' })).id
    const draft = (await employee.action<Made>('createPage', { parent: own, title: 'Pantry Draft' })).id
    await employee.action('archivePage', { id: room })
    await colleague.action('archivePage', { id: rota })
    await employee.action('archivePage', { id: draft })
    return { own, company, room, shelf, rota, draft }
  }

  it('[S163] lists the deleted pages with who deleted them and where they were, found by title, person and space', async () => {
    const ids = await trashed()

    const all = await employee.action<Trash>('deletedPages', {})
    const ours = all.pages.filter((p) => [ids.room, ids.shelf, ids.rota, ids.draft].includes(p.id))
    expect(ours.map((p) => [p.title, p.trashedBy, p.space?.id, p.parent?.id, p.restorable])).toEqual([
      ['Pantry Draft', people.employee.id, ids.own, ids.own, true],
      ['Coffee Rota', people.colleague.id, ids.company, ids.company, true],
      ['Archive Room', people.employee.id, ids.company, ids.company, true],
    ])
    expect(all.people).toEqual(expect.arrayContaining([people.employee.id, people.colleague.id]))
    expect(all.spaces.map((s) => s.id)).toEqual(expect.arrayContaining([ids.own, ids.company]))

    const named = (await employee.action<Trash>('deletedPages', { query: 'archive ROOM' })).pages.map((p) => p.id)
    expect(named).toContain(ids.room)
    expect(named).not.toContain(ids.rota)
    const theirs = (await employee.action<Trash>('deletedPages', { by: people.colleague.id })).pages
    expect(theirs.map((p) => p.id)).toContain(ids.rota)
    expect(theirs.every((p) => p.trashedBy === people.colleague.id)).toBe(true)
    const inOwn = (await employee.action<Trash>('deletedPages', { space: ids.own })).pages
    expect(inOwn.map((p) => p.id)).toContain(ids.draft)
    expect(inOwn.every((p) => p.space?.id === ids.own)).toBe(true)
    expect((await colleague.action<Trash>('deletedPages', {})).pages.map((p) => p.id)).not.toContain(ids.draft)
  })

  it('finds the pages deleted from inside one page, at any depth, and offers the pages they sat in', async () => {
    const { company } = await employee.action<Entered>('enter', {})
    const hall = (await employee.action<Made>('createPage', { parent: company, title: 'Lobby Hall' })).id
    const desk = (await employee.action<Made>('createPage', { parent: hall, title: 'Lobby Desk' })).id
    const lamp = (await employee.action<Made>('createPage', { parent: desk, title: 'Desk Lamp' })).id
    const sign = (await employee.action<Made>('createPage', { parent: company, title: 'Lobby Sign' })).id
    await employee.action('archivePage', { id: lamp })
    await employee.action('archivePage', { id: sign })
    const inHall = await employee.action<Trash & { places: { id: string; title: string }[] }>('deletedPages', { in: hall })
    expect(inHall.pages.map((p) => p.id)).toEqual([lamp])
    expect(inHall.places).toEqual(expect.arrayContaining([{ id: hall, title: 'Lobby Hall' }, { id: desk, title: 'Lobby Desk' }]))
  })

  it('[S164] restores a deleted page into another place the person may change, with the pages deleted with it', async () => {
    const ids = await trashed()
    const wing = (await employee.action<Made>('createPage', { parent: ids.company, title: 'Old Wing' })).id
    const keys = (await employee.action<Made>('createPage', { parent: wing, title: 'Wing Keys' })).id
    await employee.action('archivePage', { id: keys })
    await employee.action('archivePage', { id: wing })
    await expect(employee.action('restorePage', { id: keys })).rejects.toMatchObject({ status: 409 })

    const back = await employee.action<Made>('restorePage', { id: keys, parent: ids.company })
    expect(back).toMatchObject({ status: 'active', parent: ids.company })
    expect((await employee.collection('pages').get(keys))?.trashedBy ?? null).toBeNull()

    await expect(employee.action('restorePage', { id: ids.shelf, parent: ids.company })).rejects.toMatchObject({ status: 409 })
    await expect(employee.action('restorePage', { id: ids.room, parent: ids.own })).rejects.toMatchObject({ status: 409 })
    await expect(employee.action('restorePage', { id: ids.room, parent: wing })).rejects.toMatchObject({ status: 409 })
    await expect(member.action('restorePage', { id: ids.draft, parent: ids.company })).rejects.toMatchObject({ status: 404 })
    const viewOnly = (await client.action<Made>('createSpace', { title: 'Reception Notices', access: 'view' })).id
    await expect(member.action('restorePage', { id: ids.rota, parent: viewOnly })).rejects.toMatchObject({ status: 403 })

    await employee.action('restorePage', { id: ids.room, parent: keys })
    expect(await employee.collection('pages').get(ids.room)).toMatchObject({ status: 'active', parent: keys })
    expect(await employee.collection('pages').get(ids.shelf)).toMatchObject({ status: 'active', parent: ids.room })
    expect((await employee.action<Trash>('deletedPages', {})).pages.map((p) => p.id)).not.toContain(ids.room)
  })
})
