import { describe, expect, it } from 'vitest'
import type { Ctx, Rec } from '../server/model'
import { syncEmployee, syncEmployment } from '../server/sync'

type Row = Record<string, unknown> & { id: string; version: number; state: string }

const FROM: Record<string, Record<string, string[]>> = {
  employments: { start: ['hired'], leave: ['hired', 'active'], end: ['leaving'], stay: ['leaving'] },
  employees: { activate: ['joining', 'departing'], depart: ['joining', 'active'], release: ['joining', 'active', 'departing'], rehire: ['former', 'reduced'] },
}
const TO: Record<string, string> = { start: 'active', leave: 'leaving', end: 'left', stay: 'active', activate: 'active', depart: 'departing', release: 'former', rehire: 'joining' }

/** Records and their lifecycles as the platform runs them: a transition from a state it does not start in is refused. */
function workspace(rows: Record<string, Row[]>) {
  const data = new Map(Object.entries(rows).map(([c, rs]) => [c, new Map(rs.map((r) => [r.id, r]))]))
  const ran: string[] = []
  const collection = (name: string) => ({
    get: async (id: string) => data.get(name)?.get(id) ?? null,
    update: async (id: string, patch: Record<string, unknown>) => {
      const row = data.get(name)!.get(id)!
      const next = { ...row, ...patch, version: row.version + 1 }
      data.get(name)!.set(id, next)
      return next
    },
    transition: async (id: string, step: string) => {
      const row = data.get(name)!.get(id)!
      if (!FROM[name]![step]!.includes(row.state)) throw Object.assign(new Error(`"${step}" is not possible in state "${row.state}"`), { status: 409 })
      ran.push(`${name}:${step}`)
      const next = { ...row, state: TO[step]!, version: row.version + 1 }
      data.get(name)!.set(id, next)
      return next
    },
  })
  return { ctx: { db: { collection } } as unknown as Ctx, ran, find: (name: string, id: string) => data.get(name)?.get(id) }
}

describe('states follow the dates once, however many runs follow the same record', () => {
  const today = '2026-12-07'
  const employment = (state: string): Row => ({ id: 'e1', version: 3, employee: 'p1', startDate: '2022-02-01', state })

  it('an employment another run already started is not started again, and the run goes on from its state', async () => {
    const ws = workspace({ employments: [employment('active')], employees: [{ id: 'p1', version: 1, state: 'active' }] })
    // The run read the employment while it was still hired.
    const done = await syncEmployment(ws.ctx, employment('hired') as unknown as Rec<'employments'>, today)
    expect(done.state).toBe('active')
    expect(ws.ran).toEqual([])
  })

  it('a hire with a past exit is taken on from where another run left it', async () => {
    const left = { ...employment('active'), exitDate: '2024-06-30' }
    const ws = workspace({ employments: [left], employees: [{ id: 'p1', version: 1, state: 'active' }] })
    const done = await syncEmployment(ws.ctx, { ...left, state: 'hired' } as unknown as Rec<'employments'>, today)
    expect(done.state).toBe('left')
    expect(ws.ran).toEqual(['employments:leave', 'employments:end'])
  })

  it('a person another run already activated is not activated again', async () => {
    const ws = workspace({ employees: [{ id: 'p1', version: 2, state: 'active' }] })
    await syncEmployee(ws.ctx, { id: 'p1', version: 1, state: 'joining' } as unknown as Rec<'employees'>, [{ state: 'active' } as Rec<'employments'>])
    expect(ws.ran).toEqual([])
    expect(ws.find('employees', 'p1')?.state).toBe('active')
  })

  it('a refusal the state does not explain is still an error', async () => {
    const ws = workspace({ employments: [employment('hired')] })
    const refusing = { db: { collection: (name: string) => ({ ...ws.ctx.db.collection(name as never), transition: async () => Promise.reject(new Error('forbidden')) }) } } as unknown as Ctx
    await expect(syncEmployment(refusing, employment('hired') as unknown as Rec<'employments'>, today)).rejects.toThrow('forbidden')
  })
})
