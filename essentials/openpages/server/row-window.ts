export type Scan<T> = {
  from: number
  window: number
  step: number
  scanMax: number
  inMemory: boolean
  order: ((a: T, b: T) => number) | null
  read: (offset: number, limit: number) => Promise<{ read: number; kept: T[] }>
  count: () => Promise<number>
}

export type Scanned<T> = { rows: T[]; all: T[]; matching: number; more: boolean; truncated: boolean }

const WAVE = 4

export async function scanRows<T>(scan: Scan<T>): Promise<Scanned<T>> {
  const { from, window, step, inMemory, order } = scan
  const start = inMemory ? 0 : from
  const most = inMemory ? scan.scanMax : window
  const offsets = Array.from({ length: Math.max(1, Math.ceil(most / step)) }, (_, i) => start + i * step)
  let kept: T[] = []
  let read = 0
  let truncated = false
  let stopped = false
  let counted: Promise<number> | null = null
  let next = 0
  scanning: while (next < offsets.length) {
    const wave = offsets.slice(next, next === 0 ? 1 : inMemory ? next + WAVE : offsets.length)
    if (next > 0 && !inMemory && !counted) {
      counted = scan.count()
      counted.catch(() => null)
    }
    next += wave.length
    for (const batch of await Promise.all(wave.map((offset) => scan.read(offset, step)))) {
      read += batch.read
      kept.push(...batch.kept)
      if (batch.read < step) break scanning
      if (!inMemory && kept.length >= window) {
        stopped = true
        break scanning
      }
      if (read >= most) {
        truncated = inMemory
        stopped = !inMemory
        break scanning
      }
    }
  }
  if (order) kept = [...kept].sort(order)
  const rows = inMemory ? kept.slice(from, from + window) : kept.slice(0, window)
  const matching = inMemory ? kept.length : stopped ? await (counted ?? scan.count()) : from + kept.length
  return { rows, all: inMemory ? kept : rows, matching, more: from + rows.length < matching, truncated }
}
