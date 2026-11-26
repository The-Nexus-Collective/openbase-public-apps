// @vitest-environment jsdom
import { BlockNoteEditor } from '@blocknote/core'
import { afterEach, describe, expect, it } from 'vitest'
import { readSuggested } from '../shared/blocks/suggestions'
import type { Inline } from '../shared/blocks/types'
import { schema, type PageEditor } from '../src/canvas/schema'
import { resolveAll, resolveSuggestions, suggestionsIn, suggestMode } from '../src/canvas/suggest'
import { changedBlocks, contentOf, placeSuggestion } from '../src/canvas/suggest-view'
import type { Block } from '../shared/blocks/types'

const ANN = '11111111-1111-4111-8111-111111111111'
const BEN = '22222222-2222-4222-8222-222222222222'
const made: PageEditor[] = []

function editorWith(texts: string[], me = ANN) {
  const state = { on: false, me }
  const editor = BlockNoteEditor.create({ schema, extensions: [suggestMode({ on: () => state.on, me: () => state.me })] }) as unknown as PageEditor
  const el = document.createElement('div')
  document.body.append(el)
  editor.mount(el)
  editor.replaceBlocks(editor.document, texts.map((text, i) => ({ id: `b${i + 1}`, type: 'paragraph', content: text })) as never)
  state.on = true
  made.push(editor)
  return { editor, state }
}

const texts = (editor: PageEditor) => editor.document.map((b) => ((b.content ?? []) as unknown as Inline[]).map((i) => (i.type === 'text' ? i.text : '')).join(''))
const marked = (editor: PageEditor, id: string) =>
  ((editor.getBlock(id)?.content ?? []) as unknown as Inline[]).map((i) => (i.type === 'text' ? Object.keys(i.styles).filter((k) => k.startsWith('suggest')).map((k) => `${k}:${readSuggested(i.styles[k as never])?.by}`).join() : ''))

afterEach(() => {
  for (const e of made.splice(0)) e.unmount()
  document.body.innerHTML = ''
})

describe('suggesting whole blocks', () => {
  it('adds a new block as a suggestion of the person, its words marked as added', () => {
    const { editor } = editorWith(['Gate opens at six'])
    editor.insertBlocks([{ id: 'new', type: 'paragraph', content: 'Bring your badge' }] as never, 'b1', 'after')
    expect(texts(editor)).toEqual(['Gate opens at six', 'Bring your badge'])
    expect(marked(editor, 'new')).toEqual([`suggestAdd:${ANN}`])
    expect(suggestionsIn(editor.prosemirrorState.doc)).toEqual([expect.objectContaining({ kind: 'add', block: 'new', text: 'Bring your badge' })])
  })

  it('keeps a removed block on the page, struck through as the person\'s deletion', () => {
    const { editor } = editorWith(['Gate opens at six', 'Old rule', 'Ask the lead'])
    editor.removeBlocks(['b2'])
    expect(texts(editor)).toEqual(['Gate opens at six', 'Old rule', 'Ask the lead'])
    expect(editor.document[1]!.id).toBe('b2')
    expect(marked(editor, 'b2')).toEqual([`suggestDel:${ANN}`])
  })

  it('takes a block the person suggested back out for real when they remove it', () => {
    const { editor } = editorWith(['Gate opens at six'])
    editor.insertBlocks([{ id: 'new', type: 'paragraph', content: 'Typo' }] as never, 'b1', 'after')
    editor.removeBlocks(['new'])
    expect(texts(editor)).toEqual(['Gate opens at six'])
  })

  it('accepts an added block into the page and a removed block out of it', () => {
    const { editor, state } = editorWith(['Gate opens at six', 'Old rule'])
    editor.insertBlocks([{ id: 'new', type: 'paragraph', content: 'Bring your badge' }] as never, 'b2', 'after')
    editor.removeBlocks(['b2'])
    state.on = false
    expect(resolveAll(editor, true)).toBe(2)
    expect(texts(editor)).toEqual(['Gate opens at six', 'Bring your badge'])
    expect(marked(editor, 'new')).toEqual([''])
  })

  it('rejects an added block off the page and keeps a block suggested for removal', () => {
    const { editor, state } = editorWith(['Gate opens at six', 'Old rule'])
    editor.insertBlocks([{ id: 'new', type: 'paragraph', content: 'Bring your badge' }] as never, 'b2', 'after')
    editor.removeBlocks(['b2'])
    state.on = false
    const list = suggestionsIn(editor.prosemirrorState.doc)
    expect(resolveSuggestions(editor, list.filter((s) => s.kind === 'add'), false)).toBe(1)
    expect(texts(editor)).toEqual(['Gate opens at six', 'Old rule'])
    expect(resolveSuggestions(editor, list.filter((s) => s.kind === 'del'), false)).toBe(1)
    expect(marked(editor, 'b2')).toEqual([''])
  })

  it('still refuses moving blocks, turning them into others and removing pictures while suggesting', () => {
    const { editor } = editorWith(['First', 'Second'], BEN)
    const before = JSON.stringify(editor.document)
    editor.moveBlocksDown()
    editor.updateBlock('b1', { type: 'heading' } as never)
    expect(JSON.stringify(editor.document)).toBe(before)
    editor.insertBlocks([{ id: 'pic', type: 'image', props: { url: 'https://example.org/a.png' } }] as never, 'b2', 'after')
    expect(editor.document.map((b) => b.id)).toEqual(['b1', 'b2'])
  })

  it('sends a new paragraph of someone without edit access with the block it follows, and places it for an editor', () => {
    const { editor } = editorWith(['Gate opens at six', 'Ask the lead'], BEN)
    const original = contentOf(editor.document as unknown as Block[])
    editor.insertBlocks([{ id: 'new', type: 'paragraph', content: 'Bring your badge' }] as never, 'b1', 'after')
    editor.removeBlocks(['b2'])
    const sent = changedBlocks(editor, original)
    expect(sent).toEqual([
      { id: 'new', content: [expect.objectContaining({ text: 'Bring your badge' })], after: 'b1' },
      { id: 'b2', content: [expect.objectContaining({ text: 'Ask the lead' })] },
    ])
    const target = editorWith(['Gate opens at six', 'Ask the lead'], ANN)
    target.state.on = false
    expect(placeSuggestion(target.editor, { id: 's1', block: 'new', by: BEN, base: [], content: sent[0]!.content, after: 'b1' })).toBe('placed')
    expect(placeSuggestion(target.editor, { id: 's2', block: 'b2', by: BEN, base: [{ type: 'text', text: 'Ask the lead', styles: {} }], content: sent[1]!.content })).toBe('placed')
    expect(texts(target.editor)).toEqual(['Gate opens at six', 'Bring your badge', 'Ask the lead'])
    expect(resolveAll(target.editor, true)).toBe(2)
    expect(texts(target.editor)).toEqual(['Gate opens at six', 'Bring your badge'])
    expect(placeSuggestion(target.editor, { id: 's3', block: 'other', by: BEN, base: [], content: sent[0]!.content, after: 'gone' })).toBe('stale')
  })
})
