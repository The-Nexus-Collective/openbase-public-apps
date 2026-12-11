import { applyAwarenessUpdate, Awareness, encodeAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness'
import * as Y from 'yjs'

export type TransportEvent = { type: 'open' } | { type: 'message'; data: Uint8Array } | { type: 'close'; reason?: string } | { type: 'error'; error: unknown } | { type: 'drain' }
export type Transport = {
  connect(): void
  disconnect(): void
  send(data: Uint8Array): boolean
  onEvent(listener: (event: TransportEvent) => void): () => void
}

const HELLO = 0
const ASK = 1
const UPDATE = 2
const AWARENESS = 3
const WHO = 4
const ALONE_AFTER_MS = 45_000

function frame(kind: number, body?: Uint8Array, peer?: number): Uint8Array {
  const head = peer === undefined ? 1 : 5
  const out = new Uint8Array(head + (body?.length ?? 0))
  out[0] = kind
  if (peer !== undefined) new DataView(out.buffer).setUint32(1, peer)
  if (body) out.set(body, head)
  return out
}

const peerOf = (data: Uint8Array) => new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(1)

export class RoomProvider {
  readonly awareness: Awareness
  private readonly off: () => void
  private gone = false
  private downSince = Date.now()

  constructor(
    readonly doc: Y.Doc,
    private readonly transport: Transport,
    private readonly guard?: { accepts: (update: Uint8Array) => boolean; refused: () => void },
  ) {
    this.awareness = new Awareness(doc)
    doc.on('update', this.onUpdate)
    this.awareness.on('update', this.onAwareness)
    this.off = transport.onEvent(this.onEvent)
  }

  connect(): void {
    this.transport.connect()
  }

  get connected(): boolean {
    return this.downSince === 0
  }

  get leads(): boolean {
    if (this.downSince && Date.now() - this.downSince < ALONE_AFTER_MS) return false
    return Math.min(this.doc.clientID, ...this.awareness.getStates().keys()) === this.doc.clientID
  }

  destroy(): void {
    if (this.gone) return
    this.gone = true
    removeAwarenessStates(this.awareness, [this.doc.clientID], 'left')
    this.doc.off('update', this.onUpdate)
    this.awareness.off('update', this.onAwareness)
    this.off()
    this.transport.disconnect()
    this.awareness.destroy()
  }

  private announce(): void {
    const state = this.awareness.getLocalState()
    if (state !== null) this.awareness.setLocalState(state)
  }

  private readonly onUpdate = (update: Uint8Array, origin: unknown) => {
    if (origin !== this) this.transport.send(frame(UPDATE, update))
  }

  private readonly onAwareness = (change: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
    if (origin === this || ![...change.added, ...change.updated, ...change.removed].includes(this.doc.clientID)) return
    this.transport.send(frame(AWARENESS, encodeAwarenessUpdate(this.awareness, [this.doc.clientID])))
  }

  private readonly onEvent = (event: TransportEvent) => {
    if (event.type === 'open') {
      this.downSince = 0
      this.transport.send(frame(HELLO, Y.encodeStateVector(this.doc), this.doc.clientID))
      this.transport.send(frame(WHO))
      this.announce()
    } else if (event.type === 'close') {
      this.downSince ||= Date.now()
      const others = [...this.awareness.getStates().keys()].filter((id) => id !== this.doc.clientID)
      removeAwarenessStates(this.awareness, others, this)
    } else if (event.type === 'message') {
      try {
        this.read(event.data)
      } catch {
        return
      }
    }
  }

  private read(data: Uint8Array): void {
    const kind = data[0]
    if (kind === UPDATE) {
      const update = data.subarray(1)
      if (this.guard && !this.guard.accepts(update)) {
        this.destroy()
        this.guard.refused()
      } else Y.applyUpdate(this.doc, update, this)
    } else if (kind === AWARENESS) applyAwarenessUpdate(this.awareness, data.subarray(1), this)
    else if (kind === WHO) this.announce()
    else if (kind === HELLO) {
      const from = peerOf(data)
      this.transport.send(frame(UPDATE, Y.encodeStateAsUpdate(this.doc, data.subarray(5))))
      this.transport.send(frame(ASK, Y.encodeStateVector(this.doc), from))
    } else if (kind === ASK && peerOf(data) === this.doc.clientID) {
      this.transport.send(frame(UPDATE, Y.encodeStateAsUpdate(this.doc, data.subarray(5))))
    }
  }
}
