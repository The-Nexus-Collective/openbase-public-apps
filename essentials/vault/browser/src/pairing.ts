import { z } from 'zod'

export const HOST = 'one.openbase.vault'
const TIMEOUT_MS = 120_000

export type Port = {
  postMessage(message: unknown): void
  disconnect(): void
  onMessage: { addListener(fn: (message: unknown) => void): void }
  onDisconnect: { addListener(fn: () => void): void }
}

export type Person = { personId: string; publicKey: string }
export type PairedIdentity = { personId: string; secret: string }

const reply = z.discriminatedUnion('type', [
  z.object({ type: z.literal('status'), unlocked: z.boolean(), idleSeconds: z.number(), browser: z.string() }),
  z.object({ type: z.literal('identities'), identities: z.array(z.object({ personId: z.string(), secret: z.string() })), idleSeconds: z.number() }),
  z.object({ type: z.literal('needs_unlock') }),
  z.object({ type: z.literal('denied') }),
  z.object({ type: z.literal('cancelled') }),
  z.object({ type: z.literal('expired') }),
  z.object({ type: z.literal('no_match') }),
  z.object({ type: z.literal('unrecognized_browser') }),
  z.object({ type: z.literal('not_running') }),
  z.object({ type: z.literal('unknown') }),
])
type Reply = z.infer<typeof reply>
const event = z.object({ type: z.enum(['locked', 'unlocked']) })

export type Paired =
  | { kind: 'unavailable' }
  | { kind: 'denied' }
  | { kind: 'cancelled' }
  | { kind: 'expired' }
  | { kind: 'no_match' }
  | { kind: 'unrecognized' }
  | { kind: 'needs_unlock' }
  | { kind: 'unlocked'; identities: PairedIdentity[] }

export class Pairing {
  #port: Port | null = null
  #waiting: { port: Port; finish: (reply: Reply) => void } | null = null

  constructor(
    private readonly connect: () => Port | null,
    private readonly onEvent: (event: 'locked' | 'unlocked') => void,
  ) {}

  #open(): Port | null {
    if (this.#port) return this.#port
    const port = this.connect()
    if (!port) return null
    port.onMessage.addListener((message) => {
      if (this.#port !== port) return
      const happened = event.safeParse(message)
      if (happened.success) return this.onEvent(happened.data.type)
      const parsed = reply.safeParse(message)
      if (this.#waiting?.port === port) this.#waiting.finish(parsed.success ? parsed.data : { type: 'unknown' })
      if (parsed.success && parsed.data.type === 'not_running') this.close()
    })
    port.onDisconnect.addListener(() => {
      if (this.#port !== port) return
      this.#port = null
      if (this.#waiting?.port === port) this.#waiting.finish({ type: 'not_running' })
    })
    this.#port = port
    return port
  }

  #ask(message: Record<string, unknown>, interactive: boolean): Promise<Reply> {
    if (this.#waiting) return Promise.resolve({ type: 'unknown' })
    const port = this.#open()
    if (!port) return Promise.resolve({ type: 'not_running' })
    return new Promise((resolve) => {
      const finish = (answer: Reply) => {
        if (this.#waiting?.port !== port) return
        this.#waiting = null
        clearTimeout(timer)
        resolve(answer)
      }
      const timer = setTimeout(() => {
        finish({ type: interactive ? 'expired' : 'not_running' })
        // A stale native reply must never be treated as the next approval.
        if (this.#port === port) this.close()
      }, TIMEOUT_MS)
      this.#waiting = { port, finish }
      try {
        port.postMessage(message)
      } catch {
        finish({ type: 'not_running' })
        if (this.#port === port) this.close()
      }
    })
  }

  async unlock(people: Person[], interactive = false): Promise<Paired> {
    if (!people.length) return { kind: 'no_match' }
    const answer = await this.#ask({ type: interactive ? 'unlock_interactive' : 'unlock', people }, interactive)
    switch (answer.type) {
      case 'identities':
        return { kind: 'unlocked', identities: answer.identities }
      case 'needs_unlock':
        return { kind: 'needs_unlock' }
      case 'denied':
      case 'cancelled':
      case 'expired':
      case 'no_match':
        return { kind: answer.type }
      case 'unrecognized_browser':
        return { kind: 'unrecognized' }
      default:
        return { kind: 'unavailable' }
    }
  }

  close(): void {
    const port = this.#port
    this.#port = null
    this.#waiting?.finish({ type: 'not_running' })
    port?.disconnect()
  }
}
