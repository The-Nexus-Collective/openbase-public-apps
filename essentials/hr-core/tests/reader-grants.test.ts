import { describe, expect, it } from 'vitest'
import { patchAll, type Check, type Ctx, type Patch, type Source } from '../server/model'
import { refreshPayReaders } from '../server/pay'
import { insertTeam, readerGrant } from '../server/sync'

type Row = Record<string, unknown> & { id: string; version: number }
type Operation = { op: 'update'; collection: string; id: string; patch: Record<string, unknown>; expectedVersion: number } | { op: 'insert'; collection: string; data: Record<string, unknown> }

const APP = 'app-reading-people'

/**
 * HR Core's records as the platform keeps them, for the calls its upkeep
 * makes. An atomic call checks and writes in one step, as the platform does
 * by running an app's writes one after another. `beforeNextWrite` forces a
 * race: it runs once, right before the next atomic call, after the round
 * read everything it writes from.
 */
function workspace(rows: Record<string, Row[]>) {
  const data = new Map(Object.entries(rows).map(([c, rs]) => [c, new Map(rs.map((r) => [r.id, r]))]))
  let race: (() => Promise<void>) | null = null
  let inserted = 0
  const find = (collection: string, id: string) => data.get(collection)?.get(id) ?? null
  const write = (collection: string, id: string, patch: Record<string, unknown>) => {
    const row = find(collection, id)
    if (!row) throw new Error('not found')
    const next = { ...row, ...patch, version: row.version + 1 }
    data.get(collection)!.set(id, next)
    return next
  }
  const conflict = () => Object.assign(new Error('Record not found or changed'), { status: 409 })
  const db = {
    async atomic(input: { checks?: Check[]; operations: Operation[] }) {
      const forced = race
      race = null
      if (forced) await forced()
      for (const c of input.checks ?? []) if (find(c.collection, c.id)?.version !== c.expectedVersion) throw conflict()
      for (const op of input.operations) if (op.op === 'update' && find(op.collection, op.id)?.version !== op.expectedVersion) throw conflict()
      const results = input.operations.map((op) => {
        if (op.op === 'update') return write(op.collection, op.id, op.patch)
        const made = { ...op.data, id: `inserted-${++inserted}`, version: 1 }
        data.set(op.collection, (data.get(op.collection) ?? new Map<string, Row>()).set(made.id, made))
        return made
      })
      return { results }
    },
    collection: (name: string) => ({
      get: async (id: string) => find(name, id),
      list: async (query: { where?: { id?: { in: string[] } }; limit?: number }) =>
        [...(data.get(name)?.values() ?? [])].filter((r) => !query.where?.id || query.where.id.in.includes(r.id)).slice(0, query.limit ?? 500),
      update: async (id: string, patch: Record<string, unknown>) => write(name, id, patch),
    }),
  }
  return {
    ctx: { db } as unknown as Ctx,
    find,
    write,
    beforeNextWrite: (fn: () => Promise<void>) => {
      race = fn
    },
  }
}

/** What a round of upkeep writes from the grant it read: the grant's apps on every record that does not name them yet. */
async function round(ctx: Ctx, records: { collection: 'employments' | 'employees' | 'teams'; row: Row }[], extra: Record<string, Record<string, unknown>> = {}) {
  const grant = await readerGrant(ctx)
  const patches: Patch[] = records.flatMap(({ collection, row }) => {
    const patch = { ...(JSON.stringify(row.readerApps ?? []) === JSON.stringify(grant.apps) ? {} : { readerApps: grant.apps }), ...(extra[row.id] ?? {}) }
    return Object.keys(patch).length ? [{ collection, id: row.id, version: row.version, patch }] : []
  })
  const source: Source | undefined = grant.check ? { check: grant.check, fields: ['readerApps'] } : undefined
  return { patches, write: () => patchAll(ctx, patches, source) }
}

