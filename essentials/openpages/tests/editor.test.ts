// @vitest-environment jsdom
import { BlockNoteEditor } from '@blocknote/core'
import { blocksToYDoc, yDocToBlocks } from '@blocknote/core/yjs'
import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { parseEnvelope, serializeEnvelope } from '../shared/blocks/envelope'
import { fromMarkdown, toMarkdown } from '../shared/blocks/markdown'
import type { Block } from '../shared/blocks/types'
import { copyOf, textOf } from '../src/canvas/block-menu'
import { knownBlocks, newerInBlocks, newerInDoc, newerInUpdate, readableDoc } from '../src/canvas/newer'
import { FRAGMENT, schema } from '../src/canvas/schema'

const PAGE = [
  '# Depot',
  '## Opening hours',
  'The depot opens at **five** and *closes* at ~~22~~ 23, see `gate.yml` and [the map](https://example.org/map).',
  '> Trams leave from the east gate.',
  '- Keys at the lodge\n- Badges at the desk\n  - Blue for staff\n  - Red for guests',
  '1. Sign in\n2. Collect the radio',
  '- [x] Brakes checked\n- [ ] Lights checked',
  '```yaml\ngate: east\n```',
  '---',
  '| Line | Start |\n| --- | --- |\n| 4 | 05:10 |\n| 9 | 05:25 |',
  '![The east gate](file:0b8f2a54-3c1d-4e7f-9a6b-1c2d3e4f5a6b)',
  '[Timetable.pdf](file:7d9e1f20-5a4b-4c3d-8e2f-6a7b8c9d0e1f)',
  '<details>\n<summary>Night service</summary>\n\nOnly line 4 runs.\n\n- Every 30 minutes\n\n</details>',
  'See [[tram-depot]] and [[mill-road-sheds|the sheds]].',
].join('\n\n')

describe('the editor and the content file', () => {
  it('takes the blocks the server writes and gives the same page back', () => {
    const editor = BlockNoteEditor.create({ schema })
    const written = fromMarkdown(PAGE)
    const doc = blocksToYDoc(editor, written.blocks as never, FRAGMENT)
    const back = yDocToBlocks(editor, doc, FRAGMENT)

    expect(back.map((b) => b.id)).toEqual(written.blocks.map((b) => b.id))
    expect(back.map((b) => b.type)).toEqual(written.blocks.map((b) => b.type))
    const envelope = parseEnvelope(serializeEnvelope({ v: 1, blocks: back as never, provenance: {} }))
    expect(envelope).not.toBeNull()
    expect(toMarkdown(envelope!.blocks)).toBe(PAGE)
  })
})

describe('duplicating a block', () => {
  it('copies the block and the blocks inside it under new ids', () => {
    const editor = BlockNoteEditor.create({ schema })
    editor.replaceBlocks(editor.document, fromMarkdown('- Keys at the lodge\n  - Blue for staff').blocks as never)
    const [first] = editor.document
    editor.insertBlocks([copyOf(first as never)], first!.id, 'after')
    const [a, b] = editor.document
    expect(b!.id).not.toBe(a!.id)
    expect(b!.children[0]!.id).not.toBe(a!.children[0]!.id)
    expect(toMarkdown(editor.document as never)).toBe('- Keys at the lodge\n  - Blue for staff\n- Keys at the lodge\n  - Blue for staff')
  })
})

describe('turning a block into a page', () => {
  it('takes the title from the block\'s text, links and mentions included', () => {
    const editor = BlockNoteEditor.create({ schema })
    editor.replaceBlocks(editor.document, fromMarkdown('Plan for **the** [harbour](https://example.com) trip').blocks as never)
    expect(textOf(editor.document[0]!.content)).toBe('Plan for the harbour trip')
    expect(textOf([{ type: 'personMention', props: { id: 'p1', label: 'Ada' }, content: undefined }])).toBe('Ada')
    expect(textOf(undefined)).toBe('')
  })
})

