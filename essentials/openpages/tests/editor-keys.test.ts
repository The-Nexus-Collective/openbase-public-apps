// @vitest-environment jsdom
import { BlockNoteEditor } from '@blocknote/core'
import { TextSelection } from 'prosemirror-state'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { fromMarkdown, toMarkdown } from '../shared/blocks/markdown'
import { newerInBlocks } from '../src/canvas/newer'
import { pageKeys, type KeyHooks } from '../src/canvas/keys'
import { schema, type PageEditor } from '../src/canvas/schema'

const made: PageEditor[] = []

beforeAll(() => {
  const kept = new Map<string, string>()
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k), clear: () => kept.clear() },
  })
})

function editorWith(markdown: string, hooks: Partial<KeyHooks> = {}) {
  const all: KeyHooks = { comment: vi.fn(), pageLink: vi.fn(), actions: vi.fn(), toPage: vi.fn(), ...hooks }
  const editor = BlockNoteEditor.create({ schema, extensions: [pageKeys(() => all)] }) as unknown as PageEditor
  const el = document.createElement('div')
  document.body.append(el)
  editor.mount(el)
  editor.replaceBlocks(editor.document, fromMarkdown(markdown).blocks as never)
  made.push(editor)
  return { editor, hooks: all }
}

function press(editor: PageEditor, key: string, mods: { mod?: boolean; shift?: boolean; alt?: boolean } = {}) {
  const event = new KeyboardEvent('keydown', { key, ctrlKey: mods.mod ?? false, shiftKey: mods.shift ?? false, altKey: mods.alt ?? false, bubbles: true, cancelable: true })
  editor.prosemirrorView.dom.dispatchEvent(event)
  return event.defaultPrevented
}

function select(editor: PageEditor, from: number, to: number) {
  const view = editor.prosemirrorView
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 3 + from, 3 + to)))
}

function type(editor: PageEditor, text: string) {
  const view = editor.prosemirrorView
  for (const ch of text) {
    const { from, to } = view.state.selection
    const handled = view.someProp('handleTextInput', (f) => f(view, from, to, ch, () => view.state.tr.insertText(ch, from, to)))
    if (!handled) view.dispatch(view.state.tr.insertText(ch, from, to))
  }
}

afterEach(() => {
  for (const e of made.splice(0)) e.unmount()
  document.body.innerHTML = ''
})

