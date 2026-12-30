// @vitest-environment jsdom
import { BlockNoteEditor, filterSuggestionItems } from '@blocknote/core'
import { BlockNoteView } from '@blocknote/mantine'
import { TextSelection } from 'prosemirror-state'
import { act, createElement, createRef, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { toMarkdown } from '../shared/blocks/markdown'
import { actionItems, turnShapes } from '../src/canvas/actions'
import { AiBlock, AiBlockContext } from '../src/canvas/ai-block'
import { fitTable, forgetColours, lastColours, rememberColour } from '../src/canvas/block-controls'
import { Callout } from '../src/canvas/blocks'
import { SelectionMenu } from '../src/canvas/editor'
import { ImageViewer, showImage } from '../src/canvas/image'
import { randomEmoji } from '../src/canvas/pickers'
import { schema, type PageEditor } from '../src/canvas/schema'
import { wordsFor } from '../src/canvas/words'
import { editorWordsFor } from '../src/canvas/words-editor'

const words = wordsFor('en')
const own = editorWordsFor('en')
const mounted: Root[] = []
const editors: PageEditor[] = []
const hooks = { comment: () => {}, ai: () => {}, blockLink: () => {}, move: () => {}, toPage: () => {} }

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.CSS ??= { escape: (value: string) => value.replace(/["\\]/g, '\\$&') } as never
  globalThis.ResizeObserver ??= class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as never
  window.matchMedia = ((media: string) => ({ matches: false, media, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia
})

afterEach(() => {
  vi.useFakeTimers()
  for (const root of mounted.splice(0)) act(() => root.unmount())
  for (const editor of editors.splice(0)) editor.unmount()
  vi.runOnlyPendingTimers()
  vi.useRealTimers()
  document.body.replaceChildren()
  forgetColours()
})

const editorWith = (blocks: unknown[], tables = false) => {
  const editor = BlockNoteEditor.create({ schema, initialContent: blocks as never, ...(tables ? { tables: { splitCells: true, cellBackgroundColor: true, cellTextColor: true, headers: true } } : {}) }) as unknown as PageEditor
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

const view = (editor: PageEditor, ...children: ReactNode[]) => createElement(BlockNoteView, { editor: editor as never, formattingToolbar: false, sideMenu: false, slashMenu: false }, ...children)

const TABLE = (widths?: number[]) => ({
  id: 'grid',
  type: 'table',
  content: { type: 'tableContent', ...(widths ? { columnWidths: widths } : {}), rows: [{ cells: ['Shift', 'Lead', 'Room'] }, { cells: ['Night', 'Ana', '4'] }] },
})

describe('turning blocks into code', () => {
  it('lists Code among the turn into shapes and turns a paragraph into a code block', () => {
    const editor = editorWith([{ id: 'p', type: 'paragraph', content: [{ type: 'text', text: 'npm test', styles: { bold: true } }] }])
    const code = turnShapes(editor, words).find((s) => s.type === 'codeBlock')
    expect(code?.name).toBe(editor.dictionary.slash_menu.code_block.title)
    editor.setTextCursorPosition('p', 'end')
    filterSuggestionItems(actionItems(editor, words, hooks, ['p']), code!.name)[0]!.onItemClick()
    expect(editor.document[0]).toMatchObject({ type: 'codeBlock', content: [{ type: 'text', text: 'npm test' }] })
  })
})

describe('the last used colour', () => {
  it('is offered first in the block actions once a colour was used, and applies to the block', () => {
    const editor = editorWith([{ id: 'a', type: 'paragraph', content: 'Pickup' }, { id: 'b', type: 'paragraph', content: 'Dropoff' }])
    const before = actionItems(editor, words, hooks, ['a'], [], own)
    expect(before.some((item) => item.group?.endsWith(own.lastUsed))).toBe(false)
    filterSuggestionItems(actionItems(editor, words, hooks, ['a'], [], own), 'red').find((item) => item.group?.includes(editor.dictionary.color_picker.background_title))!.onItemClick()
    expect(lastColours()).toEqual([{ style: 'backgroundColor', value: 'red' }])
    const last = actionItems(editor, words, hooks, ['b'], [], own).filter((item) => item.group?.endsWith(own.lastUsed))
    expect(last.map((item) => item.title)).toEqual(['Red background'])
    last[0]!.onItemClick()
    expect(editor.document[1]!.props).toMatchObject({ backgroundColor: 'red' })
  })

  it('keeps the three latest colours, newest first, without repeats', () => {
    for (const value of ['red', 'blue', 'red', 'green', 'purple']) rememberColour({ style: 'textColor', value })
    rememberColour({ style: 'textColor', value: 'default' })
    expect(lastColours().map((c) => c.value)).toEqual(['purple', 'green', 'red'])
  })

  it('shows in the selection menu once a text colour was used, and applies it to the selected words', async () => {
    const editor = editorWith([{ id: 'a', type: 'paragraph', content: 'Night shift' }])
    const frame = { current: null }
    const menu = () => view(editor, createElement(SelectionMenu, { words, frame, page: null, onComment: () => {}, onReact: () => {}, onMore: () => {}, onDownload: () => {}, onAsk: () => {} }))
    const host = await render(menu())
    expect(host.querySelector('.last-colour')).toBeNull()
    rememberColour({ style: 'textColor', value: 'blue' })
    editor.transact((tr) => tr.setSelection(TextSelection.create(tr.doc, 3, 8)))
    const again = await render(menu())
    const last = again.querySelector<HTMLButtonElement>('.last-colour')!
    expect(last.getAttribute('aria-label')).toBe(`${own.lastUsed}: Blue text`)
    await act(async () => last.click())
    expect(editor.document[0]!.content).toContainEqual({ type: 'text', text: 'Night', styles: { textColor: 'blue' } })
  })
})

describe('simple tables', () => {
  it('fit to the page width keeping the columns in proportion', () => {
    const editor = editorWith([TABLE([100, 200, 100])])
    expect(fitTable(editor, 'grid', 800)).toBe(true)
    expect((editor.document[0]!.content as { columnWidths: number[] }).columnWidths).toEqual([200, 400, 200])
  })

  it('fit columns without a width as equal parts', () => {
    const editor = editorWith([TABLE()])
    fitTable(editor, 'grid', 600)
    expect((editor.document[0]!.content as { columnWidths: number[] }).columnWidths).toEqual([200, 200, 200])
    expect(fitTable(editor, 'grid', 0)).toBe(false)
  })

  it('offer merging, splitting and cell colours in the editor', () => {
    const editor = editorWith([TABLE()], true)
    expect(editor.settings.tables).toEqual({ splitCells: true, cellBackgroundColor: true, cellTextColor: true, headers: true })
    editor.updateBlock('grid', { content: { type: 'tableContent', rows: [{ cells: [{ type: 'tableCell', content: 'Shift', props: { colspan: 2, backgroundColor: 'yellow', textColor: 'red' } }, 'Room'] }, { cells: ['Night', 'Ana', '4'] }] } } as never)
    const cell = (editor.document[0]!.content as { rows: { cells: { props: Record<string, unknown> }[] }[] }).rows[0]!.cells[0]!
    expect(cell.props).toMatchObject({ colspan: 2, backgroundColor: 'yellow', textColor: 'red' })
    fitTable(editor, 'grid', 300)
    expect((editor.document[0]!.content as { columnWidths: number[] }).columnWidths).toEqual([100, 100, 100])
  })
})

describe('a callout icon', () => {
  const callout = (editor: PageEditor) => createElement(Callout, { block: editor.document[0] as never, editor: editor as never })

  it('opens the icon picker with emoji, icons, upload and remove, and removes the icon', async () => {
    const editor = editorWith([{ id: 'c', type: 'callout', props: { emoji: '🚚' }, content: 'Trucks leave at six' }])
    const host = await render(view(editor, callout(editor)))
    const icon = host.querySelector<HTMLButtonElement>('.callout-emoji')!
    expect(icon.getAttribute('aria-label')).toBe(own.calloutIcon)
    await act(async () => icon.click())
    const tabs = [...host.querySelectorAll('.picker-tab')].map((t) => t.textContent)
    expect(tabs).toEqual([words.emojiTab, words.iconsTab, words.uploadTab])
    expect(host.querySelector('[data-category="custom"] .head-button')).toBeNull()
    const remove = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === words.removeIcon)!
    await act(async () => remove.click())
    expect(editor.document[0]!.props).toMatchObject({ emoji: '', iconImage: '' })
  })

  it('takes a random emoji, and an uploaded picture in place of the emoji', async () => {
    const editor = editorWith([{ id: 'c', type: 'callout', props: { emoji: '' }, content: 'Note' }])
    const uploaded: string[] = []
    ;(editor as unknown as { uploadFile: (file: File) => Promise<string> }).uploadFile = async (file) => {
      uploaded.push(file.name)
      return 'file:pic1'
    }
    const host = await render(view(editor, callout(editor)))
    expect(host.querySelector('.callout-emoji')?.getAttribute('aria-label')).toBe(own.calloutNoIcon)
    await act(async () => host.querySelector<HTMLButtonElement>('.callout-emoji')!.click())
    await act(async () => void (await randomEmoji()))
    expect(host.querySelector<HTMLButtonElement>(`[aria-label="${words.randomIcon}"]`)!.disabled).toBe(false)
    await act(async () => host.querySelector<HTMLButtonElement>(`[aria-label="${words.randomIcon}"]`)!.click())
    expect(String((editor.document[0]!.props as { emoji?: string }).emoji).length).toBeGreaterThan(0)
    await act(async () => host.querySelector<HTMLButtonElement>('.callout-emoji')!.click())
    const input = host.querySelector<HTMLInputElement>('.callout-icon input[type="file"]')!
    Object.defineProperty(input, 'files', { value: [new File(['x'], 'logo.png', { type: 'image/png' })], configurable: true })
    await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
    expect(uploaded).toEqual(['logo.png'])
    expect(editor.document[0]!.props).toMatchObject({ emoji: '', iconImage: 'file:pic1' })
  })
})

describe('the picture Original view', () => {
  it('shows the picture at its own size', async () => {
    const editor = editorWith([{ id: 'img', type: 'image', props: { url: 'https://example.org/depot.png', name: 'depot.png' } }])
    const frame = createRef<HTMLDivElement>()
    const host = await render(createElement('div', { ref: frame }, view(editor), createElement(ImageViewer, { frame })))
    await act(async () => {
      showImage(editor, 'img', true)
    })
    expect(host.querySelector('.image-viewer')?.classList.contains('image-viewer-original')).toBe(true)
  })
})

describe('the AI block', () => {
  it('keeps its prompt and asks for an answer below it with the prompt', async () => {
    const editor = editorWith([{ id: 'ai', type: 'aiBlock', props: { prompt: '' } }])
    const asked: { block: string; prompt: string }[] = []
    const draw = () => view(editor, createElement(AiBlockContext.Provider, { value: { generate: (block: string, prompt: string) => void asked.push({ block, prompt }) } }, createElement(AiBlock, { block: editor.document[0] as never, editor: editor as never })))
    const host = await render(draw())
    expect(host.querySelector<HTMLButtonElement>('.ai-block-generate')!.disabled).toBe(true)
    editor.updateBlock('ai', { props: { prompt: 'Summarise the night shift rules' } } as never)
    const again = await render(draw())
    await act(async () => again.querySelector<HTMLButtonElement>('.ai-block-generate')!.click())
    expect(asked).toEqual([{ block: 'ai', prompt: 'Summarise the night shift rules' }])
    expect(toMarkdown(editor.document as never, {})).toBe('')
  })
})
