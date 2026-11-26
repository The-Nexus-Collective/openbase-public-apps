import { describe, expect, it } from 'vitest'
import { as, client, people, settle } from './helpers'

type Entered = { own: string; company: string | null }
type Made = { id: string }
type Deleted = { pages: { id: string; erasable: boolean; restorable: boolean }[]; days: number; admin: boolean }

const employee = as('employee')
const colleague = as('colleague')
const member = as('member')

async function gone(id: string): Promise<void> {
  expect(await client.collection('pages').get(id)).toBeNull()
  expect((await client.collection('pages').list({ deleted: true, limit: 500 })).some((p) => p.id === id)).toBe(false)
}

describe('deleting pages forever', () => {
  const company = async () => (await client.action<Entered>('enter', {})).company ?? ''

  it('deletes a page in the trash for good with the pages inside it, their versions and comments', async () => {
    const ids = { company: await company(), plan: '', budget: '' }
    ids.plan = (await employee.action<Made>('createPage', { parent: ids.company, title: 'Retreat Plan' })).id
    ids.budget = (await employee.action<Made>('createPage', { parent: ids.plan, title: 'Retreat Budget' })).id
    await member.action('addComment', { page: ids.budget, text: 'Too expensive?' })
    await settle()
    expect((await client.collection('revisions').list({ where: { page: ids.budget } })).length).toBeGreaterThan(0)

    await employee.action('archivePage', { id: ids.plan })
    const trash = await employee.action<Deleted>('deletedPages', {})
    expect(trash.pages.find((p) => p.id === ids.plan)).toMatchObject({ restorable: true, erasable: true })
    expect(trash.days).toBe(30)

    expect(await employee.action('deleteForever', { ids: [ids.plan] })).toEqual({ deleted: [ids.plan] })
    await settle()
    for (const id of [ids.plan, ids.budget]) await gone(id)
    expect(await client.collection('revisions').list({ where: { page: ids.budget } })).toEqual([])
    expect(await client.collection('comments').list({ where: { page: ids.budget } })).toEqual([])
    expect((await employee.action<Deleted>('deletedPages', {})).pages.some((p) => p.id === ids.plan)).toBe(false)
  })

  it('lets the favourites, visits and follows of others go with a page deleted for good', async () => {
    const page = (await employee.action<Made>('createPage', { parent: await company(), title: 'Retreat Menu' })).id
    await member.action('favorite', { page, on: true })
    await member.action('visit', { page })
    await colleague.action('follow', { page, on: true })
    await employee.action('archivePage', { id: page })
    await employee.action('deleteForever', { ids: [page] })
    await settle()
    expect(await member.action('favorites', {})).toEqual({ pages: [] })
    expect(await member.collection('visits').list({ where: { page } })).toEqual([])
    expect(await colleague.collection('follows').list({ where: { page } })).toEqual([])
  })

  it('deletes forever only pages in the trash, deleted on their own, by people with full access or admins', async () => {
    const own = (await employee.action<Entered>('enter', {})).own
    const draft = (await employee.action<Made>('createPage', { parent: own, title: 'Draft Memo' })).id
    const inner = (await employee.action<Made>('createPage', { parent: draft, title: 'Draft Annex' })).id
    await employee.action('sharePage', { id: draft, contributors: [people.colleague.id] })
    await expect(employee.action('deleteForever', { ids: [draft] })).rejects.toMatchObject({ status: 409 })
    await employee.action('archivePage', { id: draft })
    await expect(employee.action('deleteForever', { ids: [inner] })).rejects.toMatchObject({ status: 409 })
    expect((await colleague.action<Deleted>('deletedPages', {})).pages.find((p) => p.id === draft)).toMatchObject({ restorable: true, erasable: false })
    await expect(colleague.action('deleteForever', { ids: [draft] })).rejects.toMatchObject({ status: 403 })
    await expect(member.action('deleteForever', { ids: [draft] })).rejects.toMatchObject({ status: 404 })

    const shared = (await employee.action<Made>('createPage', { parent: await company(), title: 'Shared Notes' })).id
    await employee.action('archivePage', { id: shared })
    expect(await client.action('deleteForever', { ids: [shared] })).toEqual({ deleted: [shared] })
    expect(await employee.action('deleteForever', { ids: [draft] })).toEqual({ deleted: [draft] })
    await settle()
    for (const id of [shared, draft, inner]) await gone(id)
  })

  it('empties the trash after the days the workspace keeps pages, and leaves a restored page alone', async () => {
    const parent = await company()
    const old = (await employee.action<Made>('createPage', { parent, title: 'Old Agenda' })).id
    const kept = (await employee.action<Made>('createPage', { parent, title: 'Kept Agenda' })).id
    await employee.action('archivePage', { id: old })
    await employee.action('archivePage', { id: kept })
    await employee.action('restorePage', { id: kept })

    await client.triggers.fire('dropPublished', `emptyTrash:${old}`)
    await client.triggers.fire('dropPublished', `emptyTrash:${kept}`)
    await settle()
    await gone(old)
    expect((await employee.collection('pages').get(kept))?.status).toBe('active')
  })

  it('[S178] lets workspace admins choose how long pages stay in the trash', async () => {
    await expect(employee.action('setTrashDays', { days: 7 })).rejects.toMatchObject({ status: 403 })
    try {
      expect(await client.action('setTrashDays', { days: 90 })).toEqual({ days: 90 })
      expect(await employee.action<Deleted>('deletedPages', {})).toMatchObject({ days: 90, admin: false })
      expect(await client.action<Deleted>('deletedPages', {})).toMatchObject({ days: 90, admin: true })
    } finally {
      await client.action('setTrashDays', { days: 30 })
    }
  })
})
