import { describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { RoomProvider, type Transport, type TransportEvent } from '../src/canvas/provider'

class Relay {
  private readonly lines = new Map<object, { open: boolean; emit: (e: TransportEvent) => void }>()
  sent = 0

  join(): Transport & { open(): void; close(): void } {
    const listeners = new Set<(e: TransportEvent) => void>()
    const emit = (e: TransportEvent) => {
      for (const l of [...listeners]) l(e)
    }
    const line = { open: false, emit }
    const transport = {
      connect: () => {},
      disconnect: () => {},
      send: (data: Uint8Array) => {
        if (!line.open) return false
        this.sent += 1
        const copy = data.slice()
        for (const other of this.lines.values()) if (other !== line && other.open) other.emit({ type: 'message', data: copy })
        return true
      },
      onEvent: (l: (e: TransportEvent) => void) => {
        listeners.add(l)
        return () => listeners.delete(l)
      },
      open: () => {
        line.open = true
        emit({ type: 'open' })
      },
      close: () => {
        line.open = false
        emit({ type: 'close' })
      },
    }
    this.lines.set(transport, line)
    return transport
  }
}

function peer(relay: Relay, seed?: Uint8Array) {
  const doc = new Y.Doc()
  if (seed) Y.applyUpdate(doc, seed)
  const line = relay.join()
  const provider = new RoomProvider(doc, line)
  provider.awareness.setLocalState({ name: 'x' })
  const text = doc.getText('t')
  return { doc, line, provider, text }
}

const same = (...peers: { doc: Y.Doc }[]) => {
  const states = peers.map((p) => JSON.stringify(p.doc.getText('t').toDelta()))
  expect(new Set(states).size).toBe(1)
  return peers[0]!.doc.getText('t').toString()
}

describe('the room provider', () => {
  it('carries edits both ways once both are in the room', () => {
    const relay = new Relay()
    const a = peer(relay)
    a.text.insert(0, 'Hello')
    a.line.open()
    const b = peer(relay, Y.encodeStateAsUpdate(a.doc))
    b.line.open()
    a.text.insert(5, ' world')
    b.text.insert(0, '> ')
    expect(same(a, b)).toBe('> Hello world')
  })

  it('brings a late joiner up from an old seed, and takes what they typed before the room opened', () => {
    const relay = new Relay()
    const a = peer(relay)
    a.text.insert(0, 'one')
    const seed = Y.encodeStateAsUpdate(a.doc)
    a.line.open()
    a.text.insert(3, ' two')
    const b = peer(relay, seed)
    b.text.insert(0, 'zero ')
    b.line.open()
    expect(same(a, b)).toBe('zero one two')
  })

  it('heals after a dropped line, deletions included', () => {
    const relay = new Relay()
    const a = peer(relay)
    a.text.insert(0, 'alpha beta gamma')
    a.line.open()
    const b = peer(relay, Y.encodeStateAsUpdate(a.doc))
    const c = peer(relay, Y.encodeStateAsUpdate(a.doc))
    b.line.open()
    c.line.open()

    b.line.close()
    b.text.delete(6, 5)
    a.text.insert(0, 'A: ')
    c.text.insert(c.text.length, '!')
    expect(a.text.toString()).toBe('A: alpha beta gamma!')
    expect(b.text.toString()).toBe('alpha gamma')
    b.line.open()
    expect(same(a, b, c)).toBe('A: alpha gamma!')
  })

  it('heals when only deletions were missed, in either direction', () => {
    const relay = new Relay()
    const a = peer(relay)
    a.text.insert(0, 'keep drop')
    a.line.open()
    const b = peer(relay, Y.encodeStateAsUpdate(a.doc))
    b.line.open()
    b.line.close()
    a.text.delete(4, 5)
    b.line.open()
    expect(same(a, b)).toBe('keep')

    b.line.close()
    b.text.delete(0, 2)
    b.line.open()
    expect(same(a, b)).toBe('ep')
  })

  it('knows who is in the room, and exactly one of them leads', () => {
    const relay = new Relay()
    const peers = [peer(relay), peer(relay), peer(relay)]
    for (const p of peers) p.line.open()
    for (const p of peers) expect([...p.provider.awareness.getStates().keys()].sort()).toEqual(peers.map((x) => x.doc.clientID).sort())
    expect(peers.filter((p) => p.provider.leads)).toHaveLength(1)
    const lead = peers.find((p) => p.provider.leads)!
    expect(lead.doc.clientID).toBe(Math.min(...peers.map((p) => p.doc.clientID)))

    lead.provider.destroy()
    const rest = peers.filter((p) => p !== lead)
    for (const p of rest) expect(p.provider.awareness.getStates().has(lead.doc.clientID)).toBe(false)
    expect(rest.filter((p) => p.provider.leads)).toHaveLength(1)
  })

  it('leaves saving to others while its line is down, and leads alone only once it stays down', () => {
    vi.useFakeTimers()
    try {
      const relay = new Relay()
      const a = peer(relay)
      const b = peer(relay)
      expect(a.provider.leads).toBe(false)
      vi.advanceTimersByTime(46_000)
      expect(a.provider.leads).toBe(true)

      a.line.open()
      b.line.open()
      expect([a, b].filter((p) => p.provider.leads)).toHaveLength(1)
      b.line.close()
      expect(b.provider.leads).toBe(false)
      expect(b.provider.awareness.getStates().size).toBe(1)
      vi.advanceTimersByTime(44_000)
      expect(b.provider.leads).toBe(false)
      b.line.open()
      expect([a, b].filter((p) => p.provider.leads)).toHaveLength(1)

      b.line.close()
      vi.advanceTimersByTime(46_000)
      expect(b.provider.leads).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('ignores frames that are not its own and stops talking once destroyed', () => {
    const relay = new Relay()
    const a = peer(relay)
    const b = peer(relay)
    a.line.open()
    b.line.open()
    const noise = relay.join()
    noise.open()
    for (const junk of [new Uint8Array(), new Uint8Array([2, 200, 1, 2]), new Uint8Array([9, 9, 9]), new Uint8Array([0])]) noise.send(junk)
    a.text.insert(0, 'still fine')
    expect(same(a, b)).toBe('still fine')

    b.provider.destroy()
    b.provider.destroy()
    const before = relay.sent
    b.text.insert(0, 'unseen ')
    expect(relay.sent).toBe(before)
    expect(a.text.toString()).toBe('still fine')
  })

  it('stays cheap: a new peer costs each other peer two frames and itself one answer each', () => {
    const relay = new Relay()
    const peers = Array.from({ length: 6 }, () => peer(relay))
    for (const p of peers.slice(0, 5)) p.line.open()
    const before = relay.sent
    peers[5]!.line.open()
    expect(relay.sent - before).toBeLessThanOrEqual(3 + 5 * 3 + 5)
  })

  it('leaves the room without taking an update its guard refuses, and sends nothing after', () => {
    const relay = new Relay()
    const a = peer(relay)
    a.line.open()
    const doc = new Y.Doc()
    const line = relay.join()
    const refused = vi.fn()
    const provider = new RoomProvider(doc, line, { accepts: (update) => !Y.decodeUpdate(update).structs.some((s) => s instanceof Y.Item && s.content instanceof Y.ContentString && s.content.str.includes('new')), refused })
    line.open()
    a.text.insert(0, 'old')
    expect(doc.getText('t').toString()).toBe('old')
    a.text.insert(3, ' new')
    expect(refused).toHaveBeenCalledTimes(1)
    expect(doc.getText('t').toString()).toBe('old')
    const before = relay.sent
    doc.getText('t').insert(0, 'mine ')
    a.text.insert(0, '> ')
    expect(a.text.toString()).toBe('> old new')
    expect(relay.sent - before).toBe(1)
    expect(provider.awareness.getStates().has(doc.clientID)).toBe(false)
  })
})
