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
  z.object({ type: z.literal('unrecognized_browser') }),
  z.object({ type: z.literal('not_running') }),
  z.object({ type: z.literal('unknown') }),
])
type Reply = z.infer<typeof reply>
const event = z.object({ type: z.enum(['locked', 'unlocked']) })

export type Paired =
  | { kind: 'unavailable' }
  | { kind: 'denied' }
  | { kind: 'unrecognized' }
  | { kind: 'needs_unlock' }
  | { kind: 'unlocked'; identities: PairedIdentity[] }

export class Pairing {
  #port: Port | null = null
  #waiting: Array<(reply: Reply) => void> = []

  constructor(
    private readonly connect: () => Port | null,
    private readonly onEvent: (event: 'locked' | 'unlocked') => void,
  ) {}

  #open(): Port | null {
    if (this.#port) return this.#port
    const port = this.connect()
    if (!port) return null
    port.onMessage.addListener((message) => {
      const happened = event.safeParse(message)
      if (happened.success) return this.onEvent(happened.data.type)
      const parsed = reply.safeParse(message)
      this.#waiting.shift()?.(parsed.success ? parsed.data : { type: 'unknown' })
    })
    port.onDisconnect.addListener(() => {
      if (this.#port === port) this.#port = null
      for (const waiting of this.#waiting.splice(0)) waiting({ type: 'not_running' })
    })
    this.#port = port
    return port
  }

  #ask(message: Record<string, unknown>): Promise<Reply> {
    const port = this.#open()
    if (!port) return Promise.resolve({ type: 'not_running' })
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        const at = this.#waiting.indexOf(done)
        if (at >= 0) this.#waiting.splice(at, 1)
        resolve({ type: 'not_running' })
      }, TIMEOUT_MS)
      const done = (answer: Reply) => {
        clearTimeout(timer)
        resolve(answer)
      }
      this.#waiting.push(done)
      try {
        port.postMessage(message)
      } catch {
        this.#waiting.pop()
        clearTimeout(timer)
        resolve({ type: 'not_running' })
      }
    })
  }

  async unlock(people: Person[]): Promise<Paired> {
    if (!people.length) return { kind: 'unavailable' }
    const answer = await this.#ask({ type: 'unlock', people })
    if (answer.type === 'not_running') this.close()
    switch (answer.type) {
      case 'identities':
        return { kind: 'unlocked', identities: answer.identities }
      case 'needs_unlock':
        return { kind: 'needs_unlock' }
      case 'denied':
        return { kind: 'denied' }
      case 'unrecognized_browser':
        return { kind: 'unrecognized' }
      default:
        return { kind: 'unavailable' }
    }
  }

  close(): void {
    this.#port?.disconnect()
    this.#port = null
  }
}
