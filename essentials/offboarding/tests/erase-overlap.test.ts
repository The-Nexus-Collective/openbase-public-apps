import { describe, expect, it } from 'vitest'
import { OpenBaseError } from '@openbase/app-sdk/server'
import type { Ctx } from '../server/model'
import { forgetEmployee } from '../server/retention'
import { day, exitTemplate, hr, hrCore, settle } from './helpers'

type Row = Record<string, unknown> & { id: string; version: number }

/**
 * The records of an app in memory, as the platform answers: `delete` of a record that is gone answers false, and
 * `purge` of one that is not deleted is refused with "No deleted record with this id". The ids in `elsewhere` are
 * removed by another erasure between this one listing and deleting them.
 */
function platform(seed: Record<string, Row[]>, elsewhere: ReadonlySet<string>) {
  const live = new Map(Object.entries(seed).map(([name, rows]) => [name, new Map(rows.map((r) => [r.id, { ...r }]))]))
  const deleted = new Map<string, Row>()
  const rows = (name: string) => live.get(name) ?? live.set(name, new Map()).get(name)!
  const gone = () => new OpenBaseError(404, 'not_found', 'No deleted record with this id')
  const collection = (name: string) => ({
    async list({ where = {}, limit = 50, offset = 0 }: { where?: Record<string, unknown>; limit?: number; offset?: number }) {
      return [...rows(name).values()].filter((r) => Object.entries(where).every(([k, v]) => r[k] === v)).slice(offset, offset + limit)
    },
    async get(id: string) {
      return rows(name).get(id) ?? null
    },
    async delete(id: string) {
      const row = rows(name).get(id)
      rows(name).delete(id)
      if (!row || elsewhere.has(id)) return false
      deleted.set(id, row)
      return true
    },
    async purge(id: string) {
      if (!deleted.delete(id)) throw gone()
      return 1
    },
    async update(id: string, patch: Record<string, unknown>) {
      const row = rows(name).get(id)
      if (!row) throw gone()
      Object.assign(row, patch, { version: row.version + 1 })
      return row
    },
    async transition(id: string, _name: string) {
      const row = rows(name).get(id)
      if (!row) throw gone()
      Object.assign(row, { state: 'expired', version: row.version + 1 })
      return row
    },
  })
  const ctx = { db: { collection }, timers: { cancel: async () => undefined }, notifications: { withdraw: async () => undefined } } as unknown as Ctx
  const left = () => [...[...live.values()].flatMap((m) => [...m.values()]), ...deleted.values()].map((r) => r.id).sort()
  return { ctx, left }
}

describe('erasure when another erasure removed the same records first (OPEN-295)', () => {
  it('[S76] HR Core erasing a person whose run, step and reminder another erasure purged meanwhile finishes, and nothing of the run is left', async () => {
    const run = { id: 'run-1', version: 2, employee: 'employee-1', employment: 'employment-1', state: 'closed' }
    const steps = [
      { id: 'step-1', version: 1, run: run.id, state: 'open', position: 1 },
      { id: 'step-2', version: 1, run: run.id, state: 'done', position: 2 },
    ]
    const reminder = { id: 'reminder-1', version: 1, key: 'reminder:member:2038-04-01', day: '2038-04-01', person: 'member', team: null, steps: ['step-1', 'step-2'] }
    const memory = platform({ runs: [run], steps, documents: [{ id: 'document-1', version: 1, run: run.id }], uploads: [], reminders: [reminder], starts: [] }, new Set(['step-1', 'run-1', 'reminder-1']))
    await expect(forgetEmployee(memory.ctx, 'employee-1')).resolves.toBe(1)
    expect(memory.left()).toEqual([])
  })

  it('[S76] HR Core reducing and erasing a person at the same moment removes their runs once; no trigger run fails', async () => {
    const core = await hrCore([{ exit: day(-400) }, { exit: day(30) }])
    const t = await exitTemplate({ legalEntity: core.de })
    await hr.action('startOffboarding', { employment: core.refs[0]!, template: t.template })
    await hr.action('startOffboarding', { employment: core.refs[1]!, template: t.template })
    const runs = await hr.collection('runs').list({ where: { employee: core.leavers[0]! }, limit: 5 })
    const since = new Date().toISOString()
    await Promise.all([core.employees.raise('reduced', core.leavers[0]!), core.employees.raise('erased', core.leavers[0]!)])
    await settle()
    for (const r of runs) expect(await hr.collection('runs').get(r.id)).toBeNull()
    const failed = (await hr.triggers.runs({ limit: 200 })).filter((r) => r.createdAt >= since && r.status === 'failed')
    expect(failed.map((r) => ({ trigger: r.trigger, error: r.error }))).toEqual([])
  })
})
