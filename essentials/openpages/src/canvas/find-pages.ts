import { useEffect, useRef, useState } from 'react'
import type { MenuPage } from './inline-menus'

export type FindPagesMessage = { type: 'findPages'; key: string; query?: string; ids?: string[] }
export type FoundPages = { key: string; pages: MenuPage[] }
export type PageFinder = { find: (ask: { query?: string; ids?: string[] }) => Promise<MenuPage[]>; seen: MenuPage[] }

const WAIT_MS = 4_000
const SEEN_MOST = 200

export function usePageFinder(found: FoundPages | null | undefined, emit: (message: FindPagesMessage) => void): PageFinder {
  const waiting = useRef(new Map<string, (pages: MenuPage[]) => void>())
  const [seen, setSeen] = useState<MenuPage[]>([])
  useEffect(() => {
    if (!found) return
    const done = waiting.current.get(found.key)
    waiting.current.delete(found.key)
    if (!done) return
    done(found.pages)
    if (found.pages.length) setSeen((now) => [...found.pages, ...now.filter((p) => !found.pages.some((f) => f.id === p.id))].slice(0, SEEN_MOST))
  }, [found?.key])
  const find = (ask: { query?: string; ids?: string[] }) =>
    new Promise<MenuPage[]>((resolve) => {
      const key = crypto.randomUUID()
      const timer = setTimeout(() => {
        waiting.current.delete(key)
        resolve([])
      }, WAIT_MS)
      waiting.current.set(key, (pages) => {
        clearTimeout(timer)
        resolve(pages)
      })
      emit({ type: 'findPages', key, ...ask })
    })
  return { find, seen }
}
