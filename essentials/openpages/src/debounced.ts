import { useEffect, useState } from 'react'

export const SEARCH_WAIT_MS = 250

export function useDebounced<T>(value: T, waitMs = SEARCH_WAIT_MS): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    if (Object.is(settled, value)) return
    const timer = setTimeout(() => setSettled(value), waitMs)
    return () => clearTimeout(timer)
  }, [value, waitMs, settled])
  return settled
}
