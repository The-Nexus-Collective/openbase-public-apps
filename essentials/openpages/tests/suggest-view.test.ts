// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { suggestedValue } from '../shared/blocks/suggestions'
import type { Inline } from '../shared/blocks/types'
import { TextSelection } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'

const ANN = '11111111-1111-4111-8111-111111111111'
const BEN = '22222222-2222-4222-8222-222222222222'
const para = (id: string, value: string) => ({ id, type: 'paragraph', props: {}, content: [{ type: 'text', text: value, styles: {} }], children: [] })
const bytesOf = (blocks: unknown[]) => new TextEncoder().encode(JSON.stringify({ v: 1, provenance: {}, blocks }))

beforeAll(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  window.matchMedia ??= ((query: string) => ({ matches: false, media: query, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false })) as never
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as never
  globalThis.IntersectionObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return []
    }
  } as never
  document.elementFromPoint ??= () => null
  Range.prototype.getClientRects ??= () => ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} }) as never
  Range.prototype.getBoundingClientRect ??= () => ({ x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, toJSON() {} }) as never
  Element.prototype.scrollIntoView ??= () => {}
  await import('../src/canvas/editor')
})

function fakeDocument(bytes: Uint8Array, writable: boolean) {
  const saves: string[] = []
  return {
    saves,
    doc: {
      key: `k${Math.random()}`,
      name: 'Page.json',
      contentType: 'application/json',
      bytes,
      writable,
      author: 'Ann',
      changed: () => {},
      save: async (b: Uint8Array) => {
        saves.push(new TextDecoder().decode(b))
        return true
      },
      replace: async () => true,
      provide: () => {},
      ownSave: () => {},
      assist: () => () => {},
    },
  }
}

const roots: Root[] = []
async function show(document: unknown, props: Record<string, unknown>) {
  const { Editor } = await import('../src/canvas/editor')
  const el = window.document.createElement('div')
  window.document.body.append(el)
  const root = createRoot(el)
  roots.push(root)
  const emitted: { type: string; [key: string]: unknown }[] = []
  const render = (more: Record<string, unknown>) =>
    root.render(
      createElement(Editor as never, {
        props: { pages: [], restore: null, people: [{ id: ANN, name: 'Ann' }, { id: BEN, name: 'Ben' }], ...props, ...more },
        emit: (m: { type: string }) => emitted.push(m),
        context: { theme: 'light', locale: 'en', tokens: {} },
        files: [],
        readFile: async () => new Blob(['{}']),
        saveFile: async () => ({ id: 'up', name: 'up', size: 1, contentType: 'image/png' }),
        document,
      } as never),
    )
  await act(async () => render({}))
  expect(el.textContent).not.toBe('')
  return { el, emitted, render }
}

const viewOf = (el: HTMLElement) => (el.querySelector('.ProseMirror') as unknown as { editor: { view: EditorView } }).editor.view

afterEach(() => {
  act(() => {
    for (const r of roots.splice(0)) r.unmount()
  })
  window.document.body.innerHTML = ''
})

