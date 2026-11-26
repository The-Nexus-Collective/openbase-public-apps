import { useEffect, useRef, useState, type RefObject } from 'react'

type FrameKeys = { find: () => void; present: () => void; linking: () => boolean }

export function frameKey(event: KeyboardEvent, linking: () => boolean): 'find' | 'present' | null {
  if (!(event.metaKey || event.ctrlKey) || event.isComposing) return null
  if (event.altKey) return event.code === 'KeyP' && !event.shiftKey ? 'present' : null
  if (event.shiftKey) return null
  const key = event.key.toLowerCase()
  if (key === 'p') return 'find'
  if (key === 'k') return linking() ? null : 'find'
  return null
}

export function useFrameKeys(frame: RefObject<HTMLElement | null>, keys: FrameKeys) {
  const live = useRef(keys)
  live.current = keys
  useEffect(() => {
    const doc = frame.current?.ownerDocument
    if (!doc) return
    const onKey = (event: KeyboardEvent) => {
      const which = frameKey(event, () => live.current.linking())
      if (!which) return
      event.preventDefault()
      event.stopPropagation()
      live.current[which]()
    }
    doc.addEventListener('keydown', onKey, true)
    return () => doc.removeEventListener('keydown', onKey, true)
  }, [frame])
}

export function usePresenting(frame: RefObject<HTMLElement | null>, asked: number) {
  const [on, setOn] = useState(false)
  const seen = useRef(asked)
  const start = () => {
    setOn(true)
    const root = frame.current
    if (root && !root.ownerDocument.fullscreenElement) root.requestFullscreen?.().catch(() => {})
  }
  const stop = () => {
    setOn(false)
    const doc = frame.current?.ownerDocument
    if (doc?.fullscreenElement) void doc.exitFullscreen?.().catch(() => {})
  }
  useEffect(() => {
    if (asked === seen.current) return
    seen.current = asked
    start()
  }, [asked])
  useEffect(() => {
    const doc = frame.current?.ownerDocument
    if (!doc || !on) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      stop()
    }
    const onScreen = () => {
      if (!doc.fullscreenElement) setOn(false)
    }
    doc.addEventListener('keydown', onKey, true)
    doc.addEventListener('fullscreenchange', onScreen)
    return () => {
      doc.removeEventListener('keydown', onKey, true)
      doc.removeEventListener('fullscreenchange', onScreen)
    }
  }, [frame, on])
  return { on, toggle: () => (on ? stop() : start()), stop }
}

export function LeavePresenting({ label, onLeave }: { label: string; onLeave: () => void }) {
  return (
    <button type="button" className="present-leave" onClick={onLeave}>
      {label}
    </button>
  )
}
