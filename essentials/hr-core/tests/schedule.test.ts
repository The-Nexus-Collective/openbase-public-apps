import { describe, expect, it } from 'vitest'
import app from '../openbase.app'
import type { Ctx } from '../server/model'
import { runDaily } from '../server/sync'
import { localDay, zonesFrom } from '../shared/zones'
import { day, hire, hr, settle, stateOf, unique, type Hired } from './helpers'

const hireNow = (input: Record<string, unknown>) => hr.action<Hired>('hire', { relationship: 'employee', ...input })

type Row = Record<string, unknown> & { id: string }

/** The few calls the daily run makes, kept in memory, with the app's own lifecycles, so it can run on any day. */
function memoryCtx(data: Record<string, Row[]>): Ctx {
  const matches = (r: Row, where: Record<string, unknown> = {}) =>
    Object.entries(where).every(([k, v]) => (v && typeof v === 'object' && 'in' in v ? (v as { in: unknown[] }).in.includes(r[k]) : r[k] === v))
  const collection = (name: string) => {
    const rows = (data[name] ??= [])
    const lifecycle = (app.collections as Record<string, { lifecycle?: { field: string; transitions: Record<string, { from: string[]; to: string }> } }>)[name]?.lifecycle
    return {
      list: async (q: { where?: Record<string, unknown>; limit?: number; offset?: number } = {}) => rows.filter((r) => matches(r, q.where)).slice(q.offset ?? 0, (q.offset ?? 0) + (q.limit ?? 50)),
      get: async (id: string) => rows.find((r) => r.id === id) ?? null,
      update: async (id: string, patch: Record<string, unknown>) => Object.assign(rows.find((r) => r.id === id)!, patch),
      insert: async (data: Record<string, unknown>) => {
        const row = { id: `${name}-${rows.length + 1}`, ...data }
        rows.push(row)
        return row
      },
      delete: async (id: string) => {
        rows.splice(rows.findIndex((r) => r.id === id), 1)
      },
      transition: async (id: string, t: string) => {
        const r = rows.find((x) => x.id === id)!
        const def = lifecycle!.transitions[t]!
        if (!def.from.includes(r[lifecycle!.field] as string)) throw new Error(`${name}.${t} from ${String(r[lifecycle!.field])}`)
        r[lifecycle!.field] = def.to
        return r
      },
    }
  }
  type Operation = { op: 'insert' | 'update' | 'delete'; collection: string; id?: string; data?: Record<string, unknown>; patch?: Record<string, unknown> }
  const atomic = async ({ operations }: { operations: Operation[] }) => {
    const results: unknown[] = []
    for (const o of operations) {
      const c = collection(o.collection)
      if (o.op === 'insert') results.push(await c.insert(o.data ?? {}))
      else if (o.op === 'update') results.push(await c.update(o.id!, o.patch ?? {}))
      else results.push({ deleted: Boolean(await c.delete(o.id!)) })
    }
    return { results }
  }
  return { env: 'test-memory', db: { collection, atomic } } as unknown as Ctx
}

