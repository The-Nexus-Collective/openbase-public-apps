export function batched<T>(flush: (items: T[]) => void): (item: T) => void {
  let items: T[] = []
  return (item) => {
    items.push(item)
    if (items.length > 1) return
    queueMicrotask(() => {
      const now = items
      items = []
      flush(now)
    })
  }
}
