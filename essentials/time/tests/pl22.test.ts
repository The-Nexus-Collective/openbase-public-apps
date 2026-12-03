import { fakeHolder } from '@openbase/app-sdk/testing'
import { describe, expect, it } from 'vitest'
import { as, berlinYesterday, entities, hr, people, settle } from './helpers'

/** PL22, agreed with Leave: in Poland the reminder of a planned day without time names the duty to report an absence by its second day. */
describe('reporting an absence by day 2 in Poland', () => {
  it('[S77] the morning reminder of a Polish employee names the duty, and the manager sees it on the missing day', async () => {
    const { pl } = await entities()
    const yesterday = berlinYesterday()
    const loc = (await fakeHolder('location@1', { records: [{ name: 'Warsaw', country: 'PL', legalEntity: pl, timeZone: 'Europe/Warsaw' }] })).refs[0]!
    const emp = (await fakeHolder('employee@1', { records: [{ firstName: 'Cora', lastName: 'Colleague', account: people.colleague.id }] })).refs[0]!
    const job = (await fakeHolder('employment@1', { records: [{ employee: emp, legalEntity: pl, location: loc, startDate: '2020-01-01', personnelNumber: '4001' }] })).refs[0]!
    await fakeHolder('working-time@1', {
      records: [{ employment: job, validFrom: '2020-01-01', kind: 'fixed', weeklyHours: 40, daysPerWeek: 5, fte: 1 }],
      answers: { personDays: { result: { employment: job, from: yesterday, to: yesterday, total: 8, days: [{ date: yesterday, hours: 8, scheduled: 8, reason: 'working' }] } } },
    })
    await hr.triggers.fire('remindMissing')
    await settle()
    const [day] = (await as('manager').collection('days').list({ where: { person: people.colleague.id, date: yesterday, missing: true }, limit: 5 })) as unknown as { id: string; findings: { rule: string }[] }[]
    expect(day?.findings.map((f) => f.rule)).toEqual(['pl.PL22.report-by-day-2'])
    const told = await as('colleague').notifications.list({ limit: 50 })
    expect(told.items.find((n) => n.record.id === day!.id)?.title).toContain('§ 2')
  })
})
