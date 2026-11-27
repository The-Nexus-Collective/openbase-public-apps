// @vitest-environment jsdom
import { BlockNoteEditor } from '@blocknote/core'
import { afterEach, describe, expect, it } from 'vitest'
import { schema, type PageEditor } from '../src/canvas/schema'
import { suggestMode, type BlockSuggestion } from '../src/canvas/suggest'
import { applyBlockChange } from '../src/canvas/suggest-view'

const ANN = '11111111-1111-4111-8111-111111111111'
const made: PageEditor[] = []

function editorWith(blocks: unknown[]) {
  const state = { on: false }
  const asked: BlockSuggestion[] = []
  const editor = BlockNoteEditor.create({ schema, extensions: [suggestMode({ on: () => state.on, me: () => ANN, blocked: (s) => asked.push(s) })] }) as unknown as PageEditor
  const el = document.createElement('div')
  document.body.append(el)
  editor.mount(el)
  editor.replaceBlocks(editor.document, blocks as never)
  state.on = true
  made.push(editor)
  return { editor, asked, state }
}

const para = (id: string, text: string) => ({ id, type: 'paragraph', content: text })
const picture = (id: string) => ({ id, type: 'image' as const, props: { url: 'file:one' } })
const ids = (editor: PageEditor) => editor.document.map((b) => b.id)

afterEach(() => {
  for (const e of made.splice(0)) e.unmount()
  document.body.innerHTML = ''
})

describe('suggesting changes to whole blocks', () => {
  it('keeps the page as it was and asks to move a block', () => {
    const { editor, asked } = editorWith([para('a', 'One'), para('b', 'Two'), para('c', 'Three')])
    editor.setTextCursorPosition('a')
    editor.moveBlocksDown()
    expect(ids(editor)).toEqual(['a', 'b', 'c'])
    expect(asked.at(-1)).toEqual({ block: 'a', change: { kind: 'move', after: 'b', before: 'c', parent: null } })
  })

  it('asks to turn a block into another type', () => {
    const { editor, asked } = editorWith([para('a', 'Agenda')])
    editor.updateBlock('a', { type: 'heading', props: { level: 2 } })
    expect(editor.document[0]!.type).toBe('paragraph')
    expect(asked).toMatchObject([{ block: 'a', change: { kind: 'turn', type: 'heading', props: { level: 2 } } }])
  })

  it('asks to add a picture after a block and to remove one', () => {
    const { editor, asked } = editorWith([para('a', 'Floor plan'), picture('p')])
    editor.insertBlocks([picture('q')], 'a', 'after')
    editor.removeBlocks(['p'])
    expect(ids(editor)).toEqual(['a', 'p'])
    expect(asked).toMatchObject([
      { block: 'q', change: { kind: 'add', after: 'a', block: { id: 'q', type: 'image', props: { url: 'file:one' } } } },
      { block: 'p', change: { kind: 'remove' } },
    ])
  })

  it('takes a suggested move, type, new picture and removal into the page', () => {
    const { editor } = editorWith([para('a', 'One'), para('b', 'Two'), picture('p')])
    const pending = (block: string, change: unknown) => ({ id: block, block: `b-${block}`, by: ANN, base: [], content: [], change: change as never })
    expect(applyBlockChange(editor, pending('a', { kind: 'move', after: 'b', before: 'p', parent: null }))).toBe('placed')
    expect(applyBlockChange(editor, pending('b', { kind: 'turn', type: 'heading', props: { level: 1 } }))).toBe('placed')
    expect(applyBlockChange(editor, pending('q', { kind: 'add', after: 'a', block: picture('q') }))).toBe('placed')
    expect(applyBlockChange(editor, pending('p', { kind: 'remove' }))).toBe('placed')
    expect(editor.document.map((b) => [b.id, b.type])).toEqual([['b', 'heading'], ['a', 'paragraph'], ['q', 'image']])
  })

  it('leaves a change that no longer fits the page', () => {
    const { editor } = editorWith([para('a', 'One')])
    expect(applyBlockChange(editor, { id: 'x', block: 'b-gone', by: ANN, base: [], content: [], change: { kind: 'remove' } })).toBe('stale')
  })
})
