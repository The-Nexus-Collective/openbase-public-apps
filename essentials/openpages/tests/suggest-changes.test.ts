import { describe, expect, it } from 'vitest'
import type { Envelope } from '../shared/blocks/types'
import { as, people, prepared } from './helpers'

type Pending = { suggestions: { id: string; block: string; by: string; change?: Record<string, unknown> }[] }

const employee = as('employee')
const colleague = as('colleague')
const member = as('member')

const at = prepared(async () => {
  const { own } = await employee.action<{ own: string }>('enter', {})
  const place = (await employee.action<{ id: string }>('createPage', { parent: own, title: 'Block changes' })).id
  await employee.action('sharePage', { id: place, commenters: [people.colleague.id] })
  return { place }
})

async function sharedPage(title: string, body: string) {
  const id = (await employee.action<{ id: string }>('createPage', { parent: at.place, title })).id
  const { content } = await employee.action<{ content: { id: string } }>('editPage', { id, body })
  const blocks = (JSON.parse(await (await employee.files.download(content.id)).text()) as Envelope).blocks
  return { page: id, ids: blocks.map((b) => b.id) }
}

const changesOf = async (page: string) => (await employee.action<Pending>('pendingSuggestions', { page })).suggestions.filter((s) => s.change)

describe('suggestions for whole blocks', () => {
  it('keeps a suggested move for an editor to take in', async () => {
    const { page, ids } = await sharedPage('Order', 'First\n\nSecond\n\nThird')
    await colleague.action('suggestBlockChange', { page, block: ids[0], change: { kind: 'move', after: ids[1], before: ids[2], parent: null } })
    expect(await changesOf(page)).toMatchObject([{ block: `b-${ids[0]}`, by: people.colleague.id, change: { kind: 'move', after: ids[1], before: ids[2], parent: null } }])
  })

  it('keeps a suggested new picture and the removal of a block', async () => {
    const { page, ids } = await sharedPage('Plan', 'Floor plan\n\nOld note')
    await colleague.action('suggestBlockChange', { page, block: 'pic-1', change: { kind: 'add', after: ids[0], block: { id: 'pic-1', type: 'image', props: { url: 'https://example.com/plan.png' }, children: [] } } })
    await colleague.action('suggestBlockChange', { page, block: ids[1], change: { kind: 'remove' } })
    expect((await changesOf(page)).map((s) => s.change!.kind).sort()).toEqual(['add', 'remove'])
  })

  it('keeps a turn into another type, one change per block and person', async () => {
    const { page, ids } = await sharedPage('Agenda', 'Topics')
    await colleague.action('suggestBlockChange', { page, block: ids[0], change: { kind: 'turn', type: 'heading', props: { level: 2 } } })
    await colleague.action('suggestBlockChange', { page, block: ids[0], change: { kind: 'turn', type: 'quote', props: {} } })
    expect(await changesOf(page)).toMatchObject([{ change: { kind: 'turn', type: 'quote' } }])
  })

  it('keeps block changes when the person sends their text suggestions', async () => {
    const { page, ids } = await sharedPage('Kept', 'One\n\nTwo')
    await colleague.action('suggestBlockChange', { page, block: ids[1], change: { kind: 'remove' } })
    await colleague.action('suggestEdits', { page, blocks: [] })
    expect(await changesOf(page)).toHaveLength(1)
  })

  it('refuses a change that names no block of the page, and someone who may only read', async () => {
    const { page, ids } = await sharedPage('Refused', 'Only')
    await Promise.all([
      expect(colleague.action('suggestBlockChange', { page, block: 'nope', change: { kind: 'remove' } })).rejects.toMatchObject({ status: 422 }),
      expect(colleague.action('suggestBlockChange', { page, block: ids[0], change: { kind: 'turn', type: 'nonsense', props: {} } })).rejects.toMatchObject({ status: 422 }),
      expect(member.action('suggestBlockChange', { page, block: ids[0], change: { kind: 'remove' } })).rejects.toBeTruthy(),
    ])
  })
})
