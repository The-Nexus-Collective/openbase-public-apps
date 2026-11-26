// @vitest-environment jsdom
import { BlockNoteEditor } from '@blocknote/core'
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { serializeEnvelope } from '../shared/blocks/envelope'
import { fromMarkdown } from '../shared/blocks/markdown'
import { schema } from '../src/canvas/schema'
import { dropTarget, moveBlock, rowsOf } from '../src/canvas/touch'

let coarse = true

beforeAll(() => {
  window.matchMedia = ((query: string) => ({ matches: coarse && query === '(pointer: coarse)', media: query, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false })) as never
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
})

const para = (id: string, text: string, children: unknown[] = []) => ({ id, type: 'paragraph' as const, content: text, children })

describe('moving a block by touch', () => {
  const rows = [
    { id: 'a', top: 0, bottom: 20 },
    { id: 'b', top: 20, bottom: 40 },
    { id: 'c', top: 40, bottom: 60 },
  ]

  it('drops before the first block whose middle is below the finger, else after the last', () => {
    expect(dropTarget(rows, 5, 'c')).toEqual({ id: 'a', placement: 'before', y: 0 })
    expect(dropTarget(rows, 35, 'a')).toEqual({ id: 'c', placement: 'before', y: 40 })
    expect(dropTarget(rows, 90, 'a')).toEqual({ id: 'c', placement: 'after', y: 60 })
  })

  it('never drops a block on itself or into its own children', () => {
    expect(dropTarget(rows, 25, 'b', new Set(['c']))).toEqual({ id: 'a', placement: 'after', y: 20 })
    expect(dropTarget([{ id: 'a', top: 0, bottom: 20 }], 5, 'a')).toBeNull()
  })

  it('moves the block with its children and keeps its id', () => {
    const editor = BlockNoteEditor.create({ schema })
    editor.replaceBlocks(editor.document, [para('a', 'one'), para('b', 'two', [para('b1', 'inner')]), para('c', 'three')] as never)
    expect(moveBlock(editor as never, 'b', { id: 'a', placement: 'before' })).toBe(true)
    expect(editor.document.map((b) => b.id)).toEqual(['b', 'a', 'c'])
    expect(editor.document[0]!.children.map((b) => b.id)).toEqual(['b1'])
    expect(moveBlock(editor as never, 'c', { id: 'c', placement: 'after' })).toBe(false)
    expect(moveBlock(editor as never, 'gone', { id: 'a', placement: 'after' })).toBe(false)
  })

  it('measures each block by its own line, not by its children', () => {
    const root = document.createElement('div')
    root.innerHTML = '<div class="bn-editor"><div data-node-type="blockContainer" data-id="a"><div class="bn-block-content" data-content-type="paragraph"></div><div data-node-type="blockContainer" data-id="a1"><div class="bn-block-content" data-content-type="paragraph"></div></div></div><div data-node-type="blockContainer" data-id="cols"><div class="bn-block-content" data-content-type="columnList"></div></div></div>'
    const boxes: Record<string, [number, number]> = { a: [0, 20], a1: [20, 40], cols: [40, 90] }
    for (const node of root.querySelectorAll<HTMLElement>('[data-id]')) {
      const [top, bottom] = boxes[node.dataset.id!]!
      node.querySelector<HTMLElement>(':scope > .bn-block-content')!.getBoundingClientRect = () => ({ top, bottom, height: bottom - top }) as DOMRect
    }
    expect(rowsOf(root)).toEqual([
      { id: 'a', top: 0, bottom: 20 },
      { id: 'a1', top: 20, bottom: 40 },
    ])
  })
})

const roots: Root[] = []
async function show() {
  const { Editor } = await import('../src/canvas/editor')
  const el = document.createElement('div')
  document.body.append(el)
  const root = createRoot(el)
  roots.push(root)
  const bytes = new TextEncoder().encode(serializeEnvelope({ v: 1, ...fromMarkdown('First line\n\nSecond line') }))
  const doc = { key: 'k1', name: 'Page.json', contentType: 'application/json', bytes, writable: true, author: 'Ada', changed() {}, save: async () => true, replace: async () => true, provide() {}, ownSave() {}, assist: () => () => {} }
  root.render(
    createElement(Editor as never, {
      props: { pages: [], restore: null },
      emit: () => {},
      context: { theme: 'light', locale: 'en', tokens: {} },
      files: [],
      readFile: async () => new Blob(['{}']),
      saveFile: async () => ({ id: 'x', name: 'x', size: 1, contentType: 'x' }),
      document: doc,
    } as never),
  )
  await vi.waitFor(() => expect(el.textContent).toContain('Second line'), { timeout: 30_000, interval: 5 })
  return el
}

const focus = async (el: HTMLElement) => {
  const view = el.querySelector<HTMLElement>('.ProseMirror')!
  await vi.waitFor(
    () => {
      view.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
      expect(el.querySelector('[role="toolbar"]')).not.toBeNull()
    },
    { timeout: 5_000, interval: 5 },
  )
}

describe('the editor on a touch screen', () => {
  afterEach(() => {
    for (const r of roots.splice(0)) r.unmount()
    document.body.innerHTML = ''
    coarse = true
  })

  it('shows the block toolbar while editing and turns the block into a heading from it', async () => {
    const el = await show()
    expect(el.querySelector('[role="toolbar"]')).toBeNull()
    await focus(el)
    const button = (label: string) => el.querySelector<HTMLButtonElement>(`[role="toolbar"] button[aria-label="${label}"]`)
    button('Turn into')!.click()
    await vi.waitFor(() => expect(button('Heading 1')).not.toBeNull(), { timeout: 5_000, interval: 5 })
    button('Heading 1')!.click()
    await vi.waitFor(() => expect(el.querySelector('[data-content-type="heading"]')?.textContent).toBe('First line'), { timeout: 5_000, interval: 5 })
    for (const b of el.querySelectorAll<HTMLButtonElement>('[role="toolbar"] button')) {
      expect(b.getAttribute('aria-label')).toBeTruthy()
    }
  })

  it('puts a formula inside the line from the block toolbar', async () => {
    const el = await show()
    await focus(el)
    el.querySelector<HTMLButtonElement>('[role="toolbar"] button[aria-label="Inline equation"]')!.click()
    await vi.waitFor(() => expect(el.querySelector('[data-inline-content-type="inlineEquation"]')).not.toBeNull(), { timeout: 5_000, interval: 5 })
  })

  it('keeps the floating toolbar of a pointer and no block toolbar on a computer', async () => {
    coarse = false
    const el = await show()
    const view = el.querySelector<HTMLElement>('.ProseMirror')!
    view.focus()
    view.dispatchEvent(new FocusEvent('focus'))
    expect(el.querySelector('[role="toolbar"]')).toBeNull()
    expect(el.querySelector('.page.touch')).toBeNull()
  })
})
