import { describe, expect, it } from 'vitest'
import { suggestedValue } from '../shared/blocks/suggestions'
import type { Block, Envelope, Inline } from '../shared/blocks/types'
import { as, people, settle } from './helpers'

type Entered = { own: string; company: string | null }
type Pending = { suggestions: { id: string; block: string; by: string; base: Inline[]; content: Inline[]; mine: boolean }[] }

const employee = as('employee')
const colleague = as('colleague')
const manager = as('manager')

async function blocksOf(id: string): Promise<Block[]> {
  const page = await employee.collection('pages').get(id)
  if (!page?.content) throw new Error('the page holds no content')
  return (JSON.parse(await (await employee.files.download(page.content.id)).text()) as Envelope).blocks
}

const plain = (text: string): Inline[] => [{ type: 'text', text, styles: {} }]
const adding = (by: string): Inline[] => [
  { type: 'text', text: 'Bring two', styles: {} },
  { type: 'text', text: ' red', styles: { suggestAdd: suggestedValue({ by }) } },
  { type: 'text', text: ' chairs', styles: {} },
]

describe('suggestion notices', () => {
  it('tells the people following a page once when someone starts suggesting on it, but not those who follow only replies', async () => {
    const { own } = await employee.action<Entered>('enter', {})
    const id = (await employee.action<{ id: string }>('createPage', { parent: own, title: 'Chair Count' })).id
    await employee.action('editPage', { id, body: 'Bring two chairs' })
    await employee.action('sharePage', { id, commenters: [people.colleague.id] })
    const first = (await blocksOf(id))[0]!.id
    const said = `${people.colleague.name} zaproponował(a) zmiany na stronie Chair Count`
    const told = async () => (await employee.notifications.list({ limit: 100 })).items.filter((n) => n.path === `/pages/${id}` && n.title === said).length
    const suggest = (content: Inline[]) => colleague.action('suggestEdits', { page: id, blocks: content.length ? [{ id: first, content }] : [] })

    await suggest(adding(people.colleague.id))
    await suggest([...adding(people.colleague.id), { type: 'text', text: '!', styles: { suggestAdd: suggestedValue({ by: people.colleague.id }) } }])
    await settle()
    expect(await told()).toBe(1)

    await employee.action('follow', { page: id, on: true, level: 'replies' })
    await suggest([])
    await suggest(adding(people.colleague.id))
    await settle()
    expect(await told()).toBe(1)
  })
})

describe('suggested edits', () => {
  async function standSetup() {
    const { own } = await employee.action<Entered>('enter', {})
    const page = (await employee.action<{ id: string }>('createPage', { parent: own, title: 'Stand setup' })).id
    await employee.action('editPage', { id: page, body: 'Bring two chairs\n\nLights at five' })
    await employee.action('sharePage', { id: page, commenters: [people.colleague.id], viewers: [people.manager.id] })
    return { page, block: (await blocksOf(page))[0]!.id }
  }

  async function suggested() {
    const made = await standSetup()
    await colleague.action('suggestEdits', { page: made.page, blocks: [{ id: made.block, content: adding(people.colleague.id) }] })
    return made
  }

  it('keeps what someone who may comment suggests without changing the page, and lists it for the people on the page', async () => {
    const { page, block } = await standSetup()
    const before = await blocksOf(page)

    expect(await colleague.action('suggestEdits', { page, blocks: [{ id: block, content: adding(people.colleague.id) }] })).toEqual({ kept: [block], stale: [] })
    expect(await blocksOf(page)).toEqual(before)
    const seen = await employee.action<Pending>('pendingSuggestions', { page })
    expect(seen.suggestions).toEqual([{ id: expect.any(String), block, by: people.colleague.id, base: plain('Bring two chairs'), content: adding(people.colleague.id), mine: false }])
    expect((await colleague.action<Pending>('pendingSuggestions', { page })).suggestions[0]?.mine).toBe(true)
  })

  it('refuses changes that are more than suggestions, suggestions in someone else\'s name, and people who may only view', async () => {
    const { page, block } = await suggested()
    const changed = await colleague.action<{ kept: string[]; stale: string[] }>('suggestEdits', { page, blocks: [{ id: block, content: plain('Bring ten chairs') }] })
    expect(changed).toEqual({ kept: [], stale: [block] })
    const forged = await colleague.action<{ kept: string[]; stale: string[] }>('suggestEdits', { page, blocks: [{ id: block, content: adding(people.employee.id) }] })
    expect(forged.stale).toEqual([block])
    await expect(manager.action('suggestEdits', { page, blocks: [{ id: block, content: adding(people.manager.id) }] })).rejects.toMatchObject({ status: 403 })
    await expect(colleague.action('suggestEdits', { page, blocks: [{ id: 'not a block!', content: [] }] })).rejects.toMatchObject({ status: 422 })
    await expect(manager.collection('suggestions').insert({ page, author: people.manager.id, block, base: { inline: [] }, content: { inline: [] } })).rejects.toMatchObject({ status: expect.any(Number) })
    expect((await employee.action<Pending>('pendingSuggestions', { page })).suggestions.map((s) => s.content)).toEqual([adding(people.colleague.id)])
  })

  it('settles suggestions once taken in: editors any, others only their own; a whole set without a block withdraws it', async () => {
    const { page, block } = await suggested()
    const [mine] = (await colleague.action<Pending>('pendingSuggestions', { page })).suggestions
    await expect(manager.action('settleSuggestions', { page, ids: [mine!.id] })).rejects.toMatchObject({ status: 403 })
    expect(await employee.action('settleSuggestions', { page, ids: [mine!.id] })).toEqual({ settled: 1 })
    expect((await employee.action<Pending>('pendingSuggestions', { page })).suggestions).toEqual([])

    await colleague.action('suggestEdits', { page, blocks: [{ id: block, content: adding(people.colleague.id) }] })
    expect(await colleague.action('suggestEdits', { page, blocks: [] })).toEqual({ kept: [], stale: [] })
    expect((await employee.action<Pending>('pendingSuggestions', { page })).suggestions).toEqual([])

    await employee.action('setPageOptions', { id: page, locked: true })
    await expect(colleague.action('suggestEdits', { page, blocks: [{ id: block, content: adding(people.colleague.id) }] })).rejects.toMatchObject({ status: 409 })
  })
})
