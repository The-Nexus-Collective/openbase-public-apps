import { beforeAll, describe, expect, it } from 'vitest'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { as, company, people, type Company } from './helpers'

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
})
