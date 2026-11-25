// @vitest-environment jsdom
import { BlockNoteEditor, filterSuggestionItems } from '@blocknote/core'
import { BlockNoteView } from '@blocknote/mantine'
import { TextSelection } from 'prosemirror-state'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { countMarkdown, countText } from '../shared/blocks/count'
import { fromMarkdown, toMarkdown } from '../shared/blocks/markdown'
import type { Block } from '../shared/blocks/types'
import { turnShapes } from '../src/canvas/actions'
import { blockCount, blockTypeName } from '../src/canvas/block-menu'
import { InlineContext } from '../src/canvas/blocks'
import { slashItems } from '../src/canvas/editor'
import { clearFormat } from '../src/canvas/keys'
import { knownBlocks, newerInBlocks } from '../src/canvas/newer'
import { schema, type PageEditor } from '../src/canvas/schema'
import { wordsFor } from '../src/canvas/words'

const words = wordsFor('en')
const hooks = { createDatabase: () => {}, createSubpage: () => {}, ai: () => {}, templates: [], fromTemplate: () => {}, actions: () => {}, move: () => {} }
const mounted: Root[] = []

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  window.matchMedia = ((media: string) => ({ matches: false, media, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia
})

afterEach(() => {
  for (const root of mounted.splice(0)) act(() => root.unmount())
  document.body.replaceChildren()
})

const editorWith = (blocks: unknown[]) => BlockNoteEditor.create({ schema, initialContent: blocks as never }) as unknown as PageEditor

async function shown(editor: PageEditor, trail: { id: string; title: string; icon: string | null }[], open: (id: string) => void): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  mounted.push(root)
  const inline = { databases: [], pages: [], trail, failed: [], open, retry: () => {}, retryPage: () => {}, views: false }
  await act(async () => root.render(createElement(InlineContext.Provider, { value: inline }, createElement(BlockNoteView, { editor: editor as never }))))
  return host
}

describe('the slash menu, as Notion has it on 2026-11-25', () => {
  it('offers Heading 4 without the key BlockNote gives it, and places a toggle heading 4', () => {
    const editor = editorWith([{ type: 'paragraph' }])
    editor.setTextCursorPosition(editor.document[0]!.id, 'end')
    const items = slashItems(editor, words, hooks)
    const heading4 = items.find((item) => (item as { key?: string }).key === 'heading_4')
    expect(heading4).toBeDefined()
    expect((heading4 as { badge?: string }).badge).toBeUndefined()
    expect(items.some((item) => (item as { key?: string }).key === 'heading_5')).toBe(false)
    filterSuggestionItems(items, 'toggle heading 4')[0]!.onItemClick()
    expect(editor.document[0]).toMatchObject({ type: 'heading', props: { level: 4, isToggleable: true } })
  })

  it('places a breadcrumb that links the pages above, and offers the imports only where the page can import', async () => {
    const editor = editorWith([{ type: 'paragraph' }])
    editor.setTextCursorPosition(editor.document[0]!.id, 'end')
    filterSuggestionItems(slashItems(editor, words, hooks), 'breadcrumb')[0]!.onItemClick()
    expect(editor.document[0]!.type).toBe('breadcrumb')
    expect(slashItems(editor, words, hooks).some((item) => item.group === words.importGroup)).toBe(false)

    const asked: string[] = []
    const items = filterSuggestionItems(slashItems(editor, words, { ...hooks, importing: (kind) => asked.push(kind) }), 'import')
    expect(items.map((item) => item.title)).toEqual([words.importFile, words.importNotion])
    for (const item of items) item.onItemClick()
    expect(asked).toEqual(['file', 'notion'])

    const opened: string[] = []
    const host = await shown(editor, [{ id: 'space', title: 'Operations', icon: '🏢' }, { id: 'page', title: 'Night shifts', icon: null }], (id) => opened.push(id))
    const steps = [...host.querySelectorAll<HTMLButtonElement>('.breadcrumb-page')]
    expect(steps.map((b) => b.textContent)).toEqual(['🏢 Operations', 'Night shifts'])
    act(() => steps[0]!.click())
    expect(opened).toEqual(['space'])
  })

  it('keeps a breadcrumb in place through the text, and lets an editor without it show the rest', () => {
    const blocks = [
      { id: 'b1', type: 'breadcrumb', props: {}, content: undefined, children: [] },
      { id: 'p1', type: 'paragraph', props: {}, content: [{ type: 'text', text: 'Rota', styles: {} }], children: [] },
    ] as unknown as Block[]
    expect(toMarkdown(blocks).trim()).toBe('Rota')
    expect(newerInBlocks(blocks)).toBe(false)
    expect(knownBlocks(blocks).map((b) => b.type)).toEqual(['breadcrumb', 'paragraph'])
    expect(fromMarkdown('Rota').blocks.some((b) => b.type === 'breadcrumb')).toBe(false)
  })
})

