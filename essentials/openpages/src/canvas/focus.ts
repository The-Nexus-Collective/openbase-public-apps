import { useEffect, type RefObject } from 'react'

const FOCUS_MS = 2_000

export function useBlockFocus(frame: RefObject<HTMLDivElement | null>, focus: { block: string; at: number } | null) {
  useEffect(() => {
    const root = frame.current
    if (!focus || !root) return
    let timer: ReturnType<typeof setTimeout> | null = null
    const find = () => [...root.querySelectorAll<HTMLElement>('[data-node-type="blockContainer"]')].find((n) => n.dataset.id === focus.block)
    const show = (): boolean => {
      const node = find()
      if (!node) return false
      node.scrollIntoView({ block: 'center', behavior: 'smooth' })
      node.classList.add('block-focus')
      timer = setTimeout(() => node.classList.remove('block-focus'), FOCUS_MS)
      return true
    }
    if (show()) return () => clearTimeout(timer ?? undefined)
    const watch = new MutationObserver(() => {
      if (show()) watch.disconnect()
    })
    watch.observe(root, { childList: true, subtree: true })
    return () => {
      watch.disconnect()
      if (timer) clearTimeout(timer)
    }
  }, [frame, focus?.block, focus?.at])
}
