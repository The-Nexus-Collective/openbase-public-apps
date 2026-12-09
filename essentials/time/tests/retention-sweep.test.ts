import { fakeHolder } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import { berlin, entities, hr, people, settle, warsaw } from './helpers'

/**
 * The nightly retention behind many records still kept (OPEN-236): the
 * colleague works for the Polish company and keeps her hours ten years after
 * the employment's last year; the member left the German GmbH at the end of
 * 2023, so his hours of that year are due since 2026 (two years after their year). The fakes here are this
 * file's own; every other file sets HR Core again.
 */
const LEAVER_DAY = '2023-06-01'
const KEPT_DAYS = 21
const PER_DAY = 10
// Afternoons: the colleague's mornings of 2023 belong to the payroll sync's test (S128).

beforeAll(async () => {
  const { de, pl } = await entities()
  const [berlinSite, warsawSite] = (await fakeHolder('location@1', {
    records: [
      { name: 'Berlin', country: 'DE', legalEntity: de, timeZone: 'Europe/Berlin' },
      { name: 'Warsaw', country: 'PL', legalEntity: pl, timeZone: 'Europe/Warsaw' },
    ],
  })).refs as [string, string]
  const [colleague, member] = (await fakeHolder('employee@1', {
    records: [
      { firstName: 'Cora', lastName: 'Colleague', account: people.colleague.id },
      { firstName: 'Lars', lastName: 'Leaver', account: people.member.id },
    ],
  })).refs as [string, string]
  await fakeHolder('employment@1', {
    records: [
      { employee: colleague, legalEntity: pl, location: warsawSite, startDate: '2021-01-01', personnelNumber: '2001' },
      { employee: member, legalEntity: de, location: berlinSite, startDate: '2018-01-01', exitDate: '2023-12-31', personnelNumber: '1009' },
    ],
  })
  await fakeHolder('working-time@1', { records: [] })
})

const daysOf = async (person: string, date: string) => hr.collection('days').list({ where: { person, date }, limit: 5 })
const weeksOf = async (person: string, week: string) => hr.collection('weeks').list({ where: { person, week }, limit: 5 })
const LEAVER_WEEK = '2023-05-29'

describe('the nightly retention reaches every expired record (OPEN-236)', () => {
  it('[S139] more than 200 old entries of a Polish employee still kept do not hold back a German leaver’s expired workday and week', async () => {
    const kept = Array.from({ length: KEPT_DAYS }, (_, i) => `2023-03-${String(i + 1).padStart(2, '0')}`)
    for (const day of kept) {
      await Promise.all(Array.from({ length: PER_DAY }, (_, i) => {
        const from = 14 * 60 + i * 30
        const at = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
        return hr.action('saveEntry', { person: people.colleague.id, start: warsaw(day, at(from)), end: warsaw(day, at(from + 25)), reason: 'From the archive' })
      }))
      // A day at a time: 210 workday runs queued at once outlast one settle on a slower machine.
      await settle()
    }
    // Eleven hours without a break: the day's warnings make it an exception of its week.
    await hr.action('saveEntry', { person: people.member.id, start: berlin(LEAVER_DAY, '07:00'), end: berlin(LEAVER_DAY, '18:00'), reason: 'From the archive' })
    await settle()
    expect((await hr.collection('entries').list({ where: { person: people.colleague.id, workday: { lt: '2023-04-01' } }, limit: 500 })).length).toBeGreaterThan(200)
    expect(await daysOf(people.member.id, LEAVER_DAY)).toHaveLength(1)
    // The week is a record of its own, swept by its own date.
    expect(await weeksOf(people.member.id, LEAVER_WEEK)).toHaveLength(1)

    await hr.triggers.fire('retention')
    await settle()
    // The entry itself stays until the collection's own floor of two years from its creation has passed; its workday goes now.
    expect(await daysOf(people.member.id, LEAVER_DAY)).toEqual([])
    expect(await weeksOf(people.member.id, LEAVER_WEEK)).toEqual([])
    expect(await daysOf(people.colleague.id, kept[0]!)).toHaveLength(1)
    expect((await hr.triggers.runs({ trigger: 'continueRun', limit: 20 })).some((r) => r.status === 'done')).toBe(true)
  }, 180_000)
})
