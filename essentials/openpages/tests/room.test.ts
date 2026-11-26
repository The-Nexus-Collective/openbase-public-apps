// @vitest-environment jsdom
import { BlockNoteEditor } from '@blocknote/core'
import { blocksToYDoc } from '@blocknote/core/yjs'
import { EditorState } from 'prosemirror-state'
import { describe, expect, it } from 'vitest'
import { absolutePositionToRelativePosition, initProseMirrorDoc } from 'y-prosemirror'
import { fromMarkdown } from '../shared/blocks/markdown'
import { frameKey } from '../src/canvas/present'
import { cursorOf, suggestionAnchor } from '../src/canvas/room'
import { FRAGMENT, schema } from '../src/canvas/schema'

function room(markdown: string) {
  const editor = BlockNoteEditor.create({ schema })
  const doc = blocksToYDoc(editor, fromMarkdown(markdown).blocks as never, FRAGMENT)
  const type = doc.getXmlFragment(FRAGMENT)
  const { doc: node, mapping } = initProseMirrorDoc(type, editor.pmSchema)
  return { node, bound: { doc, type, mapping }, state: EditorState.create({ doc: node }) }
}

const at = (node: ReturnType<typeof room>['node'], word: string) => {
  let pos = -1
  node.descendants((n, p) => {
    if (pos < 0 && n.isText && n.text!.includes(word)) pos = p + n.text!.indexOf(word)
    return pos < 0
  })
  return pos
}

const key = (init: KeyboardEventInit) => new KeyboardEvent('keydown', init)

describe('where others are on the page', () => {
  it('finds the cursor of a person from what their editor shares, and nothing for someone without one', () => {
    const { node, bound } = room('Doors open at nine\n\nBring the keys')
    const keys = at(node, 'keys')
    const head = JSON.parse(JSON.stringify(absolutePositionToRelativePosition(keys, bound.type, bound.mapping))) as unknown
    const peers = new Map<number, Record<string, unknown>>([
      [7, { user: { name: 'Ann', id: 'ann' } }],
      [8, { user: { name: 'Ben', id: 'ben' }, cursor: { anchor: head, head } }],
    ])
    expect(cursorOf(bound, peers, 'ben')).toBe(keys)
    expect(cursorOf(bound, peers, 'ann')).toBeNull()
    expect(cursorOf(bound, peers, 'cleo')).toBeNull()
  })

  it('anchors a comment on a suggestion to its words and where they sit in the block', () => {
    const { node, bound, state } = room('Bring two red chairs')
    const from = at(node, 'red')
    const block = String(state.doc.resolve(from).node(-1).attrs.id)
    const anchor = suggestionAnchor(state, bound, { block, from, to: from + 3, text: 'red' })
    expect(anchor).toMatchObject({ block, quote: 'red', at: 10 })
    expect(anchor.span).toMatch(/\./)
    expect(suggestionAnchor(state, null, { block, from, to: from + 3, text: ' red ' })).toEqual({ block, quote: 'red', at: 10 })
  })
})

describe('page keys in the canvas', () => {
  it('opens quick find with Mod+P and Mod+K, leaves Mod+K to links while words are selected, and presents with Mod+Alt+P', () => {
    const no = () => false
    expect(frameKey(key({ key: 'k', metaKey: true }), no)).toBe('find')
    expect(frameKey(key({ key: 'K', ctrlKey: true }), no)).toBe('find')
    expect(frameKey(key({ key: 'k', ctrlKey: true }), () => true)).toBeNull()
    expect(frameKey(key({ key: 'p', metaKey: true }), () => true)).toBe('find')
    expect(frameKey(key({ key: 'π', code: 'KeyP', metaKey: true, altKey: true }), no)).toBe('present')
    expect(frameKey(key({ key: 'k' }), no)).toBeNull()
    expect(frameKey(key({ key: 'k', metaKey: true, shiftKey: true }), no)).toBeNull()
  })
})
