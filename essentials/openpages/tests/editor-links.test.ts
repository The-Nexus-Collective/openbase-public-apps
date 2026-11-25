// @vitest-environment jsdom
import { BlockNoteEditor } from '@blocknote/core'
import { filterSuggestionItems } from '@blocknote/core/extensions'
import { TextSelection } from 'prosemirror-state'
import { act, createElement, useRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { fromMarkdown } from '../shared/blocks/markdown'
import { actionItems } from '../src/canvas/actions'
import { slashItems } from '../src/canvas/editor'
import { useBlockFocus } from '../src/canvas/focus'
import { newerInBlocks } from '../src/canvas/newer'
import { choosePaste, mentionLabel, PasteMenu, pasteChoices, pasteLink, type PastedLink } from '../src/canvas/paste-link'
import { schema, type PageEditor } from '../src/canvas/schema'
import { wordsFor } from '../src/canvas/words'

const words = wordsFor('en')
const PAGES = [{ id: '5f0c6a2e-1b7d-4c3e-9a8f-2d4e6b8c0a1f', slug: 'tram-depot', title: 'Tram depot' }]
const made: PageEditor[] = []
const roots: Root[] = []

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const kept = new Map<string, string>()
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k), clear: () => kept.clear() },
  })
  Element.prototype.scrollIntoView ??= () => {}
})

afterEach(() => {
  for (const r of roots.splice(0)) act(() => r.unmount())
  for (const e of made.splice(0)) e.unmount()
  document.body.innerHTML = ''
  vi.useRealTimers()
})

function editorWith(markdown: string, text?: string) {
  const editor = BlockNoteEditor.create({ schema }) as unknown as PageEditor
  const el = document.createElement('div')
  document.body.append(el)
  editor.mount(el)
  editor.replaceBlocks(editor.document, (text === undefined ? fromMarkdown(markdown).blocks : [{ type: 'paragraph', content: text }]) as never)
  made.push(editor)
  return editor
}

const at = (editor: PageEditor, i = 0) => editor.document[i]!

