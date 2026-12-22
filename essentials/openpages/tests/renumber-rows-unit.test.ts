import { describe, expect, it } from 'vitest'
import { renumberRows, rowPosition, type Renumbering } from '../server/tree'
import type { Ctx } from '../server/engine'

type Row = { id: string; parent: string; kind: 'row'; status: 'active'; position: number }
type Where = { parent?: string; kind?: string; status?: string; position?: { lte?: number; lt?: number } }
type Query = { where: Where; orderBy?: { direction: 'asc' | 'desc' }; limit?: number }

function database(count: number, gap: number) {
  const rows: Row[] = Array.from({ length: count }, (_, i) => ({ id: `r${i}`, parent: 'db', kind: 'row', status: 'active', position: 5000 + i * gap }))
  const timers: { key: string; data: { renumbering: Renumbering } }[] = []
  const matches = (r: Row, w: Where) => (!w.parent || r.parent === w.parent) && (w.position?.lte === undefined || r.position <= w.position.lte) && (w.position?.lt === undefined || r.position < w.position.lt)
  const pages = {
    list: async (q: Query) =>
      rows
        .filter((r) => matches(r, q.where))
        .sort((a, b) => (q.orderBy?.direction === 'desc' ? b.position - a.position : a.position - b.position))
        .slice(0, q.limit ?? 500)
        .map((r) => ({ ...r })),
    count: async (w: Where) => rows.filter((r) => matches(r, w)).length,
    get: async (id: string) => rows.find((r) => r.id === id) ?? null,
    update: async (id: string, patch: Partial<Row>) => Object.assign(rows.find((r) => r.id === id)!, patch),
  }
  const cells = { list: async () => [] }
  const ctx = { env: 'test-renumber', db: { collection: (name: string) => (name === 'cells' ? cells : pages) }, timers: { set: async (t: { key: string; data: { renumbering: Renumbering } }) => timers.push(t) } } as unknown as Ctx
  const order = () => [...rows].sort((a, b) => a.position - b.position).map((r) => r.id)
  return { ctx, rows, timers, order }
}

async function stepsUntilDone(db: ReturnType<typeof database>, work: Renumbering, orders: string[][]): Promise<number> {
  let steps = 1
  while (!(await renumberRows(db.ctx, work))) {
    orders.push(db.order())
    work = db.timers.at(-1)!.data.renumbering
    steps += 1
  }
  return steps
}

describe('renumbering the rows of a large database', () => {
  it('spreads the rows apart over several steps and keeps their order after every step', async () => {
    const db = database(40, 0.5)
    const before = db.order()
    const orders: string[][] = []
    const steps = await stepsUntilDone(db, { database: 'db' }, orders)
    expect(steps).toBeGreaterThan(2)
    for (const seen of orders) expect(seen).toEqual(before)
    expect(db.order()).toEqual(before)
    const sorted = [...db.rows].sort((a, b) => a.position - b.position)
    expect(sorted.every((r, i) => i === 0 || r.position - sorted[i - 1]!.position >= 1024)).toBe(true)
  })

  it('puts a row between two close rows at once and leaves the renumbering to a later step', async () => {
    const db = database(3, 0.5)
    const position = await rowPosition(db.ctx, 'db', 'r2')
    expect(position).toBe(5000.75)
    expect(db.timers).toEqual([expect.objectContaining({ key: 'renumberRows:db', data: { renumbering: { database: 'db' } } })])
    expect(db.rows.map((r) => r.position)).toEqual([5000, 5000.5, 5001])
  })
})