describe('suggesting in the canvas', () => {
  const base: Inline[] = [{ type: 'text', text: 'Bring two chairs', styles: {} }]
  const suggested = (by: string): Inline[] => [
    { type: 'text', text: 'Bring two', styles: {} },
    { type: 'text', text: ' red', styles: { suggestAdd: suggestedValue({ by }) } },
    { type: 'text', text: ' chairs', styles: {} },
  ]

  it('lets someone who may only comment edit while suggesting, shows their waiting suggestions, and sends them when they stop', async () => {
    const { doc } = fakeDocument(bytesOf([para('b1', 'Bring two chairs')]), false)
    const pending = [{ id: 's1', block: 'b1', by: ANN, base, content: suggested(ANN), mine: true }]
    const shown = await show(doc, { me: ANN, mayComment: true, pending, suggest: { on: true, at: 1 } })
    expect(shown.el.querySelector('ins.suggest-add')?.textContent).toBe(' red')
    expect(shown.el.querySelector('.bn-editor')?.getAttribute('contenteditable')).toBe('true')
    expect(shown.el.querySelector('.suggest-banner')?.textContent).toContain('Suggesting edits')
    const view = viewOf(shown.el)
    const end = view.state.doc.content.size - 3
    act(() => view.dispatch(view.state.tr.insertText(' soon', end, end)))
    expect(shown.el.querySelectorAll('ins.suggest-add')).toHaveLength(2)
    await act(async () => shown.render({ suggest: { on: false, at: 2 } }))
    expect(shown.el.querySelector('.bn-editor')?.getAttribute('contenteditable')).toBe('false')
    expect(shown.emitted.filter((m) => m.type === 'suggested').at(-1)).toEqual({ type: 'suggested', blocks: [{ id: 'b1', content: [...suggested(ANN), { type: 'text', text: ' soon', styles: { suggestAdd: suggestedValue({ by: ANN }) } }] }] })
  })

  it('takes waiting suggestions into the page of someone who may edit, and lists what does not fit any more', async () => {
    const { doc } = fakeDocument(bytesOf([para('b1', 'Bring two chairs'), para('b2', 'Lights at six')]), true)
    const pending = [
      { id: 's1', block: 'b1', by: BEN, base, content: suggested(BEN) },
      { id: 's2', block: 'b2', by: BEN, base: [{ type: 'text', text: 'Lights at five', styles: {} }], content: [{ type: 'text', text: 'Lights at five', styles: { suggestDel: suggestedValue({ by: BEN }) } }] },
    ]
    const shown = await show(doc, { me: ANN, pending })
    expect(shown.emitted).toContainEqual({ type: 'merged', ids: ['s1'] })
    expect(shown.el.querySelector('ins.suggest-add')?.textContent).toBe(' red')
    const count = shown.el.querySelector<HTMLButtonElement>('.suggest-count')!
    expect(count.textContent).toBe('2 suggestions')
    act(() => count.click())
    expect(shown.el.querySelector('.suggest-list')?.textContent).toContain('The text changed since')
    const accept = shown.el.querySelector<HTMLButtonElement>('.suggest-list [aria-label="Accept all"], .suggest-list-all button')!
    act(() => accept.click())
    expect(shown.el.querySelector('ins.suggest-add')).toBeNull()
    expect(shown.el.textContent).toContain('Bring two red chairs')
    const dismiss = [...shown.el.querySelectorAll<HTMLButtonElement>('.suggest-list button')].find((b) => b.textContent === 'Dismiss')!
    act(() => dismiss.click())
    expect(shown.emitted).toContainEqual({ type: 'merged', ids: ['s2'] })
  })

  it('turns suggesting on and off with Cmd+Shift+Option+X', async () => {
    const { doc } = fakeDocument(bytesOf([para('b1', 'Doors at nine')]), true)
    const shown = await show(doc, { me: ANN })
    act(() => window.document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyX', key: '˛', metaKey: true, shiftKey: true, altKey: true, bubbles: true })))
    expect(shown.el.querySelector('.suggest-banner')).not.toBeNull()
    expect(shown.emitted).toContainEqual({ type: 'suggesting', on: true })
    act(() => shown.el.querySelector<HTMLButtonElement>('.suggest-banner button')!.click())
    expect(shown.el.querySelector('.suggest-banner')).toBeNull()
    expect(shown.emitted).toContainEqual({ type: 'suggesting', on: false })
  })
})

describe('talking about a suggestion', () => {
  it('comments on and reacts to the words of a suggestion from the list of suggestions', async () => {
    const content: Inline[] = [
      { type: 'text', text: 'Bring two', styles: {} },
      { type: 'text', text: ' red', styles: { suggestAdd: suggestedValue({ by: BEN }) } },
      { type: 'text', text: ' chairs', styles: {} },
    ]
    const { doc } = fakeDocument(bytesOf([{ ...para('b1', ''), content }]), false)
    const shown = await show(doc, { me: ANN, mayComment: true })
    expect(shown.el.querySelector('.suggest-count')).not.toBeNull()
    act(() => shown.el.querySelector<HTMLButtonElement>('.suggest-count')!.click())
    expect(shown.el.querySelector('.suggest-list [aria-label="Comment"]')).not.toBeNull()
    act(() => shown.el.querySelector<HTMLButtonElement>('.suggest-list [aria-label="Comment"]')!.click())
    expect(shown.emitted.at(-1)).toMatchObject({ type: 'comment', block: 'b1', quote: 'red', at: 10 })
    act(() => shown.el.querySelector<HTMLButtonElement>('.suggest-list [aria-label="Add reaction"]')!.click())
    expect(shown.el.querySelector('.suggest-reactions')).not.toBeNull()
    act(() => [...shown.el.querySelectorAll<HTMLButtonElement>('.suggest-reactions button')].find((b) => b.textContent === '🎉')!.click())
    expect(shown.emitted.at(-1)).toMatchObject({ type: 'reactWords', emoji: '🎉', block: 'b1', quote: 'red' })
  })
})

describe('suggestions on hover', () => {
  it('offers Accept and Reject when the pointer is over a suggestion, and accepts it', async () => {
    const content: Inline[] = [
      { type: 'text', text: 'Bring two', styles: {} },
      { type: 'text', text: ' red', styles: { suggestAdd: suggestedValue({ by: BEN }) } },
      { type: 'text', text: ' chairs', styles: {} },
    ]
    const { doc } = fakeDocument(bytesOf([{ ...para('b1', ''), content }]), true)
    const shown = await show(doc, { me: ANN })
    expect(shown.el.querySelector('ins.suggest')).not.toBeNull()
    act(() => shown.el.querySelector('ins.suggest')!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })))
    expect(shown.el.querySelector('.suggest-pop [aria-label="Accept"]')).not.toBeNull()
    expect(shown.el.querySelector('.suggest-pop [aria-label="Reject"]')).not.toBeNull()
    act(() => shown.el.querySelector<HTMLButtonElement>('.suggest-pop [aria-label="Accept"]')!.click())
    expect(shown.el.querySelector('ins.suggest')).toBeNull()
    expect(shown.el.querySelector('.ProseMirror')!.textContent).toContain('Bring two red chairs')
  })
})

