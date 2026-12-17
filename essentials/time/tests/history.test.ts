import { fakeHolder } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import { berlin, entities, hr, people, settle, warsaw, type DayRow } from './helpers'

/**
 * Hours from before the country packs' first day (2023-01-01), as a company moving in from another tool brings them:
 * the colleague works for the Polish company since 2015, the employee for the German GmbH since 2016.
 */
beforeAll(async () => {
  const { de, pl } = await entities()
  const [berlinSite, warsawSite] = (await fakeHolder('location@1', {
    records: [
      { name: 'Berlin', country: 'DE', legalEntity: de, timeZone: 'Europe/Berlin' },
      { name: 'Warsaw', country: 'PL', legalEntity: pl, timeZone: 'Europe/Warsaw' },
    ],
  })).refs as [string, string]
  const [employee, colleague] = (await fakeHolder('employee@1', {
    records: [
      { firstName: 'Emil', lastName: 'Employee', account: people.employee.id },
      { firstName: 'Cora', lastName: 'Colleague', account: people.colleague.id },
    ],
  })).refs as [string, string]
  await fakeHolder('employment@1', {
    records: [
      { employee, legalEntity: de, location: berlinSite, startDate: '2016-04-01', personnelNumber: '1001' },
      { employee: colleague, legalEntity: pl, location: warsawSite, startDate: '2015-03-02', personnelNumber: '2001' },
    ],
  })
  await fakeHolder('working-time@1', { records: [] })
})

/** The failed trigger runs queued since `since`: each test sees only its own. */
const failedRuns = async (since: string) => (await hr.triggers.runs({ limit: 500 })).filter((r) => r.status === 'failed' && r.createdAt >= since).map((r) => `${r.trigger}: ${r.error}`)
const dayOf = async (person: string, date: string) => ((await hr.collection('days').list({ where: { person, date }, limit: 1 })) as unknown as DayRow[])[0]

describe('hours from before the country pack’s first day', () => {
  it('[S166] HR records a Polish person’s hours of 2018 and 2022 from the archive: each workday is computed, no follow-up fails', async () => {
    const since = new Date().toISOString()
    const days = ['2018-03-05', '2022-11-14']
    await Promise.all(days.map((d) => hr.action('saveEntry', { person: people.colleague.id, start: warsaw(d, '07:00'), end: warsaw(d, '17:00'), reason: 'From the archive' })))
    await settle()
    expect(await failedRuns(since)).toEqual([])
    // Poland's 15-minute break counts as work time, so all 10 hours are worked.
    expect((await Promise.all(days.map((d) => dayOf(people.colleague.id, d)))).map((d) => d?.workedMinutes)).toEqual([600, 600])
  })

  it('[S167] HR records a German person’s hours of 2019 from the archive: the workday is computed with the earliest German values', async () => {
    const since = new Date().toISOString()
    await hr.action('saveEntry', { person: people.employee.id, start: berlin('2019-05-06', '07:00'), end: berlin('2019-05-06', '19:00'), reason: 'From the archive' })
    await settle()
    expect(await failedRuns(since)).toEqual([])
    const day = await dayOf(people.employee.id, '2019-05-06')
    expect(day?.findings.map((f) => f.rule)).toEqual(expect.arrayContaining(['de.G1.daily-max', 'de.G2.break']))
  })
})
