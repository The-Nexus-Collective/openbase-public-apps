import { beforeAll, describe, expect, it } from 'vitest'
import { createTestClient } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { as, people } from './helpers'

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

  it('[S85] lets anyone holding a link read the page and the pages inside it', async () => {
    const { plan, budget, other, shared } = await gardenParty()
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
  })

  it('[S85] tells anyone holding a link nothing about who the people are, the comments or the history', async () => {
    const { plan, shared } = await gardenParty()
    await Promise.all([employee.action('addComment', { page: plan.id, text: 'Ask about the rain plan.' }), shareWithColleague(plan)])

    const reader = createTestClient(app, { as: 'visitor', link: shared.url })
    const [page] = await Promise.all([
      reader.collection('pages').get(plan.id),
      expect(reader.collection('comments').list()).rejects.toBeTruthy(),
      expect(reader.collection('revisions').list()).rejects.toBeTruthy(),
      expect(reader.collection('pages').list({ where: { viewers: people.colleague.id } })).rejects.toBeTruthy(),
    ])
    for (const f of ['viewers', 'editors', 'viewerTeams', 'editorTeams', 'privateOf']) expect(page).not.toHaveProperty(f)
    expect(page?.createdBy).toBeNull()
  })

  it('[S86] lets only someone who may change a page share or end its links, and reads nothing without one', async () => {
    const { plan, shared } = await gardenParty()
    await shareWithColleague(plan)
    await Promise.all([
      expect(colleague.action('createShareLink', { page: plan.id })).rejects.toMatchObject({ status: 403 }),
      expect(colleague.action('shareLinks', { page: plan.id })).rejects.toMatchObject({ status: 403 }),
      expect(colleague.action('revokeShareLink', { id: shared.link.id, page: plan.id })).rejects.toMatchObject({ status: 403 }),
      expect(member.action('createShareLink', { page: plan.id })).rejects.toMatchObject({ status: 404 }),
      expect(createTestClient(app, { as: 'visitor' }).collection('pages').list().catch(() => []).then((pages) => pages.map((p) => p.title))).resolves.toEqual([]),
    ])
  })

  it('[S86] reads no page inside that went to the trash', async () => {
    const { budget, shared } = await gardenParty()
    const linked = createTestClient(app, { as: 'visitor', link: shared.url })
    await employee.action('archivePage', { id: budget.id })
    const [gone, listed] = await Promise.all([linked.collection('pages').get(budget.id), linked.collection('pages').list()])
    expect(gone).toBeNull()
    expect(listed.map((p) => p.title)).toEqual(['Garden Party Plan'])
  })

  it('[S86] reads a page inside again once restored from the trash', async () => {
    const { budget, shared } = await gardenParty()
    const linked = createTestClient(app, { as: 'visitor', link: shared.url })
    await employee.action('archivePage', { id: budget.id })
    await employee.action('restorePage', { id: budget.id })
    expect((await linked.collection('pages').get(budget.id))?.title).toBe('Garden Party Budget')
  })

  it('[S86] reads nothing once the shared page went to the trash', async () => {
    const { plan, budget, shared } = await gardenParty()
    const linked = createTestClient(app, { as: 'visitor', link: shared.url })
    await employee.action('archivePage', { id: plan.id })
    await Promise.all([
      expect(linked.collection('pages').get(plan.id)).resolves.toBeNull(),
      expect(linked.collection('pages').get(budget.id)).resolves.toBeNull(),
      expect(linked.collection('pages').list()).resolves.toEqual([]),
    ])
  })

  it('[S86] reads nothing once a link ended', async () => {
    const { plan, shared } = await gardenParty()
    expect(await employee.action('revokeShareLink', { id: shared.link.id, page: plan.id })).toEqual({ revoked: true })
    const reader = createTestClient(app, { as: 'visitor', link: shared.url })
    const [read, links] = await Promise.all([reader.collection('pages').get(plan.id).catch(() => null), employee.action<Links>('shareLinks', { page: plan.id })])
    expect(read).toBeNull()
    expect(links.links[0]?.revokedAt).toBeTruthy()
  })

  it('[S86] shares no page in the trash', async () => {
    const other = await create(entered.own, 'Garden Party Guest Gripes')
    await employee.action('archivePage', { id: other.id })
    await expect(employee.action('createShareLink', { page: other.id })).rejects.toMatchObject({ status: 409 })
  })
})
