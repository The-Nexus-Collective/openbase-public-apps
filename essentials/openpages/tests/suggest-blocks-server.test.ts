import { beforeAll, describe, expect, it } from 'vitest'
import { suggestedValue } from '../shared/blocks/suggestions'
import type { Envelope, Inline } from '../shared/blocks/types'
import { as, people } from './helpers'

type Pending = { suggestions: { id: string; block: string; by: string; base: Inline[]; content: Inline[]; after?: string }[] }

const employee = as('employee')
const colleague = as('colleague')
let place = ''

beforeAll(async () => {
  const { own } = await employee.action<{ own: string }>('enter', {})
  place = (await employee.action<{ id: string }>('createPage', { parent: own, title: 'Block suggestions' })).id
  await employee.action('sharePage', { id: place, commenters: [people.colleague.id] })
})

async function sharedPage(title: string, body: string) {
  const id = (await employee.action<{ id: string }>('createPage', { parent: place, title })).id
  const { content } = await employee.action<{ content: { id: string } }>('editPage', { id, body })
  const blocks = (JSON.parse(await (await employee.files.download(content.id)).text()) as Envelope).blocks
  return { page: id, blocks }
}

const added = (text: string, by = people.colleague.id): Inline[] => [{ type: 'text', text, styles: { suggestAdd: suggestedValue({ by }) } }]
const removed = (text: string): Inline[] => [{ type: 'text', text, styles: { suggestDel: suggestedValue({ by: people.colleague.id }) } }]

describe('suggesting whole blocks without edit access', () => {
  it('keeps a new paragraph suggested after a block, for editors to take in', async () => {
    const { page, blocks } = await sharedPage('Gate Rules', 'Gate opens at six')
    const kept = await colleague.action<{ kept: string[]; stale: string[] }>('suggestEdits', { page, blocks: [{ id: 'new-1', content: added('Bring your badge'), after: blocks[0]!.id }] })
    expect(kept).toEqual({ kept: ['new-1'], stale: [] })
    const { suggestions } = await employee.action<Pending>('pendingSuggestions', { page })
    expect(suggestions).toEqual([expect.objectContaining({ block: 'new-1', by: people.colleague.id, base: [], after: blocks[0]!.id, content: added('Bring your badge') })])
  })

  it('keeps a block suggested for removal as all its words removed', async () => {
    const { page, blocks } = await sharedPage('Old Rules', 'No phones')
    const kept = await colleague.action<{ kept: string[] }>('suggestEdits', { page, blocks: [{ id: blocks[0]!.id, content: removed('No phones') }] })
    expect(kept.kept).toEqual([blocks[0]!.id])
  })

  it('refuses a new block after one the page does not have, or with words that are not only added by the person', async () => {
    const { page, blocks } = await sharedPage('Lunch', 'At noon')
    const res = await colleague.action<{ kept: string[]; stale: string[] }>('suggestEdits', {
      page,
      blocks: [
        { id: 'new-2', content: added('Bring food'), after: 'missing-block' },
        { id: 'new-3', content: [{ type: 'text', text: 'Sneaked in', styles: {} }], after: blocks[0]!.id },
        { id: 'new-4', content: added('By someone else', people.employee.id), after: blocks[0]!.id },
      ],
    })
    expect(res).toEqual({ kept: [], stale: ['new-2', 'new-3', 'new-4'] })
  })
})