describe('page keys and presenting', () => {
  it('presents the page full screen and read only with Mod+Alt+P, leaves with Esc, and asks for quick find with Mod+K', async () => {
    const { doc } = fakeDocument(bytesOf([para('b1', 'Doors at nine')]), true)
    const shown = await show(doc, { me: ANN })
    const press = (init: KeyboardEventInit) => act(() => window.document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })))
    press({ code: 'KeyP', key: 'π', metaKey: true, altKey: true })
    expect(shown.el.querySelector('.page.presenting')).not.toBeNull()
    expect(shown.el.querySelector('.bn-editor')?.getAttribute('contenteditable')).toBe('false')
    expect(shown.el.querySelector('.present-leave')?.textContent).toBe('Leave presentation (Esc)')
    press({ key: 'Escape' })
    expect(shown.el.querySelector('.page.presenting')).toBeNull()
    expect(shown.el.querySelector('.bn-editor')?.getAttribute('contenteditable')).toBe('true')
    press({ key: 'k', code: 'KeyK', metaKey: true })
    expect(shown.emitted).toContainEqual({ type: 'find' })
  })
})

describe('tabs in the canvas', () => {
  const tabs = {
    id: 't0',
    type: 'tabs',
    props: {},
    children: [
      { id: 't1', type: 'tab', props: { title: 'Venue' }, children: [para('p1', 'Rent the hall')] },
      { id: 't2', type: 'tab', props: { title: 'Music' }, children: [para('p2', 'Book the band')] },
    ],
  }

  it('shows one tab at a time and moves between tabs with the arrow keys', async () => {
    const { doc } = fakeDocument(bytesOf([tabs]), true)
    const shown = await show(doc, { me: ANN })
    expect(shown.el.querySelectorAll('[role="tab"]')).toHaveLength(2)
    const panel = (id: string) => shown.el.querySelector<HTMLElement>(`.tab-panel[data-tab="${id}"]`)!
    expect([panel('t1').hidden, panel('t2').hidden]).toEqual([false, true])
    const [venue, music] = [...shown.el.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
    expect(venue!.getAttribute('aria-selected')).toBe('true')
    act(() => music!.click())
    expect(panel('t1').hidden).toBe(true)
    expect(panel('t2').hidden).toBe(false)
    act(() => music!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })))
    expect(panel('t1').hidden).toBe(false)
    expect(shown.el.querySelector('.tabs-add')).not.toBeNull()

    const view = viewOf(shown.el)
    let inside = 0
    view.state.doc.descendants((node, pos) => {
      if (node.isTextblock && node.textContent === 'Book the band') inside = pos + 1
      return !inside
    })
    act(() => view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, inside))))
    expect(panel('t2').hidden).toBe(false)
    expect(panel('t1').hidden).toBe(true)
  })

  it('shows tabs without editing controls to someone who may only read', async () => {
    const { doc } = fakeDocument(bytesOf([tabs]), false)
    const shown = await show(doc, {})
    expect(shown.el.querySelectorAll('[role="tab"]')).toHaveLength(2)
    expect(shown.el.querySelector('.tabs-add')).toBeNull()
    expect(shown.el.textContent).toContain('Rent the hall')
  })
})
