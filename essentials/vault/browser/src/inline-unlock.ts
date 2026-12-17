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
  panel: z.number().optional(),
  prepared: z.boolean(),
  targets: z.array(z.string()).min(1).optional(),
})

type Tab = { id?: number; windowId?: number } | null
type Deps = {
  storage: Area
  now: () => number
  id: () => string
  active: (source?: number, panel?: number) => Promise<Tab>
  panel: (url: string) => Promise<number>
  focus: (panel: number, url: string) => Promise<boolean>
  present: (panel: number, url: string) => Promise<boolean>
  unlocked: (targets?: string[]) => Promise<boolean>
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

  open(frame: Frame, menu: string, targets?: string[]): Promise<boolean> {
    return this.#ordered(async () => {
      const prior = routeSchema.safeParse((await this.deps.storage.get(KEY))[KEY])
      if (prior.success && prior.data.panel !== undefined) {
        const { panel, id, created } = prior.data
        if (this.deps.now() - created < INLINE_UNLOCK_MS && await this.deps.focus(panel, `popup.html${inlineUnlockHash(id)}`)) {
          if (prior.data.menu !== menu) await this.deps.storage.set({ [KEY]: { ...prior.data, prepared: false } })
          return true
        }
      }
      const current = await this.deps.active()
      if (current?.id !== frame.tabId || current.windowId === undefined || await this.deps.unlocked(targets)) return false
      // A stale field can still request the extension UI, but cannot receive a return.
      const prepared = await this.deps.prepare(frame, menu)
      const origin = { id: this.deps.id(), menu, frame, windowId: current.windowId, created: this.deps.now(), prepared, ...(targets && { targets }) }
      const url = `popup.html${inlineUnlockHash(origin.id)}`
      const panel = await this.deps.panel(url).catch(() => undefined)
      if (panel !== undefined) {
        await this.deps.storage.set({ [KEY]: { ...origin, panel } })
        return true
      }
      await this.deps.storage.set({ [KEY]: origin })
      try {
        await this.deps.popup(frame.tabId, url)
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
      const { frame, menu, windowId, created, panel, prepared } = parsed.data
      // Consume before any tab/page request, even if the original field moved.
      await this.deps.storage.remove(KEY)
      if (!prepared || this.deps.now() - created >= INLINE_UNLOCK_MS || !(await this.deps.unlocked(parsed.data.targets))) return false
      if (panel !== undefined && !(await this.deps.present(panel, `popup.html${inlineUnlockHash(id)}`))) return false
      const current = await this.deps.active(windowId, panel)
      if (current?.id !== frame.tabId || current.windowId !== windowId) return false
      return this.deps.returnToField(frame, menu).catch(() => false)
    })
  }

  closed(windowId: number): Promise<void> {
    return this.#ordered(async () => {
      const current = routeSchema.safeParse((await this.deps.storage.get(KEY))[KEY])
      if (current.success && (current.data.panel === windowId || current.data.windowId === windowId)) await this.deps.storage.remove(KEY)
    })
  }

  restoreToolbarRoute(): Promise<void> {
    return this.#ordered(async () => {
      const parsed = routeSchema.safeParse((await this.deps.storage.get(KEY))[KEY])
      if (parsed.success && parsed.data.panel === undefined) await this.deps.popup(parsed.data.frame.tabId, 'popup.html').catch(() => undefined)
    })
  }

  clear(): Promise<void> {
    return this.#ordered(() => this.deps.storage.remove(KEY))
  }
}