describe('pasting a link', () => {
  it('keeps a pasted link as a link and offers mention, bookmark and, for allowed providers, embed', () => {
    const editor = editorWith('', 'See ')
    editor.setTextCursorPosition(at(editor).id, 'end')
    const pasted = pasteLink(editor, ' https://example.org/timetable/ ', PAGES)
    expect(pasted).toEqual({ block: at(editor).id, url: 'https://example.org/timetable/', page: null, embed: false })
    expect(at(editor).content).toEqual([
      { type: 'text', text: 'See ', styles: {} },
      { type: 'link', href: 'https://example.org/timetable/', content: [{ type: 'text', text: 'https://example.org/timetable/', styles: {} }] },
    ])
    expect(pasteChoices(pasted as PastedLink)).toEqual(['dismiss', 'mention', 'bookmark'])
    expect(pasteChoices({ ...(pasted as PastedLink), embed: true })).toEqual(['dismiss', 'mention', 'bookmark', 'embed'])
    expect(pasteLink(editor, 'two words', PAGES)).toBeNull()
    expect(pasteLink(editor, 'javascript:alert(1)', PAGES)).toBeNull()
  })

  it('makes a link of the selected words instead', () => {
    const editor = editorWith('The depot map')
    const view = editor.prosemirrorView
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 3 + 10, 3 + 13)))
    expect(pasteLink(editor, 'https://example.org/map', PAGES)).toBe('linked')
    expect(at(editor).content).toEqual([
      { type: 'text', text: 'The depot ', styles: {} },
      { type: 'link', href: 'https://example.org/map', content: [{ type: 'text', text: 'map', styles: {} }] },
    ])
  })

  it('leaves code blocks to the plain paste', () => {
    const editor = editorWith('```yaml\ngate: east\n```')
    editor.setTextCursorPosition(at(editor).id, 'end')
    expect(pasteLink(editor, 'https://example.org', PAGES)).toBeNull()
  })

  it('mentions an OpenPages page by its link, and any other site as a short link', () => {
    const editor = editorWith('', 'Read ')
    editor.setTextCursorPosition(at(editor).id, 'end')
    const page = pasteLink(editor, `https://openbase.one/apps/openpages/pages/${PAGES[0]!.id}/b-1`, PAGES) as PastedLink
    expect(page.page).toEqual(PAGES[0])
    expect(choosePaste(editor, page, 'mention')).toBe(true)
    expect(at(editor).content).toMatchObject([
      { type: 'text', text: 'Read ', styles: {} },
      { type: 'pageMention', props: { slug: 'tram-depot', label: 'Tram depot' } },
    ])
    editor.setTextCursorPosition(at(editor).id, 'end')
    const other = pasteLink(editor, 'https://www.example.org/lines/4/', PAGES) as PastedLink
    choosePaste(editor, other, 'mention')
    expect((at(editor).content as unknown[]).at(-1)).toEqual({ type: 'link', href: 'https://www.example.org/lines/4/', content: [{ type: 'text', text: 'example.org/lines/4', styles: {} }] })
    expect(mentionLabel(`https://example.org/${'x'.repeat(80)}`)).toHaveLength(60)
  })

  it('turns the link into a bookmark or an embed: in place of an empty block, or below the text', () => {
    const editor = editorWith('')
    editor.setTextCursorPosition(at(editor).id, 'end')
    const video = pasteLink(editor, 'https://youtu.be/dQw4w9WgXcQ', PAGES) as PastedLink
    expect(video.embed).toBe(true)
    expect(choosePaste(editor, video, 'embed')).toBe(true)
    expect(at(editor)).toMatchObject({ type: 'embed', props: { url: 'https://youtu.be/dQw4w9WgXcQ' } })

    const text = editorWith('', 'Timetable: ')
    text.setTextCursorPosition(at(text).id, 'end')
    const link = pasteLink(text, 'https://example.org/t', PAGES) as PastedLink
    expect(choosePaste(text, link, 'embed')).toBe(false)
    expect(choosePaste(text, link, 'bookmark')).toBe(true)
    expect(text.document.map((b) => b.type)).toEqual(['paragraph', 'bookmark'])
    expect(at(text).content).toEqual([{ type: 'text', text: 'Timetable: ', styles: {} }])
    expect(at(text, 1).props).toMatchObject({ url: 'https://example.org/t', title: '' })
    expect(newerInBlocks(text.document as never)).toBe(false)
  })

  it('is chosen in a small menu by keyboard, and Escape keeps the link', async () => {
    const editor = editorWith('')
    editor.setTextCursorPosition(at(editor).id, 'end')
    const pasted = pasteLink(editor, 'https://example.org/t', PAGES) as PastedLink
    const host = document.createElement('div')
    document.body.append(host)
    const closed = vi.fn()
    function Frame() {
      const frame = useRef<HTMLDivElement>(null)
      return createElement('div', { ref: frame }, createElement(PasteMenu, { pasted, editor, words, frame, onClose: closed }))
    }
    const root = createRoot(host)
    roots.push(root)
    await act(async () => root.render(createElement(Frame)))
    expect([...host.querySelectorAll('[role="menuitem"]')].map((b) => b.textContent)).toEqual(['Dismiss', 'Mention', 'Bookmark'])
    const key = (k: string) => act(() => void document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })))
    await key('ArrowDown')
    await key('ArrowDown')
    expect(host.querySelector('[aria-current="true"]')?.textContent).toBe('Bookmark')
    await key('Enter')
    expect(closed).toHaveBeenCalledOnce()
    expect(at(editor).type).toBe('bookmark')

    closed.mockClear()
    await key('Escape')
    expect(closed).toHaveBeenCalledOnce()
  })
})

