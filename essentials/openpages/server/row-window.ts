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

export async function scanRows<T>(scan: Scan<T>): Promise<Scanned<T>> {
  const { from, window, step, inMemory, order } = scan
  let kept: T[] = []
  let read = 0
  let truncated = false
  let stopped = false
  for (let offset = inMemory ? 0 : from; ; offset += step) {
    const batch = await scan.read(offset, step)
    read += batch.read
    kept.push(...batch.kept)
    if (batch.read < step) break
    if (!inMemory && kept.length >= window) {
      stopped = true
      break
    }
    if (read >= (inMemory ? scan.scanMax : window)) {
      truncated = inMemory
      stopped = !inMemory
      break
    }
  }
  if (order) kept = [...kept].sort(order)
  const rows = inMemory ? kept.slice(from, from + window) : kept.slice(0, window)
  const matching = inMemory ? kept.length : stopped ? await scan.count() : from + kept.length
  return { rows, all: inMemory ? kept : rows, matching, more: from + rows.length < matching, truncated }
}
