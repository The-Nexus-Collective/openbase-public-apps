import { fakeHolder } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import { sweepPage, type Sweep } from '../server/months'
import type { Ctx } from '../server/model'
import { berlin, entities, hr, people, settle, warsaw } from './helpers'

/**
 * The nightly retention behind many records still kept (OPEN-236): the
 * colleague works for the Polish company and keeps her hours ten years after
 * the employment's last year; the member left the German GmbH at the end of
 * 2023, so his hours of that year are due since 2026 (two years after their year). The fakes here are this
 * file's own; every other file sets HR Core again.
 */
const LEAVER_DAY = '2023-06-01'
const KEPT_DAY = '2023-03-01'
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

type Row = { id: string; person: string; workday?: string; date?: string }

function sweptStore(entries: Row[], days: Row[]) {
  const timers: { data: Sweep }[] = []
  const rowsOf = (name: string) => (name === 'entries' ? entries : days)
  const ctx = {
    db: {
      collection: (name: string) => ({
        window: async (q: { where: { workday: { lt: string } }; orderBy: { field: 'workday' }; limit: number; after?: string }) => {
          const all = rowsOf(name).filter((r) => (r.workday ?? '') < q.where.workday.lt).sort((a, b) => (a.workday ?? '').localeCompare(b.workday ?? '') || a.id.localeCompare(b.id))
          const from = q.after ? all.findIndex((r) => r.id === q.after) + 1 : 0
          const items = all.slice(from, from + q.limit)
          return { items, hasAfter: from + q.limit < all.length, after: items.at(-1)?.id }
        },
        list: async (q: { where: { person: string; date: string } }) => rowsOf(name).filter((r) => r.person === q.where.person && r.date === q.where.date),
        delete: async (id: string) => void rowsOf(name).splice(rowsOf(name).findIndex((r) => r.id === id), 1),
        purge: async () => undefined,
      }),
    },
    timers: { set: async (t: { data: Sweep }) => void timers.push(t) },
  } as unknown as Ctx
  return { ctx, timers }
}

describe('the nightly retention reaches every expired record (OPEN-236)', () => {
  it('[S139] a full page of entries still kept leaves its cursor behind them: the run after it reaches the expired entry and its workday', async () => {
    const entries: Row[] = [
      { id: 'k1', person: 'kept', workday: '2023-03-01' },
      { id: 'k2', person: 'kept', workday: '2023-03-02' },
      { id: 'k3', person: 'kept', workday: '2023-03-03' },
      { id: 'l1', person: 'leaver', workday: LEAVER_DAY },
    ]
    const days: Row[] = [{ id: 'd1', person: 'kept', date: '2023-03-01' }, { id: 'd2', person: 'leaver', date: LEAVER_DAY }]
    const { ctx, timers } = sweptStore(entries, days)
    const due = async (person: string) => person === 'leaver'

    await sweepPage(ctx, { collection: 'entries', cutoff: '2024-01-01' }, due, 2)
    expect(entries.map((e) => e.id)).toEqual(['k1', 'k2', 'k3', 'l1'])
    expect(timers).toHaveLength(1)

    await sweepPage(ctx, timers[0]!.data, due, 2)
    expect(entries.map((e) => e.id)).toEqual(['k1', 'k2', 'k3'])
    expect(days.map((d) => d.id)).toEqual(['d1'])
    expect(timers).toHaveLength(1)
  })

  it('[S139] old entries of a Polish employee still kept do not hold back a German leaver’s expired workday and week', async () => {
    await Promise.all(['14:00', '15:00'].map((from, i) => hr.action('saveEntry', { person: people.colleague.id, start: warsaw(KEPT_DAY, from), end: warsaw(KEPT_DAY, ['14:30', '15:30'][i]!), reason: 'From the archive' })))
    // Eleven hours without a break: the day's warnings make it an exception of its week.
    await hr.action('saveEntry', { person: people.member.id, start: berlin(LEAVER_DAY, '07:00'), end: berlin(LEAVER_DAY, '18:00'), reason: 'From the archive' })
    await settle()
    expect(await daysOf(people.member.id, LEAVER_DAY)).toHaveLength(1)
    // The week is a record of its own, swept by its own date.
    expect(await weeksOf(people.member.id, LEAVER_WEEK)).toHaveLength(1)

    await hr.triggers.fire('retention')
    await settle()
    // The entry itself stays until the collection's own floor of two years from its creation has passed; its workday goes now.
    expect(await daysOf(people.member.id, LEAVER_DAY)).toEqual([])
    expect(await weeksOf(people.member.id, LEAVER_WEEK)).toEqual([])
    expect(await daysOf(people.colleague.id, KEPT_DAY)).toHaveLength(1)
  })
})
