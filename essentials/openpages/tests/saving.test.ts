import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeAwarenessStates } from 'y-protocols/awareness'
import * as Y from 'yjs'
import { digestOf } from '../src/canvas/autosave'
import { RoomProvider, type Transport, type TransportEvent } from '../src/canvas/provider'
import { bindSaving } from '../src/canvas/saving'

class Relay {
  private readonly lines = new Set<{ open: boolean; emit: (e: TransportEvent) => void }>()
  sent = 0

  join(): Transport & { open(): void; close(): void } {
    const listeners = new Set<(e: TransportEvent) => void>()
    const line = {
      open: false,
      emit: (e: TransportEvent) => {
        for (const l of [...listeners]) l(e)
      },
    }
    this.lines.add(line)
    return {
      connect: () => {},
      disconnect: () => {},
      send: (data: Uint8Array) => {
        if (!line.open) return false
        this.sent += 1
        const copy = data.slice()
        for (const other of this.lines) if (other !== line && other.open) queueMicrotask(() => other.emit({ type: 'message', data: copy.slice() }))
        return true
      },
      onEvent: (l) => {
        listeners.add(l)
        return () => listeners.delete(l)
      },
      open: () => {
        line.open = true
        line.emit({ type: 'open' })
      },
      close: () => {
        line.open = false
        line.emit({ type: 'close' })
      },
    }
  }
}

function member(relay: Relay, stored: string[], seed?: Uint8Array, shape: { id?: number; ready?: () => boolean; slow?: number; changed?: () => void } = {}) {
  const doc = new Y.Doc()
  if (shape.id) doc.clientID = shape.id
  if (seed) Y.applyUpdate(doc, seed)
  const text = doc.getText('t')
  const line = relay.join()
  const provider = new RoomProvider(doc, line)
  const shown = () => (shape.ready?.() === false ? '' : text.toString())
  const saving = bindSaving({
    doc,
    provider,
    joined: Boolean(seed),
    snapshot: () => ({ digest: digestOf(shown()), bytes: new TextEncoder().encode(shown()) }),
    store: async (bytes) => {
      if (shape.slow) await new Promise((done) => setTimeout(done, shape.slow))
      stored.push(new TextDecoder().decode(bytes))
      return true
    },
    changed: () => shape.changed?.(),
  })
  line.open()
  return { doc, text, line, provider, saving }
}

const settle = (ms: number) => vi.advanceTimersByTimeAsync(ms)

