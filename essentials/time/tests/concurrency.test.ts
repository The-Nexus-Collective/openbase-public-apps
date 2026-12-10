import { beforeAll, describe, expect, it } from 'vitest'
import { syncAll } from '../server/payroll'
import type { Ctx } from '../server/model'
import { berlin, daysAgo, hr, hrCore, people, settle, warsaw } from './helpers'

beforeAll(async () => {
  await hrCore()
})

const failedSince = async (since: string) =>
  (await hr.triggers.runs({ limit: 200 })).filter((r) => r.createdAt >= since && r.status === 'failed').map((r) => ({ trigger: r.trigger, error: r.error }))

describe('many entries at the same moment (OPEN-227)', () => {
  it('[S127] entries saved at once on neighbouring days: every workday is counted and no trigger run fails', async () => {
    const since = new Date().toISOString()
    const days = Array.from({ length: 6 }, (_, i) => daysAgo(130 - i))
    // HR enters them for the person, as a seed or an import does: each starts its own trigger, and their days overlap.
    await Promise.all(days.map((day) => hr.action('saveEntry', { person: people.employee.id, start: berlin(day, '08:00'), end: berlin(day, '16:30'), breakMinutes: 30, reason: 'Paper timesheets' })))
    await settle()
    expect(await failedSince(since)).toEqual([])
    const stored = await hr.collection('days').list({ where: { person: people.employee.id, date: { gte: days[0]!, lte: days.at(-1)! } }, limit: 50 })
    const worked = stored.filter((d) => !d.missing)
    expect(worked.map((d) => d.date).sort()).toEqual(days)
    expect(worked.every((d) => d.workedMinutes === 480)).toBe(true)
  })
})

type Held = { id: string; key: string; readers: string[]; version: number }

describe('the nightly sync of the months for payroll (OPEN-227)', () => {
  it('[S128] with more months than one where may name it reads their payroll records in parts and brings every one in step', async () => {
    const months = ['m1', 'm2', 'm3', 'm4', 'm5'].map((key, i) => ({ id: key, key, person: 'p', employment: 'e', legalEntity: null, month: `2023-0${i + 1}`, state: 'open', hrTeam: [] }))
    const held: Held[] = [{ id: 'p2', key: 'm2', readers: ['old'], version: 1 }, { id: 'p5', key: 'm5', readers: ['old'], version: 1 }]
    const stores: Record<string, unknown> = {
      connections: { list: async () => [] },
      months: { list: async (q: { limit: number; offset: number }) => months.slice(q.offset, q.offset + q.limit) },
      payrollMonths: {
        list: async (q: { where: { key: { in: string[] } } }) => {
          if (q.where.key.in.length > 2) throw new Error('too many values')
          return held.filter((p) => q.where.key.in.includes(p.key))
        },
        insert: async (r: { key: string; readers: string[] }) => {
          const made = { id: `p${held.length + 10}`, key: r.key, readers: r.readers, version: 1 }
          held.push(made)
          return made
        },
        update: async (id: string, patch: Partial<Held>) => Object.assign(held.find((p) => p.id === id)!, patch),
      },
    }
    await syncAll({ db: { collection: (name: string) => stores[name] } } as unknown as Ctx, 2)
    expect(held.map((p) => p.key).sort()).toEqual(['m1', 'm2', 'm3', 'm4', 'm5'])
    expect(held.every((p) => p.readers.length === 0)).toBe(true)
  })

  it('[S128] the nightly run brings every payroll record in step and does not fail', async () => {
    const month = (i: number) => `2023-${String(i + 1).padStart(2, '0')}`
    const saves = [
      ...Array.from({ length: 2 }, (_, i) => ({ person: people.employee.id, start: berlin(`${month(i)}-14`, '09:00'), end: berlin(`${month(i)}-14`, '12:00') })),
      ...Array.from({ length: 2 }, (_, i) => ({ person: people.colleague.id, start: warsaw(`${month(i)}-14`, '09:00'), end: warsaw(`${month(i)}-14`, '12:00') })),
    ]
    await Promise.all(saves.map((save) => hr.action('saveEntry', { ...save, reason: 'Archive' })))
    await settle()
    const { runId } = await hr.triggers.fire('syncPayrollMonths')
    await settle()
    const ran = (await hr.triggers.runs({ trigger: 'syncPayrollMonths', limit: 20 })).find((r) => r.id === runId)
    expect(ran).toMatchObject({ status: 'done' })
    const held = await hr.collection('payrollMonths').list({ where: { month: { gte: month(0), lte: month(1) } }, limit: 50 })
    const missing = (person: string) => [month(0), month(1)].filter((m) => !held.some((p) => p.person === person && p.month === m))
    expect(missing(people.employee.id)).toEqual([])
    expect(missing(people.colleague.id)).toEqual([])
  })
})