describe('Notion keyboard shortcuts in the editor', () => {
  it('turns blocks into text, headings, to-dos, lists, toggles and code with Mod+Alt+0 to 8, and into a page with 9', () => {
    const { editor, hooks } = editorWith('Depot keys')
    const id = editor.document[0]!.id
    editor.setTextCursorPosition(id, 'end')
    const seen: string[] = []
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 0]) {
      expect(press(editor, String(n), { mod: true, alt: true })).toBe(true)
      const b = editor.getBlock(id)!
      seen.push(b.type === 'heading' ? `h${b.props.level}` : b.type)
      editor.setTextCursorPosition(id, 'end')
    }
    expect(seen).toEqual(['h1', 'h2', 'h3', 'checkListItem', 'bulletListItem', 'numberedListItem', 'toggleListItem', 'codeBlock', 'paragraph'])
    press(editor, '9', { mod: true, alt: true })
    expect(hooks.toPage).toHaveBeenCalledWith(id, 'Depot keys', '')
  })

  it('duplicates the block with Mod+D and puts the cursor in the copy', () => {
    const { editor } = editorWith('- Keys at the lodge\n  - Blue for staff')
    editor.setTextCursorPosition(editor.document[0]!.id, 'end')
    expect(press(editor, 'd', { mod: true })).toBe(true)
    expect(toMarkdown(editor.document as never)).toBe('- Keys at the lodge\n  - Blue for staff\n- Keys at the lodge\n  - Blue for staff')
    expect(editor.getTextCursorPosition().block.id).toBe(editor.document[1]!.id)
  })

  it('checks a to-do with Mod+Enter and opens and closes toggles one by one and all at once', () => {
    const { editor } = editorWith('- [ ] Brakes checked')
    const todo = editor.document[0]!.id
    editor.setTextCursorPosition(todo, 'end')
    expect(press(editor, 'Enter', { mod: true })).toBe(true)
    expect(editor.getBlock(todo)!.props).toMatchObject({ checked: true })
    press(editor, 'Enter', { mod: true })
    expect(editor.getBlock(todo)!.props).toMatchObject({ checked: false })

    editor.replaceBlocks(editor.document, [
      { type: 'toggleListItem', content: 'Night service', children: [{ type: 'paragraph', content: 'Line 4' }] },
      { type: 'toggleListItem', content: 'Day service', children: [{ type: 'paragraph', content: 'Line 9' }] },
    ] as never)
    const [first] = editor.document
    const state = () => [...editor.prosemirrorView.dom.querySelectorAll('.bn-toggle-button')].map((b) => b.getAttribute('aria-expanded'))
    expect(state()).toEqual(['false', 'false'])
    editor.setTextCursorPosition(first!.id, 'end')
    press(editor, 'Enter', { mod: true })
    expect(state()).toEqual(['true', 'false'])
    expect(press(editor, 't', { mod: true, alt: true })).toBe(true)
    expect(state()).toEqual(['true', 'true'])
    press(editor, 't', { mod: true, alt: true })
    expect(state()).toEqual(['false', 'false'])
  })

  it('applies the last text or highlight colour with Mod+Shift+H, yellow highlight before any', () => {
    const { editor } = editorWith('Depot opens at five')
    const id = editor.document[0]!.id
    const pick = (a: number, b: number) => select(editor, a, b)
    pick(0, 5)
    expect(press(editor, 'h', { mod: true, shift: true })).toBe(true)
    expect(editor.getBlock(id)!.content).toEqual([
      { type: 'text', text: 'Depot', styles: { backgroundColor: 'yellow' } },
      { type: 'text', text: ' opens at five', styles: {} },
    ])
    pick(6, 11)
    editor.addStyles({ textColor: 'red' })
    pick(15, 19)
    press(editor, 'h', { mod: true, shift: true })
    expect((editor.getBlock(id)!.content as { text: string; styles: Record<string, string> }[]).at(-1)).toEqual({ type: 'text', text: 'five', styles: { textColor: 'red' } })
    press(editor, 'h', { mod: true, shift: true })
    expect((editor.getBlock(id)!.content as { text: string; styles: Record<string, string> }[]).at(-1)).toEqual({ type: 'text', text: ' at five', styles: {} })
  })

  it('hands comment, the page link and the block actions to the page', () => {
    const { editor, hooks } = editorWith('Depot')
    editor.setTextCursorPosition(editor.document[0]!.id, 'end')
    press(editor, 'm', { mod: true, shift: true })
    press(editor, 'l', { mod: true })
    press(editor, '/', { mod: true })
    expect(hooks.comment).toHaveBeenCalledOnce()
    expect(hooks.pageLink).toHaveBeenCalledOnce()
    expect(hooks.actions).toHaveBeenCalledOnce()
  })

  it('makes an inline equation of the selected text with Mod+Shift+E', () => {
    const { editor } = editorWith('Mass E = mc^2')
    select(editor, 5, 13)
    expect(press(editor, 'e', { mod: true, shift: true })).toBe(true)
    expect(editor.document[0]!.content).toEqual([{ type: 'text', text: 'Mass ', styles: {} }, { type: 'inlineEquation', props: {}, content: 'E = mc^2' }])
  })
})

describe('Notion markdown shortcuts', () => {
  it('makes a toggle of >, a numbered list of a. and i., and strikes ~words~', () => {
    const { editor } = editorWith('')
    const id = editor.document[0]!.id
    editor.setTextCursorPosition(id, 'start')
    type(editor, '> ')
    expect(editor.getBlock(id)!.type).toBe('toggleListItem')
    for (const start of ['a. ', 'i. ']) {
      editor.updateBlock(id, { type: 'paragraph', content: '' } as never)
      editor.setTextCursorPosition(id, 'start')
      type(editor, start)
      expect(editor.getBlock(id)!.type).toBe('numberedListItem')
    }
    editor.updateBlock(id, { type: 'paragraph', content: 'Closes at ~22' } as never)
    editor.setTextCursorPosition(id, 'end')
    expect(press(editor, '~')).toBe(true)
    expect(editor.getBlock(id)!.content).toEqual([
      { type: 'text', text: 'Closes at ', styles: {} },
      { type: 'text', text: '22', styles: { strike: true } },
    ])
    editor.updateBlock(id, { type: 'paragraph', content: 'about ~ 5' } as never)
    editor.setTextCursorPosition(id, 'end')
    expect(press(editor, '~')).toBe(false)
  })

  it('keeps the page readable by older editors: no new block types or props', () => {
    expect(newerInBlocks(fromMarkdown('- [ ] a\n\n1. b').blocks)).toBe(false)
  })
})
