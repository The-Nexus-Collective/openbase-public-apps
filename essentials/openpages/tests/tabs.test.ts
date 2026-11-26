// @vitest-environment jsdom
import { BlockNoteEditor } from '@blocknote/core'
import { describe, expect, it } from 'vitest'
import { parseEnvelope, serializeEnvelope } from '../shared/blocks/envelope'
import { toMarkdown } from '../shared/blocks/markdown'
import type { Block } from '../shared/blocks/types'
import { htmlOf } from '../src/exporting'
import { knownBlocks, newerInBlocks } from '../src/canvas/newer'
import { schema, type PageEditor } from '../src/canvas/schema'
import { activeTab, addTab, deleteTab, insertTabs, moveTab, renameTab } from '../src/canvas/tabs'
import { moreWordsFor } from '../src/canvas/words-more'

const words = moreWordsFor('en')

function editor() {
  return BlockNoteEditor.create({ schema }) as unknown as PageEditor
}

const shape = (blocks: Block[]): unknown[] => blocks.map((b) => (b.type === 'tab' ? { tab: b.props.title, children: shape(b.children) } : b.type === 'tabs' ? { tabs: shape(b.children) } : b.type))

describe('tabs block', () => {
  it('inserts a set of two tabs in place of an empty line and puts the cursor in the first', () => {
    const e = editor()
    e.setTextCursorPosition(e.document[0]!.id, 'start')
    const set = insertTabs(e, words)
    expect(shape(e.document as unknown as Block[]).slice(0, 1)).toEqual([{ tabs: [{ tab: 'Tab 1', children: ['paragraph'] }, { tab: 'Tab 2', children: ['paragraph'] }] }])
    expect(e.getTextCursorPosition().block.id).toBe(set.children[0]!.children[0]!.id)
    expect(activeTab(set.id)).toBe(set.children[0]!.id)
  })

  it('adds, renames, reorders and deletes tabs, and removes the set with its last tab', () => {
    const e = editor()
    e.setTextCursorPosition(e.document[0]!.id, 'start')
    const set = insertTabs(e, words)
    const third = addTab(e, set.id, 'Budget')!
    expect(activeTab(set.id)).toBe(third)
    const [first, second] = set.children
    renameTab(e, first!.id, '  Plan   A ')
    expect(moveTab(e, set.id, third, 0)).toBe(true)
    expect(moveTab(e, set.id, third, 5)).toBe(false)
    expect((e.getBlock(set.id)!.children as unknown as Block[]).map((t) => t.props.title)).toEqual(['Budget', 'Plan A', 'Tab 2'])
    deleteTab(e, set.id, third)
    expect(activeTab(set.id)).toBe(first!.id)
    deleteTab(e, set.id, first!.id)
    deleteTab(e, set.id, second!.id)
    expect(e.getBlock(set.id)).toBeUndefined()
  })

  it('keeps tabs through saving, and writes them as headings with their blocks in Markdown and HTML', () => {
    const e = editor()
    e.setTextCursorPosition(e.document[0]!.id, 'start')
    const set = insertTabs(e, words)
    e.updateBlock(set.children[0]!.children[0]!.id, { content: 'Rent the hall' })
    e.updateBlock(set.children[1]!.children[0]!.id, { content: 'Book the band' })
    renameTab(e, set.children[1]!.id, 'Music')
    const blocks = e.document as unknown as Block[]
    const back = parseEnvelope(serializeEnvelope({ v: 1, blocks, provenance: {} }))!
    expect(shape(back.blocks).slice(0, 1)).toEqual(shape(blocks).slice(0, 1))
    expect(newerInBlocks(back.blocks)).toBe(false)
    expect(knownBlocks(back.blocks)).toEqual(back.blocks)
    const markdown = toMarkdown(back.blocks)
    expect(markdown).toBe('### Tab 1\n\nRent the hall\n\n### Music\n\nBook the band')
    expect(htmlOf('Party', markdown)).toContain('<h3>Music</h3>')
  })

  it('writes a tab without a title as its blocks alone, with no made-up heading', () => {
    const para = (id: string, text: string) => ({ id, type: 'paragraph', props: {}, content: [{ type: 'text' as const, text, styles: {} }], children: [] })
    const tab = (id: string, title: string, children: Block[]) => ({ id, type: 'tab', props: { title }, content: undefined, children })
    const blocks = [{ id: 's', type: 'tabs', props: {}, content: undefined, children: [tab('t1', '', [para('p1', 'Rent the hall')]), tab('t2', 'Music', []), tab('t3', '', [])] }] as unknown as Block[]
    expect(toMarkdown(blocks)).toBe('Rent the hall\n\n### Music')
  })
})
