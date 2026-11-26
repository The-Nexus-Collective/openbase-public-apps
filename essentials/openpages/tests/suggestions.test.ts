import { beforeAll, describe, expect, it } from 'vitest'
import { suggestedValue } from '../shared/blocks/suggestions'
import type { Block, Envelope, Inline } from '../shared/blocks/types'
import { as, people, settle } from './helpers'

type Entered = { own: string; company: string | null }
type Pending = { suggestions: { id: string; block: string; by: string; base: Inline[]; content: Inline[]; mine: boolean }[] }

const employee = as('employee')
const colleague = as('colleague')
const manager = as('manager')

let place = ''

beforeAll(async () => {
  const { own } = await employee.action<Entered>('enter', {})
  place = (await employee.action<{ id: string }>('createPage', { parent: own, title: 'Suggestions' })).id
  await employee.action('sharePage', { id: place, commenters: [people.colleague.id], viewers: [people.manager.id] })
})

async function blocksOf(id: string): Promise<Block[]> {
  const page = await employee.collection('pages').get(id)
  if (!page?.content) throw new Error('the page holds no content')
  return downloaded(page.content.id)
}

const downloaded = async (file: string) => (JSON.parse(await (await employee.files.download(file)).text()) as Envelope).blocks

async function sharedPage(title: string, body: string) {
  const id = (await employee.action<{ id: string }>('createPage', { parent: place, title })).id
  const { content } = await employee.action<{ content: { id: string } }>('editPage', { id, body })
  return { page: id, blocks: await downloaded(content.id) }
}

const plain = (text: string): Inline[] => [{ type: 'text', text, styles: {} }]
const adding = (by: string): Inline[] => [
  { type: 'text', text: 'Bring two', styles: {} },
  { type: 'text', text: ' red', styles: { suggestAdd: suggestedValue({ by }) } },
  { type: 'text', text: ' chairs', styles: {} },
]

describe('suggestion notices', () => {
  const said = (title: string) => `${people.colleague.name} zaproponował(a) zmiany na stronie ${title}`
  const told = async (page: string, title: string) => (await employee.notifications.list({ limit: 100 })).items.filter((n) => n.path === `/pages/${page}` && n.title === said(title)).length
  const suggest = (page: string, block: string, content: Inline[]) => colleague.action('suggestEdits', { page, blocks: content.length ? [{ id: block, content }] : [] })

  it('tells the people following a page once when someone starts suggesting on it', async () => {
    const { page, blocks } = await sharedPage('Chair Count', 'Bring two chairs')
    await suggest(page, blocks[0]!.id, adding(people.colleague.id))
    await suggest(page, blocks[0]!.id, [...adding(people.colleague.id), { type: 'text', text: '!', styles: { suggestAdd: suggestedValue({ by: people.colleague.id }) } }])
    await settle()
    expect(await told(page, 'Chair Count')).toBe(1)
  })

  it('tells nobody who follows only replies when someone starts suggesting', async () => {
    const page = (await employee.action<{ id: string }>('createPage', { parent: place, title: 'Chair Replies' })).id
    const [{ content }] = await Promise.all([
      employee.action<{ content: { id: string } }>('editPage', { id: page, body: 'Bring two chairs' }),
      employee.action('follow', { page, on: true, level: 'replies' }),
    ])
    const blocks = await downloaded(content.id)
    await suggest(page, blocks[0]!.id, adding(people.colleague.id))
    await settle()
    expect(await told(page, 'Chair Replies')).toBe(0)
  })
})

describe('suggested edits', () => {
  async function standSetup() {
    const { page, blocks } = await sharedPage('Stand setup', 'Bring two chairs\n\nLights at five')
    return { page, block: blocks[0]!.id, blocks }
  }

  async function suggested() {
    const made = await standSetup()
    await colleague.action('suggestEdits', { page: made.page, blocks: [{ id: made.block, content: adding(people.colleague.id) }] })
    return made
  }

  it('keeps what someone who may comment suggests without changing the page, and lists it for the people on the page', async () => {
    const { page, block, blocks: before } = await standSetup()

    expect(await colleague.action('suggestEdits', { page, blocks: [{ id: block, content: adding(people.colleague.id) }] })).toEqual({ kept: [block], stale: [] })
    const [after, seen, theirs] = await Promise.all([blocksOf(page), employee.action<Pending>('pendingSuggestions', { page }), colleague.action<Pending>('pendingSuggestions', { page })])
    expect(after).toEqual(before)
    expect(seen.suggestions).toEqual([{ id: expect.any(String), block, by: people.colleague.id, base: plain('Bring two chairs'), content: adding(people.colleague.id), mine: false }])
    expect(theirs.suggestions[0]?.mine).toBe(true)
  })

  it('refuses changes that are more than suggestions, suggestions in someone else\'s name, and people who may only view', async () => {
    const { page, block } = await suggested()
    await Promise.all([
      (async () => {
        const changed = await colleague.action<{ kept: string[]; stale: string[] }>('suggestEdits', { page, blocks: [{ id: block, content: plain('Bring ten chairs') }] })
        expect(changed).toEqual({ kept: [], stale: [block] })
        const forged = await colleague.action<{ kept: string[]; stale: string[] }>('suggestEdits', { page, blocks: [{ id: block, content: adding(people.employee.id) }] })
        expect(forged.stale).toEqual([block])
      })(),
      expect(manager.action('suggestEdits', { page, blocks: [{ id: block, content: adding(people.manager.id) }] })).rejects.toMatchObject({ status: 403 }),
      expect(colleague.action('suggestEdits', { page, blocks: [{ id: 'not a block!', content: [] }] })).rejects.toMatchObject({ status: 422 }),
      expect(manager.collection('suggestions').insert({ page, author: people.manager.id, block, base: { inline: [] }, content: { inline: [] } })).rejects.toMatchObject({ status: expect.any(Number) }),
    ])
    expect((await employee.action<Pending>('pendingSuggestions', { page })).suggestions.map((s) => s.content)).toEqual([adding(people.colleague.id)])
  })

  it('settles suggestions once taken in: editors any, others only their own', async () => {
    const { page } = await suggested()
    const [mine] = (await colleague.action<Pending>('pendingSuggestions', { page })).suggestions
    await expect(manager.action('settleSuggestions', { page, ids: [mine!.id] })).rejects.toMatchObject({ status: 403 })
    expect(await employee.action('settleSuggestions', { page, ids: [mine!.id] })).toEqual({ settled: 1 })
    expect((await employee.action<Pending>('pendingSuggestions', { page })).suggestions).toEqual([])
  })

  it('withdraws a whole set of suggestions sent without a block', async () => {
    const { page } = await suggested()
    expect(await colleague.action('suggestEdits', { page, blocks: [] })).toEqual({ kept: [], stale: [] })
    expect((await employee.action<Pending>('pendingSuggestions', { page })).suggestions).toEqual([])
  })

  it('refuses suggestions on a locked page', async () => {
    const { page, block } = await standSetup()
    await employee.action('setPageOptions', { id: page, locked: true })
    await expect(colleague.action('suggestEdits', { page, blocks: [{ id: block, content: adding(people.colleague.id) }] })).rejects.toMatchObject({ status: 409 })
  })
})