describe('block actions (Mod+/ and the slash menu)', () => {
  const hooks = { comment: vi.fn(), ai: vi.fn(), blockLink: vi.fn(), move: vi.fn(), toPage: vi.fn() }

  it('turns the chosen blocks into another type, a callout among them, and colours them', () => {
    const editor = editorWith('Depot\n\nGate')
    const ids = editor.document.map((b) => b.id)
    const items = actionItems(editor, words, hooks, ids)
    items.find((i) => i.title === 'Red' && i.group?.endsWith('Background'))!.onItemClick()
    expect(editor.document.map((b) => (b.props as Record<string, unknown>).backgroundColor)).toEqual(['red', 'red'])
    filterSuggestionItems(items, 'heading 2')[0]!.onItemClick()
    expect(editor.document.map((b) => [b.type, (b.props as Record<string, unknown>).backgroundColor])).toEqual([['heading', 'red'], ['heading', 'red']])
    filterSuggestionItems(items, 'callout')[0]!.onItemClick()
    expect(editor.document.map((b) => b.type)).toEqual(['callout', 'callout'])
  })

  it('duplicates, copies a link to, comments on and deletes the block', () => {
    const editor = editorWith('Depot\n\nGate')
    const first = at(editor).id
    const item = (title: string) => actionItems(editor, words, hooks, [first]).find((i) => i.title === title)!
    item('Duplicate').onItemClick()
    expect(editor.document.map((b) => (b.content as { text: string }[])[0]?.text)).toEqual(['Depot', 'Depot', 'Gate'])
    item('Copy link to block').onItemClick()
    expect(hooks.blockLink).toHaveBeenCalledWith(first)
    item('Move to').onItemClick()
    expect(hooks.move).toHaveBeenCalledWith(first)
    item('Comment').onItemClick()
    expect(hooks.comment).toHaveBeenCalledWith(first)
    item('Delete').onItemClick()
    expect(editor.document).toHaveLength(2)
    expect(editor.getBlock(first)).toBeUndefined()
  })

  it('offers duplicate, delete and the block actions in the slash menu', () => {
    const editor = editorWith('Depot')
    editor.setTextCursorPosition(at(editor).id, 'end')
    const actions = vi.fn()
    const move = vi.fn()
    const items = slashItems(editor, words, { createDatabase: () => {}, createSubpage: () => {}, ai: () => {}, templates: [], fromTemplate: () => {}, actions, move })
    filterSuggestionItems(items, 'moveto')[0]!.onItemClick()
    expect(move).toHaveBeenCalledOnce()
    filterSuggestionItems(items, 'duplicate')[0]!.onItemClick()
    expect(editor.document).toHaveLength(2)
    filterSuggestionItems(items, 'block actions')[0]!.onItemClick()
    expect(actions).toHaveBeenCalledOnce()
    filterSuggestionItems(items, 'delete')[0]!.onItemClick()
    expect(editor.document).toHaveLength(1)
  })
})

describe('opening a link to a block', () => {
  it('scrolls to the block once it is shown and highlights it briefly', async () => {
    vi.useFakeTimers()
    const host = document.createElement('div')
    document.body.append(host)
    const scrolled = vi.fn()
    let frame: HTMLDivElement | null = null
    function Page({ shown }: { shown: boolean }) {
      const ref = useRef<HTMLDivElement>(null)
      useBlockFocus(ref, { block: 'b-2', at: 1 })
      return createElement(
        'div',
        { ref: (node: HTMLDivElement | null) => { ref.current = node; frame = node } },
        createElement('div', { 'data-node-type': 'blockContainer', 'data-id': 'b-1' }),
        shown ? createElement('div', { 'data-node-type': 'blockContainer', 'data-id': 'b-2' }) : null,
      )
    }
    const root = createRoot(host)
    roots.push(root)
    await act(async () => root.render(createElement(Page, { shown: false })))
    Element.prototype.scrollIntoView = scrolled
    await act(async () => root.render(createElement(Page, { shown: true })))
    await act(async () => {
      await Promise.resolve()
    })
    const target = (frame as HTMLDivElement | null)!.querySelector('[data-id="b-2"]')!
    expect(target.classList.contains('block-focus')).toBe(true)
    expect(scrolled).toHaveBeenCalledOnce()
    act(() => void vi.advanceTimersByTime(2_000))
    expect(target.classList.contains('block-focus')).toBe(false)
  })
})
