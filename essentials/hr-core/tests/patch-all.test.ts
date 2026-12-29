import { describe, expect, it } from 'vitest'
import { OpenBaseError } from '@openbase/app-sdk'
import { patchAll, type Check, type Ctx, type Patch, type Source, type Written } from '../server/model'

type Row = Record<string, unknown> & { id: string; version: number }
type Op = { op: 'update'; collection: string; id: string; patch: Record<string, unknown>; expectedVersion: number }

const APP = 'app-reading-people'

function makeWorkspace(
  count: number,
  hook?: (callIndex: number, input: { checks?: Check[]; operations: Op[] }, rows: Map<string, Row>, grant: Row) => void,
) {
  const rows = new Map<string, Row>()
  for (let i = 0; i < count; i++) rows.set(`e${i}`, { id: `e${i}`, version: 1, employee: `p${i}`, readerApps: [], viewers: [], teamHr: [] })
  const grant: Row = { id: 'grant', version: 1, apps: [APP] }
  const data = new Map<string, Map<string, Row>>([
    ['employments', rows],
    ['readerGrants', new Map([['grant', grant]])],
  ])
  const calls = { atomic: 0, list: 0, get: 0, update: 0, total: 0 }

  const db = {
    async atomic(input: { checks?: Check[]; operations: Op[] }) {
      calls.atomic++
      calls.total++
      hook?.(calls.atomic, input, rows, data.get('readerGrants')!.get('grant')!)
      for (const c of input.checks ?? []) {
        if (data.get(c.collection)?.get(c.id)?.version !== c.expectedVersion) throw new OpenBaseError(409, 'conflict', 'Record not found or changed')
      }
      for (const op of input.operations) {
        if (data.get(op.collection)?.get(op.id)?.version !== op.expectedVersion) throw new OpenBaseError(409, 'conflict', 'Record not found or changed')
      }
      const results = input.operations.map((op) => {
        const cur = data.get(op.collection)!.get(op.id)!
        const next = { ...cur, ...op.patch, version: cur.version + 1 }
        data.get(op.collection)!.set(op.id, next)
        return next
      })
      return { results }
    },
    collection: (name: string) => ({
      get: async (id: string) => {
        calls.get++
        calls.total++
        return data.get(name)?.get(id) ?? null
      },
      list: async (q: { where?: { id?: { in: string[] } }; limit?: number }) => {
        calls.list++
        calls.total++
        const all = [...(data.get(name)?.values() ?? [])]
        const ids = q.where?.id?.in
        return (ids ? all.filter((r) => ids.includes(r.id)) : all).slice(0, q.limit ?? 500)
      },
      update: async (id: string, patch: Record<string, unknown>) => {
        calls.update++
        calls.total++
        const cur = data.get(name)?.get(id)
        if (!cur) throw new OpenBaseError(404, 'not_found', 'Not found')
        const next = { ...cur, ...patch, version: cur.version + 1 }
        data.get(name)!.set(id, next)
        return next
      },
    }),
  }

  const patches = (patch: Record<string, unknown>): Patch[] => [...rows.values()].map((r) => ({ collection: 'employments', id: r.id, version: r.version, patch }))
  const source: Source = { check: { collection: 'readerGrants', id: 'grant', expectedVersion: 1 }, fields: ['readerApps'] }
  const bump = (id: string, extra: Record<string, unknown>) => {
    const r = rows.get(id)!
    rows.set(id, { ...r, ...extra, version: r.version + 1 })
  }
  return { ctx: { db } as unknown as Ctx, rows, data, calls, patches, source, bump }
}

