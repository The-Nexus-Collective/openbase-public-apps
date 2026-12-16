// @vitest-environment jsdom
import { BlockNoteEditor, filterSuggestionItems } from '@blocknote/core'
import { SourceBlockWithPreviewExtension } from '@blocknote/core/extensions'
import { BlockNoteView } from '@blocknote/mantine'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { mentionItems } from '../src/canvas/date-mention'
import { slashItems } from '../src/canvas/editor'
import { focusEmbed } from '../src/canvas/embed'
import { openEquation, openInlineEquation } from '../src/canvas/equations'
import { InlineContext } from '../src/canvas/blocks'
import { schema, type PageEditor } from '../src/canvas/schema'
import { wordsFor } from '../src/canvas/words'
import { htmlOf } from '../src/exporting'
import { htmlOfMarkdown } from '../server/pages'

const words = wordsFor('en')
const hooks = { createDatabase: () => {}, createSubpage: () => {}, ai: () => {}, templates: [], fromTemplate: () => {}, actions: () => {}, move: () => {} }
const mounted: Root[] = []
const node = globalThis as unknown as { process: { getBuiltinModule(name: 'node:fs'): { readFileSync(path: string, encoding: 'utf8'): string } } }
const css = node.process.getBuiltinModule('node:fs').readFileSync(`${(import.meta as unknown as { dirname: string }).dirname}/../src/canvas/editor.css`, 'utf8')

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  window.matchMedia = ((media: string) => ({ matches: false, media, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia
})

afterEach(() => {
  for (const root of mounted.splice(0)) act(() => root.unmount())
  document.body.replaceChildren()
})

async function shown(blocks: unknown[]): Promise<{ editor: PageEditor; host: HTMLElement }> {
  const editor = BlockNoteEditor.create({ schema, initialContent: blocks as never }) as unknown as PageEditor
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  mounted.push(root)
  await act(async () => root.render(createElement(BlockNoteView, { editor: editor as never })))
  return { editor, host }
}

describe('the editor stylesheet', () => {
  it('shows the slash hint only for a focused, editable empty block', () => {
    expect(css).toContain('.bn-editor:not([contenteditable="true"]:focus)')
    expect(css).toMatch(/:not\(\[data-is-empty-and-focused\]\).*::after\s*\{\s*content: none/)
  })

  it('closes every block, so the rules after the narrow-screen columns apply on every screen', () => {
    const text = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/"[^"]*"|'[^']*'/g, '""')
    let depth = 0
    let lowest = 0
    const depthAt = new Map<string, number>()
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '{') {
        const selector = text.slice(text.lastIndexOf('}', i) + 1, i).trim()
        depthAt.set(selector, depth)
        depth += 1
      } else if (text[i] === '}') depth -= 1
      lowest = Math.min(lowest, depth)
    }
    expect(text).toContain('.equation-preview {')
    expect(lowest).toBe(0)
    expect(depth).toBe(0)
    expect(depthAt.get('.equation-preview')).toBe(0)
    expect(depthAt.get('.embed')).toBe(0)
  })
})

describe('equations', () => {
  it('opens the source of the block equation the slash menu placed, and of no other', async () => {
    const { editor } = await shown([{ type: 'equation', content: 'x^2' }, { type: 'equation' }, { type: 'paragraph' }])
    const store = editor.getExtension(SourceBlockWithPreviewExtension)!.store
    const placed = editor.document[1]!.id
    await act(async () => openEquation(editor, placed))
    expect(store.state.popupOpen).toBe(placed)
    await act(async () => editor.setTextCursorPosition(editor.document[2]!.id, 'end'))
    expect(store.state.popupOpen).toBeUndefined()
    await act(async () => {
      editor.insertBlocks([{ type: 'equation' } as never], editor.document[2]!.id, 'after')
    })
    expect(store.state.popupOpen).toBeUndefined()
  })

  it('puts the cursor inside an inline equation just inserted', async () => {
    const { editor } = await shown([{ type: 'paragraph', content: 'Area ' }])
    await act(async () => {
      editor.setTextCursorPosition(editor.document[0]!.id, 'end')
      editor.insertInlineContent([{ type: 'inlineEquation', content: '' } as never])
      openInlineEquation(editor)
    })
    expect(editor.prosemirrorView!.state.selection.$from.parent.type.name).toBe('inlineEquation')
  })
})

