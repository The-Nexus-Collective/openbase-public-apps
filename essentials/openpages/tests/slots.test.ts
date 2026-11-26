import { describe, expect, it } from 'vitest'
import { OpenBaseError } from '@openbase/app-sdk/server'
import type { DatabaseSchema } from '../openbase.app'
import { addProperty, continueClearing, continueConversion, schemaOf } from '../server/database'
import type { Ctx } from '../server/engine'

type Rec = Record<string, unknown> & { id: string; version: number }
type Where = Record<string, unknown>
type Hook = { when: 'before' | 'after'; run: () => Promise<void> }

const conflict = () => new OpenBaseError(409, 'conflict', 'changed')

function fakeDatabase(schema: DatabaseSchema, cells: Rec[]) {
  const page: Record<string, unknown> & { version: number; schema: DatabaseSchema } = { id: 'db', slug: 'db', title: 'Db', status: 'active', kind: 'database', version: 1, schema }
  let hook: Hook | null = null
  const matches = (r: Rec, where: Where) => Object.entries(where).every(([k, v]) => (v && typeof v === 'object' ? r[k] !== null && r[k] !== undefined : r[k] === v))
  const rows = (list: Rec[]) => ({
    list: async ({ where, limit }: { where: Where; limit: number }) => {
      const run = hook
      hook = null
      if (run?.when === 'before') await run.run()
      const found = list.filter((r) => matches(r, where)).slice(0, limit).map((r) => ({ ...r }))
      if (run?.when === 'after') await run.run()
      return found
    },
    update: async (id: string, patch: Record<string, unknown>, opts?: { expectedVersion?: number }) => {
      const r = list.find((c) => c.id === id)!
      if (opts?.expectedVersion !== undefined && opts.expectedVersion !== r.version) throw conflict()
      Object.assign(r, patch, { version: r.version + 1 })
    },
  })
  const pages = {
    get: async () => structuredClone(page),
    can: async () => ({ read: true, write: true }),
    update: async (_id: string, patch: Record<string, unknown>, opts: { expectedVersion: number }) => {
      if (opts.expectedVersion !== page.version) throw conflict()
      Object.assign(page, structuredClone(patch), { version: page.version + 1 })
    },
  }
  const ctx = { env: 'test-slots', user: { app: true }, timers: { set: async () => undefined }, db: { collection: (name: string) => (name === 'pages' ? pages : rows(name === 'cells' ? cells : [])) } } as unknown as Ctx
  return { ctx, schema: () => schemaOf(page), onNextList: (when: Hook['when'], run: () => Promise<void>) => (hook = { when, run }) }
}

const rowsOf = (n: number, values: Record<string, unknown> = {}): Rec[] => Array.from({ length: n }, (_, i) => ({ id: `c${i}`, version: 1, page: `r${i}`, database: 'db', createdAt: `2026-11-24T00:00:0${i}Z`, ...values }))
const write = (cells: Rec[], slot: string, value: unknown) => cells.forEach((c) => Object.assign(c, { [slot]: value, version: c.version + 1 }))
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()

