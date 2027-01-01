import { beforeAll, describe, expect, it } from 'vitest'
import type { FileRef } from '@openbase/app-sdk'
import type { ImportRow } from '@openbase/app-sdk/import'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { absencesTarget, balancesTarget } from '../server/import'
import type { Ctx } from '../server/model'
import { strings } from '../shared/strings'
import { company, hr, plannedEveryDay, settle, YEAR, type Company } from './helpers'

type Run = { id: string; state: string; counts: Record<string, number>; rows: { line: number; status: string; reason: string | null }[] }

/** In-memory spy context that counts every platform call an import step makes. */
function spyStep(exitDate?: string) {
  const counts: Record<string, number> = {}
  const hit = (k: string) => {
    counts[k] = (counts[k] ?? 0) + 1
  }
  const job = { ref: 'employment@1:h:e1', employee: 'employee@1:h:p1', legalEntity: 'legal-entity@1:h:le1', startDate: '2026-01-01', ...(exitDate ? { exitDate } : {}), relationship: 'employee', personnelNumber: 'P-1' }
  const emp: { ref: string; account: string | null; displayName: string } = { ref: 'employee@1:h:p1', account: 'u-emp', displayName: 'Test Employee' }
  const le = { ref: 'legal-entity@1:h:le1', country: 'DE', isDefault: true, timeZone: 'Europe/Berlin' }
  const wt = { ref: 'working-time@1:h:w1', employment: job.ref, validFrom: '2026-01-01', weeklyHours: 40, fullTimeHours: 40, fte: 1, daysPerWeek: 5, leaveEntitlement: 30 }
  const me = { isAdmin: true, roles: ['leaveAdmin', 'leaveHealth'], reports: [] }
  const ctx = {
    user: { id: 'u-hr', role: 'admin' },
    env: 'live',
    access: {
      me: async () => {
        hit('access.me')
        return me
      },
    },
    formats: {
      get: async (ref: string) => {
        hit(`formats.get:${ref.split(':')[0]}`)
        return ref === job.ref ? job : ref === emp.ref ? emp : ref === le.ref ? le : null
      },
      list: async (format: string) => {
        hit(`formats.list:${format}`)
        const items = format === 'employee@1' ? [emp] : format === 'employment@1' ? [job] : format === 'working-time@1' ? [wt] : format === 'legal-entity@1' ? [le] : []
        return { items, next: null }
      },
      call: async (format: string, action: string, input: Record<string, unknown>) => {
        hit(`formats.call:${format}.${action}`)
        if (action === 'identify') return { status: 'ok', result: { items: [{ key: '00001', found: 'several' }], birthDates: true } }
        return { status: 'ok', result: { days: [{ date: String(input.from), hours: 8, scheduled: 8, reason: 'working' }] } }
      },
    },
    db: {
      collection: (name: string) => ({
        get: async () => {
          hit(`db.get:${name}`)
          return name === 'importRuns' ? { id: 'run-1', language: 'en' } : null
        },
        list: async () => {
          hit(`db.list:${name}`)
          return []
        },
      }),
    },
  } as unknown as Ctx
  return { ctx, counts, jobRef: job.ref, emp, me }
}

const row = (line: number, values: Record<string, unknown>, refs: Record<string, string>, texts: Record<string, string> = {}): ImportRow => ({
  line,
  values,
  refs,
  planned: [],
  texts,
  dryRun: true,
  existing: 'update',
  run: 'run-1',
})

