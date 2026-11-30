import { describe, expect, it } from 'vitest'
import { PER_DAY, sweep } from '../server/retention'
import type { Ctx } from '../server/util'
import { DAY_MS } from '../shared/trends'

// The platform's clock cannot be moved in tests, so the sweep runs against a small store in
// memory that answers the queries it makes the way the data API does (exact values, `null` for
// an empty field, `lt`, `in`, `or`, a ref list containing an id, `window` cursors).

type Row = Record<string, unknown> & { id: string; createdAt: string }
type Where = Record<string, unknown>

const empty = (v: unknown) => v === undefined || v === null

function matches(row: Row, where: Where = {}): boolean {
  return Object.entries(where).every(([field, cond]) => {
    if (field === 'or') return (cond as Where[]).some((alt) => matches(row, alt))
    const v = row[field]
    if (cond === null) return empty(v)
    if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
      const c = cond as { lt?: string; in?: unknown[] }
      if (c.lt !== undefined) return !empty(v) && String(v) < c.lt
      if (c.in) return c.in.some((x) => (x === null ? empty(v) : v === x))
      return false
    }
    return Array.isArray(v) ? v.includes(cond) : v === cond
  })
}

const byPosition = (a: Row, b: Row) => (a.createdAt === b.createdAt ? a.id.localeCompare(b.id) : a.createdAt.localeCompare(b.createdAt))
const position = (r: Row) => `${r.createdAt}|${r.id}`

function store(seed: Record<string, Row[]>) {
  const tables = new Map(Object.entries(seed).map(([k, rows]) => [k, new Map(rows.map((r) => [r.id, r]))]))
  let n = 0
  const table = (name: string) => tables.get(name) ?? tables.set(name, new Map()).get(name)!
  const sorted = (name: string, where?: Where) => [...table(name).values()].filter((r) => matches(r, where)).sort(byPosition)
  const collection = (name: string) => ({
    list: async (q: { where?: Where; limit?: number; offset?: number } = {}) => sorted(name, q.where).slice(q.offset ?? 0, (q.offset ?? 0) + (q.limit ?? 50)),
    window: async (q: { where?: Where; limit?: number; after?: string }) => {
      const all = sorted(name, q.where).filter((r) => !q.after || position(r) > q.after)
      const items = all.slice(0, q.limit ?? 50)
      const last = items[items.length - 1]
      return { items, before: null, after: last ? position(last) : null, hasBefore: false, hasAfter: all.length > items.length }
    },
    insert: async (data: Record<string, unknown>) => {
      const row = { ...data, id: `${name}-new-${++n}`, createdAt: new Date().toISOString() } as Row
      table(name).set(row.id, row)
      return row
    },
    update: async (id: string, patch: Record<string, unknown>) => {
      const row = { ...table(name).get(id)!, ...patch } as Row
      table(name).set(id, row)
      return row
    },
    delete: async (id: string) => void table(name).delete(id),
    purge: async () => undefined,
  })
  const ctx = { db: { collection } } as unknown as Ctx
  return { ctx, count: (name: string) => table(name).size, has: (name: string, id: string) => table(name).has(id) }
}

describe('retention', () => {
  it('[S29] goes on each day where the last sweep stopped, so posts still used by ideas never hold up older expired ones', async () => {
    const now = Date.UTC(2026, 10, 30)
    const measured = new Date(now - 120 * DAY_MS).toISOString()
    const created = (i: number) => new Date(now - 200 * DAY_MS + i * 1_000).toISOString()
    const post = (i: number, extra: Record<string, unknown> = {}): Row => ({ id: `p${String(i).padStart(4, '0')}`, createdAt: created(i), topic: 't', measuredAt: measured, firstSeenAt: measured, ...extra })
    // The oldest page is full of posts kept ideas still use; the expired posts behind it come after.
    const kept = Array.from({ length: PER_DAY }, (_, i) => post(i))
    const expired = Array.from({ length: 50 }, (_, i) => post(PER_DAY + i))
    const saved = post(PER_DAY + 50, { saved: true })
    // One post is used by ten dismissed ideas first and by one approved idea after them.
    const used = post(PER_DAY + 51)
    const ideas: Row[] = [
      ...kept.map((p, i) => ({ id: `i${i}`, createdAt: created(i), sources: [p.id], state: 'new' })),
      ...Array.from({ length: 10 }, (_, i) => ({ id: `d${i}`, createdAt: created(i), sources: [used.id], state: 'dismissed' })),
      { id: 'approved', createdAt: created(400), sources: [used.id], state: 'approved' },
    ]
    const { ctx, count, has } = store({ posts: [...kept, ...expired, saved, used], ideas, settings: [{ id: 's', createdAt: created(0), scope: 'workspace' }] })

    const first = await sweep(ctx, now)
    expect(first.posts).toBe(0)
    const second = await sweep(ctx, now)
    expect(second.posts).toBe(50)
    expect(count('posts')).toBe(PER_DAY + 2)
    expect(has('posts', saved.id)).toBe(true)
    expect(has('posts', used.id)).toBe(true)
    // At the end of the list the next day starts again from the oldest.
    const third = await sweep(ctx, now)
    expect(third.posts).toBe(0)
    expect(count('posts')).toBe(PER_DAY + 2)
  })
})
