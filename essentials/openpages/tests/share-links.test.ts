import { describe, expect, it } from 'vitest'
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

async function write(parent: string, title: string, body: string): Promise<Made> {
  const page = await employee.action<Made>('createPage', { parent, title })
  await employee.action('editPage', { id: page.id, body })
  return page
}

describe('share links', () => {
  async function gardenParty() {
    const entered = await employee.action<Entered>('enter', {})
    const plan = await write(entered.own, 'Garden Party Plan', '## When\n\nThe garden party is on the first Friday of June.')
    const budget = await write(plan.id, 'Garden Party Budget', '## Costs\n\nFood and music cost 900 euros.')
    const other = await write(entered.own, 'Garden Party Guest Gripes', '## Notes\n\nNot for the guests.')
    await employee.action('sharePage', { id: plan.id, viewers: [people.colleague.id] })
    await employee.action('addComment', { page: plan.id, text: 'Ask about the rain plan.' })
    const shared = await employee.action<Shared>('createShareLink', { page: plan.id })
    return { entered, plan, budget, other, shared }
  }

  it('[S85] lets anyone holding a link read the page and the pages inside it, and nothing about who the people are, the comments or the history', async () => {
    const { entered, plan, budget, other, shared } = await gardenParty()
    expect(shared.url).toMatch(/\/l\/obl_[A-Za-z0-9_-]{43}$/)
    expect((await employee.action<Links>('shareLinks', { page: plan.id })).links.map((l) => l.id)).toEqual([shared.link.id])

    const reader = createTestClient(app, { as: 'visitor', link: shared.url })
    const page = await reader.collection('pages').get(plan.id)
    expect(page).toMatchObject({ title: 'Garden Party Plan' })
    expect(page?.body).toContain('first Friday of June')
    for (const f of ['viewers', 'editors', 'viewerTeams', 'editorTeams', 'privateOf']) expect(page).not.toHaveProperty(f)
    expect(page?.createdBy).toBeNull()
    expect((await reader.collection('pages').get(budget.id))?.title).toBe('Garden Party Budget')
    expect((await reader.collection('pages').list()).map((p) => p.title).sort()).toEqual(['Garden Party Budget', 'Garden Party Plan'])
    expect((await reader.collection('pages').path(budget.id)).map((p) => p.id)).toEqual([plan.id])
    expect(await reader.collection('pages').get(other.id)).toBeNull()
    expect(await reader.collection('pages').get(entered.own)).toBeNull()
    await expect(reader.collection('comments').list()).rejects.toBeTruthy()
    await expect(reader.collection('revisions').list()).rejects.toBeTruthy()
    await expect(reader.collection('pages').list({ where: { viewers: people.colleague.id } })).rejects.toBeTruthy()
  })

  it('[S86] lets only someone who may change a page share or end its links, and reads nothing once a link ended or without one', async () => {
    const { plan, budget, other, shared } = await gardenParty()
    await expect(colleague.action('createShareLink', { page: plan.id })).rejects.toMatchObject({ status: 403 })
    await expect(colleague.action('shareLinks', { page: plan.id })).rejects.toMatchObject({ status: 403 })
    await expect(colleague.action('revokeShareLink', { id: shared.link.id, page: plan.id })).rejects.toMatchObject({ status: 403 })
    await expect(member.action('createShareLink', { page: plan.id })).rejects.toMatchObject({ status: 404 })
    expect((await createTestClient(app, { as: 'visitor' }).collection('pages').list().catch(() => [])).map((p) => p.title)).toEqual([])

    const linked = createTestClient(app, { as: 'visitor', link: shared.url })
    await employee.action('archivePage', { id: budget.id })
    expect(await linked.collection('pages').get(budget.id)).toBeNull()
    expect((await linked.collection('pages').list()).map((p) => p.title)).toEqual(['Garden Party Plan'])
    await employee.action('restorePage', { id: budget.id })
    expect((await linked.collection('pages').get(budget.id))?.title).toBe('Garden Party Budget')
    await employee.action('archivePage', { id: plan.id })
    expect(await linked.collection('pages').get(plan.id)).toBeNull()
    expect(await linked.collection('pages').get(budget.id)).toBeNull()
    expect(await linked.collection('pages').list()).toEqual([])
    await employee.action('restorePage', { id: plan.id })

    expect(await employee.action('revokeShareLink', { id: shared.link.id, page: plan.id })).toEqual({ revoked: true })
    const reader = createTestClient(app, { as: 'visitor', link: shared.url })
    expect(await reader.collection('pages').get(plan.id).catch(() => null)).toBeNull()
    expect((await employee.action<Links>('shareLinks', { page: plan.id })).links[0]?.revokedAt).toBeTruthy()

    await employee.action('archivePage', { id: other.id })
    await expect(employee.action('createShareLink', { page: other.id })).rejects.toMatchObject({ status: 409 })
  })
})
