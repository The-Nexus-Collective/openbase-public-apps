// @vitest-environment jsdom
import { BlockNoteEditor } from '@blocknote/core'
import { TextSelection } from 'prosemirror-state'
import { afterEach, describe, expect, it } from 'vitest'
import { ySyncPluginKey } from 'y-prosemirror'
import { toMarkdown } from '../shared/blocks/markdown'
import { onlySuggests, readSuggested, rejectSuggestions, suggestedValue } from '../shared/blocks/suggestions'
import type { Block, Inline } from '../shared/blocks/types'
import { newerInBlocks } from '../src/canvas/newer'
import { schema, type PageEditor } from '../src/canvas/schema'
import { resolveAll, resolveSuggestions, suggestionsIn, suggestMode } from '../src/canvas/suggest'

const ANN = '11111111-1111-4111-8111-111111111111'
const BEN = '22222222-2222-4222-8222-222222222222'
const made: PageEditor[] = []

function editorWith(text: string, me = ANN) {
  const state = { on: true, me }
  const editor = BlockNoteEditor.create({ schema, extensions: [suggestMode({ on: () => state.on, me: () => state.me })] }) as unknown as PageEditor
  const el = document.createElement('div')
  document.body.append(el)
  editor.mount(el)
  state.on = false
  editor.replaceBlocks(editor.document, [{ type: 'paragraph', content: text }])
  state.on = true
  made.push(editor)
  return { editor, state }
}

const start = (editor: PageEditor) => {
  let at = 0
  editor.prosemirrorState.doc.descendants((node, pos) => {
    if (!at && node.isTextblock) at = pos + 1
    return !at
  })
  return at
}

function caret(editor: PageEditor, offset: number, to = offset) {
  const view = editor.prosemirrorView!
  const base = start(editor)
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, base + offset, base + to)))
}

function type(editor: PageEditor, text: string) {
  const view = editor.prosemirrorView!
  for (const ch of text) {
    const { from, to } = view.state.selection
    view.dispatch(view.state.tr.insertText(ch, from, to))
  }
}

function backspace(editor: PageEditor) {
  const view = editor.prosemirrorView!
  const { from } = view.state.selection
  view.dispatch(view.state.tr.delete(from - 1, from))
}

const inline = (editor: PageEditor) => (editor.document[0]!.content ?? []) as unknown as Inline[]
const text = (items: Inline[]) => items.map((i) => (i.type === 'text' ? i.text : '')).join('')

afterEach(() => {
  for (const e of made.splice(0)) e.unmount()
  document.body.innerHTML = ''
})

