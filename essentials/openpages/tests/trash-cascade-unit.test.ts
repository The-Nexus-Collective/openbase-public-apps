import { describe, expect, it } from 'vitest'
import { cascade, type Cascade, type Ctx } from '../server/engine'

type Row = { id: string; parent: string | null; status: string; kind: string; trashRoot: string | null; title: string; version: number; updatedAt: string }
type Cond = { in?: unknown[]; gte?: string }
type Timer = { at?: Date; data?: { cascade: Cascade }; cancel?: true }

function world(size: { sides: number; leaves: number }) {
  let tick = 0
  const stamp = () => new Date(Date.UTC(2026, 0, 1) + Math.floor(tick++ / 2)).toISOString()
  const rows = new Map<string, Row>()
  const add = (id: string, parent: string | null, archived = false) => rows.set(id, { id, parent, status: archived ? 'archived' : 'active', kind: 'page', trashRoot: archived ? id : null, title: id, version: 1, updatedAt: stamp() })
  add('root', null, true)
  for (let s = 0; s < size.sides; s++) {
    add(`s${s}`, 'root')
    for (let l = 0; l < size.leaves; l++) add(`s${s}l${l}`, `s${s}`)
  }
  const kill = { after: Infinity }
  const revisions: string[] = []
  const timers: Timer[] = []
  const matches = (r: Row, where: Record<string, unknown>) =>
    Object.entries(where).every(([k, v]) => {
      const have = r[k as keyof Row] ?? null
      if (v && typeof v === 'object') {
        const c = v as Cond
        return (c.in === undefined || c.in.includes(have)) && (c.gte === undefined || String(have) >= c.gte)
      }
      return have === v
    })
  const pages = {
    select: () => pages,
    get: async (id: string) => rows.get(id) ?? null,
    list: async (q: { where: Record<string, unknown>; orderBy?: unknown; limit: number; offset?: number }) => {
      const found = [...rows.values()].filter((r) => matches(r, q.where))
      found.sort((a, b) => (q.orderBy ? a.updatedAt.localeCompare(b.updatedAt) : 0) || a.id.localeCompare(b.id))
      return found.slice(q.offset ?? 0, (q.offset ?? 0) + q.limit).map((r) => ({ ...r }))
    },
    update: async (id: string, fields: Partial<Row>, opts: { expectedVersion: number }) => {
      if (kill.after-- <= 0) throw new Error('run stopped')
      const r = rows.get(id)!
      if (r.version !== opts.expectedVersion) throw new Error('conflict')
      Object.assign(r, fields, { version: r.version + 1, updatedAt: stamp() })
      return { ...r }
    },
  }
  const others = {
    list: async () => [],
    insert: async (r: { page: string }) => revisions.push(r.page),
    delete: async () => undefined,
  }
  const ctx = {
    env: 'test-unit',
    user: { id: 'person' },
    db: { collection: (name: string) => (name === 'pages' ? pages : others) },
    timers: {
      set: async (t: { at: Date; data: { cascade: Cascade } }) => timers.push(t),
      cancel: async () => timers.push({ cancel: true }),
    },
  } as unknown as Ctx
  return { ctx, rows, revisions, timers, kill }
}

const work: Cascade = { op: 'trash', root: 'root', page: 'root', revision: { kind: 'retract', actorKind: 'user', actor: 'person', changeSummary: 'Deleted with "root"' } }

describe('deleting below a page in steps', () => {
  it('goes on from the timer a stopped step left, archiving every page once', async () => {
    const { ctx, rows, revisions, timers, kill } = world({ sides: 3, leaves: 3 })
    expect(await cascade(ctx, work)).toBe(false)
    kill.after = 2
    await expect(cascade(ctx, timers.at(-1)!.data!.cascade)).rejects.toThrow('run stopped')
    const watch = timers.at(-1)!
    expect(watch.at!.getTime()).toBeGreaterThan(Date.now() + 120_000)
    kill.after = Infinity
    let next = watch.data!.cascade
    for (let step = 0; step < 10 && !(await cascade(ctx, next)); step++) next = timers.at(-1)!.data!.cascade
    expect(timers.at(-1)).toEqual({ cancel: true })
    expect([...rows.values()].every((r) => r.status === 'archived' && r.trashRoot === 'root')).toBe(true)
    expect(revisions.sort()).toEqual([...rows.keys()].filter((id) => id !== 'root').sort())
  })
})
