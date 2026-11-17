export const MAX_BATCH = 90
export const MAX_BATCH_CHARS = 800_000

export function* batches<T extends { payload: string }>(rows: Iterable<T>): Generator<T[]> {
  let chunk: T[] = []
  let chars = 0
  for (const row of rows) {
    if (chunk.length === MAX_BATCH || (chunk.length && chars + row.payload.length > MAX_BATCH_CHARS)) {
      yield chunk
      chunk = []
      chars = 0
    }
    chunk.push(row)
    chars += row.payload.length
  }
  if (chunk.length) yield chunk
}
