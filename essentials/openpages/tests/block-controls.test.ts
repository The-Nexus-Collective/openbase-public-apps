// @vitest-environment jsdom
import { BlockNoteEditor } from '@blocknote/core'
import { BlockNoteView } from '@blocknote/mantine'
import { NodeSelection } from 'prosemirror-state'
import { act, createElement, createRef, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { placeUnsynced, ReuseContext, type SyncedView } from '../src/canvas/blocks'
import { SelectionMenu } from '../src/canvas/editor'
import { EmbedBlock } from '../src/canvas/embed'
import { ImageViewer, imageKeys, showImage } from '../src/canvas/image'
import { schema, type PageEditor } from '../src/canvas/schema'
import { SyncedOriginals } from '../src/canvas/synced-original'
import { wordsFor } from '../src/canvas/words'
import { editorWordsFor } from '../src/canvas/words-editor'
import { moreWordsFor } from '../src/canvas/words-more'
import { digestOf } from '../shared/digest'

const words = wordsFor('en')
const more = editorWordsFor('en')
const mounted: Root[] = []
const editors: PageEditor[] = []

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
})

const editorWith = (blocks: unknown[]) => {
  const editor = BlockNoteEditor.create({ schema, initialContent: blocks as never, extensions: [imageKeys] }) as unknown as PageEditor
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

const button = (host: ParentNode, label: string) => {
  const found = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.getAttribute('aria-label') === label || b.textContent === label)
  if (!found) throw new Error(`no ${label}`)
  return found
}

const IMAGE = { id: 'img', type: 'image', props: { url: 'https://example.org/depot.png', name: 'depot.png' } }

function selectImage(editor: PageEditor) {
  editor.transact((tr) => {
    let at = -1
    tr.doc.descendants((node, pos) => {
      if (at < 0 && node.type.name === 'image') at = pos
      return at < 0
    })
    tr.setSelection(NodeSelection.create(tr.doc, at))
  })
}

describe('the controls of an image', () => {
  it('links a picture to a web address and shows where the link goes', async () => {
    const editor = editorWith([{ ...IMAGE, props: { ...IMAGE.props, link: 'https://www.example.org/plan' } }])
    const host = await render(view(editor))
    const link = host.querySelector<HTMLAnchorElement>('.image-link')
    expect(link?.href).toBe('https://www.example.org/plan')
    expect(link?.textContent).toBe('↗ example.org')
    expect(editor.document[0]!.props).toMatchObject({ link: 'https://www.example.org/plan' })
  })

  it('offers alt text, a link, full screen and the three alignments for a selected picture, each checked when set', async () => {
    const editor = editorWith([{ ...IMAGE, props: { ...IMAGE.props, textAlignment: 'center' } }])
    const frame = createRef<HTMLDivElement>()
    const menu = createElement(SelectionMenu, { words, frame, page: null, onComment: () => {}, onReact: () => {}, onMore: () => {}, onDownload: () => {}, onAsk: () => {} })
    const host = await render(createElement('div', { ref: frame }, view(editor, menu)))
    await act(async () => selectImage(editor))
    const toolbar = host.querySelector('.bn-formatting-toolbar')!
    expect(button(toolbar, more.altText)).toBeTruthy()
    expect(button(toolbar, more.imageLink)).toBeTruthy()
    expect(button(toolbar, more.fullScreen)).toBeTruthy()
    const aligned = (side: string) => toolbar.querySelector<HTMLButtonElement>(`button[aria-label="Align text ${side}"]`)!
    expect(['left', 'center', 'right'].map((side) => aligned(side).getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false'])
    await act(async () => aligned('right').click())
    expect(editor.document[0]!.props).toMatchObject({ textAlignment: 'right' })
  })

  it('shows a picture over the whole window from Space or the button, and closes on Escape', async () => {
    const editor = editorWith([IMAGE])
    const frame = createRef<HTMLDivElement>()
    const host = await render(createElement('div', { ref: frame }, view(editor), createElement(ImageViewer, { frame })))
    await act(async () => selectImage(editor))
    const space = new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true })
    await act(async () => void editor.prosemirrorView!.someProp('handleKeyDown', (f) => f(editor.prosemirrorView!, space)))
    const shown = host.querySelector<HTMLImageElement>('.image-viewer img')
    expect(shown?.src).toBe('https://example.org/depot.png')
    await act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    expect(host.querySelector('.image-viewer')).toBeNull()
    expect(showImage(editor, 'nope')).toBe(false)
  })
})

describe('the controls of a code block', () => {
  it('copies the code, wraps long lines and keeps a caption', async () => {
    const editor = editorWith([{ id: 'code', type: 'codeBlock', props: { language: 'javascript' }, content: 'const depot = 1' }])
    const written: string[] = []
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text: string) => void written.push(text) }, configurable: true })
    const host = await render(view(editor))
    await act(async () => button(host, more.copyCode).click())
    expect(written).toEqual(['const depot = 1'])
    expect(button(host, more.copiedCode)).toBeTruthy()

    await act(async () => button(host, more.wrapCode).click())
    expect(editor.document[0]!.props).toMatchObject({ wrap: true })
    expect(host.querySelector('.code-wrap')).not.toBeNull()
    expect(button(host, more.wrapCode).getAttribute('aria-pressed')).toBe('true')

    const caption = host.querySelector<HTMLInputElement>('.code-caption-input')!
    expect(caption.closest<HTMLElement>('.code-caption')!.hidden).toBe(true)
    await act(async () => button(host, more.codeCaption).click())
    expect(caption.closest<HTMLElement>('.code-caption')!.hidden).toBe(false)
    caption.value = 'Counts the depots'
    await act(async () => void caption.dispatchEvent(new Event('change', { bubbles: true })))
    expect(editor.document[0]!.props).toMatchObject({ caption: 'Counts the depots' })
  })
})

