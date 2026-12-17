import { fakeHolder } from '@openbase/app-sdk/testing'
import { describe, expect, it } from 'vitest'
import { hr, people, settle } from './helpers'

type Line = { year: number; kind: string; amount: number }

/**
 * HR Core with one Polish employment since 2015, planned from its first day, so Leave counts the days of 2018 to
 * 2022. The test admin books as HR with the health role, as for a sick day.
 */
async function hiredIn2015(): Promise<string> {
  if (!(await hr.roleMembers('leaveHealth')).some((r) => r.userId === people.admin.id)) await hr.assignRole('leaveHealth', people.admin.id)
  const [entity] = (await fakeHolder('legal-entity@1', { records: [{ name: 'Acme sp. z o.o.', country: 'PL' }] })).refs as [string]
  const [employee] = (await fakeHolder('employee@1', { records: [{ firstName: 'Lilia', lastName: 'Example', account: people.employee.id }] })).refs as [string]
  const [employment] = (await fakeHolder('employment@1', { records: [{ employee, legalEntity: entity, startDate: '2015-03-02', relationship: 'employee', personnelNumber: 'P-1' }] })).refs as [string]
  await fakeHolder('working-time@1', {
    records: [{ employment, validFrom: '2015-03-02', weeklyHours: 40, fullTimeHours: 40, fte: 1, daysPerWeek: 5, leaveEntitlement: 26 }],
    answers: { plannedHours: { result: { date: '2021-02-01', hours: 8, scheduled: 8, reason: 'working' } }, personDays: { error: { status: 404, message: 'Not in this fake' } } },
  })
  return employment
}

describe('history from before the Polish pack’s first day (2023-01-01)', () => {
  it('[S138] HR books a sick day of 2018 for a person hired in 2015: every follow-up runs and the account is brought in line', async () => {
    const employment = await hiredIn2015()
    const since = new Date().toISOString()
    await hr.action('requestAbsence', { type: 'sick', startDate: '2018-11-05', endDate: '2018-11-05', person: people.employee.id })
    await settle()
    const runs = (await hr.triggers.runs({ limit: 500 })).filter((r) => r.createdAt >= since)
    expect(runs.filter((r) => r.status === 'failed').map((r) => `${r.trigger}: ${r.error}`)).toEqual([])
    expect(runs.some((r) => r.trigger === 'syncTimer' && r.status === 'done')).toBe(true)
    const lines = (await hr.collection('ledger').list({ where: { employment }, limit: 200 })) as unknown as Line[]
    // Poland counts leave in hours: 26 days of 8 hours this year.
    const year = new Date().getUTCFullYear()
    expect(lines.filter((l) => l.year === year && l.kind === 'grant').reduce((t, l) => t + l.amount, 0)).toBe(208)
  })
})