describe('suggested edits in the editor', () => {
  it('marks typed words as an insertion and deleted words as a deletion by the person suggesting, keeping the deleted words on the page', () => {
    const { editor } = editorWith('Booth at noon')
    caret(editor, 13)
    type(editor, ' sharp')
    caret(editor, 8)
    backspace(editor)
    backspace(editor)
    backspace(editor)
    expect(text(inline(editor))).toBe('Booth at noon sharp')
    const found = suggestionsIn(editor.prosemirrorState.doc)
    expect(found.map((s) => [s.kind, s.by, s.text])).toEqual([
      ['del', ANN, ' at'],
      ['add', ANN, ' sharp'],
    ])
    expect(editor.prosemirrorState.selection.from).toBe(start(editor) + 5)
    expect(toMarkdown(editor.document as unknown as Block[])).toBe('Booth at noon')
  })

  it('takes back typed words for real when their author deletes them again, and replaces a selection as deletion then insertion', () => {
    const { editor } = editorWith('Tent rental')
    caret(editor, 11)
    type(editor, 's')
    backspace(editor)
    expect(suggestionsIn(editor.prosemirrorState.doc)).toEqual([])
    caret(editor, 0, 4)
    type(editor, 'Stage')
    expect(suggestionsIn(editor.prosemirrorState.doc).map((s) => [s.kind, s.text])).toEqual([
      ['del', 'Tent'],
      ['add', 'Stage'],
    ])
    expect(text(inline(editor))).toBe('TentStage rental')
  })

  it('records a formatting change with what it was, and refuses block changes while suggesting', () => {
    const { editor } = editorWith('Load the van')
    caret(editor, 5, 8)
    editor.addStyles({ bold: true })
    const [format] = suggestionsIn(editor.prosemirrorState.doc)
    expect(format).toMatchObject({ kind: 'format', by: ANN, text: 'the', was: { bold: false } })
    const before = JSON.stringify(editor.document)
    editor.updateBlock(editor.document[0]!.id, { type: 'heading' })
    editor.insertBlocks([{ type: 'paragraph', content: 'Sneaked in' }], editor.document[0]!.id, 'after')
    expect(JSON.stringify(editor.document)).toBe(before)
  })

  it('accepts and rejects one suggestion or all of them', () => {
    const { editor, state } = editorWith('Doors open at nine')
    caret(editor, 18)
    type(editor, ' sharp')
    caret(editor, 11)
    backspace(editor)
    backspace(editor)
    backspace(editor)
    caret(editor, 0, 5)
    editor.addStyles({ italic: true })
    state.on = false
    const list = suggestionsIn(editor.prosemirrorState.doc)
    expect(list.map((s) => s.kind).sort()).toEqual(['add', 'del', 'format'])
    expect(resolveSuggestions(editor, list.filter((s) => s.kind === 'add'), true)).toBe(1)
    expect(text(inline(editor))).toBe('Doors open at nine sharp')
    expect(resolveSuggestions(editor, list.filter((s) => s.kind === 'del'), false)).toBe(1)
    expect(resolveSuggestions(editor, list.filter((s) => s.kind === 'format'), false)).toBe(1)
    expect(inline(editor)).toEqual([{ type: 'text', text: 'Doors open at nine sharp', styles: {} }])

    state.on = true
    caret(editor, 0, 5)
    type(editor, 'Gates')
    state.on = false
    expect(resolveAll(editor, true)).toBe(2)
    expect(inline(editor)).toEqual([{ type: 'text', text: 'Gates open at nine sharp', styles: {} }])
  })

  it('leaves editing alone when suggesting is off, and changes that come from others while it is on', () => {
    const { editor, state } = editorWith('Plain')
    const view = editor.prosemirrorView!
    view.dispatch(view.state.tr.insertText(' remote', start(editor) + 5).setMeta(ySyncPluginKey, { isChangeOrigin: true }))
    state.on = false
    caret(editor, 12)
    type(editor, ' text')
    expect(text(inline(editor))).toBe('Plain remote text')
    expect(suggestionsIn(editor.prosemirrorState.doc)).toEqual([])
    expect(newerInBlocks(editor.document as unknown as Block[])).toBe(false)
  })
})

describe('suggestions in the saved page', () => {
  const add = (by: string) => suggestedValue({ by })
  const stored: Inline[] = [{ type: 'text', text: 'Bring two chairs', styles: {} }]

  it('reads suggestions and shows the text of a page without them', () => {
    const next: Inline[] = [
      { type: 'text', text: 'Bring ', styles: {} },
      { type: 'text', text: 'two', styles: { suggestDel: add(ANN) } },
      { type: 'text', text: 'four', styles: { suggestAdd: add(ANN) } },
      { type: 'text', text: ' chairs', styles: { suggestFormat: suggestedValue({ by: BEN, was: { bold: false } }), bold: true } },
    ]
    expect(readSuggested(add(ANN))).toEqual({ by: ANN })
    expect(readSuggested('{"by":"x","was":{"suggestAdd":true}}')).toBeNull()
    expect(rejectSuggestions(next)).toEqual(stored)
    const block: Block = { id: 'b1', type: 'paragraph', props: {}, content: next, children: [] }
    expect(toMarkdown([block])).toBe('Bring two chairs')
  })

  it('lets a person only add or take back their own suggestions', () => {
    const mine: Inline[] = [
      { type: 'text', text: 'Bring two', styles: {} },
      { type: 'text', text: ' red', styles: { suggestAdd: add(ANN) } },
      { type: 'text', text: ' chairs', styles: {} },
    ]
    expect(onlySuggests(stored, mine, ANN)).toBe(true)
    expect(onlySuggests(stored, mine, BEN)).toBe(false)
    expect(onlySuggests(stored, [{ type: 'text', text: 'Bring ten chairs', styles: {} }], ANN)).toBe(false)
    expect(onlySuggests(stored, [{ type: 'text', text: 'Bring two chairs', styles: { bold: true } }], ANN)).toBe(false)
    expect(onlySuggests(mine, stored, ANN)).toBe(true)
    expect(onlySuggests(mine, stored, BEN)).toBe(false)
    expect(onlySuggests(stored, [{ type: 'text', text: 'Bring two chairs', styles: { suggestDel: 'not json' } }], ANN)).toBe(false)
  })
})