describe('patchAll conflict recovery', () => {
  it('lost once: re-reads the batch once, drops records already matching, keeps other edits, and stays bounded', async () => {
    const ws = makeWorkspace(50, (n) => {
      if (n !== 1) return
      ws.bump('e10', { teamHr: ['hr-1'] })
      ws.bump('e11', { readerApps: [APP] })
    })
    const written: Written = new Map()
    await patchAll(ws.ctx, ws.patches({ readerApps: [APP] }), ws.source, written)
    expect([...ws.rows.values()].every((r) => JSON.stringify(r.readerApps) === JSON.stringify([APP]))).toBe(true)
    expect(ws.rows.get('e10')).toMatchObject({ readerApps: [APP], teamHr: ['hr-1'] })
    expect(ws.rows.get('e11')?.version).toBe(2)
    expect(written.size).toBe(49)
    expect(written.has('e11')).toBe(false)
    expect(ws.calls.total).toBeLessThanOrEqual(4)
  })

  it('lost twice: isolates the contested record instead of falling back to every record one by one', async () => {
    const ws = makeWorkspace(50, (n) => {
      if (n <= 2) ws.bump('e49', { teamHr: [`hr-${n}`] })
    })
    const written: Written = new Map()
    await patchAll(ws.ctx, ws.patches({ readerApps: [APP] }), ws.source, written)
    expect([...ws.rows.values()].every((r) => JSON.stringify(r.readerApps) === JSON.stringify([APP]))).toBe(true)
    expect(ws.rows.get('e49')).toMatchObject({ readerApps: [APP], teamHr: ['hr-2'] })
    expect(written.size).toBe(50)
    expect(ws.calls.total).toBeLessThanOrEqual(10)
  })

  it('one record contested for good (with source): writes the 49 uncontested records in one batch and fails bounded on the contested one', async () => {
    const ws = makeWorkspace(50, (_n, input) => {
      if (input.operations.some((op) => op.id === 'e49')) ws.bump('e49', { teamHr: ['busy'] })
    })
    const written: Written = new Map()
    await expect(patchAll(ws.ctx, ws.patches({ readerApps: [APP] }), ws.source, written)).rejects.toMatchObject({ status: 409, code: 'conflict' })
    expect(written.size).toBe(49)
    expect(ws.rows.get('e0')?.readerApps).toEqual([APP])
    expect(ws.rows.get('e49')).toMatchObject({ readerApps: [], teamHr: ['busy'] })
    expect(ws.calls.total).toBeLessThanOrEqual(20)
  })

  it('one record contested for good (without source): writes the 49 uncontested records in one batch and falls back only for the contested one', async () => {
    const ws = makeWorkspace(50, (_n, input) => {
      if (input.operations.some((op) => op.id === 'e49')) ws.bump('e49', { teamHr: ['busy'] })
    })
    const written: Written = new Map()
    await patchAll(ws.ctx, ws.patches({ viewers: ['u1'] }), undefined, written)
    expect([...ws.rows.values()].every((r) => JSON.stringify(r.viewers) === JSON.stringify(['u1']))).toBe(true)
    expect(ws.rows.get('e49')).toMatchObject({ viewers: ['u1'], teamHr: ['busy'] })
    expect(written.size).toBe(50)
    expect(ws.calls.total).toBeLessThanOrEqual(10)
  })

  it('a record that cannot be written does not hold back the others, and its own error surfaces', async () => {
    const ws = makeWorkspace(50, (_n, input) => {
      if (input.operations.some((op) => op.id === 'e49')) throw new OpenBaseError(422, 'invalid', 'too long')
    })
    const update = ws.ctx.db.collection
    ws.ctx.db.collection = ((name: string) => {
      const c = update(name as never)
      return { ...c, update: async (id: string, patch: never) => (id === 'e49' ? Promise.reject(new OpenBaseError(422, 'invalid', 'too long')) : c.update(id, patch)) }
    }) as never
    const written: Written = new Map()
    await expect(patchAll(ws.ctx, ws.patches({ viewers: ['u1'] }), undefined, written)).rejects.toMatchObject({ status: 422 })
    expect(written.size).toBe(49)
  })

  it('leaveRaced: stops after the second attempt and leaves the raced batch to the next refresh', async () => {
    const ws = makeWorkspace(50, (n) => {
      if (n <= 2) ws.bump('e12', { teamHr: [`hr-${n}`] })
    })
    const written: Written = new Map()
    await patchAll(ws.ctx, ws.patches({ viewers: ['u1'] }), undefined, written, true)
    expect(written.size).toBe(0)
    expect(ws.rows.get('e0')?.viewers).toEqual([])
    expect(ws.calls.total).toBeLessThanOrEqual(4)
  })

  it('stays in batches when a different record is written before every attempt', async () => {
    const ws = makeWorkspace(50, (n, input) => {
      if (n <= 4 && input.operations.length > 1) ws.bump(`e${n * 10}`, { teamHr: [`r-${n}`] })
    })
    const written: Written = new Map()
    await patchAll(ws.ctx, ws.patches({ viewers: ['u1'] }), undefined, written)
    expect([...ws.rows.values()].every((r) => JSON.stringify(r.viewers) === JSON.stringify(['u1']))).toBe(true)
    expect(written.size).toBe(50)
    expect(ws.calls.total).toBeLessThanOrEqual(25)
  })

  it('writes the record left over also when the caller asks for no list of what was written', async () => {
    const ws = makeWorkspace(2, (_n, input) => {
      if (input.operations.some((op) => op.id === 'e1')) ws.bump('e1', { teamHr: ['busy'] })
    })
    await patchAll(ws.ctx, ws.patches({ viewers: ['u1'] }))
    expect([...ws.rows.values()].map((r) => r.viewers)).toEqual([['u1'], ['u1']])
  })

  it('leaves a field to whoever changed it while the batch was tried again', async () => {
    const ws = makeWorkspace(2, (n) => {
      if (n === 1) ws.bump('e0', { teamHr: ['hr-1'] })
      if (n === 2) ws.bump('e0', { viewers: ['new-manager'] })
    })
    await patchAll(ws.ctx, ws.patches({ viewers: ['old-manager'] }))
    expect([...ws.rows.values()].map((r) => r.viewers)).toEqual([['new-manager'], ['old-manager']])
  })

  it('passes over a record deleted meanwhile and writes the others', async () => {
    const ws = makeWorkspace(3, (_n, input) => {
      if (input.operations.some((op) => op.id === 'e2')) ws.bump('e2', { teamHr: ['busy'] })
    })
    const patches = ws.patches({ viewers: ['u1'] })
    ws.rows.delete('e0')
    await patchAll(ws.ctx, patches)
    expect([...ws.rows.values()].map((r) => r.viewers)).toEqual([['u1'], ['u1']])
  })

  it('writes no reader list once the grant changed between two records written alone', async () => {
    const ws = makeWorkspace(2, (_n, input) => {
      if (input.operations.length > 1) throw new OpenBaseError(422, 'invalid', 'refused together')
      ws.data.get('readerGrants')!.set('grant', { id: 'grant', version: 2, apps: [] })
    })
    await patchAll(ws.ctx, ws.patches({ readerApps: [APP] }), ws.source)
    expect([...ws.rows.values()].map((r) => r.readerApps)).toEqual([[], []])
  })
})
