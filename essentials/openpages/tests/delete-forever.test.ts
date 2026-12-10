import { beforeAll, describe, expect, it } from 'vitest'
import { as, client, people, prepared, settle } from './helpers'

type Entered = { own: string; company: string | null }
type Made = { id: string }
type Deleted = { pages: { id: string; erasable: boolean; restorable: boolean }[]; days: number; admin: boolean }

const employee = as('employee')
const colleague = as('colleague')
const member = as('member')

async function gone(id: string): Promise<void> {
  const [page, deleted] = await Promise.all([client.collection('pages').get(id), client.collection('pages').list({ deleted: true, where: { id }, limit: 1 })])
  expect(page).toBeNull()
  expect(deleted).toEqual([])
}

const create = async (parent: string, title: string) => (await employee.action<Made>('createPage', { parent, title })).id

describe('deleting pages forever', () => {
  let company = ''
  let own = ''
  beforeAll(async () => {
    const [admin, mine] = await Promise.all([client.action<Entered>('enter', {}), employee.action<Entered>('enter', {})])
    company = admin.company ?? ''
    own = mine.own
  })

  describe('with the pages inside it', () => {
    const made = prepared(async () => {
      const plan = await create(company, 'Retreat Plan')
      const budget = await create(plan, 'Retreat Budget')
      const [revisions] = await Promise.all([
        client.collection('revisions').list({ where: { page: budget } }),
        member.action('addComment', { page: budget, text: 'Too expensive?' }),
        member.action('favorite', { page: budget, on: true }),
        member.action('visit', { page: budget }),
        colleague.action('follow', { page: budget, on: true }),
      ])
      return { plan, budget, revisions: revisions.length }
    })

    it('lists a page in the trash as one its owner may restore or delete for good, for the days the workspace keeps it, and deletes it for good with the pages inside it, their versions, comments, and the favourites, visits and follows of others', async () => {
      const { plan, budget } = made
      expect(made.revisions).toBeGreaterThan(0)
      await employee.action('archivePage', { id: plan })
      const trash = await employee.action<Deleted>('deletedPages', {})
      expect(trash.pages.find((p) => p.id === plan)).toMatchObject({ restorable: true, erasable: true })
      expect(trash.days).toBe(30)

      expect(await employee.action('deleteForever', { ids: [plan] })).toEqual({ deleted: [plan] })
      await settle()
      const [, , revisionsAfter, comments, trashAfter, favorites, visits, follows] = await Promise.all([
        gone(plan),
        gone(budget),
        client.collection('revisions').list({ where: { page: budget } }),
        client.collection('comments').list({ where: { page: budget } }),
        employee.action<Deleted>('deletedPages', {}),
        member.action('favorites', {}),
        member.collection('visits').list({ where: { page: budget } }),
        colleague.collection('follows').list({ where: { page: budget } }),
      ])
      expect(revisionsAfter).toEqual([])
      expect(comments).toEqual([])
      expect(trashAfter.pages.some((p) => p.id === plan)).toBe(false)
      expect(favorites).toEqual({ pages: [] })
      expect(visits).toEqual([])
      expect(follows).toEqual([])
    })
  })

  const memo = prepared(async () => {
    const draft = await create(own, 'Draft Memo')
    const [inner] = await Promise.all([create(draft, 'Draft Annex'), employee.action('sharePage', { id: draft, contributors: [people.colleague.id] })])
    return { draft, inner }
  })

  it('deletes forever only pages in the trash, deleted on their own, by people with full access', async () => {
    const { draft, inner } = memo
    await expect(employee.action('deleteForever', { ids: [draft] })).rejects.toMatchObject({ status: 409 })
    await employee.action('archivePage', { id: draft })
    const [trash] = await Promise.all([
      colleague.action<Deleted>('deletedPages', {}),
      expect(employee.action('deleteForever', { ids: [inner] })).rejects.toMatchObject({ status: 409 }),
      expect(colleague.action('deleteForever', { ids: [draft] })).rejects.toMatchObject({ status: 403 }),
      expect(member.action('deleteForever', { ids: [draft] })).rejects.toMatchObject({ status: 404 }),
    ])
    expect(trash.pages.find((p) => p.id === draft)).toMatchObject({ restorable: true, erasable: false })
  })

  const trashed = prepared(async () => {
    const [[draft, inner], shared] = await Promise.all([
      (async () => {
        const draft = await create(own, 'Draft Memo')
        const inner = await create(draft, 'Draft Annex')
        await employee.action('archivePage', { id: draft })
        return [draft, inner] as const
      })(),
      (async () => {
        const shared = await create(company, 'Shared Notes')
        await employee.action('archivePage', { id: shared })
        return shared
      })(),
    ])
    return { draft, inner, shared }
  })

  it('lets admins and people with full access delete a page in the trash for good, with the pages inside it', async () => {
    const { draft, inner, shared } = trashed
    const [byAdmin, byOwner] = await Promise.all([client.action('deleteForever', { ids: [shared] }), employee.action('deleteForever', { ids: [draft] })])
    expect(byAdmin).toEqual({ deleted: [shared] })
    expect(byOwner).toEqual({ deleted: [draft] })
    await settle()
    await Promise.all([shared, draft, inner].map(gone))
  })

  const agendas = prepared(async () => {
    const [old, kept] = await Promise.all([create(company, 'Old Agenda'), create(company, 'Kept Agenda')])
    await Promise.all([employee.action('archivePage', { id: old }), employee.action('archivePage', { id: kept })])
    return { old, kept }
  })

  it('empties the trash after the days the workspace keeps pages, and leaves a restored page alone', async () => {
    const { old, kept } = agendas
    await employee.action('restorePage', { id: kept })

    await Promise.all([client.triggers.fire('dropPublished', `emptyTrash:${old}`), client.triggers.fire('dropPublished', `emptyTrash:${kept}`)])
    await settle()
    const [, page] = await Promise.all([gone(old), employee.collection('pages').get(kept)])
    expect(page?.status).toBe('active')
  })

  it('[S178] lets workspace admins choose how long pages stay in the trash', async () => {
    await expect(employee.action('setTrashDays', { days: 7 })).rejects.toMatchObject({ status: 403 })
    try {
      expect(await client.action('setTrashDays', { days: 90 })).toEqual({ days: 90 })
      const [mine, admins] = await Promise.all([employee.action<Deleted>('deletedPages', {}), client.action<Deleted>('deletedPages', {})])
      expect(mine).toMatchObject({ days: 90, admin: false })
      expect(admins).toMatchObject({ days: 90, admin: true })
    } finally {
      await client.action('setTrashDays', { days: 30 })
    }
  })
})
