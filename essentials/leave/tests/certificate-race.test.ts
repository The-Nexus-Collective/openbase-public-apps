import { describe, expect, it } from 'vitest'
import { OpenBaseError } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { createSettings, type Facts } from '../rules/core'
import type { LeavePack } from '../rules/leave'
import { neutralPack } from '../rules/neutral'
import { typesFor } from '../shared/catalog'
import type { AccountState } from '../server/account'
import { certificatesFor } from '../server/duties'
import type { Absence, Ctx } from '../server/model'

type Row = Record<string, unknown> & { id: string }

const facts: Facts = {
  employment: 'e1',
  legalEntity: 'le1',
  country: 'XX',
  start: '2025-01-01',
  exit: null,
  lastWorkingDay: null,
  relationship: 'employee',
  collectiveAgreement: null,
  workingTime: [{ from: '2025-01-01', to: null, kind: 'fixed', weeklyHours: 40, daysPerWeek: 5, fte: 1, contractualLeave: 20 }],
  leaveSeniority: null,
  flags: [],
  previous: {},
  settings: createSettings([]),
}

const pack: LeavePack = {
  ...neutralPack,
  country: 'XX',
  sickness: () => ({ reportBy: null, certificate: 'paper', certificateFrom: '2026-06-04', continuedPayDays: 0, counters: [], findings: [] }),
}

const state = (): AccountState => ({
  employment: { ref: 'e1', employee: 'emp1', legalEntity: 'le1', start: '2025-01-01', exit: null, lastWorkingDay: null, relationship: 'employee', collectiveAgreement: null, location: null, team: null, leaveSeniorityFrom: null, seniorityMasked: false },
  facts,
  pack,
  unit: { unit: 'days', halfDays: true },
  yearStart: '01-01',
  posted: [],
  absences: [{ id: 'a1', state: 'approved', type: 'sick', startDate: '2026-06-01', endDate: '2026-06-05' } as unknown as Absence],
  policies: [],
  types: typesFor(pack.types, []),
  notices: [],
  sick: [],
  reductions: [],
  today: '2026-06-02',
})

/**
 * The certificates collection as the platform keeps it: optional unique `absenceKey` (ignored when null/absent,
 * refused with 409 `unique: absenceKey` when duplicated). `barrier` holds both `list` calls until both have read.
 */
function memoryCtx(rows: Row[], opts: { barrier?: number; refuse?: string } = {}) {
  const calls: string[] = []
  let waiting = opts.barrier ?? 0
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  const certificates = {
    list: async () => {
      calls.push('list')
      const snap = rows.map((r) => ({ ...r }))
      if (waiting > 0 && --waiting === 0) release()
      if (opts.barrier) await gate
      return snap
    },
    insert: async (data: Record<string, unknown>) => {
      calls.push('insert')
      if (opts.refuse) throw new OpenBaseError(409, 'conflict', opts.refuse, ['other'])
      const key = data.absenceKey
      if (key !== null && key !== undefined && rows.some((r) => r.absenceKey === key)) {
        throw new OpenBaseError(409, 'conflict', 'A certificates record with the same absenceKey already exists', ['unique: absenceKey'])
      }
      const row: Row = { ...data, id: `c${rows.length + 1}` }
      rows.push(row)
      return { ...row }
    },
  }
  const ctx = { db: { collection: (name: string) => (name === 'certificates' ? certificates : { list: async () => [] }) } }
  return { ctx: ctx as unknown as Ctx, calls }
}

describe('two runs opening a sick note at once', () => {
  it('both read no sick note yet: one is inserted, neither run fails, and no extra read is made', async () => {
    const rows: Row[] = []
    const { ctx, calls } = memoryCtx(rows, { barrier: 2 })
    expect(app.collections.certificates.unique).toContainEqual(['absenceKey'])
    expect(app.collections.certificates.fields.absenceKey).not.toMatchObject({ required: true })
    await expect(Promise.all([certificatesFor(ctx, state(), 'p1'), certificatesFor(ctx, state(), 'p1')])).resolves.toEqual([true, true])
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ person: 'p1', employment: 'e1', absence: 'a1', absenceKey: 'a1', state: 'expected', dueFrom: '2026-06-04', kind: 'paper' })
    expect(calls).toEqual(['list', 'list', 'insert', 'insert'])
  })

  it('an insert refused for another reason stays an error', async () => {
    const rows: Row[] = []
    const { ctx } = memoryCtx(rows, { refuse: 'other conflict' })
    await expect(certificatesFor(ctx, state(), 'p1')).rejects.toMatchObject({ status: 409, message: 'other conflict' })
    expect(rows).toHaveLength(0)
  })
})