describe('the daily schedule', () => {
  it('[S28] on each day it starts and ends employments, applies changes that take effect and keeps people and reporting lines', async () => {
    const data: Record<string, Row[]> = {
      employees: [
        { id: 'p1', firstName: 'A', lastName: 'A', account: 'acc-1', state: 'joining', managers: [] },
        { id: 'p2', firstName: 'B', lastName: 'B', account: 'acc-2', state: 'active', managers: [] },
        { id: 'p3', firstName: 'C', lastName: 'C', account: 'acc-3', state: 'departing', managers: [] },
      ],
      employments: [
        { id: 'e1', employee: 'p1', startDate: '2030-03-01', state: 'hired', manager: null, team: null, location: null, jobTitle: null, costCenter: null },
        { id: 'e2', employee: 'p2', startDate: '2029-01-01', state: 'active', manager: null, team: null, location: null, jobTitle: 'Dev', costCenter: null },
        { id: 'e3', employee: 'p3', startDate: '2029-01-01', exitDate: '2030-02-28', state: 'leaving', manager: null, team: null, location: null, jobTitle: null, costCenter: null },
      ],
      orgAssignments: [
        { id: 'o1', employment: 'e1', validFrom: '2030-03-01', validTo: null, manager: 'p2', jobTitle: 'Junior' },
        { id: 'o2', employment: 'e2', validFrom: '2029-01-01', validTo: '2030-02-28', jobTitle: 'Dev' },
        { id: 'o3', employment: 'e2', validFrom: '2030-03-01', validTo: null, jobTitle: 'Lead' },
      ],
    }
    const ctx = memoryCtx(data)

    expect(await runDaily(ctx, { of: () => '2030-02-28' })).toEqual({ assignments: 0, employments: 0, people: 0, managers: 0 })

    const first = await runDaily(ctx, { of: () => '2030-03-01' })
    expect(first).toMatchObject({ assignments: 2, employments: 2, people: 2 })
    const by = (name: string, id: string) => data[name]!.find((r) => r.id === id)!
    expect(by('employments', 'e1')).toMatchObject({ state: 'active', manager: 'p2', jobTitle: 'Junior' })
    expect(by('employments', 'e2')).toMatchObject({ jobTitle: 'Lead' })
    expect(by('employments', 'e3').state).toBe('left')
    expect(by('employees', 'p1').state).toBe('active')
    expect(by('employees', 'p3').state).toBe('former')
    expect(by('employees', 'p1').managers).toEqual(['acc-2'])

    expect(await runDaily(ctx, { of: () => '2030-03-01' })).toEqual({ assignments: 0, employments: 0, people: 0, managers: 0 })
  })

  it('[S28] each person starts on their own day: in New York still the day before while Berlin has the next', async () => {
    const data: Record<string, Row[]> = {
      employees: [
        { id: 'p1', firstName: 'A', lastName: 'A', account: 'acc-1', state: 'joining', managers: [] },
        { id: 'p2', firstName: 'B', lastName: 'B', account: 'acc-2', state: 'joining', managers: [] },
      ],
      employments: [
        { id: 'e1', employee: 'p1', legalEntity: 'gmbh', startDate: '2030-03-01', state: 'hired', manager: null, team: null, location: 'berlin', jobTitle: null, costCenter: null },
        { id: 'e2', employee: 'p2', legalEntity: 'inc', startDate: '2030-03-01', state: 'hired', manager: null, team: null, location: 'nyc', jobTitle: null, costCenter: null },
      ],
      orgAssignments: [],
    }
    const zones = zonesFrom(
      [{ id: 'gmbh', createdAt: '2020-01-01T00:00:00Z' }, { id: 'inc', createdAt: '2021-01-01T00:00:00Z' }],
      [
        { id: 'berlin', legalEntity: 'gmbh', timeZone: 'Europe/Berlin', createdAt: '2020-01-01T00:00:00Z' },
        { id: 'nyc', legalEntity: 'inc', timeZone: 'America/New_York', createdAt: '2021-01-01T00:00:00Z' },
      ],
    )
    const ctx = memoryCtx(data)
    const at = (iso: string) => ({ of: (e: { location?: string | null; legalEntity?: string | null }) => localDay(zones.ofEmployment(e), new Date(iso)) })
    await runDaily(ctx, at('2030-03-01T03:00:00Z'))
    const state = (id: string) => data.employments!.find((r) => r.id === id)!.state
    expect([state('e1'), state('e2')]).toEqual(['active', 'hired'])
    await runDaily(ctx, at('2030-03-01T05:15:00Z'))
    expect([state('e1'), state('e2')]).toEqual(['active', 'active'])
  })

  it('[S28] fired on the platform, it runs as the app and leaves every state as its dates say', async () => {
    const [future, past] = await Promise.all([
      hireNow({ firstName: 'Ruth', lastName: unique('Teitelbaum'), startDate: day(5) }),
      hireNow({ firstName: 'Jean', lastName: unique('Bartik'), startDate: day(-50), exitDate: day(-2) }),
    ])
    await settle()
    await hr.triggers.fire('daily')
    await settle()
    const [run] = await hr.triggers.runs({ trigger: 'daily' })
    expect(run?.status).toBe('done')
    expect(await stateOf(future.id)).toEqual({ employment: 'hired', person: 'joining' })
    expect(await stateOf(past.id)).toEqual({ employment: 'left', person: 'former' })
    expect((await hr.collection('legalEntities').list({})).length).toBeGreaterThan(0)
  })
})