describe('a page from a newer version', () => {
  const page = () => blocksToYDoc(BlockNoteEditor.create({ schema }), fromMarkdown('# Depot\n\nOpens at **five**.').blocks as never, FRAGMENT)
  const container = (doc: Y.Doc) => (doc.getXmlFragment(FRAGMENT).get(0) as Y.XmlElement).get(0) as Y.XmlElement

  it('finds a block type the editor does not know in the shared document and in an update to it', () => {
    const doc = page()
    expect(newerInDoc(doc)).toBe(false)
    const vector = Y.encodeStateVector(doc)
    const block = new Y.XmlElement('blockContainer')
    block.setAttribute('id', 'x1')
    block.insert(0, [new Y.XmlElement('equation')])
    ;(doc.getXmlFragment(FRAGMENT).get(0) as Y.XmlElement).insert(0, [block])
    expect(newerInUpdate(Y.encodeStateAsUpdate(doc, vector))).toBe(true)
    expect(newerInDoc(doc)).toBe(true)
  })

  it('finds inline content and styles the editor does not know', () => {
    const inline = page()
    const vector = Y.encodeStateVector(inline)
    const heading = container(inline).get(0) as Y.XmlElement
    heading.insert(1, [new Y.XmlElement('dateMention')])
    expect(newerInUpdate(Y.encodeStateAsUpdate(inline, vector))).toBe(true)

    const styled = page()
    const words = (container(styled).get(0) as Y.XmlElement).get(0) as Y.XmlText
    expect(newerInDoc(styled)).toBe(false)
    words.format(0, 2, { highlight: true })
    expect(newerInDoc(styled)).toBe(true)
  })

  it('lets through an unknown block that was added and removed again', () => {
    const doc = page()
    const vector = Y.encodeStateVector(doc)
    const group = doc.getXmlFragment(FRAGMENT).get(0) as Y.XmlElement
    doc.transact(() => {
      group.insert(0, [new Y.XmlElement('equation')])
      group.delete(0, 1)
    })
    expect(newerInUpdate(Y.encodeStateAsUpdate(doc, vector))).toBe(false)
  })

  it('finds unknown types in saved blocks and keeps only what it knows for showing them', () => {
    const blocks = fromMarkdown('Opens at five.').blocks
    expect(newerInBlocks(blocks)).toBe(false)
    const strange = [
      { ...blocks[0]!, content: [{ type: 'text', text: 'At ', styles: { highlight: true } }, { type: 'dateMention', props: { date: '2026-11-24' } }] },
      { id: 'e1', type: 'equation', props: {}, children: [] },
      { id: 'p1', type: 'paragraph', props: {}, content: [], children: [{ id: 'e2', type: 'embed', props: {}, children: [] }] },
    ] as never as Block[]
    expect(newerInBlocks(strange)).toBe(true)
    expect(newerInBlocks([strange[2]!])).toBe(true)
    const kept = knownBlocks(strange)
    expect(newerInBlocks(kept)).toBe(false)
    expect(kept.map((b) => [b.type, b.content, b.children.length])).toEqual([
      ['paragraph', [{ type: 'text', text: 'At ', styles: {} }], 0],
      ['paragraph', [], 0],
    ])
  })

  it('takes everything this version writes as its own', () => {
    const written = fromMarkdown(PAGE).blocks
    expect(newerInBlocks(written)).toBe(false)
    const editor = BlockNoteEditor.create({ schema })
    const doc = blocksToYDoc(editor, written as never, FRAGMENT)
    expect(newerInDoc(doc)).toBe(false)
    expect(newerInBlocks(yDocToBlocks(editor, doc, FRAGMENT) as never)).toBe(false)
  })

  it('finds a property this version does not know, on a block it knows, in the shared document and in saved blocks', () => {
    const doc = page()
    const paragraph = container(doc).get(0) as Y.XmlElement
    const vector = Y.encodeStateVector(doc)
    paragraph.setAttribute('textColor', 'red')
    expect(newerInUpdate(Y.encodeStateAsUpdate(doc, vector), doc)).toBe(false)
    const again = Y.encodeStateVector(doc)
    paragraph.setAttribute('width', '320')
    const update = Y.encodeStateAsUpdate(doc, again)
    expect(newerInUpdate(update, doc)).toBe(true)
    expect(newerInDoc(doc)).toBe(true)

    const fresh = page()
    const before = Y.encodeStateVector(fresh)
    const block = new Y.XmlElement('blockContainer')
    block.setAttribute('id', 'x2')
    const image = new Y.XmlElement('image')
    image.setAttribute('crop', 'square')
    block.insert(0, [image])
    ;(fresh.getXmlFragment(FRAGMENT).get(0) as Y.XmlElement).insert(0, [block])
    expect(newerInUpdate(Y.encodeStateAsUpdate(fresh, before))).toBe(true)

    const [b] = fromMarkdown('Opens at five.').blocks
    expect(newerInBlocks([{ ...b!, props: { ...b!.props, width: 320 } }])).toBe(true)
    expect(newerInBlocks([{ ...b!, content: [{ type: 'pageMention', props: { slug: 'depot', label: 'Depot', icon: 'x' } }] } as never])).toBe(true)
  })

  it('finds a style value with settings this version does not know', () => {
    const styled = page()
    const words = (container(styled).get(0) as Y.XmlElement).get(0) as Y.XmlText
    words.format(0, 2, { bold: true })
    expect(newerInDoc(styled)).toBe(false)
    words.format(0, 2, { italic: { tone: 'soft' } })
    expect(newerInDoc(styled)).toBe(true)
  })

  it('shows what a page from a newer version holds inside the blocks it cannot show', () => {
    const blocks = fromMarkdown('Before\n\nInside one\n\nInside two\n\nAfter').blocks
    const [before, one, two, after] = blocks
    const strange = [before!, { id: 'c1', type: 'columnList', props: {}, children: [{ id: 'k1', type: 'column', props: {}, children: [one!] }, { id: 'k2', type: 'column', props: {}, children: [two!] }] }, after!] as Block[]
    expect(knownBlocks(strange).map((b) => textOf(b.content))).toEqual(['Before', 'Inside one', 'Inside two', 'After'])

    const doc = blocksToYDoc(BlockNoteEditor.create({ schema }), fromMarkdown('Before\n\nAfter').blocks as never, FRAGMENT)
    const group = doc.getXmlFragment(FRAGMENT).get(0) as Y.XmlElement
    const kept = (id: string) => {
      const inner = new Y.XmlElement('blockContainer')
      inner.setAttribute('id', id)
      const paragraph = new Y.XmlElement('paragraph')
      const text = new Y.XmlText()
      text.insert(0, 'Kept inside', { highlight: true })
      paragraph.insert(0, [text])
      inner.insert(0, [paragraph])
      return inner
    }
    const outer = new Y.XmlElement('blockContainer')
    outer.setAttribute('id', 'o1')
    const children = new Y.XmlElement('blockGroup')
    children.insert(0, [kept('i1')])
    outer.insert(0, [new Y.XmlElement('equation'), children])
    const layout = new Y.XmlElement('columnList')
    const column = new Y.XmlElement('column')
    column.insert(0, [kept('i2')])
    layout.insert(0, [column])
    group.insert(1, [outer, layout])
    const shown = yDocToBlocks(BlockNoteEditor.create({ schema }), readableDoc(doc, FRAGMENT), FRAGMENT)
    expect(shown.map((b) => textOf(b.content))).toEqual(['Before', 'Kept inside', 'Kept inside', 'After'])
    expect(newerInDoc(readableDoc(doc, FRAGMENT))).toBe(false)
  })
})
