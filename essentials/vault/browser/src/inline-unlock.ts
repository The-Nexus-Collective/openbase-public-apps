import { z } from 'zod'
import type { Frame } from './inline'
import type { Area } from './store'
import { inlineUnlockHash, inlineUnlockIdPattern } from './frames/location'

export const INLINE_UNLOCK_MS = 2 * 60_000
const KEY = 'inlineUnlock'

const routeSchema = z.object({
  id: z.string().regex(inlineUnlockIdPattern),
  menu: z.string().regex(inlineUnlockIdPattern),
  frame: z.object({ tabId: z.number(), frameId: z.number(), documentId: z.string(), url: z.string() }),
  windowId: z.number(),
  created: z.number(),
})

type Tab = { id?: number; windowId?: number } | null
type Deps = {
  storage: Area
  now: () => number
  id: () => string
  active: () => Promise<Tab>
  unlocked: () => Promise<boolean>
  prepare: (frame: Frame, menu: string) => Promise<boolean>
  returnToField: (frame: Frame, menu: string) => Promise<boolean>
  popup: (tab: number, popup: string) => Promise<void>
  open: (window: number) => Promise<void>
}

export class InlineUnlock {
  #queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly deps: Deps) {}

  #ordered<T>(run: () => Promise<T>): Promise<T> {
    const next = this.#queue.then(run)
    this.#queue = next.catch(() => undefined)
    return next
  }

  open(frame: Frame, menu: string): Promise<boolean> {
    return this.#ordered(async () => {
      const current = await this.deps.active()
      if (current?.id !== frame.tabId || current.windowId === undefined || await this.deps.unlocked()) return false
      if (!(await this.deps.prepare(frame, menu))) return false
      const origin = { id: this.deps.id(), menu, frame, windowId: current.windowId, created: this.deps.now() }
      await this.deps.storage.set({ [KEY]: origin })
      try {
        await this.deps.popup(frame.tabId, `popup.html${inlineUnlockHash(origin.id)}`)
        await this.deps.open(origin.windowId)
        return true
      } catch {
        await this.deps.storage.remove(KEY)
        return false
      } finally {
        // Only the programmatic opening gets the return route. Toolbar
        // openings thereafter use the regular extension popup.
        await this.deps.popup(frame.tabId, 'popup.html').catch(() => undefined)
      }
    })
  }

  resume(id: string): Promise<boolean> {
    return this.#ordered(async () => {
      const parsed = routeSchema.safeParse((await this.deps.storage.get(KEY))[KEY])
      if (!parsed.success || parsed.data.id !== id) return false
      const { frame, menu, windowId, created } = parsed.data
      // Consume before any tab/page request, even if the original field moved.
      await this.deps.storage.remove(KEY)
      if (this.deps.now() - created >= INLINE_UNLOCK_MS || !(await this.deps.unlocked())) return false
      const current = await this.deps.active()
      if (current?.id !== frame.tabId || current.windowId !== windowId) return false
      return this.deps.returnToField(frame, menu).catch(() => false)
    })
  }

  restoreToolbarRoute(): Promise<void> {
    return this.#ordered(async () => {
      const parsed = routeSchema.safeParse((await this.deps.storage.get(KEY))[KEY])
      if (parsed.success) await this.deps.popup(parsed.data.frame.tabId, 'popup.html').catch(() => undefined)
    })
  }

  clear(): Promise<void> {
    return this.#ordered(() => this.deps.storage.remove(KEY))
  }
}
