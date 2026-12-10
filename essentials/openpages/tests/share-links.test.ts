import { beforeAll, describe, expect, it } from 'vitest'
import { createTestClient } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { as, people, prepared } from './helpers'

type Entered = { own: string; company: string | null }
type Made = { id: string; title: string }
type Shared = { url: string; link: { id: string } }
type Links = { links: { id: string; revokedAt: string | null }[] }

const employee = as('employee')
const colleague = as('colleague')
const member = as('member')

let entered: Entered = { own: '', company: null }
beforeAll(async () => {
  entered = await employee.action<Entered>('enter', {})
})

const create = (parent: string, title: string) => employee.action<Made>('createPage', { parent, title })
const edit = (id: string, body: string) => employee.action('editPage', { id, body })

describe('share links', () => {
  async function gardenParty() {
    const [plan, other] = await Promise.all([create(entered.own, 'Garden Party Plan'), create(entered.own, 'Garden Party Guest Gripes')])
    const [budget, shared] = await Promise.all([
      create(plan.id, 'Garden Party Budget'),
      employee.action<Shared>('createShareLink', { page: plan.id }),
      edit(plan.id, '## When\n\nThe garden party is on the first Friday of June.'),
    ])
    return { plan, budget, other, shared }
  }

  const shareWithColleague = (plan: Made) => employee.action('sharePage', { id: plan.id, viewers: [people.colleague.id] })

  const parties = prepared(async () => {
    const [reading, telling, ended] = await Promise.all([
      gardenParty(),
      gardenParty().then(async (party) => {
        await Promise.all([employee.action('addComment', { page: party.plan.id, text: 'Ask about the rain plan.' }), shareWithColleague(party.plan)])
        return party
      }),
      gardenParty(),
    ])
    return { reading, telling, ended }
  })

  it('[S85] [S86] lets anyone holding a link read the page and the pages inside it, but no page inside while it is in the trash', async () => {
    const { plan, budget, other, shared } = parties.reading
    expect(shared.url).toMatch(/\/l\/obl_[A-Za-z0-9_-]{43}$/)

    const reader = createTestClient(app, { as: 'visitor', link: shared.url })
    const [links, page, inside, listed, path] = await Promise.all([
      employee.action<Links>('shareLinks', { page: plan.id }),
      reader.collection('pages').get(plan.id),
      reader.collection('pages').get(budget.id),
      reader.collection('pages').list(),
      reader.collection('pages').path(budget.id),
      expect(reader.collection('pages').get(other.id)).resolves.toBeNull(),
      expect(reader.collection('pages').get(entered.own)).resolves.toBeNull(),
    ])
    expect(links.links.map((l) => l.id)).toEqual([shared.link.id])
    expect(page).toMatchObject({ title: 'Garden Party Plan' })
    expect(page?.body).toContain('first Friday of June')
    expect(inside?.title).toBe('Garden Party Budget')
    expect(listed.map((p) => p.title).sort()).toEqual(['Garden Party Budget', 'Garden Party Plan'])
    expect(path.map((p) => p.id)).toEqual([plan.id])

    await employee.action('archivePage', { id: budget.id })
    const [gone, left] = await Promise.all([reader.collection('pages').get(budget.id), reader.collection('pages').list()])
    expect(gone).toBeNull()
    expect(left.map((p) => p.title)).toEqual(['Garden Party Plan'])
    await employee.action('restorePage', { id: budget.id })
    expect((await reader.collection('pages').get(budget.id))?.title).toBe('Garden Party Budget')
  })

  it('[S85] [S86] tells a link nothing about the people, comments or history, lets only someone who may change a page share it, and reads nothing once the page went to the trash', async () => {
    const { plan, budget, shared } = parties.telling

    const reader = createTestClient(app, { as: 'visitor', link: shared.url })
    const [page] = await Promise.all([
      reader.collection('pages').get(plan.id),
      expect(reader.collection('comments').list()).rejects.toBeTruthy(),
      expect(reader.collection('revisions').list()).rejects.toBeTruthy(),
      expect(reader.collection('pages').list({ where: { viewers: people.colleague.id } })).rejects.toBeTruthy(),
      expect(colleague.action('createShareLink', { page: plan.id })).rejects.toMatchObject({ status: 403 }),
      expect(colleague.action('shareLinks', { page: plan.id })).rejects.toMatchObject({ status: 403 }),
      expect(colleague.action('revokeShareLink', { id: shared.link.id, page: plan.id })).rejects.toMatchObject({ status: 403 }),
      expect(member.action('createShareLink', { page: plan.id })).rejects.toMatchObject({ status: 404 }),
      expect(createTestClient(app, { as: 'visitor' }).collection('pages').list().catch(() => []).then((pages) => pages.map((p) => p.title))).resolves.toEqual([]),
    ])
    for (const f of ['viewers', 'editors', 'viewerTeams', 'editorTeams', 'privateOf']) expect(page).not.toHaveProperty(f)
    expect(page?.createdBy).toBeNull()

    await employee.action('archivePage', { id: plan.id })
    await Promise.all([
      expect(reader.collection('pages').get(plan.id)).resolves.toBeNull(),
      expect(reader.collection('pages').get(budget.id)).resolves.toBeNull(),
      expect(reader.collection('pages').list()).resolves.toEqual([]),
      expect(employee.action('createShareLink', { page: plan.id })).rejects.toMatchObject({ status: 409 }),
    ])
  })

  it('[S86] reads nothing once a link ended', async () => {
    const { plan, shared } = parties.ended
    expect(await employee.action('revokeShareLink', { id: shared.link.id, page: plan.id })).toEqual({ revoked: true })
    const reader = createTestClient(app, { as: 'visitor', link: shared.url })
    const [read, links] = await Promise.all([reader.collection('pages').get(plan.id).catch(() => null), employee.action<Links>('shareLinks', { page: plan.id })])
    expect(read).toBeNull()
    expect(links.links[0]?.revokedAt).toBeTruthy()
  })
})