describe('reader apps after a revocation', () => {
  const grant = (apps: string[]): Row => ({ id: 'grant', version: 1, apps })
  const employment = (readerApps: string[]): Row => ({ id: 'e1', version: 1, employee: 'p1', readerApps, teamHr: [] })
  const team = (readerApps: string[]): Row => ({ id: 't1', version: 1, name: 'Sales', readerApps })

  it('[S206] a round that read the grant before HR took the app away never writes it back, and still writes the rest', async () => {
    const ws = workspace({ readerGrants: [grant([APP])], employments: [employment([])], teams: [team([])] })
    const records = () => [
      { collection: 'employments' as const, row: ws.find('employments', 'e1')! },
      { collection: 'teams' as const, row: ws.find('teams', 't1')! },
    ]
    // A round starts with the app granted, e.g. after a hire, and reads the workspace.
    const stale = await round(ws.ctx, records(), { e1: { teamHr: ['hr-of-sales'] } })
    expect(stale.patches.map((p) => p.patch.readerApps)).toEqual([[APP], [APP]])
    // Before it writes, HR takes the app away; that change's own round finds nothing to write.
    ws.beforeNextWrite(async () => {
      ws.write('readerGrants', 'grant', { apps: [] })
      const revocation = await round(ws.ctx, records())
      expect(revocation.patches).toEqual([])
      await revocation.write()
    })
    await stale.write()
    expect(ws.find('employments', 'e1')).toMatchObject({ readerApps: [], teamHr: ['hr-of-sales'] })
    expect(ws.find('teams', 't1')?.readerApps).toEqual([])
  })

  it('[S206] a stale round whose records also changed meanwhile does not write the old list on its second try', async () => {
    const ws = workspace({ readerGrants: [grant([APP])], employments: [employment([])], teams: [team([])] })
    const stale = await round(ws.ctx, [
      { collection: 'employments', row: ws.find('employments', 'e1')! },
      { collection: 'teams', row: ws.find('teams', 't1')! },
    ])
    ws.beforeNextWrite(async () => {
      ws.write('readerGrants', 'grant', { apps: [] })
      // Another round wrote the employment meanwhile, so the stale batch is read again and retried.
      ws.write('employments', 'e1', { teamHr: ['hr-of-sales'] })
    })
    await stale.write()
    expect(ws.find('employments', 'e1')).toMatchObject({ readerApps: [], teamHr: ['hr-of-sales'] })
    expect(ws.find('teams', 't1')?.readerApps).toEqual([])
  })

  it('[S206] the revocation’s own round takes the app away even when another round writes the record meanwhile', async () => {
    const ws = workspace({ readerGrants: [grant([])], employments: [employment([APP])], teams: [team([APP])] })
    const revocation = await round(ws.ctx, [
      { collection: 'employments', row: ws.find('employments', 'e1')! },
      { collection: 'teams', row: ws.find('teams', 't1')! },
    ])
    ws.beforeNextWrite(async () => {
      ws.write('employments', 'e1', { teamHr: ['hr-of-sales'] })
    })
    await revocation.write()
    expect(ws.find('employments', 'e1')).toMatchObject({ readerApps: [], teamHr: ['hr-of-sales'] })
    expect(ws.find('teams', 't1')?.readerApps).toEqual([])
  })

  it('[S206] a team added while HR takes the app away does not name it', async () => {
    const ws = workspace({ readerGrants: [grant([APP])], teams: [] })
    ws.beforeNextWrite(async () => {
      ws.write('readerGrants', 'grant', { apps: [] })
    })
    const made = await insertTeam(ws.ctx, { name: 'Support' })
    expect(made.readerApps).toEqual([])
    expect(ws.find('teams', made.id)?.readerApps).toEqual([])
  })

  it('a round with the grant unchanged writes it, granting included', async () => {
    const ws = workspace({ readerGrants: [grant([APP])], employments: [employment([])], teams: [team([])] })
    const fresh = await round(ws.ctx, [
      { collection: 'employments', row: ws.find('employments', 'e1')! },
      { collection: 'teams', row: ws.find('teams', 't1')! },
    ])
    await fresh.write()
    expect(ws.find('employments', 'e1')?.readerApps).toEqual([APP])
    expect(ws.find('teams', 't1')?.readerApps).toEqual([APP])
  })
})

describe('apps that read pay after a revocation', () => {
  const pay = (payApps: string[]): Row => ({ id: 'p1', version: 1, employment: 'e1', account: null, payHr: [], payManagers: [], payApps })
  const readers = new Map([['e1', { account: 'account-of-e1', payHr: ['hr-with-pay'], payManagers: [] }]])

  it('[S243] a round that read the apps before HR took one away never writes it onto pay, and still writes the other readers', async () => {
    const ws = workspace({ readerGrants: [{ id: 'grant', version: 1, apps: [], payApps: [APP] }], payEntries: [pay([])], payComponents: [] })
    ws.beforeNextWrite(async () => {
      ws.write('readerGrants', 'grant', { payApps: [] })
    })
    await refreshPayReaders(ws.ctx, readers)
    expect(ws.find('payEntries', 'p1')).toMatchObject({ payApps: [], account: 'account-of-e1', payHr: ['hr-with-pay'] })
  })

  it('[S243] with the grant unchanged the round names the app on pay, and taking it away takes it off', async () => {
    const ws = workspace({ readerGrants: [{ id: 'grant', version: 1, apps: [APP], payApps: [APP] }], payEntries: [pay([])], payComponents: [] })
    await refreshPayReaders(ws.ctx, readers)
    expect(ws.find('payEntries', 'p1')?.payApps).toEqual([APP])
    ws.write('readerGrants', 'grant', { payApps: [] })
    await refreshPayReaders(ws.ctx, readers)
    expect(ws.find('payEntries', 'p1')?.payApps).toEqual([])
  })
})
