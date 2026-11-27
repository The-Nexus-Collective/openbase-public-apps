// @vitest-environment jsdom
import { BlockNoteEditor } from '@blocknote/core'
import { BlockNoteView } from '@blocknote/mantine'
import { TextSelection } from 'prosemirror-state'
import { act, createElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { blockPick, blockSelect, pickedIds } from '../src/canvas/block-select'
import { FindBar, findInPage, matchesIn, replaceMatches } from '../src/canvas/find'
import { moreKeys } from '../src/canvas/more-keys'
import { schema, type PageEditor } from '../src/canvas/schema'
import { editorWordsFor } from '../src/canvas/words-editor'

const more = editorWordsFor('en')
const mounted: Root[] = []
const editors: PageEditor[] = []
const asked: string[] = []
const hooks = { newPage: () => void asked.push('new'), upLevel: () => (asked.push('up'), true), ai: () => (asked.push('ai'), true) }

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const none = () => Object.assign([], { item: () => null }) as unknown as DOMRectList
  Element.prototype.getClientRects = none
  Range.prototype.getClientRects = none
  Range.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) }) as DOMRect
  window.matchMedia = ((media: string) => ({ matches: false, media, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia
})

afterEach(() => {
  vi.useFakeTimers()
  for (const root of mounted.splice(0)) act(() => root.unmount())
  for (const editor of editors.splice(0)) editor.unmount()
  vi.runOnlyPendingTimers()
  vi.useRealTimers()
  document.body.replaceChildren()
  asked.length = 0
})

async function shown(blocks: unknown[], extra?: (editor: PageEditor) => ReactNode): Promise<{ editor: PageEditor; host: HTMLElement }> {
  const editor = BlockNoteEditor.create({ schema, initialContent: blocks as never, extensions: [moreKeys(() => hooks), blockSelect(), findInPage] }) as unknown as PageEditor
  editors.push(editor)
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  mounted.push(root)
  await act(async () => root.render(createElement('div', null, createElement(BlockNoteView, { editor: editor as never }), extra?.(editor))))
  return { editor, host }
}

function press(editor: PageEditor, key: string, mods: { shift?: boolean; mod?: boolean } = {}) {
  const event = new KeyboardEvent('keydown', { key, shiftKey: mods.shift === true, ctrlKey: mods.mod === true, bubbles: true, cancelable: true })
  const view = editor.prosemirrorView!
  return view.someProp('handleKeyDown', (f) => f(view, event)) ?? false
}

const THREE = [
  { id: 'a', type: 'paragraph', content: 'One' },
  { id: 'b', type: 'paragraph', content: 'Two' },
  { id: 'c', type: 'paragraph', content: 'Three' },
]

describe('selecting blocks with the keyboard', () => {
  it('selects the block on Escape, grows the selection with Shift and arrows, and deletes it', async () => {
    const { editor, host } = await shown(THREE)
    editor.setTextCursorPosition('a', 'end')
    await act(async () => void press(editor, 'Escape'))
    expect(pickedIds(editor.prosemirrorState)).toEqual(['a'])
    expect(host.querySelectorAll('.block-picked')).toHaveLength(1)
    await act(async () => void press(editor, 'ArrowDown', { shift: true }))
    expect(pickedIds(editor.prosemirrorState)).toEqual(['a', 'b'])
    expect(editor.getSelection()?.blocks.map((b) => b.id)).toEqual(['a', 'b'])
    await act(async () => void press(editor, 'Backspace'))
    expect(editor.document.map((b) => b.id)).toEqual(['c'])
    expect(blockPick.getState(editor.prosemirrorState)).toBeNull()
  })

  it('leaves block selection on a second Escape and extends it with Shift+click', async () => {
    const { editor } = await shown(THREE)
    editor.setTextCursorPosition('a', 'end')
    await act(async () => void press(editor, 'Escape'))
    const view = editor.prosemirrorView!
    let at = 0
    view.state.doc.descendants((node, pos) => {
      if (node.type.name === 'blockContainer' && node.attrs.id === 'c') at = pos + 2
      return at === 0
    })
    await act(async () => void view.someProp('handleClick', (f) => f(view, at, new MouseEvent('click', { shiftKey: true }))))
    expect(pickedIds(editor.prosemirrorState)).toEqual(['a', 'b', 'c'])
    await act(async () => void press(editor, 'Escape'))
    expect(pickedIds(editor.prosemirrorState)).toEqual([])
  })

  it('picks blocks apart with Cmd+Shift+click and deletes only those', async () => {
    const { editor } = await shown(THREE)
    editor.setTextCursorPosition('a', 'end')
    const view = editor.prosemirrorView!
    const posOf = (id: string) => {
      let at = 0
      view.state.doc.descendants((node, pos) => {
        if (node.type.name === 'blockContainer' && node.attrs.id === id) at = pos + 2
        return at === 0
      })
      return at
    }
    const click = (id: string) => act(async () => void view.someProp('handleClick', (f) => f(view, posOf(id), new MouseEvent('click', { shiftKey: true, metaKey: true }))))
    await click('c')
    expect(pickedIds(editor.prosemirrorState)).toEqual(['a', 'c'])
    await click('a')
    await click('b')
    expect(pickedIds(editor.prosemirrorState)).toEqual(['b', 'c'])
    await act(async () => void press(editor, 'Backspace'))
    expect(editor.document.map((b) => b.id)).toEqual(['a'])
  })

  it('copies a block dragged with Option held instead of moving it', async () => {
    const { editor } = await shown(THREE)
    const view = editor.prosemirrorView!
    expect(view.someProp('dragCopies', (f) => f(new MouseEvent('drop', { altKey: true }) as DragEvent))).toBe(true)
    expect(view.someProp('dragCopies', (f) => f(new MouseEvent('drop') as DragEvent))).toBeFalsy()
  })
})

describe('page and table keys', () => {
  it('asks for a new page and for the page one level up', async () => {
    const { editor } = await shown(THREE)
    editor.setTextCursorPosition('a', 'end')
    press(editor, 'n', { mod: true })
    press(editor, 'u', { mod: true, shift: true })
    expect(asked).toEqual(['new', 'up'])
  })

  it('asks AI on Cmd+J as Notion does', async () => {
    const { editor } = await shown(THREE)
    editor.setTextCursorPosition('a', 'end')
    expect(press(editor, 'j', { mod: true })).toBe(true)
    expect(asked).toEqual(['ai'])
  })

  it('fills a cell down from the one above and right from the one to its left', async () => {
    const cells = (rows: string[][]) => ({ type: 'tableContent', rows: rows.map((r) => ({ cells: r })) })
    const { editor } = await shown([{ id: 't', type: 'table', content: cells([['Oslo', 'Bergen'], ['', '']]) }])
    const cellPos = (row: number, col: number) => {
      let n = 0
      let at = -1
      editor.prosemirrorState.doc.descendants((node, pos) => {
        if (node.type.name === 'tableCell' || node.type.name === 'tableHeader') {
          if (n === row * 2 + col) at = pos + 2
          n++
        }
        return at < 0
      })
      return at
    }
    const down = cellPos(1, 0)
    editor.transact((tr) => tr.setSelection(TextSelection.create(tr.doc, down)))
    expect(press(editor, 'd', { mod: true })).toBe(true)
    const right = cellPos(1, 1)
    editor.transact((tr) => tr.setSelection(TextSelection.create(tr.doc, right)))
    expect(press(editor, 'r', { mod: true })).toBe(true)
    const rows = (editor.document[0]!.content as unknown as { rows: { cells: { content: { text: string }[] }[] }[] }).rows
    expect(rows[1]!.cells.map((c) => c.content.map((t) => t.text).join(''))).toEqual(['Oslo', 'Oslo'])
  })
})

describe('find and replace in the page', () => {
  it('finds every match, ignoring case unless asked, and replaces one or all', async () => {
    const { editor } = await shown([{ id: 'a', type: 'paragraph', content: 'Oslo and oslo' }, { id: 'b', type: 'paragraph', content: 'Bergen, Oslo' }])
    expect(matchesIn(editor.prosemirrorState.doc, 'oslo', false)).toHaveLength(3)
    expect(matchesIn(editor.prosemirrorState.doc, 'oslo', true)).toHaveLength(1)
    expect(replaceMatches(editor, 'oslo', false, 'Trondheim', 1)).toBe(1)
    expect(editor.document[0]!.content).toMatchObject([{ text: 'Oslo and Trondheim' }])
    expect(replaceMatches(editor, 'oslo', false, 'Tromsø')).toBe(2)
    expect(editor.document.map((b) => (b.content as { text: string }[])[0]!.text)).toEqual(['Tromsø and Trondheim', 'Bergen, Tromsø'])
  })

  it('shows the matches in the page with their count, and replaces them from the bar', async () => {
    let closed = 0
    const { editor, host } = await shown([{ id: 'a', type: 'paragraph', content: 'Rota rota' }], (e) => createElement(FindBar, { editor: e, words: more, editable: true, asked: 1, onClose: () => closed++ }))
    const [find, by] = [...host.querySelectorAll<HTMLInputElement>('.find-input')]
    const type = async (input: HTMLInputElement, value: string) => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      await act(async () => {
        set.call(input, value)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
    }
    await type(find!, 'rota')
    expect(host.querySelector('.find-count')?.textContent).toBe('1 of 2')
    expect(host.querySelectorAll('.find-match')).toHaveLength(2)
    expect(host.querySelectorAll('.find-current')).toHaveLength(1)
    await type(by!, 'Plan')
    await act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent === more.replaceAll)!.click())
    expect(editor.document[0]!.content).toMatchObject([{ text: 'Plan Plan' }])
    expect(host.querySelector('.find-count')?.textContent).toBe(more.noMatches)
    await act(async () => [...host.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === more.closeFind)!.click())
    expect(closed).toBe(1)
  })
})