describe('turning blocks into others', () => {
  it('lists headings 1 to 4, toggle headings 1 to 4 and the callout', () => {
    const editor = editorWith([{ type: 'paragraph' }])
    const shapes = turnShapes(editor, words)
    const headings = shapes.filter((s) => s.type === 'heading').map((s) => `${s.props.level}${s.props.isToggleable ? ' toggle' : ''}`)
    expect(headings).toEqual(['1', '2', '3', '4', '1 toggle', '2 toggle', '3 toggle', '4 toggle'])
    expect(shapes.at(-1)!.type).toBe('callout')
  })
})

describe('the block menu', () => {
  it('names the block type and counts its words and characters', () => {
    const editor = editorWith([
      { type: 'heading', props: { level: 4, isToggleable: true }, content: 'Gate keys' },
      { type: 'paragraph', content: 'Three short words' },
      { type: 'breadcrumb' },
      { type: 'codeBlock', content: 'x = 1' },
    ])
    const [toggle, text, crumb, code] = editor.document as unknown as Parameters<typeof blockTypeName>[2][]
    expect(blockTypeName(editor, words, toggle!)).toBe(words.toggleHeading4)
    expect(blockTypeName(editor, words, text!)).toBe(editor.dictionary.slash_menu.paragraph.title)
    expect(blockTypeName(editor, words, crumb!)).toBe(words.breadcrumb)
    expect(blockTypeName(editor, words, code!)).toBe(editor.dictionary.slash_menu.code_block.title)
    expect(blockCount(text!, words)).toBe('3 words, 17 characters')
    expect(blockCount(toggle!, words)).toBe('2 words, 9 characters')
  })
})

describe('the selection menu', () => {
  it('clears bold, italic, underline and colours from the selection and keeps the link', () => {
    const editor = editorWith([
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Loud', styles: { bold: true, italic: true, textColor: 'red' } },
          { type: 'link', href: 'https://example.org', content: [{ type: 'text', text: ' site', styles: { underline: true, backgroundColor: 'yellow' } }] },
        ],
      },
    ])
    editor.setTextCursorPosition(editor.document[0]!.id, 'start')
    expect(clearFormat(editor)).toBe(false)
    editor.transact((tr) => tr.setSelection(TextSelection.create(tr.doc, 1, tr.doc.content.size - 1)))
    expect(clearFormat(editor)).toBe(true)
    const content = editor.document[0]!.content as unknown as { type: string; styles?: Record<string, unknown>; content?: { styles: Record<string, unknown> }[] }[]
    expect(content[0]).toMatchObject({ type: 'text', styles: {} })
    expect(content[1]).toMatchObject({ type: 'link', content: [{ styles: {} }] })
  })
})

describe('counting words', () => {
  it('counts words and characters of text and of a page written as markdown', () => {
    expect(countText('  ')).toEqual({ words: 0, characters: 0 })
    expect(countText('Ready — set, go!')).toEqual({ words: 3, characters: 16 })
    const page = '# Depot\n\n- [x] Brakes **checked**\n\nSee [[tram-depot|the depot]] and [the map](https://example.org/map).\n\n![](file:0b8f2a54-3c1d-4e7f-9a6b-1c2d3e4f5a6b)\n\n---\n\n| Line | Start |\n| --- | --- |\n| 4 | 05:10 |'
    expect(countMarkdown(page).words).toBe(13)
  })
})
