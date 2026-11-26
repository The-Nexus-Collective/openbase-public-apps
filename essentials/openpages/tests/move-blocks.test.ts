import { describe, expect, it } from 'vitest'
import type { Block, Envelope } from '../shared/blocks/types'
import { as, people } from './helpers'

type Entered = { own: string; company: string | null }
type Moved = { page: string; blocks: number; comments: number; renamed: Record<string, string> }

const employee = as('employee')
const colleague = as('colleague')

async function blocksOf(id: string): Promise<Block[]> {
  const page = await employee.collection('pages').get(id)
  if (!page?.content) throw new Error('the page holds no content')
  return (JSON.parse(await (await employee.files.download(page.content.id)).text()) as Envelope).blocks
}

const textOf = (b: Block) => (Array.isArray(b.content) ? b.content.map((i) => ('text' in i ? i.text : '')).join('') : '')

describe('moving blocks to another page', () => {
  async function twoPages() {
    const { own } = await employee.action<Entered>('enter', {})
    const from = (await employee.action<{ id: string }>('createPage', { parent: own, title: 'Depot keys' })).id
    const to = (await employee.action<{ id: string }>('createPage', { parent: own, title: 'Gate rules' })).id
    await employee.action('editPage', { id: from, body: 'Keys at the lodge\n\n- Blue for staff\n  - Red for guests\n\nGate code 4711' })
    await employee.action('editPage', { id: to, body: 'Opening hours' })
    const list = (await blocksOf(from)).find((b) => textOf(b) === 'Blue for staff')!
    return { from, to, list }
  }

  it('adds the blocks with what is inside them to the end of the other page, and their comment threads follow', async () => {
    const { from, to, list } = await twoPages()
    expect(list.children).toHaveLength(1)

    const root = (await employee.action<{ id: string }>('addComment', { page: from, text: 'Who hands these out?', block: list.id })).id
    const reply = (await employee.action<{ id: string }>('addComment', { page: from, text: 'The lodge', thread: root })).id
    const other = (await employee.action<{ id: string }>('addComment', { page: from, text: 'About the whole page' })).id

    const moved = await employee.action<Moved>('moveBlocks', { from, to, blocks: [list] })
    expect(moved).toEqual({ page: to, blocks: 1, comments: 2, renamed: {} })
    const target = await blocksOf(to)
    expect(target.map(textOf)).toEqual(['Opening hours', 'Blue for staff'])
    expect(target[1]).toMatchObject({ id: list.id, children: [{ id: list.children[0]!.id }] })
    expect((await employee.action<{ markdown: string }>('readPage', { page: to })).markdown).toContain('Red for guests')

    const comments = employee.collection('comments')
    expect(await comments.get(root)).toMatchObject({ page: to, block: list.id })
    expect(await comments.get(reply)).toMatchObject({ page: to })
    expect(await comments.get(other)).toMatchObject({ page: from })
  })

  it('gives a block a new id when the page it goes to already has that id', async () => {
    const { from, to, list } = await twoPages()
    await employee.action<Moved>('moveBlocks', { from, to, blocks: [list] })
    const moved = await employee.action<Moved>('moveBlocks', { from, to, blocks: [list] })
    const fresh = moved.renamed[list.id]
    expect(fresh).toBeTruthy()
    expect(fresh).not.toBe(list.id)
    expect((await blocksOf(to)).map((b) => b.id)).toEqual(expect.arrayContaining([list.id, fresh]))
  })

  it('refuses the same page, blocks holding a page, a locked page, and a page the person may only read', async () => {
    const { from, to, list } = await twoPages()
    await expect(employee.action('moveBlocks', { from, to: from, blocks: [list] })).rejects.toMatchObject({ status: 409 })
    await expect(employee.action('moveBlocks', { from, to, blocks: [] })).rejects.toMatchObject({ status: 409 })
    const inner = { id: 'holds-page', type: 'subpage', props: { page: to, title: 'Gate rules' }, content: [], children: [] }
    await expect(employee.action('moveBlocks', { from, to, blocks: [{ ...list, id: 'outer', children: [inner] }] })).rejects.toMatchObject({ status: 409 })

    await employee.action('setPageOptions', { id: to, locked: true })
    await expect(employee.action('moveBlocks', { from, to, blocks: [list] })).rejects.toMatchObject({ status: 409 })
    await employee.action('setPageOptions', { id: to, locked: false })

    await employee.action('sharePage', { id: from, editors: [people.colleague.id] })
    await employee.action('sharePage', { id: to, viewers: [people.colleague.id] })
    await expect(colleague.action('moveBlocks', { from, to, blocks: [list] })).rejects.toMatchObject({ status: 403 })
  })
})
