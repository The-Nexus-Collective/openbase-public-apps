import { ONE_PICK } from '../shared/references'

/**
 * The modules HR ticked on a reference's page that the reference read back does not hold yet (OPEN-293). Each tick
 * builds on the one before, even while that is still being saved, so ticking two closing formulas quickly keeps both
 * and a draft queued after them has both.
 */
export type Picks = {
  /** A section's picks as far as the page knows: what HR ticked last, else what the reference holds. */
  of: (key: string, held: string[]) => string[]
  /** Ticks or unticks one module and answers the section's picks to save; the opening holds one (ONE_PICK). */
  toggle: (key: string, held: string[], id: string, on: boolean) => string[]
  /** Forgets HR's ticks in a section: its picks were refused, or it takes the default again. */
  forget: (key: string) => void
  /** Forgets the ticks the reference now holds, once read back. */
  heldNow: (held: Record<string, string[]>) => void
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i])

export function picks(): Picks {
  const ticked = new Map<string, string[]>()
  const of = (key: string, held: string[]) => ticked.get(key) ?? held
  return {
    of,
    toggle(key, held, id, on) {
      const now = of(key, held)
      const next = on ? (ONE_PICK.includes(key) ? [id] : now.includes(id) ? now : [...now, id]) : now.filter((x) => x !== id)
      ticked.set(key, next)
      return next
    },
    forget: (key) => void ticked.delete(key),
    heldNow(held) {
      for (const [key, mine] of ticked) if (held[key] && same(held[key], mine)) ticked.delete(key)
    },
  }
}