describe('property slots', () => {
  it('never empties a slot another property took while a new property was being added', async () => {
    const cells = rowsOf(3)
    const db = fakeDatabase({ properties: [] }, cells)
    let other = ''
    db.onNextList('before', async () => {
      const added = await addProperty(db.ctx, { database: 'db', name: 'Budget', type: 'number' })
      other = added.slot
      write(cells, added.slot, 7)
    })
    const first = await addProperty(db.ctx, { database: 'db', name: 'Cost', type: 'number' })
    expect(first.slot).not.toBe(other)
    expect(cells.map((c) => c[other])).toEqual([7, 7, 7])
    expect(db.schema().reserved ?? []).toEqual([])
    expect(db.schema().properties.map((p) => p.slot).sort()).toEqual(['number1', 'number2'])
  })

  it('keeps a slot someone is reserving, and lets go of a reservation left behind for minutes', async () => {
    const now = new Date().toISOString()
    const cells = rowsOf(2, { number1: 5, number2: 6 })
    const db = fakeDatabase({ properties: [], reserved: [{ id: 'r-old', slot: 'number1', touched: ago(20) }, { id: 'r-now', slot: 'number2', touched: now }] }, cells)
    const a = await addProperty(db.ctx, { database: 'db', name: 'A', type: 'number' })
    expect(a.slot).toBe('number3')
    expect(db.schema().reserved).toEqual([{ id: 'r-now', slot: 'number2', touched: now }])
    expect(db.schema().clearing).toEqual(['number1'])
    expect(cells.map((c) => c.number2)).toEqual([6, 6])
    const b = await addProperty(db.ctx, { database: 'db', name: 'B', type: 'number' })
    expect(b.slot).toBe('number1')
    expect(cells.map((c) => c.number1)).toEqual([null, null])
    expect(db.schema().clearing).toEqual([])
  })

  it('takes back a slot left reserved for minutes when it is the last one of its kind', async () => {
    const properties = Array.from({ length: 11 }, (_, i) => ({ id: `p${i + 1}`, name: `N${i + 1}`, type: 'number' as const, slot: `number${i + 1}` }))
    const cells = rowsOf(2, { number12: 4 })
    const db = fakeDatabase({ properties, reserved: [{ id: 'r-old', slot: 'number12', touched: ago(20) }] }, cells)
    const made = await addProperty(db.ctx, { database: 'db', name: 'Last', type: 'number' })
    expect(made.slot).toBe('number12')
    expect(cells.map((c) => c.number12)).toEqual([null, null])
    expect(db.schema().reserved ?? []).toEqual([])
    await expect(addProperty(db.ctx, { database: 'db', name: 'More', type: 'number' })).rejects.toMatchObject({ status: 409 })
  })

  it('lets go of reservations and type changes that never got going when it empties slots', async () => {
    const cells = rowsOf(2, { number1: 1, number2: 2 })
    const prop = { id: 'p1', name: 'Note', type: 'text' as const, slot: 'text1' }
    const db = fakeDatabase({ properties: [prop], reserved: [{ id: 'r-old', slot: 'number1', touched: ago(20) }], converting: [{ property: 'p1', type: 'number', slot: 'number2', options: [], after: null, seen: [], touched: ago(20), ready: false }] }, cells)
    expect(await continueClearing(db.ctx, { database: 'db' })).toBe(true)
    expect(db.schema().reserved ?? []).toEqual([])
    expect(db.schema().converting ?? []).toEqual([])
    expect(db.schema().clearing).toEqual([])
    expect(cells.map((c) => [c.number1, c.number2])).toEqual([[null, null], [null, null]])
  })

  it('never empties values written into a slot after another worker finished emptying it', async () => {
    const cells = rowsOf(3, { number1: 1 })
    const db = fakeDatabase({ properties: [], clearing: ['number1'] }, cells)
    let fresh = ''
    db.onNextList('after', async () => {
      await continueClearing(db.ctx, { database: 'db' })
      const added = await addProperty(db.ctx, { database: 'db', name: 'Score', type: 'number' })
      fresh = added.slot
      write(cells, added.slot, 9)
    })
    await continueClearing(db.ctx, { database: 'db' })
    expect(fresh).toBe('number1')
    expect(cells.map((c) => c.number1)).toEqual([9, 9, 9])
  })

  it('does not convert into a slot that is still being emptied', async () => {
    const cells = rowsOf(2, { text1: '12', number1: 3 })
    const prop = { id: 'p1', name: 'Note', type: 'text' as const, slot: 'text1' }
    const db = fakeDatabase({ properties: [prop], converting: [{ property: 'p1', type: 'number', slot: 'number1', options: [], after: null, seen: [], touched: new Date().toISOString(), ready: false }] }, cells)
    expect(await continueConversion(db.ctx, { database: 'db', property: 'p1' })).toBe(true)
    expect(cells.map((c) => c.number1)).toEqual([3, 3])
    expect(db.schema().converting).toHaveLength(1)
    expect(db.schema().properties[0]!.slot).toBe('text1')
  })
})
