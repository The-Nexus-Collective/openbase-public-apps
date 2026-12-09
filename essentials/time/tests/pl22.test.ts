import { fakeHolder } from '@openbase/app-sdk/testing'
import { describe, expect, it } from 'vitest'
import { addDays } from '../rules/core'
import { as, berlinYesterday, entities, hr, people, settle } from './helpers'

/**
 * PL22, agreed with Leave: in Poland the reminder of the second planned day without time in a row names the duty to
 * report an absence by its second day; the days of the run after it fall under the weekly reminder (OPEN-237).
 */
describe('reporting an absence by day 2 in Poland', () => {
  it('[S77] the morning reminder of a Polish employee’s second missing day names the duty, and the manager sees it on the missing day', async () => {
    const { pl } = await entities()
    const yesterday = berlinYesterday()
    const loc = (await fakeHolder('location@1', { records: [{ name: 'Warsaw', country: 'PL', legalEntity: pl, timeZone: 'Europe/Warsaw' }] })).refs[0]!
    const emp = (await fakeHolder('employee@1', { records: [{ firstName: 'Cora', lastName: 'Colleague', account: people.colleague.id }] })).refs[0]!
    const job = (await fakeHolder('employment@1', { records: [{ employee: emp, legalEntity: pl, location: loc, startDate: '2020-01-01', personnelNumber: '4001' }] })).refs[0]!
    await fakeHolder('working-time@1', {
      records: [{ employment: job, validFrom: '2020-01-01', kind: 'fixed', weeklyHours: 40, daysPerWeek: 5, fte: 1 }],
      answers: { personDays: { result: { employment: job, from: addDays(yesterday, -1), to: yesterday, total: 16, days: [addDays(yesterday, -1), yesterday].map((date) => ({ date, hours: 8, scheduled: 8, reason: 'working' })) } } },
    })
    await hr.triggers.fire('remindMissing')
    await settle()
    const [day] = (await as('manager').collection('days').list({ where: { person: people.colleague.id, date: yesterday, missing: true }, limit: 5 })) as unknown as { id: string; findings: { rule: string }[] }[]
    expect(day?.findings.map((f) => f.rule)).toEqual(['pl.PL22.report-by-day-2'])
    const told = await as('colleague').notifications.list({ limit: 50 })
    expect(told.items.find((n) => n.record.id === day!.id)?.title).toContain('§ 2')
  })

  it('[S144] on the third missing day of a run the reminder names the duty no more, so it is not repeated every day', async () => {
    const { pl } = await entities()
    const yesterday = berlinYesterday()
    const run = [addDays(yesterday, -2), addDays(yesterday, -1), yesterday]
    const loc = (await fakeHolder('location@1', { records: [{ name: 'Kraków', country: 'PL', legalEntity: pl, timeZone: 'Europe/Warsaw' }] })).refs[0]!
    const emp = (await fakeHolder('employee@1', { records: [{ firstName: 'Gosia', lastName: 'Guest', account: people.guest.id }] })).refs[0]!
    const job = (await fakeHolder('employment@1', { records: [{ employee: emp, legalEntity: pl, location: loc, startDate: '2020-01-01', personnelNumber: '4142' }] })).refs[0]!
    await fakeHolder('working-time@1', {
      records: [{ employment: job, validFrom: '2020-01-01', kind: 'fixed', weeklyHours: 40, daysPerWeek: 5, fte: 1 }],
      answers: { personDays: { result: { employment: job, from: run[0], to: yesterday, total: 24, days: run.map((date) => ({ date, hours: 8, scheduled: 8, reason: 'working' })) } } },
    })
    await hr.triggers.fire('remindMissing')
    await settle()
    const [day] = (await hr.collection('days').list({ where: { person: people.guest.id, date: yesterday, missing: true }, limit: 5 })) as unknown as { id: string; findings: { rule: string }[] }[]
    expect(day?.findings.map((f) => f.rule)).toEqual(['time.missing'])
    const told = await as('guest').notifications.list({ limit: 50 })
    const note = told.items.find((n) => n.record.id === day!.id)
    expect(note?.title).toBeTruthy()
    expect(note!.title).not.toContain('§ 2')
  })
})
