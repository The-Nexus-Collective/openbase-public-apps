// @vitest-environment jsdom
import { BlockNoteEditor } from '@blocknote/core'
import { blocksToYDoc, yDocToBlocks } from '@blocknote/core/yjs'
import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { parseEnvelope, serializeEnvelope } from '../shared/blocks/envelope'
import { fromMarkdown, toMarkdown } from '../shared/blocks/markdown'
import type { Block, TableContent } from '../shared/blocks/types'
import { copyOf, holdsPage, textOf } from '../src/canvas/block-menu'
import { knownBlocks, newerInBlocks, newerInDoc, newerInUpdate, readableDoc } from '../src/canvas/newer'
import { insertColumns, liftNested, mayPlaceBeside, placeBeside } from '../src/canvas/columns'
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

  it('keeps equations and embeds through the editor and the content file', () => {
    const page = ['$$\n\\int_0^1 x\\,dx = \\tfrac{1}{2}\n$$', 'The area is $\\pi r^2$ here.', '[Vimeo](https://vimeo.com/76979871 "embed")'].join('\n\n')
    const editor = BlockNoteEditor.create({ schema })
    const back = yDocToBlocks(editor, blocksToYDoc(editor, fromMarkdown(page).blocks as never, FRAGMENT), FRAGMENT)
    expect(back.map((b) => b.type)).toEqual(['equation', 'paragraph', 'embed'])
    const envelope = parseEnvelope(serializeEnvelope({ v: 1, blocks: back as never, provenance: {} }))
    expect(toMarkdown(envelope!.blocks)).toBe(page)
  })

  it('turns $$…$$ typed in the text into an inline equation', () => {
    const editor = BlockNoteEditor.create({ schema })
    const typed = (text: string) => {
      editor.replaceBlocks(editor.document, [{ type: 'paragraph', content: text }])
      editor.setTextCursorPosition(editor.document[0]!.id, 'end')
      return editor.getExtension('typedEquation')!.keyboardShortcuts!.$!({ editor, event: new KeyboardEvent('keydown', { key: '$' }) })
    }
    expect(typed('Mass $$E = mc^2$')).toBe(true)
    expect(editor.document[0]!.content).toEqual([{ type: 'text', text: 'Mass ', styles: {} }, { type: 'inlineEquation', props: {}, content: 'E = mc^2' }])
    expect(typed('Price $5 $')).toBe(false)
    expect(typed('Empty $$ $')).toBe(false)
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
    expect(newerInDoc(doc, FRAGMENT)).toBe(false)
    const vector = Y.encodeStateVector(doc)
    const block = new Y.XmlElement('blockContainer')
    block.setAttribute('id', 'x1')
    block.insert(0, [new Y.XmlElement('futureBlock')])
    ;(doc.getXmlFragment(FRAGMENT).get(0) as Y.XmlElement).insert(0, [block])
    expect(newerInUpdate(Y.encodeStateAsUpdate(doc, vector))).toBe(true)
    expect(newerInDoc(doc, FRAGMENT)).toBe(true)
  })

  it('finds inline content and styles the editor does not know', () => {
    const inline = page()
    const vector = Y.encodeStateVector(inline)
    const heading = container(inline).get(0) as Y.XmlElement
    heading.insert(1, [new Y.XmlElement('futureMention')])
    expect(newerInUpdate(Y.encodeStateAsUpdate(inline, vector))).toBe(true)

    const styled = page()
    const words = (container(styled).get(0) as Y.XmlElement).get(0) as Y.XmlText
    expect(newerInDoc(styled, FRAGMENT)).toBe(false)
    words.format(0, 2, { highlight: true })
    expect(newerInDoc(styled, FRAGMENT)).toBe(true)
  })

  it('lets through an unknown block that was added and removed again', () => {
    const doc = page()
    const vector = Y.encodeStateVector(doc)
    const group = doc.getXmlFragment(FRAGMENT).get(0) as Y.XmlElement
    doc.transact(() => {
      group.insert(0, [new Y.XmlElement('futureBlock')])
      group.delete(0, 1)
    })
    expect(newerInUpdate(Y.encodeStateAsUpdate(doc, vector))).toBe(false)
  })

  it('finds unknown types in saved blocks and keeps only what it knows for showing them', () => {
    const blocks = fromMarkdown('Opens at five.').blocks
    expect(newerInBlocks(blocks)).toBe(false)
    const strange = [
      { ...blocks[0]!, content: [{ type: 'text', text: 'At ', styles: { highlight: true } }, { type: 'futureMention', props: { date: '2026-11-24' } }] },
      { id: 'e1', type: 'futureBlock', props: {}, children: [] },
      { id: 'p1', type: 'paragraph', props: {}, content: [], children: [{ id: 'e2', type: 'futureEmbed', props: {}, children: [] }] },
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
    expect(newerInDoc(doc, FRAGMENT)).toBe(false)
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
    expect(newerInDoc(doc, FRAGMENT)).toBe(true)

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

  it('finds a property this version does not know when it is changed after it was first set, on open, join and receive', () => {
    const source = page()
    const element = (doc: Y.Doc) => container(doc).get(0) as Y.XmlElement
    element(source).setAttribute('width', '3')
    const known = Y.encodeStateVector(source)
    const receiver = new Y.Doc()
    Y.applyUpdate(receiver, Y.encodeStateAsUpdate(source))
    element(source).setAttribute('width', '4')
    const change = Y.encodeStateAsUpdate(source, known)
    expect(newerInUpdate(change, receiver)).toBe(true)
    expect(newerInDoc(source, FRAGMENT)).toBe(true)
    const joined = new Y.Doc()
    Y.applyUpdate(joined, Y.encodeStateAsUpdate(source))
    expect(element(joined).getAttribute('width')).toBe('4')
    expect(newerInDoc(joined, FRAGMENT)).toBe(true)

    const plain = page()
    element(plain).setAttribute('textColor', 'red')
    const before = Y.encodeStateVector(plain)
    const listener = new Y.Doc()
    Y.applyUpdate(listener, Y.encodeStateAsUpdate(plain))
    element(plain).setAttribute('textColor', 'blue')
    expect(newerInUpdate(Y.encodeStateAsUpdate(plain, before), listener)).toBe(false)
    expect(newerInDoc(plain, FRAGMENT)).toBe(false)
  })

  it('finds a table cell property this version does not know in saved blocks', () => {
    const [table] = fromMarkdown('| Line | Start |\n| --- | --- |\n| 4 | 05:10 |').blocks
    expect(newerInBlocks([table!])).toBe(false)
    const content = table!.content as TableContent
    const odd = { ...content, rows: content.rows.map((row, i) => (i ? row : { cells: row.cells.map((cell) => ({ ...cell, props: { ...cell.props, rotation: 90 } })) })) }
    expect(newerInBlocks([{ ...table!, content: odd }])).toBe(true)
  })

  it('finds a style value with settings this version does not know', () => {
    const styled = page()
    const words = (container(styled).get(0) as Y.XmlElement).get(0) as Y.XmlText
    words.format(0, 2, { bold: true })
    expect(newerInDoc(styled, FRAGMENT)).toBe(false)
    words.format(0, 2, { italic: { tone: 'soft' } })
    expect(newerInDoc(styled, FRAGMENT)).toBe(true)
  })

  it('shows what a page from a newer version holds inside the blocks it cannot show', () => {
    const blocks = fromMarkdown('Before\n\nInside one\n\nInside two\n\nAfter').blocks
    const [before, one, two, after] = blocks
    const strange = [before!, { id: 'c1', type: 'futureList', props: {}, children: [{ id: 'k1', type: 'futureColumn', props: {}, children: [one!] }, { id: 'k2', type: 'futureColumn', props: {}, children: [two!] }] }, after!] as Block[]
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
    outer.insert(0, [new Y.XmlElement('futureBlock'), children])
    const layout = new Y.XmlElement('futureList')
    const column = new Y.XmlElement('futureColumn')
    column.insert(0, [kept('i2')])
    layout.insert(0, [column])
    group.insert(1, [outer, layout])
    const shown = yDocToBlocks(BlockNoteEditor.create({ schema }), readableDoc(doc, FRAGMENT), FRAGMENT)
    expect(shown.map((b) => textOf(b.content))).toEqual(['Before', 'Kept inside', 'Kept inside', 'After'])
    expect(newerInDoc(readableDoc(doc, FRAGMENT), FRAGMENT)).toBe(false)
  })
})

const para = (text: string) => ({ type: 'paragraph' as const, content: text })
const shapeOf = (blocks: { type: string; content?: unknown; children: unknown[] }[]): unknown =>
  blocks.map((b) => (b.type === 'columnList' || b.type === 'column' ? { [b.type]: shapeOf(b.children as never) } : textOf(b.content)))

function withColumns(...columns: string[][]) {
  const editor = BlockNoteEditor.create({ schema })
  editor.replaceBlocks(editor.document, [para('Above'), { type: 'columnList', children: columns.map((texts) => ({ type: 'column', children: texts.map(para) })) }, para('Below')] as never)
  return editor
}

describe('columns', () => {
  it('puts empty columns in place of the empty block the slash menu was opened in', () => {
    const editor = BlockNoteEditor.create({ schema })
    editor.replaceBlocks(editor.document, [para('Intro'), para('/')] as never)
    editor.setTextCursorPosition(editor.document[1]!.id, 'end')
    insertColumns(editor, 3)
    const [intro, list] = editor.document
    expect(textOf(intro!.content)).toBe('Intro')
    expect(list!.type).toBe('columnList')
    expect(list!.children.map((c) => [c.type, c.children.map((b) => b.type)])).toEqual([['column', ['paragraph']], ['column', ['paragraph']], ['column', ['paragraph']]])
    expect(editor.getTextCursorPosition().block.id).toBe(list!.children[0]!.children[0]!.id)
    expect(editor.document).toHaveLength(2)
  })

  it('adds columns after a block that has text', () => {
    const editor = BlockNoteEditor.create({ schema })
    editor.replaceBlocks(editor.document, [para('Intro')] as never)
    editor.setTextCursorPosition(editor.document[0]!.id, 'end')
    insertColumns(editor, 2)
    expect(shapeOf(editor.document as never)).toEqual(['Intro', { columnList: [{ column: [''] }, { column: [''] }] }])
  })

  it('puts columns at the top of the page, below the block the slash menu was opened in', () => {
    const editor = BlockNoteEditor.create({ schema })
    editor.replaceBlocks(editor.document, [{ type: 'toggleListItem', content: 'More', children: [para('Inside')] }, para('After')] as never)
    editor.setTextCursorPosition(editor.document[0]!.children[0]!.id, 'end')
    insertColumns(editor, 2)
    expect(shapeOf(editor.document as never)).toEqual(['More', { columnList: [{ column: [''] }, { column: [''] }] }, 'After'])
    expect(editor.document[0]!.children.map((b) => b.type)).toEqual(['paragraph'])

    editor.setTextCursorPosition(editor.document[1]!.children[1]!.children[0]!.id, 'end')
    insertColumns(editor, 3)
    expect(editor.document.map((b) => b.type)).toEqual(['toggleListItem', 'columnList', 'columnList', 'paragraph'])
    expect(editor.document[2]!.children).toHaveLength(3)
  })

  it('unwraps a column list that ends up inside another block, and leaves one at the top alone', () => {
    const editor = BlockNoteEditor.create({ schema })
    editor.replaceBlocks(editor.document, [
      { type: 'toggleListItem', content: 'More', children: [para('Inside')] },
      { type: 'columnList', children: [{ type: 'column', children: [para('Left')] }, { type: 'column', children: [para('Right')] }] },
    ] as never)
    expect(editor.document.map((b) => b.type)).toEqual(['toggleListItem', 'columnList'])
    const list = editor.document[1]!
    expect(editor.transact((tr) => liftNested(tr))).toBe(false)
    editor.transact(() => {
      editor.removeBlocks([list.id])
      editor.insertBlocks([copyOf(list as never)], editor.document[0]!.children[0]!.id, 'after')
    })
    expect(editor.document[0]!.children.map((b) => b.type)).toEqual(['paragraph', 'columnList'])
    expect(editor.transact((tr) => liftNested(tr))).toBe(true)
    expect(shapeOf(editor.document as never)).toEqual(['More'])
    expect(shapeOf(editor.document[0]!.children as never)).toEqual(['Inside', 'Left', 'Right'])
  })

  it('writes the blocks of each column in order, and reads them back as plain blocks', () => {
    const editor = withColumns(['Left', 'More left'], ['Right'])
    const text = toMarkdown(editor.document as never)
    expect(text).toBe('Above\n\nLeft\n\nMore left\n\nRight\n\nBelow')
    expect(fromMarkdown(text).blocks.map((b) => b.type)).toEqual(['paragraph', 'paragraph', 'paragraph', 'paragraph', 'paragraph'])
  })

  it('keeps numbered lists counting within their own column', () => {
    const editor = BlockNoteEditor.create({ schema })
    const item = (text: string) => ({ type: 'numberedListItem', content: text })
    editor.replaceBlocks(editor.document, [{ type: 'columnList', children: [{ type: 'column', children: [item('a'), item('b')] }, { type: 'column', children: [item('c')] }] }] as never)
    expect(toMarkdown(editor.document as never)).toBe('1. a\n2. b\n\n1. c')
  })

  it('removes a column that was emptied and unwraps a list left with one column', () => {
    const three = withColumns(['Left'], ['Middle'], ['Right'])
    three.removeBlocks([three.document[1]!.children[1]!.children[0]!.id])
    expect(shapeOf(three.document as never)).toEqual(['Above', { columnList: [{ column: ['Left'] }, { column: ['Right'] }] }, 'Below'])

    const two = withColumns(['Left', 'More left'], ['Right'])
    two.removeBlocks([two.document[1]!.children[1]!.children[0]!.id])
    expect(shapeOf(two.document as never)).toEqual(['Above', 'Left', 'More left', 'Below'])
  })

  it('places a dragged block beside another, in a new column list or as a new column', () => {
    const editor = BlockNoteEditor.create({ schema })
    editor.replaceBlocks(editor.document, [para('One'), para('Two'), para('Three'), para('Four')] as never)
    const [one, two, three, four] = editor.document
    expect(mayPlaceBeside(editor, [two as never], one!.id)).toBe(true)
    placeBeside(editor, [two!.id], one!.id, 'right', true)
    expect(shapeOf(editor.document as never)).toEqual([{ columnList: [{ column: ['One'] }, { column: ['Two'] }] }, 'Three', 'Four'])
    expect(editor.document[0]!.children[1]!.children[0]!.id).toBe(two!.id)

    placeBeside(editor, [three!.id], one!.id, 'left', true)
    expect(shapeOf(editor.document as never)).toEqual([{ columnList: [{ column: ['Three'] }, { column: ['One'] }, { column: ['Two'] }] }, 'Four'])

    placeBeside(editor, [one!.id], four!.id, 'left', true)
    expect(shapeOf(editor.document as never)).toEqual([{ columnList: [{ column: ['Three'] }, { column: ['Two'] }] }, { columnList: [{ column: ['One'] }, { column: ['Four'] }] }])

    placeBeside(editor, [two!.id], four!.id, 'right', false)
    expect(shapeOf(editor.document as never)).toEqual([{ columnList: [{ column: ['Three'] }, { column: ['Two'] }] }, { columnList: [{ column: ['One'] }, { column: ['Four'] }, { column: ['Two'] }] }])
    expect(editor.document[1]!.children[2]!.children[0]!.id).not.toBe(two!.id)
  })

  it('keeps the dragged blocks where they were when the block they were dropped beside is gone', () => {
    const editor = BlockNoteEditor.create({ schema })
    editor.replaceBlocks(editor.document, [para('One'), para('Two'), para('Three')] as never)
    const [one, two, three] = editor.document
    editor.removeBlocks([one!.id])
    expect(placeBeside(editor, [two!.id], one!.id, 'right', true)).toBe(false)
    expect(shapeOf(editor.document as never)).toEqual(['Two', 'Three'])
    editor.updateBlock(two!.id, { content: 'Two, edited meanwhile' } as never)
    editor.removeBlocks([two!.id])
    expect(placeBeside(editor, [two!.id], three!.id, 'left', true)).toBe(false)
    expect(shapeOf(editor.document as never)).toEqual(['Three'])
  })

  it('places what the dragged block holds at the moment of the drop', () => {
    const editor = BlockNoteEditor.create({ schema })
    editor.replaceBlocks(editor.document, [para('One'), para('Two')] as never)
    const [one, two] = editor.document
    editor.updateBlock(two!.id, { content: 'Two, edited meanwhile' } as never)
    expect(placeBeside(editor, [two!.id], one!.id, 'right', true)).toBe(true)
    expect(shapeOf(editor.document as never)).toEqual([{ columnList: [{ column: ['One'] }, { column: ['Two, edited meanwhile'] }] }])
  })

  it('leaves inline databases and pages out when it copies columns', () => {
    const editor = BlockNoteEditor.create({ schema })
    editor.replaceBlocks(editor.document, [
      { type: 'columnList', children: [{ type: 'column', children: [para('Notes'), { type: 'database', props: { page: 'd1', title: 'Tasks' } }] }, { type: 'column', children: [{ type: 'subpage', props: { page: 's1', title: 'Plan' } }] }] },
    ] as never)
    const [list] = editor.document
    editor.insertBlocks([copyOf(list as never)], list!.id, 'after')
    const copy = editor.document[1]!
    expect(copy.type).toBe('columnList')
    expect(copy.children.map((c) => c.children.map((b) => b.type))).toEqual([['paragraph'], ['paragraph']])
    expect(JSON.stringify(copy)).not.toMatch(/"d1"|"s1"/)
  })

  it('does not place a block beside itself, inside a nested block or past five columns', () => {
    const editor = withColumns(['A'], ['B'], ['C'], ['D'], ['E'])
    const list = editor.document[1]!
    const a = list.children[0]!.children[0]!
    expect(mayPlaceBeside(editor, [a as never], a.id)).toBe(false)
    expect(mayPlaceBeside(editor, [editor.document[0] as never], a.id)).toBe(false)
    expect(mayPlaceBeside(editor, [list as never], editor.document[0]!.id)).toBe(false)
    editor.replaceBlocks(editor.document, [{ type: 'bulletListItem', content: 'Item', children: [para('Under')] }, para('Free')] as never)
    expect(mayPlaceBeside(editor, [editor.document[1] as never], editor.document[0]!.children[0]!.id)).toBe(false)
  })

  it('keeps columns, their widths and their blocks through the shared document', () => {
    const editor = withColumns(['Left'], ['Right'])
    editor.updateBlock(editor.document[1]!.children[0]!.id, { props: { width: 1.5 } } as never)
    const doc = blocksToYDoc(editor, editor.document as never, FRAGMENT)
    const other = new Y.Doc()
    Y.applyUpdate(other, Y.encodeStateAsUpdate(doc))
    const back = yDocToBlocks(BlockNoteEditor.create({ schema }), other, FRAGMENT)
    expect(back).toEqual(editor.document)
    expect(back[1]!.children.map((c) => c.props)).toEqual([{ width: 1.5 }, { width: 1 }])
    const envelope = parseEnvelope(serializeEnvelope({ v: 1, blocks: back as never, provenance: {} }))
    expect(shapeOf(envelope!.blocks)).toEqual(shapeOf(editor.document as never))
  })
})

describe('moving a block to another page', () => {
  it('offers Move to only for blocks without a page or a database inside', () => {
    const block = (type: string, children: never[] = []) => ({ id: type, type, props: {}, content: [], children }) as never
    expect(holdsPage(block('paragraph', [block('bulletListItem')]))).toBe(false)
    expect(holdsPage(block('paragraph', [block('subpage')]))).toBe(true)
    expect(holdsPage(block('database'))).toBe(true)
  })
})
