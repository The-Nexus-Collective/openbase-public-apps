// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { parseEnvelope, serializeEnvelope } from '../shared/blocks/envelope'
import { fromMarkdown } from '../shared/blocks/markdown'

const flush = async () => {
  for (let i = 0; i < 20; i++) await new Promise((done) => setTimeout(done, 0))
}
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
  await vi.waitFor(() => expect(el.textContent).not.toBe(''), { timeout: 30_000, interval: 5 })
  return { el, emitted, render, root }
}

const restoredOnce = (shown: { emitted: any[] }) => vi.waitFor(() => expect(shown.emitted).toHaveLength(1), { timeout: 5_000, interval: 5 })

const unknownForm = () => {
  const envelope = { v: 1, blocks: [{ id: 'b1', type: 'kanban', props: { url: 'file:x' }, children: [] }, { id: 'b2', type: 'paragraph', props: {}, content: [{ type: 'text', text: 'after', styles: {} }], children: [] }], provenance: {} }
  expect(parseEnvelope(JSON.stringify(envelope))).not.toBeNull()
  return fakeDocument(new TextEncoder().encode(JSON.stringify(envelope)))
}

describe('the editor in its canvas', () => {
  beforeAll(async () => {
    await import('../src/canvas/editor')
  })

  afterEach(() => {
    for (const r of roots.splice(0)) r.unmount()
    window.document.body.innerHTML = ''
    vi.useRealTimers()
  })

  it('shows the page it was given', async () => {
    const { doc } = fakeDocument(text('# Depot\n\nOpens at five.'))
    const { el } = await show(doc)
    expect(el.textContent).toContain('Opens at five.')
  })

  describe('restoring a version', () => {
    const files = { files: [ref('v0')], readFile: async () => new Blob([text('# Depot\n\nAn earlier version.')]) }
    const ask = (at: number) => ({ props: { pages: [], restore: { file: 'v0', at } }, ...files })

    it('replaces the page with the version once, however often it is asked', async () => {
      const fine = fakeDocument(text('# Depot\n\nNow.'))
      const shown = await show(fine.doc, ask(1_000))
      await restoredOnce(shown)
      expect(fine.calls.replaces).toHaveLength(1)
      expect(fine.calls.replaces[0]).toContain('An earlier version.')
      expect(shown.emitted).toEqual([{ type: 'restored', at: 1_000, ok: true }])
      shown.render(ask(1_000))
      await flush()
      expect(fine.calls.replaces).toHaveLength(1)
    })

    it('answers a viewer that it could not, and replaces nothing', async () => {
      const viewer = fakeDocument(text('# Depot'), { writable: false })
      const read = await show(viewer.doc, ask(2_000))
      await restoredOnce(read)
      expect(viewer.calls.replaces).toEqual([])
      expect(read.emitted).toEqual([{ type: 'restored', at: 2_000, ok: false }])
    })

    it('mends a page that could not be read', async () => {
      const broken = fakeDocument(new TextEncoder().encode('{"v":1,"blocks":"nope"}'))
      const mended = await show(broken.doc, ask(3_000))
      await restoredOnce(mended)
      expect(mended.el.textContent).toContain('could not be read')
      expect(broken.calls.replaces).toHaveLength(1)
      expect(mended.emitted).toEqual([{ type: 'restored', at: 3_000, ok: true }])
    })

    it('answers that a version that is gone could not be restored', async () => {
      const missing = fakeDocument(text('# Depot'))
      const none = await show(missing.doc, { props: { pages: [], restore: { file: 'gone', at: 4_000 } }, ...files })
      await restoredOnce(none)
      expect(missing.calls.replaces).toEqual([])
      expect(none.emitted).toEqual([{ type: 'restored', at: 4_000, ok: false }])
    })
  })

  describe('writing with AI in place', () => {
    const page = () => {
      const bytes = text('Opens at five.')
      const id = parseEnvelope(new TextDecoder().decode(bytes))!.blocks[0]!.id
      return { ...fakeDocument(bytes), id }
    }

    it('replaces the selected words with the answer once accepted', async () => {
      const { doc, id } = page()
      const shown = await show(doc, { props: { pages: [], restore: null, page: 'p', aiInsert: { page: 'p', block: id, text: 'at six', at: 1, replace: { from: 6, to: 13, text: 'at five' } } } })
      await vi.waitFor(() => expect(shown.el.textContent).toContain('Opens at six.'), { timeout: 5_000, interval: 5 })
      expect(shown.emitted).toContainEqual({ type: 'aiPlaced', at: 1, replaced: true })
    })

    it('puts nothing into a locked page', async () => {
      const { doc, id } = page()
      const shown = await show(doc, { props: { pages: [], restore: null, page: 'p', locked: true, aiInsert: { page: 'p', block: id, text: 'at six', at: 3, replace: null } } })
      await vi.waitFor(() => expect(shown.emitted).toContainEqual({ type: 'aiDropped', at: 3 }), { timeout: 5_000, interval: 5 })
      expect(shown.el.textContent).not.toContain('at six')
    })

    it('puts the answer below when the selected words changed meanwhile', async () => {
      const { doc, id } = page()
      const shown = await show(doc, { props: { pages: [], restore: null, page: 'p', aiInsert: { page: 'p', block: id, text: 'At noon instead.', at: 2, replace: { from: 6, to: 13, text: 'at noon' } } } })
      await vi.waitFor(() => expect(shown.el.textContent).toContain('At noon instead.'), { timeout: 5_000, interval: 5 })
      expect(shown.el.textContent).toContain('Opens at five.')
      expect(shown.emitted).toContainEqual({ type: 'aiPlaced', at: 2, replaced: false })
    })
  })

  it('says a page it has no form for cannot be read, instead of showing nothing', async () => {
    const { doc } = unknownForm()
    const { el } = await show(doc)
    expect(el.textContent).toContain('could not be read')
  })

  it('never saves a page it could not read, however long it stays open', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    const { doc, calls } = unknownForm()
    await show(doc)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(calls.saves).toEqual([])
  })
})