describe('import step memory (unit)', () => {
  it('reads steady HR and config facts once per step for absences, while reading dynamic collections on every row', async () => {
    const { ctx, counts, jobRef } = spyStep()
    await absencesTarget.allowed!(ctx)
    for (const [line, day] of [[2, '2027-06-01'], [3, '2027-06-08'], [4, '2027-06-15']] as const) {
      expect(await absencesTarget.check!(row(line, { type: 'vacation', startDate: day, endDate: day }, { person: jobRef }), ctx)).toBe('create')
    }
    expect(counts['access.me']).toBe(4)
    expect(counts['formats.get:employment@1']).toBe(1)
    expect(counts['formats.get:employee@1']).toBe(3)
    expect(counts['formats.get:legal-entity@1']).toBe(1)
    expect(counts['formats.list:working-time@1']).toBe(1)
    expect(counts['db.list:types']).toBe(1)
    expect(counts['db.list:policies']).toBe(1)
    expect(counts['db.list:settings']).toBe(1)
    expect(counts['db.list:facts']).toBe(1)
    expect(counts['db.list:ledger']).toBe(3)
    expect(counts['db.list:notices']).toBe(3)
    expect(counts['db.list:certificates']).toBe(3)
    expect(counts['db.list:reductions']).toBe(3)
  })

  it('reads steady HR and config facts once per step for balances, while reading the ledger on every row', async () => {
    const { ctx, counts, jobRef } = spyStep()
    await balancesTarget.allowed!(ctx)
    for (const [line, year] of [[2, 2026], [3, 2027], [4, 2028]] as const) {
      await balancesTarget.check!(row(line, { year, type: 'vacation', part: 'statutory', left: 10 }, { person: jobRef }), ctx)
    }
    expect(counts['formats.get:employment@1']).toBe(1)
    expect(counts['formats.get:employee@1']).toBe(3)
    expect(counts['formats.get:legal-entity@1']).toBe(1)
    expect(counts['formats.list:working-time@1']).toBe(1)
    expect(counts['db.list:types']).toBe(1)
    expect(counts['db.list:policies']).toBe(1)
    expect(counts['db.list:settings']).toBe(1)
    expect(counts['db.list:facts']).toBe(1)
    expect(counts['db.list:ledger']).toBe(3)
  })

  it('sees an account that is linked while the step runs from the next row on', async () => {
    const { ctx, jobRef, emp } = spyStep()
    await absencesTarget.allowed!(ctx)
    const check = (line: number, day: string) => absencesTarget.check!(row(line, { type: 'vacation', startDate: day, endDate: day }, { person: jobRef }), ctx)
    emp.account = null
    expect(await check(2, '2027-06-01')).not.toBe('create')
    emp.account = 'u-emp'
    expect(await check(3, '2027-06-08')).toBe('create')
  })

  it('refuses the next row once the role is withdrawn while the step runs', async () => {
    const { ctx, jobRef, me } = spyStep()
    await absencesTarget.allowed!(ctx)
    const check = (line: number, day: string) => absencesTarget.check!(row(line, { type: 'vacation', startDate: day, endDate: day }, { person: jobRef }), ctx)
    expect(await check(2, '2027-06-01')).toBe('create')
    Object.assign(me, { isAdmin: false, roles: [] })
    await expect(check(3, '2027-06-08')).rejects.toThrow('Only HR for leave')
  })

  it('keeps the real ctx object so people-match notes set during lookup are seen by check', async () => {
    const { ctx } = spyStep()
    await absencesTarget.allowed!(ctx)
    await absencesTarget.lookups!.person!.find(['00001'], ctx)
    await expect(absencesTarget.check!(row(2, { type: 'vacation', startDate: '2027-06-01', endDate: '2027-06-01' }, {}, { person: '00001' }), ctx)).rejects.toThrow(
      strings.for('en')('importNumberSeveral', { value: '00001' }),
    )
  })

  it('does not reuse HR facts across steps when a new step starts with a new ctx', async () => {
    const step1 = spyStep()
    await absencesTarget.allowed!(step1.ctx)
    expect(await absencesTarget.check!(row(2, { type: 'vacation', startDate: '2027-08-02', endDate: '2027-08-02' }, { person: step1.jobRef }), step1.ctx)).toBe('create')
    const step2 = spyStep('2027-06-30')
    await absencesTarget.allowed!(step2.ctx)
    await expect(absencesTarget.check!(row(2, { type: 'vacation', startDate: '2027-08-02', endDate: '2027-08-02' }, { person: step2.jobRef }), step2.ctx)).rejects.toThrow('outside the employment')
  })
})

describe('import step safety against Postgres', () => {
  let c: Company
  beforeAll(async () => {
    c = await company('DE')
    await plannedEveryDay(c, `${YEAR + 2}-01-01`, `${YEAR + 2}-12-31`)
  })

  const upload = (name: string, body: string): Promise<FileRef> => hr.files.upload(new Blob([body], { type: 'text/csv' }), { collection: 'importRuns', field: 'source', name })

  it('refuses an overlapping absence written in the same import step', async () => {
    const file = await upload('overlap.csv', ['person;type;from;until', `P-1;vacation;${YEAR + 2}-05-03;${YEAR + 2}-05-07`, `P-1;vacation;${YEAR + 2}-05-05;${YEAR + 2}-05-10`].join('\n'))
    const run = await hr.action<Run>('importStart', { target: 'absences', file })
    await hr.action('importCheck', { run: run.id })
    await settle()
    await hr.action('importRun', { run: run.id, create: [] })
    await settle()
    const done = await hr.action<Run>('importStatus', { run: run.id })
    expect(done.counts).toMatchObject({ created: 1, failed: 1 })
    expect(done.rows[1]?.reason).toMatch(/Another absence covers some of these days/)
  })

  it('sees HR Core changes made between check and run', async () => {
    const file = await upload('changed.csv', ['person;type;from;until', `P-1;vacation;${YEAR + 2}-09-03;${YEAR + 2}-09-04`, `P-1;vacation;${YEAR + 2}-02-05;${YEAR + 2}-02-06`].join('\n'))
    const run = await hr.action<Run>('importStart', { target: 'absences', file })
    await hr.action('importCheck', { run: run.id })
    await settle()
    await fakeHolder('employment@1', {
      records: [{ id: c.eEmployee.split(':').pop(), employee: c.employee, legalEntity: c.entity, startDate: '2026-01-01', exitDate: `${YEAR + 2}-06-30`, relationship: 'employee', manager: c.manager, personnelNumber: 'P-1' }],
    })
    await hr.action('importRun', { run: run.id, create: [] })
    await settle()
    const done = await hr.action<Run>('importStatus', { run: run.id })
    expect(done.counts).toMatchObject({ created: 1, failed: 1 })
    expect(done.rows[0]?.reason).toMatch(/outside the employment/)
  })
})
