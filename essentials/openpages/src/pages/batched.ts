import { useEffect, useRef, useState } from 'react'

const FRAME_MS = 16

export function useBatched<T>(value: T, key: string): T {
  const [shown, setShown] = useState({ value, key })
  const latest = useRef(value)
  latest.current = value
  const pending = value !== shown.value
  useEffect(() => {
    if (!pending) return
    const timer = setTimeout(() => setShown((now) => ({ value: latest.current, key: now.key })), FRAME_MS)
    return () => clearTimeout(timer)
  }, [pending, shown])
  if (key !== shown.key) {
    setShown({ value, key })
    return value
  }
  return shown.value
}
