// @vitest-environment jsdom
import { BlockNoteEditor } from '@blocknote/core'
import { BlockNoteView } from '@blocknote/mantine'
import { SuggestionMenuController } from '@blocknote/react'
import { TextSelection } from 'prosemirror-state'
import { act, createElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { parseEnvelope } from '../shared/blocks/envelope'
import { toMarkdown } from '../shared/blocks/markdown'
import type { Block } from '../shared/blocks/types'
import { InlineContext } from '../src/canvas/blocks'
import { afterSpace, bracketItems, emojiItems, groupItems, plusItems } from '../src/canvas/inline-menus'
import { schema, type PageEditor } from '../src/canvas/schema'
import { wordsFor } from '../src/canvas/words'
import { editorWordsFor } from '../src/canvas/words-editor'

const words = wordsFor('en')
const more = editorWordsFor('en')
const mounted: Root[] = []
const editors: PageEditor[] = []
const PAGES = [{ id: 'p1', slug: 'night-shifts', title: 'Night shifts', icon: '🌙' }]

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }
  Element.prototype.getBoundingClientRect = () => ({ ...rect, toJSON: () => rect }) as DOMRect
  window.matchMedia = ((media: string) => ({ matches: false, media, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia
})

afterEach(() => {
  vi.useFakeTimers()
  for (const root of mounted.splice(0)) act(() => root.unmount())
  for (const editor of editors.splice(0)) editor.unmount()
  vi.runOnlyPendingTimers()
  vi.useRealTimers()
  document.body.replaceChildren()
})

const editorWith = (blocks: unknown[]) => {
  const editor = BlockNoteEditor.create({ schema, initialContent: blocks as never }) as unknown as PageEditor
  editors.push(editor)
  return editor
}

async function render(node: ReactNode): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  mounted.push(root)
  await act(async () => root.render(node))
  return host
}

const inline = (pages = PAGES, groups: { id: string; name: string }[] = []) => ({ databases: [], pages, groups, failed: [], open: () => {}, retry: () => {}, retryPage: () => {}, views: false })

const cursorAt = (editor: PageEditor, at: number) => editor.transact((tr) => tr.setSelection(TextSelection.create(tr.doc, at)))

describe('typing to insert inline', () => {
  it('finds an emoji by name after a colon, only where a word starts', async () => {
    const editor = editorWith([{ id: 'a', type: 'paragraph', content: 'Hot ' }])
    editor.setTextCursorPosition('a', 'end')
    const items = await emojiItems(editor, 'fire', more)
    expect(items[0]).toMatchObject({ group: more.emoji })
    const fire = items.slice(0, 3).find((i) => (i.icon as { props: { children: string } }).props.children === '🔥')
    fire!.onItemClick()
    expect(editor.document[0]!.content).toMatchObject([{ text: 'Hot 🔥' }])
    expect((await emojiItems(editor, '', more)).length).toBeGreaterThan(0)

    const word = editorWith([{ id: 'b', type: 'paragraph', content: '10' }])
    word.setTextCursorPosition('b', 'end')
    expect(afterSpace(word.prosemirrorState.tr)).toBe(false)
    cursorAt(word, 3)
    expect(afterSpace(word.prosemirrorState.tr)).toBe(true)
  })

  it('makes a new subpage named as typed after +, or links a page as a block with its icon and title', async () => {
    const editor = editorWith([{ id: 'a', type: 'paragraph', content: '' }, { id: 'b', type: 'paragraph', content: 'Text' }])
    editor.setTextCursorPosition('a', 'end')
    const asked: [string, string][] = []
    plusItems(editor, 'Plans', PAGES, words, more, (block, title) => asked.push([block, title]))[0]!.onItemClick()
    const made = editor.document[0]!
    expect(made).toMatchObject({ type: 'subpage', props: { title: 'Plans' } })
    expect(asked).toEqual([[made.id, 'Plans']])

    editor.setTextCursorPosition('b', 'end')
    const link = plusItems(editor, 'night', PAGES, words, more, () => {}).find((i) => i.group === more.linkPage)!
    link.onItemClick()
    expect(editor.document.map((b) => b.type)).toEqual(['subpage', 'paragraph', 'pageLink'])
    const host = await render(createElement(InlineContext.Provider, { value: inline([{ ...PAGES[0]!, title: 'Night rota' }]) }, createElement(BlockNoteView, { editor: editor as never })))
    expect(host.querySelector('.page-link-block')?.textContent).toBe('🌙Night rota↗')
    expect(toMarkdown([editor.document[2] as unknown as Block])).toBe('[[night-shifts|Night shifts]]')
  })

  it('opens the page list on [[ and puts a page mention in the text', async () => {
    const editor = editorWith([{ id: 'a', type: 'paragraph', content: 'See [' }])
    const host = await render(createElement(BlockNoteView, { editor: editor as never }, createElement(SuggestionMenuController, { triggerCharacter: '[[', getItems: async (q: string) => bracketItems(editor, q, PAGES, words) })))
    editor.setTextCursorPosition('a', 'end')
    const view = editor.prosemirrorView!
    const at = view.state.selection.from
    await act(async () => void view.someProp('handleTextInput', (f) => f(view, at, at, '[', () => view.state.tr)))
    await act(async () => {})
    expect(host.querySelector('.bn-suggestion-menu')?.textContent).toContain('Night shifts')
    bracketItems(editor, '', PAGES, words)[0]!.onItemClick()
    expect((editor.document[0]!.content as { type: string }[]).some((c) => c.type === 'pageMention')).toBe(true)
  })

  it('mentions a group, keeps it through saving, and shows its name as it is now', async () => {
    const editor = editorWith([{ id: 'a', type: 'paragraph', content: 'Ask ' }])
    editor.setTextCursorPosition('a', 'end')
    groupItems(editor, 'ops', [{ id: 'team-1', name: 'Ops' }], more)[0]!.onItemClick()
    const saved = parseEnvelope(JSON.stringify({ v: 1, blocks: editor.document, provenance: {} }))!
    expect(saved.blocks[0]!.content).toMatchObject([{ text: 'Ask ' }, { type: 'groupMention', props: { id: 'team-1', label: 'Ops' } }, { text: ' ' }])
    expect(toMarkdown(saved.blocks)).toBe('Ask @Ops')
    const host = await render(createElement(InlineContext.Provider, { value: inline(PAGES, [{ id: 'team-1', name: 'Operations' }]) }, createElement(BlockNoteView, { editor: editor as never })))
    expect(host.querySelector('.group-mention')?.textContent).toBe('@Operations')
  })

  it('shows a page mention with the page title as it is now', async () => {
    const editor = editorWith([{ id: 'a', type: 'paragraph', content: [{ type: 'pageMention', props: { slug: 'night-shifts', label: 'Old name' } }] }])
    const host = await render(createElement(InlineContext.Provider, { value: inline() }, createElement(BlockNoteView, { editor: editor as never })))
    expect(host.querySelector('.page-mention')?.textContent).toBe('Night shifts')
  })
})
