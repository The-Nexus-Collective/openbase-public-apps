// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { parseEnvelope, serializeEnvelope } from '../shared/blocks/envelope'
import { fromMarkdown } from '../shared/blocks/markdown'

const tick = (ms = 50) => new Promise((r) => setTimeout(r, ms))
const text = (markdown: string) => new TextEncoder().encode(serializeEnvelope({ v: 1, ...fromMarkdown(markdown) }))
const ref = (id: string) => ({ id, name: `${id}.json`, size: 1, contentType: 'application/json' })

beforeAll(() => {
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
})

type Transport = { connect(): void; disconnect(): void; send(d: Uint8Array): boolean; onEvent(l: (e: any) => void): () => void }

function line() {
  const listeners = new Set<(e: any) => void>()
  const sent: Uint8Array[] = []
  let open = false
  const transport: Transport = {
    connect: () => {
      queueMicrotask(() => {
        open = true
        for (const l of [...listeners]) l({ type: 'open' })
      })
    },
    disconnect: () => {},
    send: (d) => {
      if (!open) return false
      sent.push(d.slice())
      return true
    },
    onEvent: (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
  }
  return { transport, sent, deliver: (data: Uint8Array) => [...listeners].forEach((l) => l({ type: 'message', data })) }
}

function fakeDocument(bytes: Uint8Array, over: Record<string, unknown> = {}) {
  const calls = { saves: [] as string[], replaces: [] as string[], changed: 0 }
  const doc = {
    key: 'k1',
    name: 'Page.json',
    contentType: 'application/json',
    bytes,
    writable: true,
    author: 'Ada',
    changed: () => {
      calls.changed += 1
    },
    save: async (b: Uint8Array) => {
      calls.saves.push(new TextDecoder().decode(b))
      return true
    },
    replace: async (b: Uint8Array) => {
      calls.replaces.push(new TextDecoder().decode(b))
      return true
    },
    provide: () => {},
    ownSave: () => {},
    assist: () => () => {},
    ...over,
  }
  return { doc, calls }
}

const roots: Root[] = []
async function show(document: unknown, more: Record<string, unknown> = {}) {
  const { Editor } = await import('../src/canvas/editor')
  const el = window.document.createElement('div')
  window.document.body.append(el)
  const root = createRoot(el)
  roots.push(root)
  const emitted: any[] = []
  const base = {
    props: { pages: [], restore: null },
    emit: (m: unknown) => emitted.push(m),
    context: { theme: 'light', locale: 'en', tokens: {} },
    files: [],
    readFile: async () => new Blob(['{}']),
    saveFile: async () => ref('up'),
    document,
  }
  const render = (over: Record<string, unknown> = {}) => root.render(createElement(Editor as never, { ...base, ...more, ...over } as never))
  render()
  await tick(300)
  return { el, emitted, render, root }
}

describe('the editor in its canvas', () => {
  afterEach(() => {
    for (const r of roots.splice(0)) r.unmount()
    window.document.body.innerHTML = ''
  })

  it('shows the page it was given', async () => {
    const { doc } = fakeDocument(text('# Depot\n\nOpens at five.'))
    const { el } = await show(doc)
    expect(el.textContent).toContain('Opens at five.')
  })

  it('restores a version once, answers every request, and replaces nothing it may not', async () => {
    const files = { files: [ref('v0')], readFile: async () => new Blob([text('# Depot\n\nAn earlier version.')]) }
    const ask = (at: number) => ({ props: { pages: [], restore: { file: 'v0', at } }, ...files })

    const fine = fakeDocument(text('# Depot\n\nNow.'))
    const shown = await show(fine.doc, ask(1_000))
    await tick(200)
    expect(fine.calls.replaces).toHaveLength(1)
    expect(fine.calls.replaces[0]).toContain('An earlier version.')
    expect(shown.emitted).toEqual([{ type: 'restored', at: 1_000, ok: true }])
    shown.render(ask(1_000))
    await tick(100)
    expect(fine.calls.replaces).toHaveLength(1)

    const viewer = fakeDocument(text('# Depot'), { writable: false })
    const read = await show(viewer.doc, ask(2_000))
    await tick(200)
    expect(viewer.calls.replaces).toEqual([])
    expect(read.emitted).toEqual([{ type: 'restored', at: 2_000, ok: false }])

    const broken = fakeDocument(new TextEncoder().encode('{"v":1,"blocks":"nope"}'))
    const mended = await show(broken.doc, ask(3_000))
    await tick(200)
    expect(mended.el.textContent).toContain('could not be read')
    expect(broken.calls.replaces).toHaveLength(1)
    expect(mended.emitted).toEqual([{ type: 'restored', at: 3_000, ok: true }])

    const missing = fakeDocument(text('# Depot'))
    const none = await show(missing.doc, { props: { pages: [], restore: { file: 'gone', at: 4_000 } }, ...files })
    await tick(200)
    expect(missing.calls.replaces).toEqual([])
    expect(none.emitted).toEqual([{ type: 'restored', at: 4_000, ok: false }])
  })

  it('says a page it has no form for cannot be read, instead of showing nothing', async () => {
    const envelope = { v: 1, blocks: [{ id: 'b1', type: 'video', props: { url: 'file:x' }, children: [] }, { id: 'b2', type: 'paragraph', props: {}, content: [{ type: 'text', text: 'after', styles: {} }], children: [] }], provenance: {} }
    expect(parseEnvelope(JSON.stringify(envelope))).not.toBeNull()
    const { doc, calls } = fakeDocument(new TextEncoder().encode(JSON.stringify(envelope)))
    const { el } = await show(doc)
    expect(el.textContent).toContain('could not be read')
    await tick(6_000)
    expect(calls.saves).toEqual([])
  })
})