describe('the embed block', () => {
  it('takes typing in its link field while the text cursor rests in an equation', async () => {
    const { editor, host } = await shown([{ type: 'embed' }, { type: 'equation', content: 'x^2' }])
    await act(async () => editor.setTextCursorPosition(editor.document[1]!.id, 'end'))
    const field = host.querySelector<HTMLInputElement>('.bookmark-input')!
    const typed = new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true })
    const erased = new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true })
    await act(async () => {
      field.dispatchEvent(typed)
      field.dispatchEvent(erased)
    })
    expect(typed.defaultPrevented).toBe(false)
    expect(erased.defaultPrevented).toBe(false)
    expect(editor.document.map((b) => b.type)).toEqual(['embed', 'equation'])
  })

  it('focuses the link field of the block just placed', async () => {
    const { editor, host } = await shown([{ type: 'paragraph', content: 'Before' }])
    await act(async () => {
      const [placed] = editor.insertBlocks([{ type: 'embed' } as never], editor.document[0]!.id, 'after')
      focusEmbed(placed!.id)
    })
    expect(document.activeElement).toBe(host.querySelector('.bookmark-input'))
  })

  it('comes first in the slash menu for "embed", before the file block', () => {
    const editor = BlockNoteEditor.create({ schema }) as unknown as PageEditor
    const found = filterSuggestionItems(slashItems(editor, words, hooks), 'embed')
    expect(found[0]!.title).toBe(words.embed)
    expect(found.some((item) => (item as { key?: string }).key === 'file')).toBe(false)
    expect(filterSuggestionItems(slashItems(editor, words, hooks), 'file').some((item) => (item as { key?: string }).key === 'file')).toBe(true)
  })
})

describe('the @ menu', () => {
  const pages = [{ title: 'Tomorrowland plan', group: 'Pages' }]
  const people = [{ title: 'Tom', group: 'People' }]
  const dates = [{ title: 'Tomorrow', subtext: '2026-11-26', group: 'Dates' }]

  it('lists the dates first when the query names a date', () => {
    expect(mentionItems('tomorrow', pages, people, dates).map((i) => i.title)).toEqual(['Tomorrow', 'Tomorrowland plan', 'Tom'])
  })

  it('keeps pages first when no date matches', () => {
    expect(mentionItems('tom', pages, people, [{ title: 'Pick a date', group: 'Dates' }]).map((i) => i.title)).toEqual(['Tomorrowland plan', 'Tom', 'Pick a date'])
    expect(mentionItems('', pages, people, dates)[0]!.title).toBe('Tomorrowland plan')
  })
})

describe('pages outside the editor', () => {
  const markdown = '# Notes\n\n$$\n\\frac{1}{3}\n$$\n\nArea $\\pi r^2$ here.\n\n[Vimeo](https://vimeo.com/76979871 "embed")'

  it('exports equations as math, embeds as a sandboxed frame with a link, and columns side by side', () => {
    const html = htmlOf('Notes', markdown, ['# Notes', { columns: [{ width: 1, markdown: '$$\n\\frac{1}{3}\n$$' }, { width: 2, markdown: '[Vimeo](https://vimeo.com/76979871 "embed")' }] }])
    expect(html).toContain('<div class="columns"><div class="column" style="flex-grow:1">')
    expect(html).toContain('style="flex-grow:2"')
    expect(html).toContain('<mfrac><mn>1</mn><mn>3</mn></mfrac>')
    expect(html).not.toContain('$$')
    expect(html).toContain('<iframe src="https://player.vimeo.com/video/76979871"')
    expect(html).toContain('sandbox="allow-scripts allow-popups allow-presentation"')
    expect(html).not.toContain('allow-same-origin')
    expect(html).toContain('<a href="https://vimeo.com/76979871">Vimeo</a>')
  })

  it('exports a page without columns from its markdown, with inline math', () => {
    const html = htmlOf('Notes', markdown)
    expect(html).toContain('<mfrac>')
    expect(html).toContain('<mi>π</mi>')
    expect(html).toContain('<iframe')
  })

  it('writes equations of a published page for search engines as math, and embeds as links', () => {
    const html = htmlOfMarkdown(markdown, (path) => `https://x${path}`)
    expect(html).toContain('<mfrac>')
    expect(html).not.toContain('<iframe')
    expect(html).toContain('<a href="https://vimeo.com/76979871" title="embed">Vimeo</a>')
  })
})

