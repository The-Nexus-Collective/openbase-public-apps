import { describe, expect, it } from 'vitest'
import app from '../openbase.app'
import { patchAll, type Check, type Ctx, type Patch, type Source } from '../server/model'
import { refreshPayReaders } from '../server/pay'
import { insertGranted, readerGrant } from '../server/sync'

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
    const made = await insertGranted(ws.ctx, 'teams', { name: 'Support' })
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

type Access = { read: string[]; inherit?: string[] }
type Collection = { access: Access; fields: Record<string, { type: string; collection?: string }> }
const collections = app.collections as unknown as Record<string, Collection>

/**
 * How the platform lets an app read a holder's record as itself (a trigger or
 * a schedule, no person): only through a `field:` read rule on an apps field
 * that names it, or through the record it inherits its access from.
 */
function readsAsItself(collection: string, record: Record<string, unknown>, appId: string, parents: Record<string, Record<string, unknown>> = {}): boolean {
  const c = collections[collection]!
  const own = c.access.read.some((rule) => rule.startsWith('field:') && c.fields[rule.slice(6)]?.type === 'apps' && ((record[rule.slice(6)] as string[] | undefined) ?? []).includes(appId))
  if (own) return true
  return (c.access.inherit ?? []).some((field) => {
    const parent = parents[field]
    const to = c.fields[field]?.collection
    return Boolean(parent && to && readsAsItself(to, parent, appId))
  })
}

describe('apps reading HR Core’s people formats as themselves (OPEN-224, OPEN-225)', () => {
  // What Leave, Time, Onboarding and Offboarding read in their triggers and schedules once HR names them.
  const PEOPLE_FORMATS = ['employee@1', 'employment@1', 'legal-entity@1', 'team@1', 'location@1', 'org-assignment@1', 'working-time@1'] as const

  it('every format of people HR lets apps read can be read by such an app: the record names the apps, or inherits from one that does', () => {
    for (const format of PEOPLE_FORMATS) {
      const name = app.contracts!.holds![format]!.collection
      const c = collections[name]!
      const own = c.access.read.includes('field:readerApps') && c.fields.readerApps?.type === 'apps'
      const inherited = (c.access.inherit ?? []).some((field) => {
        const parent = collections[c.fields[field]?.collection ?? '']
        return parent?.access.read.includes('field:readerApps') || (parent?.access.inherit ?? []).length
      })
      expect(own || inherited, `${format} (${name})`).toBe(true)
    }
  })

  it('an app HR named reads the country of a legal entity and a location as itself; one HR did not name reads nothing', () => {
    const entity = { id: 'l1', name: 'Lindenhof Demo sp. z o.o.', country: 'PL', readerApps: [APP] }
    const location = { id: 'o1', name: 'Kraków', country: 'PL', legalEntity: 'l1', readerApps: [APP] }
    expect(readsAsItself('legalEntities', entity, APP)).toBe(true)
    expect(readsAsItself('locations', location, APP)).toBe(true)
    expect(readsAsItself('legalEntities', entity, 'another-app')).toBe(false)
    expect(readsAsItself('legalEntities', { ...entity, readerApps: [] }, APP)).toBe(false)
    const employment = { id: 'e1', legalEntity: 'l1', readerApps: [APP] }
    expect(readsAsItself('orgAssignments', { employment: 'e1' }, APP, { employment })).toBe(true)
  })

  it('a legal entity or location added names the apps of the grant as it stands when written', async () => {
    const grant = (apps: string[]): Row => ({ id: 'grant', version: 1, apps })
    const ws = workspace({ readerGrants: [grant([APP])], legalEntities: [], locations: [] })
    const entity = await insertGranted(ws.ctx, 'legalEntities', { name: 'Lindenhof Demo sp. z o.o.', country: 'PL' })
    const location = await insertGranted(ws.ctx, 'locations', { name: 'Kraków', country: 'PL', legalEntity: entity.id })
    expect(ws.find('legalEntities', entity.id)).toMatchObject({ country: 'PL', readerApps: [APP] })
    expect(ws.find('locations', location.id)?.readerApps).toEqual([APP])
    ws.beforeNextWrite(async () => {
      ws.write('readerGrants', 'grant', { apps: [] })
    })
    const late = await insertGranted(ws.ctx, 'legalEntities', { name: 'Spät GmbH', country: 'DE' })
    expect(ws.find('legalEntities', late.id)?.readerApps).toEqual([])
  })
})
