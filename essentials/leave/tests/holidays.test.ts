import { beforeAll, describe, expect, it } from 'vitest'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { as, company, hr, people, settle, type Company } from './helpers'

let c: Company
beforeAll(async () => {
  c = await company()
})

const ahead = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)

describe('holidays on the person’s page (Till, 2026-12-03)', () => {
  it('[S60] the person sees the public holidays and company days ahead as HR Core plans them; a colleague may not', async () => {
    const days = [
      { date: ahead(3), hours: 8, scheduled: 8, reason: 'working' },
      { date: ahead(10), hours: 0, scheduled: 8, reason: 'holiday', holiday: 'Founders’ Day' },
      { date: ahead(20), hours: 4, scheduled: 8, reason: 'company-day', companyDay: 'Christmas Eve' },
    ]
    await fakeHolder('working-time@1', {
      records: [c.eEmployee, c.eManager, c.eColleague].map((employment) => ({ employment, validFrom: '2026-01-01', weeklyHours: 40, fullTimeHours: 40, fte: 1, daysPerWeek: 5, leaveEntitlement: 30 })),
      answers: {
        plannedHours: { result: { date: '2027-03-01', hours: 8, scheduled: 8, reason: 'working' } },
        personDays: { result: { employment: c.eEmployee, from: ahead(0), to: ahead(364), total: 12, days } },
      },
    })
    const seen = await as('employee').action<{ days: { date: string; kind: string; name: string | null; half: boolean }[] }>('holidays', {})
    expect(seen.days).toEqual([
      { date: ahead(10), kind: 'holiday', name: 'Founders’ Day', half: false },
      { date: ahead(20), kind: 'company-day', name: null, half: true },
    ])
    expect((await as('manager').action<{ days: unknown[] }>('holidays', { person: people.employee.id })).days).toHaveLength(2)
    await expect(as('colleague').action('holidays', { person: people.employee.id })).rejects.toMatchObject({ status: 403 })
  })

  it('[S112] a request that may only read data, where HR Core refuses the call, gets the days the account sync last kept, with the day they were read (OPEN-248)', async () => {
    const days = [
      { date: ahead(5), hours: 0, scheduled: 8, reason: 'holiday', holiday: 'Founders’ Day' },
      { date: ahead(6), hours: 8, scheduled: 8, reason: 'working' },
    ]
    const time = (personDays: { result: Record<string, unknown> } | { error: { status: number; message: string } }) =>
      fakeHolder('working-time@1', {
        records: [c.eEmployee, c.eManager, c.eColleague].map((employment) => ({ employment, validFrom: '2026-01-01', weeklyHours: 40, fullTimeHours: 40, fte: 1, daysPerWeek: 5, leaveEntitlement: 30 })),
        answers: { plannedHours: { result: { date: '2027-03-01', hours: 8, scheduled: 8, reason: 'working' } }, personDays },
      })
    await time({ result: { employment: c.eEmployee, from: ahead(0), to: ahead(364), total: 8, days } })
    await hr.action('recalculate', { employment: c.eEmployee })
    await settle()
    const kept = await hr.collection('holidaysAhead').list({ where: { employment: c.eEmployee }, limit: 5 })
    expect(kept).toHaveLength(1)
    expect(kept[0]).toMatchObject({ person: people.employee.id, days: [{ date: ahead(5), kind: 'holiday', name: 'Founders’ Day', half: false }] })
    // The gateway refuses a contract call under a read-only request with exactly this answer.
    await time({ error: { status: 403, message: 'This request may only read data' } })
    const read = await as('employee').action<{ days: unknown[]; readOn: string | null }>('holidays', {})
    expect(read.days).toEqual([{ date: ahead(5), kind: 'holiday', name: 'Founders’ Day', half: false }])
    expect(read.readOn).toBe(kept[0]!.readOn)
    expect((await as('manager').action<{ days: unknown[] }>('holidays', { person: people.employee.id })).days).toHaveLength(1)
    await expect(as('colleague').action('holidays', { person: people.employee.id })).rejects.toMatchObject({ status: 403 })
    // Nobody but the app writes what is kept; the person reads only their own.
    await expect(as('employee').collection('holidaysAhead').update(kept[0]!.id, { days: [] })).rejects.toMatchObject({ status: 403 })
    expect(await as('colleague').collection('holidaysAhead').list({ where: { employment: c.eEmployee }, limit: 5 })).toEqual([])
  })
})
