import { useRef } from 'react'

const plain = (v: unknown): v is Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const proto = Object.getPrototypeOf(v)
  return proto === Object.prototype || proto === null
}

export function keep<T>(before: unknown, after: T): T {
  if (Object.is(before, after)) return before as T
  if (Array.isArray(after)) {
    if (!Array.isArray(before)) return after
    const next = after.map((v, i) => keep(before[i], v))
    return (next.length === before.length && next.every((v, i) => v === before[i]) ? before : next) as T
  }
  if (!plain(after) || !plain(before)) return after
  const keys = Object.keys(after)
  const next: Record<string, unknown> = {}
  let same = keys.length === Object.keys(before).length
  for (const k of keys) {
    next[k] = keep(before[k], after[k])
    if (next[k] !== before[k] || !Object.prototype.hasOwnProperty.call(before, k)) same = false
  }
  return (same ? before : next) as T
}

export function useKept<T>(value: T): T {
  const last = useRef(value)
  last.current = keep(last.current, value)
  return last.current
}