describe('an embed', () => {
  it('links to the original page of what it shows', async () => {
    const host = await render(createElement(EmbedBlock, { block: { id: 'e', props: { url: 'https://vimeo.com/76979871', height: 0 } }, editor: { isEditable: false, updateBlock: () => {}, replaceBlocks: () => {} } }))
    const original = host.querySelector<HTMLAnchorElement>('.embed-original')
    expect(original?.textContent).toBe(`${more.viewOriginal} ↗`)
    expect(original?.href).toBe('https://vimeo.com/76979871')
  })
})

describe('synced blocks', () => {
  it('marks the original with how many pages show it, and asks to unsync them all', async () => {
    const editor = editorWith([{ id: 'rota', type: 'paragraph', content: 'On call: Ann' }, { id: 'other', type: 'paragraph', content: 'Notes' }])
    const frame = createRef<HTMLDivElement>()
    const asked: string[] = []
    const originals = [{ block: 'rota', pages: 2 }, { block: 'gone', pages: 1 }]
    const host = await render(createElement('div', { ref: frame }, view(editor), createElement(SyncedOriginals, { frame, editor, originals, words: more, onUnsyncAll: (block: string) => asked.push(block) })))
    const labels = [...host.querySelectorAll('.synced-original-label')]
    expect(labels.map((l) => l.textContent)).toEqual([`${more.syncedOriginal} ${more.editingIn.replace('{n}', '2')}${more.unsyncAll}`])
    expect(host.querySelector('[data-node-type="blockContainer"][data-id="rota"]')!.classList.contains('synced-original')).toBe(true)
    await act(async () => button(host, more.unsyncAll).click())
    expect(asked).toEqual(['rota'])
  })

  it('asks the page for a copy of its own with Unsync, and puts the copy in place of the synced block', async () => {
    const editor = editorWith([{ id: 'copy', type: 'synced', props: { page: 'source', block: 'rota' } }])
    const synced: SyncedView[] = [{ page: 'source', block: 'rota', title: 'Rota', icon: null, writable: true, blocks: [{ id: 'rota', type: 'paragraph', props: {}, content: [{ type: 'text', text: 'On call: Ann', styles: {} }], children: [] }] }]
    const asked: { at: string; page: string; block: string }[] = []
    const reuse = { synced, templates: [], need: () => {}, want: () => {}, open: () => {}, fromTemplate: () => {}, unsync: (ref: { at: string; page: string; block: string }) => asked.push(ref), edit: () => {} }
    const host = await render(createElement(ReuseContext.Provider, { value: reuse }, view(editor)))
    await act(async () => button(host, more.unsync).click())
    expect(asked).toEqual([{ at: 'copy', page: 'source', block: 'rota' }])
    await act(async () => placeUnsynced(editor as never, { at: 'copy', blocks: [{ id: 'own', type: 'image', props: { url: 'file:copied' }, children: [] }] }))
    expect(editor.document.map((b) => b.type)).toEqual(['image'])
    expect(editor.document[0]!.id).not.toBe('own')
    expect(editor.document[0]!.props).toMatchObject({ url: 'file:copied' })
  })

  it('edits a synced block where it is shown and sends the edited block for its original', async () => {
    const editor = editorWith([{ id: 'copy', type: 'synced', props: { page: 'source', block: 'rota' } }])
    const original = { id: 'rota', type: 'paragraph', props: {}, content: [{ type: 'text', text: 'On call: Ann', styles: {} }], children: [] }
    const synced: SyncedView[] = [{ page: 'source', block: 'rota', title: 'Rota', icon: null, writable: true, blocks: [original] }]
    const sent: { page: string; block: string; blocks: unknown[]; base: string }[] = []
    const reuse = { synced, templates: [], need: () => {}, want: () => {}, open: () => {}, fromTemplate: () => {}, unsync: () => {}, edit: (change: (typeof sent)[number]) => sent.push(change) }
    const host = await render(createElement(ReuseContext.Provider, { value: reuse }, view(editor)))
    await act(async () => button(host, moreWordsFor('en').syncedEdit).click())
    await act(async () => button(document.body, moreWordsFor('en').syncedSave).click())
    expect(sent).toMatchObject([{ page: 'source', block: 'rota', base: digestOf(JSON.stringify(original)), blocks: [{ id: 'rota', type: 'paragraph', content: [{ text: 'On call: Ann' }] }] }])
  })

  it('offers no editing where shown when the original may not be changed', async () => {
    const editor = editorWith([{ id: 'copy', type: 'synced', props: { page: 'source', block: 'rota' } }])
    const synced: SyncedView[] = [{ page: 'source', block: 'rota', title: 'Rota', icon: null, writable: false, blocks: [{ id: 'rota', type: 'paragraph', props: {}, content: [], children: [] }] }]
    const reuse = { synced, templates: [], need: () => {}, want: () => {}, open: () => {}, fromTemplate: () => {}, unsync: () => {}, edit: () => {} }
    const host = await render(createElement(ReuseContext.Provider, { value: reuse }, view(editor)))
    expect([...host.querySelectorAll('button')].some((b) => b.textContent === moreWordsFor('en').syncedEdit)).toBe(false)
  })
})
