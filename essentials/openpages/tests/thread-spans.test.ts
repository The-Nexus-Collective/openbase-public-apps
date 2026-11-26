// @vitest-environment jsdom
import { BlockNoteEditor } from '@blocknote/core'
import { blocksToYDoc } from '@blocknote/core/yjs'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { initProseMirrorDoc } from 'y-prosemirror'
import * as Y from 'yjs'
import { fromMarkdown } from '../shared/blocks/markdown'
import { selectionAnchor, threadRanges } from '../src/canvas/anchors'
import { spanAt, spanOf } from '../src/canvas/spans'
import { FRAGMENT, schema } from '../src/canvas/schema'
import { endIn } from '../server/comments'
import { quoted, threadCounts } from '../src/pages/comments-panel'

const container = (id: string, text: string) => `<div data-node-type="blockContainer" data-id="${id}"><div class="bn-block"><div class="bn-block-content"><p>${text}</p></div></div></div>`

function page() {
  const root = document.createElement('div')
  root.innerHTML = container('b1', 'The quick fox jumps') + container('b2', 'over the lazy dog') + container('b3', 'and the slow cat sleeps')
  document.body.append(root)
  return root
}

const textIn = (root: Element, id: string) => root.querySelector(`[data-id="${id}"] p`)!.firstChild as Text

function select(start: Text, from: number, end: Text, to: number) {
  const range = document.createRange()
  range.setStart(start, from)
  range.setEnd(end, to)
  const sel = document.getSelection()!
  sel.removeAllRanges()
  sel.addRange(range)
}

