import { MOST_SHORTCUTS } from '../shared/shortcuts'

export const quickPage = (page: string) => `p:${page}`

export const quickFull = (keys: string[]) => keys.length >= MOST_SHORTCUTS

export function toggleQuick(keys: string[], key: string): string[] | null {
  if (keys.includes(key)) return keys.filter((k) => k !== key)
  return quickFull(keys) ? null : [...keys, key]
}

export function moveQuick(keys: string[], key: string, by: -1 | 1): string[] {
  const from = keys.indexOf(key)
  const to = from + by
  if (from < 0 || to < 0 || to >= keys.length) return keys
  const next = keys.filter((k) => k !== key)
  next.splice(to, 0, key)
  return next
}

export function placeQuick(keys: string[], key: string, before: string | null): string[] {
  const rest = keys.filter((k) => k !== key)
  const at = before ? rest.indexOf(before) : -1
  if (at < 0) return [...rest, key]
  rest.splice(at, 0, key)
  return rest
}