describe('a database inside the page', () => {
  const preview = { id: 'D1', title: 'Tasks', icon: null, columns: ['Status'], rows: [{ id: 'r1', title: 'Write', icon: null, cells: ['Doing'] }], total: 1 }
  const inline = (views: boolean, placeView: (name: string, element: HTMLElement, data?: unknown) => () => void) => ({
    databases: [preview],
    pages: [],
    failed: [],
    open: () => {},
    retry: () => {},
    retryPage: () => {},
    views,
    placeView,
  })

  async function withDatabase(value: ReturnType<typeof inline>) {
    const editor = BlockNoteEditor.create({ schema, initialContent: [{ id: 'b1', type: 'database', props: { page: 'D1', title: 'Tasks' } }] as never }) as unknown as PageEditor
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    mounted.push(root)
    await act(async () => root.render(createElement(InlineContext.Provider, { value }, createElement(BlockNoteView, { editor: editor as never }))))
    return { host, root }
  }

  it('reserves its place for the live database where the shell draws views, with the preview inside as the stand-in', async () => {
    const freed: string[] = []
    const placed: { name: string; element: HTMLElement; data: unknown }[] = []
    const { host, root } = await withDatabase(inline(true, (name, element, data) => {
      placed.push({ name, element, data })
      return () => freed.push(name)
    }))
    expect(placed.map((p) => [p.name, p.data])).toEqual([['database:b1', { database: 'D1' }]])
    expect(placed[0]!.element.className).toBe('inline-database-place')
    expect(placed[0]!.element.isConnected).toBe(true)
    expect(placed[0]!.element.querySelector('.inline-database-title')?.textContent).toBe('Tasks')
    await act(async () => root.unmount())
    mounted.splice(mounted.indexOf(root), 1)
    expect(freed).toEqual(['database:b1'])
    expect(host.querySelector('.inline-database-place')).toBeNull()
  })

  it('shows only the preview where the shell draws no views', async () => {
    const placed: string[] = []
    const { host } = await withDatabase(inline(false, (name) => {
      placed.push(name)
      return () => {}
    }))
    expect(placed).toEqual([])
    expect(host.querySelector('.inline-database-place')).toBeNull()
    expect(host.querySelector('.inline-database-title')?.textContent).toBe('Tasks')
  })

  it('tells the page a database or linked view is shown, so its previews load however the block arrived', async () => {
    let told = 0
    const value = { ...inline(false, () => () => {}), shown: () => told++ }
    const editor = BlockNoteEditor.create({ schema, initialContent: [{ id: 'b1', type: 'database', props: { page: 'D1', title: 'Tasks' } }, { id: 'l1', type: 'linkedView', props: { page: 'D1', title: 'Tasks' } }, { id: 'l2', type: 'linkedView', props: { page: '', title: '' } }] as never }) as unknown as PageEditor
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    mounted.push(root)
    await act(async () => root.render(createElement(InlineContext.Provider, { value }, createElement(BlockNoteView, { editor: editor as never }))))
    expect(told).toBe(2)
  })

  it('reserves the place of a linked view with its block, and asks for a data source while it has none', async () => {
    const placed: { name: string; data: unknown }[] = []
    const asked: string[] = []
    const value = { ...inline(true, (name: string, _element: HTMLElement, data?: unknown) => {
      placed.push({ name, data })
      return () => {}
    }), link: (block: string) => asked.push(block) }
    const editor = BlockNoteEditor.create({ schema, initialContent: [{ id: 'l1', type: 'linkedView', props: { page: 'D1', title: 'Tasks' } }, { id: 'l2', type: 'linkedView', props: { page: '', title: '' } }] as never }) as unknown as PageEditor
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    mounted.push(root)
    await act(async () => root.render(createElement(InlineContext.Provider, { value }, createElement(BlockNoteView, { editor: editor as never }))))
    expect(placed).toEqual([{ name: 'linked:l1', data: { database: 'D1', linked: 'l1' } }])
    const choose = [...host.querySelectorAll('button')].find((b) => b.textContent === words.chooseSource)
    await act(async () => choose?.click())
    expect(asked).toEqual(['l2'])
  })

  it('offers a linked view in the slash menu when the page can pick a data source', () => {
    const editor = BlockNoteEditor.create({ schema }) as unknown as PageEditor
    const asked: string[] = []
    expect(filterSuggestionItems(slashItems(editor, words, hooks), 'linked').some((item) => item.title === words.linkedView)).toBe(false)
    const item = filterSuggestionItems(slashItems(editor, words, { ...hooks, linkView: (block) => asked.push(block) }), 'linked').find((i) => i.title === words.linkedView)
    item?.onItemClick()
    expect(editor.document.some((b) => b.type === 'linkedView')).toBe(true)
    expect(asked).toHaveLength(1)
  })
})
