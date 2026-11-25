export type HitGroup = 'today' | 'week' | 'month' | 'older'
export type DateSpan = 'today' | 'week' | 'month' | 'year'

const DAY = 86_400_000

const startOfDay = (now: Date) => {
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  return start
}

export function groupHits<T extends { updatedAt: string }>(hits: T[], now: Date): { group: HitGroup; hits: T[] }[] {
  const today = startOfDay(now).getTime()
  const groupOf = (at: string): HitGroup => {
    const t = Date.parse(at)
    if (t >= today) return 'today'
    if (t >= now.getTime() - 7 * DAY) return 'week'
    if (t >= now.getTime() - 30 * DAY) return 'month'
    return 'older'
  }
  const order: HitGroup[] = ['today', 'week', 'month', 'older']
  return order.map((group) => ({ group, hits: hits.filter((h) => groupOf(h.updatedAt) === group) })).filter((g) => g.hits.length > 0)
}

export function sinceOf(span: DateSpan, now: Date): string {
  if (span === 'today') return startOfDay(now).toISOString()
  return new Date(now.getTime() - (span === 'week' ? 7 : span === 'month' ? 30 : 365) * DAY).toISOString()
}

type Placed = { id: string; title: string; parent: string | null; kind: string }

export function sharedPages<T extends Placed>(nodes: T[]): T[] {
  const known = new Set(nodes.map((n) => n.id))
  return nodes.filter((n) => n.kind !== 'space' && !(n.parent && known.has(n.parent)))
}

export function privatePages<T extends Placed>(nodes: T[], own: string | null): T[] {
  return own ? nodes.filter((n) => n.parent === own) : []
}

export function byTitle<T extends { title: string }>(list: T[], query: string): T[] {
  const words = query.trim().toLowerCase()
  return words ? list.filter((p) => p.title.toLowerCase().includes(words)) : list
}
