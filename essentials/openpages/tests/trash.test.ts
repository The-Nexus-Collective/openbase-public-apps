import { beforeAll, describe, expect, it } from 'vitest'
import { as, client, people } from './helpers'

type Entered = { own: string; company: string }
type Made = { id: string; slug: string; parent: string | null; status: string }

const employee = as('employee')
const colleague = as('colleague')
const member = as('member')
const manager = as('manager')

let entered: Entered = { own: '', company: '' }

beforeAll(async () => {
  entered = await employee.action<Entered>('enter', {})
})

describe('moving, deleting and placing pages', () => {
  async function launchPlan(place?: string) {
    const { own, company } = entered
    const plan = (await employee.action<Made>('createPage', { parent: place ?? own, title: 'Launch Plan' })).id
    const budget = (await employee.action<Made>('createPage', { parent: plan, title: 'Launch Budget' })).id
    return { own, company, plan, budget }
  }

  const movedPlan = () => launchPlan(entered.company)

  it('[S51] moves a page with everything inside it, which then follows its new place', async () => {
    const ids = await launchPlan()
    expect(await member.collection('pages').get(ids.budget)).toBeNull()

    const moved = await employee.action<Made>('movePage', { id: ids.plan, parent: ids.company })
    expect(moved.parent).toBe(ids.company)
    const [plan, budget] = await Promise.all([member.collection('pages').get(ids.plan), member.collection('pages').get(ids.budget)])
    expect(plan?.title).toBe('Launch Plan')
    expect(budget?.title).toBe('Launch Budget')
  })

  it('[S52] refuses a move into a place the person may not change, below itself, or of a space', async () => {
    const [ids, handbook] = await Promise.all([movedPlan(), client.action<Made>('createSpace', { title: 'Policies To Read', access: 'view' }).then((s) => s.id)])
    await Promise.all([
      expect(member.action('movePage', { id: ids.plan, parent: handbook })).rejects.toMatchObject({ status: 403 }),
      expect(colleague.action('movePage', { id: ids.plan, parent: ids.own })).rejects.toMatchObject({ status: 404 }),
      expect(employee.action('movePage', { id: ids.plan, parent: ids.budget })).rejects.toMatchObject({ status: 400 }),
      expect(client.action('movePage', { id: handbook, parent: ids.company })).rejects.toMatchObject({ status: 409 }),
    ])
    expect((await employee.collection('pages').get(ids.plan))?.parent).toBe(ids.company)
  })

  it('[S53] deletes a page with every page inside it and restores them together', async () => {
    const ids = await movedPlan()
    const deleted = await employee.action<Made>('archivePage', { id: ids.plan })
    expect(deleted.status).toBe('archived')
    const [gone, tree] = await Promise.all([employee.collection('pages').list({ where: { trashRoot: ids.plan } }), employee.action<{ nodes: { id: string }[] }>('tree', {})])
    expect(gone.map((p) => p.id).sort()).toEqual([ids.plan, ids.budget].sort())
    expect(gone.every((p) => p.status === 'archived')).toBe(true)
    expect(gone.filter((p) => p.trashedAt).map((p) => p.id)).toEqual([ids.plan])
    expect(tree.nodes.some((n) => n.id === ids.plan || n.id === ids.budget)).toBe(false)

    const restored = await member.action<Made>('restorePage', { id: ids.plan })
    expect(restored.status).toBe('active')
    const [back] = await Promise.all([employee.collection('pages').get(ids.budget), expect(member.action('restorePage', { id: ids.plan })).rejects.toMatchObject({ status: 409 })])
    expect(back).toMatchObject({ status: 'active', parent: ids.plan })
    expect(back?.trashRoot ?? null).toBeNull()
  })

  it('[S54] restores a page only after the page it sits in', async () => {
    const ids = await movedPlan()
    await employee.action('archivePage', { id: ids.budget })
    await employee.action('archivePage', { id: ids.plan })
    await expect(employee.action('restorePage', { id: ids.budget })).rejects.toMatchObject({ status: 409 })
    await employee.action('restorePage', { id: ids.plan })
    expect((await employee.collection('pages').get(ids.budget))?.status).toBe('archived')
    expect((await employee.action<Made>('restorePage', { id: ids.budget })).status).toBe('active')
  })

  it('[S54] never deletes the spaces people rely on', async () => {
    const ids = await movedPlan()
    await Promise.all([
      expect(client.action('archivePage', { id: ids.company })).rejects.toMatchObject({ status: 409 }),
      expect(employee.action('archivePage', { id: ids.own })).rejects.toMatchObject({ status: 409 }),
    ])
    expect((await employee.collection('pages').get(ids.plan))?.status).toBe('active')
  })

  it('[S57] gives a title whose slug another person holds privately a page of its own, without touching theirs', async () => {
    const ids = entered
    const secret = await employee.action<Made>('createPage', { parent: ids.own, title: 'Pay Grade Bands' })
    expect(secret.slug).toBe('pay-grade-bands')
    const [, open] = await Promise.all([
      employee.action('editPage', { id: secret.id, body: '## Bands\n\nBand C starts at 61,000.' }),
      manager.action<Made>('createPage', { parent: ids.company, title: 'Pay Grade Bands' }),
    ])
    expect(open.slug).toMatch(/^pay-grade-bands-[0-9a-f]{4}$/)
    expect(open.id).not.toBe(secret.id)
    const [mine, theirs] = await Promise.all([employee.collection('pages').get(secret.id), manager.collection('pages').get(secret.id)])
    expect(mine?.body).toContain('61,000')
    expect(theirs).toBeNull()
  })
})

