import { beforeAll, describe, expect, it } from 'vitest'
import { TEST_TEAMS } from '@openbase/app-sdk/testing'
import { as, client, people } from './helpers'

type Entered = { own: string; company: string | null }
type Made = { id: string; slug: string; parent: string | null }
type Sharing = { viewers: string[]; viewerTeams: string[]; editors: string[]; editorTeams: string[] }

const employee = as('employee')
const colleague = as('colleague')
const member = as('member')

describe('sharing a page', () => {
  let entered: Promise<string> | undefined
  const ownSpace = () => (entered ??= employee.action<Entered>('enter', {}).then((e) => e.own))
  beforeAll(async () => {
    await ownSpace()
  })

  async function offsite() {
    const own = await ownSpace()
    const plan = await employee.action<Made>('createPage', { parent: own, title: 'Offsite Plan' })
    const [budget] = await Promise.all([
      employee.action<Made>('createPage', { parent: plan.id, title: 'Offsite Budget' }).then((m) => m.id),
      employee.action('editPage', { id: plan.id, body: '## Where\n\nThe offsite is in Lisbon.' }),
    ])
    return { own, plan: plan.id, slug: plan.slug, budget }
  }

  async function sharedOffsite() {
    const ids = await offsite()
    await employee.action('sharePage', { id: ids.plan, viewers: [people.colleague.id] })
    return ids
  }

  it('[S47] opens a shared page and everything inside it to a viewer, and nothing above it', async () => {
    const ids = await offsite()
    expect(await colleague.collection('pages').get(ids.plan)).toBeNull()

    const shared = await employee.action<Sharing>('sharePage', { id: ids.plan, viewers: [people.colleague.id] })
    expect(shared.viewers).toEqual([people.colleague.id])
    const [plan, budget, own, view, revisions, memberPlan] = await Promise.all([
      colleague.collection('pages').get(ids.plan),
      colleague.collection('pages').get(ids.budget),
      colleague.collection('pages').get(ids.own),
      colleague.action<{ path: unknown[] }>('pageView', { id: ids.budget }),
      colleague.collection('revisions').list({ where: { page: ids.plan } }),
      member.collection('pages').get(ids.plan),
    ])
    expect(plan?.body).toContain('Lisbon')
    expect(budget?.title).toBe('Offsite Budget')
    expect(own).toBeNull()
    expect(view.path).toHaveLength(1)
    expect(revisions.length).toBeGreaterThan(0)

    await Promise.all([
      expect(colleague.action('editPage', { id: ids.plan, body: '## Where\n\nSomewhere else.' })).rejects.toMatchObject({ status: 403 }),
      expect(colleague.action('createPage', { parent: ids.plan, title: 'Sneaked In' })).rejects.toMatchObject({ status: 403 }),
    ])
    expect(memberPlan).toBeNull()
  })

  it('[S904] gives the owner and a viewer just enough to start showing a locked page, and refuses anyone it is not shared with', async () => {
    const ids = await sharedOffsite()
    await employee.action('setPageOptions', { id: ids.plan, fullWidth: true, locked: true })
    type Basics = { id: string; kind: string; status: string; content: { id: string } | null; title: string; locked: boolean; fullWidth: boolean; access: { read: boolean; write: boolean } }
    const [own, viewed] = await Promise.all([employee.action<Basics>('pageBasics', { id: ids.plan }), colleague.action<Basics>('pageBasics', { id: ids.plan })])
    expect(own).toMatchObject({ id: ids.plan, kind: 'page', status: 'active', title: 'Offsite Plan', locked: true, fullWidth: true, access: { read: true, write: true } })
    expect(own.content?.id).toBeTruthy()
    expect(viewed).toMatchObject({ id: ids.plan, title: 'Offsite Plan', locked: true, access: { read: true, write: false } })
    expect(viewed.content?.id).toBe(own.content?.id)
    await expect(member.action('pageBasics', { id: ids.plan })).rejects.toMatchObject({ status: 404 })
  })

  it('[S49] refuses sharing by someone who may only view the page', async () => {
    const ids = await sharedOffsite()
    await Promise.all([
      expect(colleague.action('sharePage', { id: ids.plan, editors: [people.colleague.id] })).rejects.toMatchObject({ status: 403 }),
      expect(colleague.action('archivePage', { id: ids.plan })).rejects.toMatchObject({ status: 403 }),
      expect(member.action('sharePage', { id: ids.plan, viewers: [people.member.id] })).rejects.toMatchObject({ status: 404 }),
    ])
  })

  it('[S48] lets a team edit a page shared with it', async () => {
    const ids = await sharedOffsite()
    const shared = await employee.action<Sharing>('sharePage', { id: ids.plan, editorTeams: [TEST_TEAMS.team.id] })
    expect(shared).toMatchObject({ viewers: [people.colleague.id], editorTeams: [TEST_TEAMS.team.id] })
    await member.action('editPage', { id: ids.budget, body: '## Total\n\nThe budget is 12,000 euros.' })
    const [budget, adminPlan] = await Promise.all([employee.collection('pages').get(ids.budget), client.collection('pages').get(ids.plan)])
    expect(budget?.body).toContain('12,000')
    expect(adminPlan).toBeNull()
  })

  it('[S50] closes the page at once to people taken off it', async () => {
    const ids = await offsite()
    await employee.action('sharePage', { id: ids.plan, viewers: [people.colleague.id], editorTeams: [TEST_TEAMS.team.id] })
    expect((await member.collection('pages').get(ids.budget))?.title).toBe('Offsite Budget')
    const shared = await employee.action<Sharing>('sharePage', { id: ids.plan, viewers: [], editorTeams: [] })
    expect(shared).toMatchObject({ viewers: [], editorTeams: [] })
    const [budget, ...seen] = await Promise.all([
      employee.collection('pages').get(ids.budget),
      ...[colleague, member].map(async (other) => Promise.all([other.collection('pages').get(ids.plan), other.collection('pages').get(ids.budget), other.collection('pages').list({ where: { slug: ids.slug } })])),
    ])
    for (const [plan, inside, bySlug] of seen) {
      expect(plan).toBeNull()
      expect(inside).toBeNull()
      expect(bySlug.length).toBe(0)
    }
    expect(budget?.title).toBe('Offsite Budget')
  })

  it('lets people who can edit change a page but not share it, as Notion\'s "Can edit" next to "Full access"', async () => {
    const ids = await offsite()
    const shared = await employee.action<Sharing & { contributors: string[]; mayShare: boolean }>('sharePage', { id: ids.plan, contributors: [people.colleague.id] })
    expect([shared.contributors, shared.mayShare]).toEqual([[people.colleague.id], true])
    await colleague.action('editPage', { id: ids.budget, body: '## Total\n\nThe budget is 13,000 euros.' })
    const [view] = await Promise.all([
      colleague.action<{ sharing: { mayShare: boolean } }>('pageView', { id: ids.plan }),
      expect(colleague.action('sharePage', { id: ids.plan, viewers: [people.member.id] })).rejects.toMatchObject({ status: 403 }),
      expect(colleague.action('sharePage', { id: ids.budget, viewers: [people.member.id] })).rejects.toMatchObject({ status: 403 }),
      expect(colleague.action('createShareLink', { page: ids.plan })).rejects.toMatchObject({ status: 403 }),
    ])
    expect(view.sharing.mayShare).toBe(false)
  })

  it('lets people with full access share a page inside it, as Notion\'s "Full access" next to "Can edit"', async () => {
    const ids = await offsite()
    await employee.action('sharePage', { id: ids.plan, contributors: [], editors: [people.colleague.id] })
    await colleague.action('sharePage', { id: ids.budget, viewers: [people.member.id] })
    expect((await member.collection('pages').get(ids.budget))?.title).toBe('Offsite Budget')
  })

  it('labels the page header with who reaches the page: only me, the people it is shared with, or everyone in the workspace', async () => {
    const { own, company } = await employee.action<Entered>('enter', {})
    const reach = async (id: string) => (await employee.action<{ sharing: { reach: string } }>('pageView', { id })).sharing.reach
    const [note, rules] = await Promise.all([employee.action<Made>('createPage', { parent: own, title: 'Desk Note' }), employee.action<Made>('createPage', { parent: company, title: 'Desk Rules' })])
    expect(await Promise.all([reach(note.id), reach(rules.id)])).toEqual(['private', 'workspace'])
    await employee.action('sharePage', { id: note.id, viewers: [people.colleague.id] })
    expect(await reach(note.id)).toBe('shared')
  })
})
