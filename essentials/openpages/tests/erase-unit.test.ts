import { afterEach, describe, expect, it, vi } from 'vitest'
import { OpenBaseError } from '@openbase/app-sdk/server'
import { erase } from '../server/trash'
import type { Ctx } from '../server/engine'

type Row = { id: string; collection: string; deleted: boolean; [field: string]: unknown }
type Where = Record<string, unknown>

const INHERIT: Record<string, string> = { pages: 'parent', revisions: 'page' }

function store(rows: Row[], failPurge = 0, purgeMs = 0) {
  const timers = new Map<string, number>()
  const purged: number[] = []
  let purges = 0
  const matches = (r: Row, where: Where = {}) =>
    Object.entries(where).every(([k, v]) => (v && typeof v === 'object' ? ('in' in v ? (v.in as unknown[]).includes(r[k]) : r[k] != null) : r[k] === v))
  const live = (id: string) => rows.find((r) => r.id === id)
  const gone = () => new OpenBaseError(404, 'not_found', 'gone')
  const drop = (id: string) => {
    rows.splice(rows.indexOf(live(id)!), 1)
    for (const child of rows.filter((r) => INHERIT[r.collection] && r[INHERIT[r.collection]!] === id)) drop(child.id)
  }
  const collection = (name: string) => {
    const col = {
      select: () => col,
      list: async (q: { where?: Where; deleted?: boolean; limit?: number; offset?: number }) => rows.filter((r) => r.collection === name && r.deleted === (q.deleted === true) && matches(r, q.where)).slice(q.offset ?? 0, (q.offset ?? 0) + (q.limit ?? 500)),
      delete: async (id: string) => {
        if (!live(id) || live(id)!.deleted) throw gone()
        live(id)!.deleted = true
      },
      purge: async (id: string) => {
        if (++purges === failPurge) throw new Error('step stopped')
        if (!live(id)?.deleted) throw gone()
        if (rows.some((r) => !r.deleted && (r.import === id || (r.collection === 'importItems' && r.page === id)))) throw new OpenBaseError(409, 'conflict', 'still referenced')
        const before = rows.length
        drop(id)
        purged.push(before - rows.length)
        if (purgeMs) vi.setSystemTime(Date.now() + purgeMs)
      },
      update: async (id: string, patch: Where) => Object.assign(live(id)!, patch),
    }
    return col
  }
  const ctx = {
    env: 'test-erase',
    db: { collection },
    timers: { set: async (t: { key: string; at: Date }) => timers.set(t.key, t.at.getTime()), cancel: async (t: { key: string }) => ({ cancelled: timers.delete(t.key) }) },
  } as unknown as Ctx
  return { ctx, rows, timers, purged }
}

const page = (id: string, parent: string | null, extra: Partial<Row> = {}): Row => ({ id, collection: 'pages', deleted: false, parent, ...extra })
const root = (id: string) => page(id, null, { deleted: true, trashRoot: id, trashedAt: '2026-12-01T00:00:00.000Z' })

function wideTree(): Row[] {
  const tops = ['a', 'b', 'c', 'd']
  return [root('r'), ...tops.map((t) => page(t, 'r', { trashRoot: 'r' })), ...tops.flatMap((t) => [1, 2, 3].map((n) => page(`${t}${n}`, t, { trashRoot: 'r' })))]
}

describe('erasing pages deleted for good', () => {
  afterEach(() => vi.useRealTimers())

  it('erases a large tree in steps, a part at a time, with what others kept about its pages', async () => {
    const { ctx, rows, timers } = store([...wideTree(), { id: 'fav', collection: 'favorites', deleted: false, page: 'a1' }, { id: 'rev', collection: 'revisions', deleted: false, page: 'b2' }])
    await erase(ctx)
    expect(rows.filter((r) => r.collection === 'pages').map((r) => r.id).sort()).toEqual(['a', 'b', 'c', 'd', 'r'])
    expect(timers.get('erase')).toBeLessThanOrEqual(Date.now())
    await erase(ctx)
    expect(rows).toEqual([])
    expect(timers.has('erase')).toBe(false)
  })

  it('takes up an erase whose step stopped, from the timer it set before the work', async () => {
    const { ctx, rows, timers } = store(wideTree(), 3)
    await expect(erase(ctx)).rejects.toThrow('step stopped')
    expect(timers.get('erase')).toBeGreaterThan(Date.now() + 60_000)
    expect(rows.length).toBeLessThan(17)
    await erase(ctx)
    await erase(ctx)
    expect(rows).toEqual([])
  })

  it('erases an imported space with its import and the items of the import, and lets go of pages another import made', async () => {
    const { ctx, rows } = store([
      root('space'),
      page('guide', 'space', { trashRoot: 'space' }),
      { id: 'imp', collection: 'imports', deleted: false, parent: 'space' },
      ...['k1', 'k2'].map((id) => ({ id, collection: 'importItems', deleted: false, import: 'imp', page: id === 'k1' ? 'space' : 'guide' })),
      { id: 'other', collection: 'importItems', deleted: false, import: 'elsewhere', page: 'guide' },
    ])
    await erase(ctx)
    expect(rows.filter((r) => !r.deleted)).toEqual([{ id: 'other', collection: 'importItems', deleted: false, import: 'elsewhere', page: null }])
    expect(rows.filter((r) => r.collection !== 'importItems')).toEqual([])
  })

  it('splits pages an earlier erase left deleted inside the tree into parts too', async () => {
    const { ctx, rows, purged } = store([root('r'), page('h', 'r', { deleted: true, trashRoot: 'r' }), ...[1, 2, 3, 4, 5, 6].map((n) => page(`h${n}`, 'h', { trashRoot: 'r' }))])
    await erase(ctx)
    await erase(ctx)
    expect(rows).toEqual([])
    expect(Math.max(...purged)).toBeLessThanOrEqual(3)
  })

  it('ends a step after the purge that runs past its time and goes on at once', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const { ctx, rows, timers, purged } = store(wideTree(), 0, 30_000)
    await erase(ctx)
    expect(purged.length).toBe(2)
    expect(rows.length).toBeGreaterThan(5)
    expect(timers.get('erase')).toBeLessThanOrEqual(Date.now())
  })
})