type Trash = { pages: { id: string; title: string; trashedBy: string | null; space: { id: string } | null; parent: { id: string; title: string } | null; restorable: boolean }[]; total: number; people: string[]; spaces: { id: string }[] }

describe('deleted pages: finding them and bringing them back elsewhere', () => {
  async function trashed() {
    const { own, company } = entered
    const [[room, shelf], rota, draft] = await Promise.all([
      (async () => {
        const room = (await employee.action<Made>('createPage', { parent: company, title: 'Archive Room' })).id
        return [room, (await employee.action<Made>('createPage', { parent: room, title: 'Shelf Plan' })).id] as const
      })(),
      colleague.action<Made>('createPage', { parent: company, title: 'Coffee Rota' }).then((p) => p.id),
      employee.action<Made>('createPage', { parent: own, title: 'Pantry Draft' }).then((p) => p.id),
    ])
    await employee.action('archivePage', { id: room })
    await colleague.action('archivePage', { id: rota })
    await employee.action('archivePage', { id: draft })
    return { own, company, room, shelf, rota, draft }
  }

  it('[S163] lists the deleted pages with who deleted them and where they were, found by title, person and space', async () => {
    const ids = await trashed()

    const [all, named, theirs, inOwn, colleagues] = await Promise.all([
      employee.action<Trash>('deletedPages', {}),
      employee.action<Trash>('deletedPages', { query: 'archive ROOM' }).then((t) => t.pages.map((p) => p.id)),
      employee.action<Trash>('deletedPages', { by: people.colleague.id }).then((t) => t.pages),
      employee.action<Trash>('deletedPages', { space: ids.own }).then((t) => t.pages),
      colleague.action<Trash>('deletedPages', {}),
    ])
    const ours = all.pages.filter((p) => [ids.room, ids.shelf, ids.rota, ids.draft].includes(p.id))
    expect(ours.map((p) => [p.title, p.trashedBy, p.space?.id, p.parent?.id, p.restorable])).toEqual([
      ['Pantry Draft', people.employee.id, ids.own, ids.own, true],
      ['Coffee Rota', people.colleague.id, ids.company, ids.company, true],
      ['Archive Room', people.employee.id, ids.company, ids.company, true],
    ])
    expect(all.people).toEqual(expect.arrayContaining([people.employee.id, people.colleague.id]))
    expect(all.spaces.map((s) => s.id)).toEqual(expect.arrayContaining([ids.own, ids.company]))

    expect(named).toContain(ids.room)
    expect(named).not.toContain(ids.rota)
    expect(theirs.map((p) => p.id)).toContain(ids.rota)
    expect(theirs.every((p) => p.trashedBy === people.colleague.id)).toBe(true)
    expect(inOwn.map((p) => p.id)).toContain(ids.draft)
    expect(inOwn.every((p) => p.space?.id === ids.own)).toBe(true)
    expect(colleagues.pages.map((p) => p.id)).not.toContain(ids.draft)
  })

  it('finds the pages deleted from inside one page, at any depth, and offers the pages they sat in', async () => {
    const { company } = entered
    const [[hall, desk, lamp], sign] = await Promise.all([
      (async () => {
        const hall = (await employee.action<Made>('createPage', { parent: company, title: 'Lobby Hall' })).id
        const desk = (await employee.action<Made>('createPage', { parent: hall, title: 'Lobby Desk' })).id
        return [hall, desk, (await employee.action<Made>('createPage', { parent: desk, title: 'Desk Lamp' })).id] as const
      })(),
      employee.action<Made>('createPage', { parent: company, title: 'Lobby Sign' }).then((p) => p.id),
    ])
    await Promise.all([employee.action('archivePage', { id: lamp }), employee.action('archivePage', { id: sign })])
    const inHall = await employee.action<Trash & { places: { id: string; title: string }[] }>('deletedPages', { in: hall })
    expect(inHall.pages.map((p) => p.id)).toEqual([lamp])
    expect(inHall.places).toEqual(expect.arrayContaining([{ id: hall, title: 'Lobby Hall' }, { id: desk, title: 'Lobby Desk' }]))
  })

  it('[S164] restores a deleted page into another place the person may change, with the pages deleted with it', async () => {
    const { company } = entered
    const [[room, shelf], wing] = await Promise.all([
      (async () => {
        const room = (await employee.action<Made>('createPage', { parent: company, title: 'Archive Room' })).id
        return [room, (await employee.action<Made>('createPage', { parent: room, title: 'Shelf Plan' })).id] as const
      })(),
      employee.action<Made>('createPage', { parent: company, title: 'Old Wing' }).then((p) => p.id),
    ])
    await employee.action('archivePage', { id: room })
    await employee.action('restorePage', { id: room, parent: wing })
    const [roomNow, shelfNow, deleted] = await Promise.all([
      employee.collection('pages').get(room),
      employee.collection('pages').get(shelf),
      employee.action<Trash>('deletedPages', {}),
    ])
    expect(roomNow).toMatchObject({ status: 'active', parent: wing })
    expect(shelfNow).toMatchObject({ status: 'active', parent: room })
    expect(deleted.pages.map((p) => p.id)).not.toContain(room)
  })

  it('[S164] restores a page into another place when the page it sat in is deleted too', async () => {
    const { company } = entered
    const wing = (await employee.action<Made>('createPage', { parent: company, title: 'Old Wing' })).id
    const keys = (await employee.action<Made>('createPage', { parent: wing, title: 'Wing Keys' })).id
    await employee.action('archivePage', { id: keys })
    await employee.action('archivePage', { id: wing })
    await expect(employee.action('restorePage', { id: keys })).rejects.toMatchObject({ status: 409 })

    const back = await employee.action<Made>('restorePage', { id: keys, parent: company })
    expect(back).toMatchObject({ status: 'active', parent: company })
    expect((await employee.collection('pages').get(keys))?.trashedBy ?? null).toBeNull()
  })

  it('[S164] refuses restoring into a place the person may not change, a deleted one or with a page deleted with others', async () => {
    const [ids, wing, viewOnly] = await Promise.all([
      trashed(),
      (async () => {
        const wing = (await employee.action<Made>('createPage', { parent: entered.company, title: 'Old Wing' })).id
        await employee.action('archivePage', { id: wing })
        return wing
      })(),
      client.action<Made>('createSpace', { title: 'Reception Notices', access: 'view' }).then((s) => s.id),
    ])
    await Promise.all([
      expect(employee.action('restorePage', { id: ids.shelf, parent: ids.company })).rejects.toMatchObject({ status: 409 }),
      expect(employee.action('restorePage', { id: ids.room, parent: ids.own })).rejects.toMatchObject({ status: 409 }),
      expect(employee.action('restorePage', { id: ids.room, parent: wing })).rejects.toMatchObject({ status: 409 }),
      expect(member.action('restorePage', { id: ids.draft, parent: ids.company })).rejects.toMatchObject({ status: 404 }),
      expect(member.action('restorePage', { id: ids.rota, parent: viewOnly })).rejects.toMatchObject({ status: 403 }),
    ])
  })
})
