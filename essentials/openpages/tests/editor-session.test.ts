// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import * as Y from 'yjs'
import { parseEnvelope, serializeEnvelope } from '../shared/blocks/envelope'
import { fromMarkdown } from '../shared/blocks/markdown'

const clock = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
const text = (markdown: string) => new TextEncoder().encode(serializeEnvelope({ v: 1, ...fromMarkdown(markdown) }))
const ref = (id: string) => ({ id, name: `${id}.json`, size: 1, contentType: 'application/json' })

beforeAll(() => {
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
  await act(async () => render())
  expect(el.textContent).not.toBe('')
  return { el, emitted, render, root }
}

const restoredOnce = (shown: { emitted: any[] }) => expect(shown.emitted).toHaveLength(1)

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
    act(() => {
      for (const r of roots.splice(0)) r.unmount()
    })
    window.document.body.innerHTML = ''
    vi.useRealTimers()
  })

  it('shows the page it was given', async () => {
    const { doc } = fakeDocument(text('# Depot\n\nOpens at five.'))
    const { el } = await show(doc)
    expect(el.textContent).toContain('Opens at five.')
  })

  it('fits a wrapped title again when the page narrows without a keystroke', async () => {
    const listeners = new Map<Element, () => void>()
    vi.stubGlobal('ResizeObserver', class {
      constructor(private readonly callback: () => void) {}
      observe(el: Element) { listeners.set(el, this.callback) }
      unobserve(el: Element) { listeners.delete(el) }
      disconnect() {}
    })
    try {
      const { el } = await show(fakeDocument(text('Body')).doc, {
        props: { pages: [], head: { title: 'Żółć, gæld, przyjęty projekt i pytania', mayChange: true } },
      })
      const title = el.querySelector('textarea.page-title')!
      Object.defineProperties(title, { clientWidth: { value: 260 }, scrollHeight: { value: 192 } })
      listeners.get(title)!()
      expect(title.getAttribute('style')).toContain('height: 192px')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('shows columns side by side, each as wide as it was set', async () => {
    const para = (id: string, value: string) => ({ id, type: 'paragraph', props: {}, content: [{ type: 'text', text: value, styles: {} }], children: [] })
    const envelope = { v: 1, provenance: {}, blocks: [{ id: 'l1', type: 'columnList', props: {}, children: [{ id: 'c1', type: 'column', props: {}, children: [para('p1', 'Left')] }, { id: 'c2', type: 'column', props: { width: 2 }, children: [para('p2', 'Right')] }] }] }
    const { doc } = fakeDocument(new TextEncoder().encode(JSON.stringify(envelope)))
    const { el } = await show(doc)
    expect(el.querySelectorAll('.column-list .column')).toHaveLength(2)
    const columns = [...el.querySelectorAll<HTMLElement>('.column-list .column')]
    expect(columns.map((c) => [c.textContent, c.style.flexGrow])).toEqual([['Left', '1'], ['Right', '2']])
  })

  describe('restoring a version', () => {
    const files = { files: [ref('v0')], readFile: async () => new Blob([text('# Depot\n\nAn earlier version.')]) }
    const ask = (at: number) => ({ props: { pages: [], restore: { file: 'v0', at } }, ...files })

    it('replaces the page with the version once, however often it is asked', async () => {
      const fine = fakeDocument(text('# Depot\n\nNow.'))
      const shown = await show(fine.doc, ask(1_000))
      restoredOnce(shown)
      expect(fine.calls.replaces).toHaveLength(1)
      expect(fine.calls.replaces[0]).toContain('An earlier version.')
      expect(shown.emitted).toEqual([{ type: 'restored', at: 1_000, ok: true }])
      await act(async () => shown.render(ask(1_000)))
      expect(fine.calls.replaces).toHaveLength(1)
    })

    it('answers a viewer that it could not, and replaces nothing', async () => {
      const viewer = fakeDocument(text('# Depot'), { writable: false })
      const read = await show(viewer.doc, ask(2_000))
      restoredOnce(read)
      expect(viewer.calls.replaces).toEqual([])
      expect(read.emitted).toEqual([{ type: 'restored', at: 2_000, ok: false }])
    })

    it('mends a page that could not be read', async () => {
      const broken = fakeDocument(new TextEncoder().encode('{"v":1,"blocks":"nope"}'))
      const mended = await show(broken.doc, ask(3_000))
      restoredOnce(mended)
      expect(mended.el.textContent).toContain('could not be read')
      expect(broken.calls.replaces).toHaveLength(1)
      expect(mended.emitted).toEqual([{ type: 'restored', at: 3_000, ok: true }])
    })

    it('answers that a version that is gone could not be restored', async () => {
      const missing = fakeDocument(text('# Depot'))
      const none = await show(missing.doc, { props: { pages: [], restore: { file: 'gone', at: 4_000 } }, ...files })
      restoredOnce(none)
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
      expect(shown.el.textContent).toContain('Opens at six.')
      expect(shown.emitted).toContainEqual({ type: 'aiPlaced', at: 1, replaced: true })
    })

    it('puts nothing into a locked page', async () => {
      const { doc, id } = page()
      const shown = await show(doc, { props: { pages: [], restore: null, page: 'p', locked: true, aiInsert: { page: 'p', block: id, text: 'at six', at: 3, replace: null } } })
      expect(shown.emitted).toContainEqual({ type: 'aiDropped', at: 3 })
      expect(shown.el.textContent).not.toContain('at six')
    })

    it('puts the answer below when the selected words changed meanwhile', async () => {
      const { doc, id } = page()
      const shown = await show(doc, { props: { pages: [], restore: null, page: 'p', aiInsert: { page: 'p', block: id, text: 'At noon instead.', at: 2, replace: { from: 6, to: 13, text: 'at noon' } } } })
      expect(shown.el.textContent).toContain('At noon instead.')
      expect(shown.el.textContent).toContain('Opens at five.')
      expect(shown.emitted).toContainEqual({ type: 'aiPlaced', at: 2, replaced: false })
    })
  })

  it('shows a page with a block from a newer version read only, with a note to reload', async () => {
    const { doc } = unknownForm()
    const { el } = await show(doc)
    expect(el.textContent).toContain('newer version')
    expect(el.textContent).toContain('after')
    expect(el.querySelector('[contenteditable="true"]')).toBeNull()
  })

  it('never saves or hands out a page from a newer version, however long it stays open', async () => {
    clock()
    let exporter: (() => Promise<Uint8Array | null>) | null = null
    const { doc, calls } = unknownForm()
    Object.assign(doc, {
      provide: (fn: () => Promise<Uint8Array | null>) => {
        exporter = fn
      },
    })
    await show(doc)
    await act(() => vi.advanceTimersByTimeAsync(60_000))
    expect(calls.saves).toEqual([])
    expect(await exporter!()).toBeNull()
  })

  describe('editing together with a newer version', () => {
    const room = async (seed: Uint8Array, line: ReturnType<typeof lineFor>) => {
      clock()
      const attached: unknown[] = []
      const { doc, calls } = fakeDocument(text('# Depot'), { collaboration: { clientId: 7, user: { name: 'Ada' }, initialUpdate: seed, transport: line.transport, attach: (r: unknown) => attached.push(r) } })
      const shown = await show(doc)
      return { ...shown, calls, attached }
    }
    const lineFor = line
    const seeded = async () => {
      const { BlockNoteEditor } = await import('@blocknote/core')
      const { blocksToYDoc } = await import('@blocknote/core/yjs')
      const { schema } = await import('../src/canvas/schema')
      return { source: blocksToYDoc(BlockNoteEditor.create({ schema }), fromMarkdown('# Depot\n\nOpens at five.').blocks as never, 'blocks') }
    }
    const equation = (source: Y.Doc) => {
      const vector = Y.encodeStateVector(source)
      ;(source.getXmlFragment('blocks').get(0) as Y.XmlElement).insert(0, [new Y.XmlElement('futureBlock')])
      return Y.encodeStateAsUpdate(source, vector)
    }
    const frame = (update: Uint8Array) => {
      const out = new Uint8Array(update.length + 1)
      out[0] = 2
      out.set(update, 1)
      return out
    }

    it('opens a room that already holds a newer block read only, and never joins it', async () => {
      const { source } = await seeded()
      equation(source)
      const wire = lineFor()
      const shown = await room(Y.encodeStateAsUpdate(source), wire)
      expect(shown.el.textContent).toContain('newer version')
      expect(shown.el.textContent).toContain('Opens at five.')
      expect(shown.el.textContent).toContain('cannot be shown in this version')
      await act(() => vi.advanceTimersByTimeAsync(60_000))
      expect(wire.sent).toEqual([])
      expect(shown.calls.saves).toEqual([])
    })

    it('opens read only a room whose block holds a property this version does not know, set and then changed', async () => {
      const { source } = await seeded()
      const paragraph = ((source.getXmlFragment('blocks').get(0) as Y.XmlElement).get(1) as Y.XmlElement).get(0) as Y.XmlElement
      paragraph.setAttribute('width', '3')
      paragraph.setAttribute('width', '4')
      const wire = lineFor()
      const shown = await room(Y.encodeStateAsUpdate(source), wire)
      expect(shown.el.textContent).toContain('newer version')
      expect(shown.el.textContent).toContain('Opens at five.')
      await act(() => vi.advanceTimersByTimeAsync(60_000))
      expect(wire.sent).toEqual([])
    })

    it('turns read only when a property this version does not know changes again', async () => {
      const { source } = await seeded()
      const paragraph = ((source.getXmlFragment('blocks').get(0) as Y.XmlElement).get(1) as Y.XmlElement).get(0) as Y.XmlElement
      paragraph.setAttribute('textColor', 'red')
      const wire = lineFor()
      const shown = await room(Y.encodeStateAsUpdate(source), wire)
      expect(wire.sent.length).toBeGreaterThan(0)
      const known = Y.encodeStateVector(source)
      paragraph.setAttribute('textColor', 'blue')
      act(() => wire.deliver(frame(Y.encodeStateAsUpdate(source, known))))
      expect(shown.el.querySelector('[contenteditable="true"]')).not.toBeNull()
      const later = Y.encodeStateVector(source)
      paragraph.setAttribute('width', '3')
      const first = Y.encodeStateAsUpdate(source, later)
      const again = Y.encodeStateVector(source)
      paragraph.setAttribute('width', '4')
      act(() => wire.deliver(frame(Y.encodeStateAsUpdate(source, again))))
      expect(shown.el.querySelector('[contenteditable="true"]')).not.toBeNull()
      act(() => wire.deliver(frame(first)))
      expect(shown.el.querySelector('[contenteditable="true"]')).toBeNull()
    })

    it('shows the blocks a newer block holds, in its place', async () => {
      const { source } = await seeded()
      const group = source.getXmlFragment('blocks').get(0) as Y.XmlElement
      const holder = new Y.XmlElement('blockContainer')
      holder.setAttribute('id', 'h1')
      const inside = new Y.XmlElement('blockGroup')
      const block = new Y.XmlElement('blockContainer')
      block.setAttribute('id', 'h2')
      const paragraph = new Y.XmlElement('paragraph')
      const text = new Y.XmlText()
      text.insert(0, 'Held by a toggle from the future')
      paragraph.insert(0, [text])
      block.insert(0, [paragraph])
      inside.insert(0, [block])
      holder.insert(0, [new Y.XmlElement('futureToggle'), inside])
      group.insert(1, [holder])
      const shown = await room(Y.encodeStateAsUpdate(source), lineFor())
      expect(shown.el.textContent).toContain('Held by a toggle from the future')
      expect(shown.el.textContent).toContain('Opens at five.')
    })

    it('turns read only when a newer block arrives, without taking it in or sending or saving anything after', async () => {
      const { source } = await seeded()
      const wire = lineFor()
      const shown = await room(Y.encodeStateAsUpdate(source), wire)
      expect(wire.sent.length).toBeGreaterThan(0)
      expect(shown.el.querySelector('[contenteditable="true"]')).not.toBeNull()
      act(() => wire.deliver(frame(equation(source))))
      expect(shown.el.querySelector('[contenteditable="true"]')).toBeNull()
      expect(shown.el.textContent).toContain('newer version')
      expect(shown.el.querySelector('[contenteditable="true"]')).toBeNull()
      const sent = wire.sent.length
      await act(() => vi.advanceTimersByTimeAsync(60_000))
      expect(wire.sent.length).toBe(sent)
      expect(shown.calls.saves).toEqual([])
      expect(shown.attached.at(-1)).toBeNull()
    })
  })
})
