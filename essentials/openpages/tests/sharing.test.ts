import { describe, expect, it } from 'vitest'
import { TEST_TEAMS } from '@openbase/app-sdk/testing'
import { as, client, people } from './helpers'

type Entered = { own: string; company: string | null }
type Made = { id: string; slug: string; parent: string | null }
type Sharing = { viewers: string[]; viewerTeams: string[]; editors: string[]; editorTeams: string[] }

const employee = as('employee')
const colleague = as('colleague')
const member = as('member')

describe('sharing a page', () => {
  async function offsite() {
    const own = (await employee.action<Entered>('enter', {})).own
    const plan = await employee.action<Made>('createPage', { parent: own, title: 'Offsite Plan' })
    const budget = (await employee.action<Made>('createPage', { parent: plan.id, title: 'Offsite Budget' })).id
    await employee.action('editPage', { id: plan.id, body: '## Where\n\nThe offsite is in Lisbon.' })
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
    expect((await colleague.collection('pages').get(ids.plan))?.body).toContain('Lisbon')
    expect((await colleague.collection('pages').get(ids.budget))?.title).toBe('Offsite Budget')
    expect(await colleague.collection('pages').get(ids.own)).toBeNull()
    expect((await colleague.action<{ path: unknown[] }>('pageView', { id: ids.budget })).path).toHaveLength(1)
    expect((await colleague.collection('revisions').list({ where: { page: ids.plan } })).length).toBeGreaterThan(0)

    await expect(colleague.action('editPage', { id: ids.plan, body: '## Where\n\nSomewhere else.' })).rejects.toMatchObject({ status: 403 })
    await expect(colleague.action('createPage', { parent: ids.plan, title: 'Sneaked In' })).rejects.toMatchObject({ status: 403 })
    expect(await member.collection('pages').get(ids.plan)).toBeNull()
  })

  it('[S49] refuses sharing by someone who may only view the page', async () => {
    const ids = await sharedOffsite()
    await expect(colleague.action('sharePage', { id: ids.plan, editors: [people.colleague.id] })).rejects.toMatchObject({ status: 403 })
    await expect(colleague.action('archivePage', { id: ids.plan })).rejects.toMatchObject({ status: 403 })
    await expect(member.action('sharePage', { id: ids.plan, viewers: [people.member.id] })).rejects.toMatchObject({ status: 404 })
  })

  it('[S48] lets a team edit a page shared with it', async () => {
    const ids = await sharedOffsite()
    const shared = await employee.action<Sharing>('sharePage', { id: ids.plan, editorTeams: [TEST_TEAMS.team.id] })
    expect(shared).toMatchObject({ viewers: [people.colleague.id], editorTeams: [TEST_TEAMS.team.id] })
    await member.action('editPage', { id: ids.budget, body: '## Total\n\nThe budget is 12,000 euros.' })
    expect((await employee.collection('pages').get(ids.budget))?.body).toContain('12,000')
    expect(await client.collection('pages').get(ids.plan)).toBeNull()
  })

  it('[S50] closes the page at once to people taken off it', async () => {
    const ids = await sharedOffsite()
    await employee.action('sharePage', { id: ids.plan, editorTeams: [TEST_TEAMS.team.id] })
    expect((await member.collection('pages').get(ids.budget))?.title).toBe('Offsite Budget')
    const shared = await employee.action<Sharing>('sharePage', { id: ids.plan, viewers: [], editorTeams: [] })
    expect(shared).toMatchObject({ viewers: [], editorTeams: [] })
    for (const other of [colleague, member]) {
      expect(await other.collection('pages').get(ids.plan)).toBeNull()
      expect(await other.collection('pages').get(ids.budget)).toBeNull()
      expect((await other.collection('pages').list({ where: { slug: ids.slug } })).length).toBe(0)
    }
    expect((await employee.collection('pages').get(ids.budget))?.title).toBe('Offsite Budget')
  })

  it('lets people who can edit change a page but not share it, as Notion\'s "Can edit" next to "Full access"', async () => {
    const ids = await offsite()
    const shared = await employee.action<Sharing & { contributors: string[]; mayShare: boolean }>('sharePage', { id: ids.plan, contributors: [people.colleague.id] })
    expect([shared.contributors, shared.mayShare]).toEqual([[people.colleague.id], true])
    await colleague.action('editPage', { id: ids.budget, body: '## Total\n\nThe budget is 13,000 euros.' })
    expect((await colleague.action<{ sharing: { mayShare: boolean } }>('pageView', { id: ids.plan })).sharing.mayShare).toBe(false)
    await expect(colleague.action('sharePage', { id: ids.plan, viewers: [people.member.id] })).rejects.toMatchObject({ status: 403 })
    await expect(colleague.action('sharePage', { id: ids.budget, viewers: [people.member.id] })).rejects.toMatchObject({ status: 403 })
    await expect(colleague.action('createShareLink', { page: ids.plan })).rejects.toMatchObject({ status: 403 })
    await employee.action('sharePage', { id: ids.plan, contributors: [], editors: [people.colleague.id] })
    await colleague.action('sharePage', { id: ids.budget, viewers: [people.member.id] })
    expect((await member.collection('pages').get(ids.budget))?.title).toBe('Offsite Budget')
    await employee.action('sharePage', { id: ids.plan, editors: [] })
    await employee.action('sharePage', { id: ids.budget, viewers: [] })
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