beforeAll(() => {
  globalThis.CSS ??= { escape: (value: string) => value.replace(/["\\]/g, '\\$&') } as never
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('threads on words across blocks', () => {
  it('takes the words from where the selection starts to the end of its block, and the words of the last block up to where it ends', () => {
    const root = page()
    select(textIn(root, 'b1'), 10, textIn(root, 'b3'), 12)
    expect(selectionAnchor(root)).toEqual({ block: 'b1', quote: 'fox jumps', at: 10, endBlock: 'b3', endQuote: 'and the slow' })
    select(textIn(root, 'b1'), 4, textIn(root, 'b2'), 0)
    expect(selectionAnchor(root)).toEqual({ block: 'b1', quote: 'quick fox jumps', at: 4 })
  })

  it('marks the words across every block between, and what is left when part of them is gone', () => {
    const root = page()
    const thread = { block: 'b1', quotes: [{ quote: 'fox jumps', at: 10, endBlock: 'b3', endQuote: 'and the slow' }] }
    expect(threadRanges(root, [thread]).map((r) => r.toString())).toEqual(['fox jumpsover the lazy dogand the slow'])

    root.querySelector('[data-id="b3"] p')!.textContent = 'and a sleeping cat'
    expect(threadRanges(root, [thread]).map((r) => r.toString())).toEqual(['fox jumps'])
    root.querySelector('[data-id="b3"]')!.remove()
    expect(threadRanges(root, [thread]).map((r) => r.toString())).toEqual(['fox jumps'])

    const later = page()
    later.querySelector('[data-id="b1"]')!.remove()
    expect(threadRanges(later, [thread]).map((r) => r.toString())).toEqual(['and the slow'])
    expect(threadRanges(later, [{ block: 'b1', quotes: [{ quote: 'fox jumps', at: 10, endBlock: 'b3', endQuote: null }] }]).map((r) => r.toString())).toEqual(['and the slow cat sleeps'])
  })

  it('takes where the editor kept the words before looking for them again', () => {
    const root = page()
    const kept = document.createRange()
    kept.setStart(textIn(root, 'b2'), 0)
    kept.setEnd(textIn(root, 'b2'), 4)
    const thread = { block: 'b1', quotes: [{ quote: 'fox jumps', at: 10, endBlock: 'b3', endQuote: 'and the slow', span: 'kept' }] }
    expect(threadRanges(root, [thread], (span) => (span === 'kept' ? kept : null)).map((r) => r.toString())).toEqual(['over'])
    expect(threadRanges(root, [thread], () => null).map((r) => r.toString())).toEqual(['fox jumpsover the lazy dogand the slow'])
  })

  it('keeps its place in the shared editing state while others write before it and inside it', () => {
    const editor = BlockNoteEditor.create({ schema })
    const here = blocksToYDoc(editor, fromMarkdown('The quick fox jumps\n\nover the lazy dog\n\nand the slow cat sleeps').blocks as never, FRAGMENT)
    const there = new Y.Doc()
    Y.applyUpdate(there, Y.encodeStateAsUpdate(here))
    const bound = (doc: Y.Doc) => {
      const type = doc.getXmlFragment(FRAGMENT)
      const { doc: node, mapping } = initProseMirrorDoc(type, editor.pmSchema)
      return { node, bound: { doc, type, mapping } }
    }
    const before = bound(here)
    const text = before.node.textBetween(0, before.node.content.size, '|')
    const from = text.indexOf('fox')
    const position = (offset: number) => {
      let pos = -1
      let seen = 0
      before.node.descendants((n, at) => {
        if (pos >= 0 || !n.isText) return pos < 0
        const length = n.text!.length + 1
        if (offset < seen + length) pos = at + offset - seen
        seen += length
        return false
      })
      return pos
    }
    const start = position(from)
    const end = position(text.indexOf('slow') + 4)
    expect(before.node.textBetween(start, end, '|')).toBe('fox jumps|over the lazy dog|and the slow')
    const span = spanOf(before.bound, start, end)!
    expect(span).toMatch(/^[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+$/)

    const words = (doc: Y.Doc, block: number) => ((((doc.getXmlFragment(FRAGMENT).get(0) as Y.XmlElement).get(block) as Y.XmlElement).get(0) as Y.XmlElement).get(0)) as Y.XmlText
    words(there, 0).insert(0, 'See: ')
    words(there, 1).insert(5, 'very ')
    Y.applyUpdate(here, Y.encodeStateAsUpdate(there, Y.encodeStateVector(here)))

    const after = bound(here)
    const moved = spanAt(after.bound, span)!
    expect(after.node.textBetween(moved.from, moved.to, '|')).toBe('fox jumps|over very the lazy dog|and the slow')

    const reseeded = blocksToYDoc(editor, fromMarkdown('The quick fox jumps\n\nover the lazy dog').blocks as never, FRAGMENT)
    expect(spanAt(bound(reseeded).bound, span)).toBeNull()
    expect(spanAt(after.bound, 'not.a-span')).toBeNull()
    expect(spanAt(after.bound, 'AAAA.AAAA')).toBeNull()
  })

  it('keeps the last block only when it comes after the first in the saved page', () => {
    const blocks = fromMarkdown('The quick fox\n\n- over the lazy dog\n  - and the slow cat').blocks
    const [first, list] = blocks
    const nested = list!.children[0]!
    expect(endIn(blocks, first!.id, nested.id, '  and   the slow ')).toEqual({ block: nested.id, quote: 'and the slow' })
    expect(endIn(blocks, first!.id, list!.id, 'a sleeping cat')).toEqual({ block: list!.id, quote: null })
    expect(endIn(blocks, nested.id, first!.id, 'The quick')).toBeNull()
    expect(endIn(blocks, first!.id, first!.id, 'The quick')).toBeNull()
    expect(endIn(blocks, first!.id, 'not-on-the-page', 'x')).toBeNull()
  })

  it('shows the words of a thread across blocks from start to end, and marks only open threads', () => {
    expect(quoted({ quote: 'fox jumps', endBlock: 'b3', endQuote: 'and the slow' })).toBe('fox jumps … and the slow')
    expect(quoted({ quote: 'fox jumps', endBlock: null, endQuote: null })).toBe('fox jumps')
    const base = { author: null, text: 'x', at: '', edited: false, mine: false, removable: false, property: null, thread: null, resolved: false, resolvedBy: null, resolvable: false, reactions: [], attachments: [], unread: false, muted: false }
    const counts = threadCounts([
      { ...base, id: 'c1', block: 'b1', quote: null, offset: null, endBlock: 'b3', endQuote: 'and the slow', span: 'AAAA.AAAA' },
      { ...base, id: 'c2', block: 'b1', quote: 'fox', offset: 10, endBlock: null, endQuote: null, span: null, resolved: true },
    ])
    expect(counts).toEqual([{ block: 'b1', count: 1, quotes: [{ quote: '', at: null, endBlock: 'b3', endQuote: 'and the slow', span: 'AAAA.AAAA' }] }])
  })
})
