import { beforeAll, describe, expect, it } from 'vitest'
import type { Block, Envelope } from '../shared/blocks/types'
import { as, people, prepared } from './helpers'

type Entered = { own: string; company: string | null }
type Moved = { page: string; blocks: number; comments: number; renamed: Record<string, string> }

const employee = as('employee')
const colleague = as('colleague')

let own = ''

beforeAll(async () => {
  own = (await employee.action<Entered>('enter', {})).own
})

async function blocksOf(id: string): Promise<Block[]> {
  const page = await employee.collection('pages').get(id)
  if (!page?.content) throw new Error('the page holds no content')
  return (JSON.parse(await (await employee.files.download(page.content.id)).text()) as Envelope).blocks
}

const textOf = (b: Block) => (Array.isArray(b.content) ? b.content.map((i) => ('text' in i ? i.text : '')).join('') : '')

describe('moving blocks to another page', () => {
  const page = async (title: string, body: string) => {
    const made = await employee.action<{ id: string }>('createPage', { parent: own, title })
    return employee.action<{ id: string; content: { id: string } | null }>('editPage', { id: made.id, body })
  }

  async function twoPages() {
    const [from, to] = await Promise.all([page('Depot keys', 'Keys at the lodge\n\n- Blue for staff\n  - Red for guests\n\nGate code 4711'), page('Gate rules', 'Opening hours')])
    const blocks = (JSON.parse(await (await employee.files.download(from.content!.id)).text()) as Envelope).blocks
    return { from: from.id, to: to.id, list: blocks.find((b) => textOf(b) === 'Blue for staff')! }
  }

  const commented = prepared(async () => {
    const { from, to, list } = await twoPages()
    const [[root, reply], other] = await Promise.all([
      (async () => {
        const root = (await employee.action<{ id: string }>('addComment', { page: from, text: 'Who hands these out?', block: list.id })).id
        return [root, (await employee.action<{ id: string }>('addComment', { page: from, text: 'The lodge', thread: root })).id]
      })(),
      employee.action<{ id: string }>('addComment', { page: from, text: 'About the whole page' }).then((c) => c.id),
    ])
    return { from, to, list, root, reply, other }
  })

  it('adds the blocks with what is inside them to the end of the other page, their comment threads follow, and a block gets a new id when the page it goes to already has that id', async () => {
    const { from, to, list, root, reply, other } = commented
    expect(list.children).toHaveLength(1)

    const moved = await employee.action<Moved>('moveBlocks', { from, to, blocks: [list] })
    expect(moved).toEqual({ page: to, blocks: 1, comments: 2, renamed: {} })
    const comments = employee.collection('comments')
    const [target, read, rootNow, replyNow, otherNow] = await Promise.all([
      blocksOf(to),
      employee.action<{ markdown: string }>('readPage', { page: to }),
      comments.get(root!),
      comments.get(reply!),
      comments.get(other),
    ])
    expect(target.map(textOf)).toEqual(['Opening hours', 'Blue for staff'])
    expect(target[1]).toMatchObject({ id: list.id, children: [{ id: list.children[0]!.id }] })
    expect(read.markdown).toContain('Red for guests')
    expect(rootNow).toMatchObject({ page: to, block: list.id })
    expect(replyNow).toMatchObject({ page: to })
    expect(otherNow).toMatchObject({ page: from })

    const again = await employee.action<Moved>('moveBlocks', { from, to, blocks: [list] })
    const fresh = again.renamed[list.id]
    expect(fresh).toBeTruthy()
    expect(fresh).not.toBe(list.id)
    expect((await blocksOf(to)).map((b) => b.id)).toEqual(expect.arrayContaining([list.id, fresh]))
  })

  it('refuses the same page, blocks holding a page, a locked page, and a page the person may only read', async () => {
    const { from, to, list } = commented
    const locked = await page('Gate log', 'Opened at six')
    const inner = { id: 'holds-page', type: 'subpage', props: { page: to, title: 'Gate rules' }, content: [], children: [] }
    await Promise.all([
      expect(employee.action('moveBlocks', { from, to: from, blocks: [list] })).rejects.toMatchObject({ status: 409 }),
      expect(employee.action('moveBlocks', { from, to, blocks: [] })).rejects.toMatchObject({ status: 409 }),
      expect(employee.action('moveBlocks', { from, to, blocks: [{ ...list, id: 'outer', children: [inner] }] })).rejects.toMatchObject({ status: 409 }),
      employee.action('sharePage', { id: from, editors: [people.colleague.id] }),
      employee.action('sharePage', { id: to, viewers: [people.colleague.id] }),
      employee.action('setPageOptions', { id: locked.id, locked: true }),
    ])
    await Promise.all([
      expect(employee.action('moveBlocks', { from, to: locked.id, blocks: [list] })).rejects.toMatchObject({ status: 409 }),
      expect(colleague.action('moveBlocks', { from, to, blocks: [list] })).rejects.toMatchObject({ status: 403 }),
    ])
  })
})