describe('saving in a room', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  async function three() {
    const relay = new Relay()
    const stored: string[] = []
    const a = member(relay, stored)
    a.text.insert(0, 'start')
    await settle(6_000)
    const seed = Y.encodeStateAsUpdate(a.doc)
    const b = member(relay, stored, seed)
    const c = member(relay, stored, seed)
    await settle(12_000)
    return { relay, stored, a, b, c }
  }

  it('tells the shell once that the text changed, and again only after a save caught up', async () => {
    const relay = new Relay()
    const stored: string[] = []
    let told = 0
    const a = member(relay, stored, undefined, { changed: () => told++ })
    await settle(6_000)
    for (const word of ['one', ' two', ' three']) a.text.insert(a.text.length, word)
    expect(told).toBe(1)
    await settle(6_000)
    expect(stored.at(-1)).toBe('one two three')
    a.text.insert(a.text.length, ' four')
    a.text.insert(a.text.length, ' five')
    expect(told).toBe(2)
  })

  it('stores a change once, whoever made it', async () => {
    const { stored, a, b, c } = await three()
    expect(stored).toEqual(['start'])
    for (const [who, word] of [[a, ' one'], [b, ' two'], [c, ' three']] as const) {
      who.text.insert(who.text.length, word)
      await settle(6_000)
    }
    expect(stored).toEqual(['start', 'start one', 'start one two', 'start one two three'])
    await settle(120_000)
    expect(stored).toHaveLength(4)
  })

  it('stores nothing from a member whose line dropped for a moment, and the merged text once', async () => {
    const { stored, a, b, c } = await three()
    b.line.close()
    b.text.insert(b.text.length, ' B')
    a.text.insert(0, 'A ')
    await settle(30_000)
    for (const m of [a, c]) removeAwarenessStates(m.provider.awareness, [b.doc.clientID], 'timeout')
    await settle(6_000)
    expect(stored).toEqual(['start', 'A start'])
    b.line.open()
    await settle(12_000)
    expect(a.text.toString()).toBe('A start B')
    expect(c.text.toString()).toBe('A start B')
    expect(stored).toEqual(['start', 'A start', 'A start B'])
    await settle(120_000)
    expect(stored).toHaveLength(3)
  })

  it('lets a member whose line stays down store its own text after a while', async () => {
    const { stored, b } = await three()
    b.line.close()
    b.text.insert(b.text.length, ' alone')
    await settle(40_000)
    expect(stored).toEqual(['start'])
    await settle(20_000)
    expect(stored).toEqual(['start', 'start alone'])
  })

  it('stores nothing from a reader whose line stays down, while the one who types keeps storing', async () => {
    const relay = new Relay()
    const typed: string[] = []
    const read: string[] = []
    const a = member(relay, typed, undefined, { id: 1 })
    a.text.insert(0, 'start')
    await settle(6_000)
    const b = member(relay, read, Y.encodeStateAsUpdate(a.doc), { id: 2 })
    await settle(12_000)
    a.text.insert(a.text.length, ' more')
    await settle(100)
    expect(b.text.toString()).toBe('start more')
    b.line.close()
    await settle(120_000)
    a.text.insert(a.text.length, ' and more')
    await settle(120_000)
    expect(read).toEqual([])
    expect(typed).toEqual(['start', 'start more', 'start more and more'])
  })

  it('goes quiet again after members told each other different things about what is stored', async () => {
    const { relay, stored, a, b, c } = await three()
    a.provider.awareness.setLocalStateField('saved', digestOf('one old text'))
    b.provider.awareness.setLocalStateField('saved', digestOf('another old text'))
    c.provider.awareness.setLocalStateField('saved', digestOf('a third old text'))
    await settle(2_000)
    const before = relay.sent
    await settle(4_000)
    expect(relay.sent - before).toBeLessThan(10)
    await settle(60_000)
    expect(stored).toEqual(['start'])
  })

  it('stores the text everyone sees, also after a change that was taken back while the leader stored', async () => {
    const relay = new Relay()
    const stored: string[] = []
    const a = member(relay, stored, undefined, { id: 1, slow: 3_000 })
    a.text.insert(0, 'start')
    await settle(10_000)
    const b = member(relay, stored, Y.encodeStateAsUpdate(a.doc), { id: 2 })
    await settle(12_000)
    expect(a.provider.leads).toBe(true)
    b.text.insert(5, ' draft')
    await settle(6_000)
    b.text.delete(5, 6)
    await settle(120_000)
    expect(a.text.toString()).toBe('start')
    expect(stored.at(-1)).toBe('start')
    expect(stored).toContain('start draft')
  })

  it('stores what is stored already at most once more when someone joins who leads and shows the text only after a moment', async () => {
    const relay = new Relay()
    const stored: string[] = []
    const a = member(relay, stored)
    a.text.insert(0, 'start')
    await settle(6_000)
    let ready = false
    const b = member(relay, stored, Y.encodeStateAsUpdate(a.doc), { id: 1, ready: () => ready })
    await settle(1_000)
    ready = true
    expect(b.provider.leads).toBe(true)
    await settle(120_000)
    expect(stored.length).toBeLessThanOrEqual(2)
    expect(new Set(stored)).toEqual(new Set(['start']))
    const before = stored.length
    b.text.insert(5, ' again')
    await settle(6_000)
    expect(stored.slice(before)).toEqual(['start again'])
  })

  it('takes over storing when the one who led leaves', async () => {
    const { stored, a, b, c } = await three()
    const members = [a, b, c]
    const lead = members.find((m) => m.provider.leads)!
    const rest = members.filter((m) => m !== lead)
    rest[0]!.text.insert(0, 'late ')
    await settle(1_000)
    lead.saving.stop()
    lead.provider.destroy()
    await settle(12_000)
    expect(stored).toEqual(['start', 'late start'])
    expect(rest.filter((m) => m.provider.leads)).toHaveLength(1)
  })
})
