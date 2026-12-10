import { beforeAll, describe, expect, it } from 'vitest'
import { addDays, weekday } from '../rules/core'
import { as, daysAgo, hr, hrCore, people, settle, warsaw, type DayRow } from './helpers'

beforeAll(async () => {
  await hrCore()
})

const dayOf = async (persona: Parameters<typeof as>[0], person: string, date: string): Promise<DayRow | undefined> => ((await as(persona).collection('days').list({ where: { person, date }, limit: 5 })) as unknown as DayRow[])[0]

/** The Sunday on or before a day. */
const sundayBefore = (day: string) => addDays(day, -(weekday(day) % 7))

/** The Monday to Friday on or before a day. */
const weekdayBefore = (day: string) => (weekday(day) <= 5 ? day : addDays(day, 5 - weekday(day)))

describe('checks over longer windows and the protected groups (legal review 2026-12-10)', () => {
  it('[S150] four Sundays in a row worked in Poland warn on the fourth, though the first three lie more than two weeks back (art. 151¹² KP)', async () => {
    // Days 70–91 back are used by no other test of the colleague.
    const last = sundayBefore(daysAgo(70))
    const sundays = [21, 14, 7, 0].map((n) => addDays(last, -n))
    // In the order they were worked: a day saved before an earlier one is counted again by the nightly run of the last 45 days.
    const save = (day: string) => hr.action('saveEntry', { person: people.colleague.id, start: warsaw(day, '08:00'), end: warsaw(day, '12:00'), reason: 'From the paper sheet' })
    for (const day of sundays.slice(0, 3)) await save(day)
    await settle()
    await save(last)
    await settle()
    expect((await dayOf('admin', people.colleague.id, last))?.findings.map((f) => f.rule)).toContain('pl.PL38.free-sunday')
    expect((await dayOf('admin', people.colleague.id, sundays[2]!))?.findings.map((f) => f.rule)).not.toContain('pl.PL38.free-sunday')
  })

  it('[S151] a young worker in Poland with five hours and no break: HR and the person learn of the 30 minutes art. 202 § 3 KP asks, nothing is deducted, the manager sees nothing', async () => {
    // A weekday 95–100 days back, used by no other test of the colleague.
    const day = weekdayBefore(daysAgo(95))
    await hr.action('setFlag', { person: people.colleague.id, kind: 'under-18', from: day, to: day })
    await hr.action('saveEntry', { person: people.colleague.id, start: warsaw(day, '08:00'), end: warsaw(day, '13:00'), breakMinutes: 0, reason: 'From the paper sheet' })
    await settle()
    const own = await dayOf('colleague', people.colleague.id, day)
    expect(own).toMatchObject({ workedMinutes: 300, deductedMinutes: 0 })
    const missing = own?.hrFindings?.find((f) => f.rule === 'pl.PL39.youth-break') as { rule: string; data?: Record<string, number> } | undefined
    expect(missing?.data).toMatchObject({ needed: 30, taken: 0 })
    const seen = await dayOf('manager', people.colleague.id, day)
    expect(seen?.findings ?? []).toEqual([])
    expect(seen?.hrFindings ?? null).toBeNull()
  })
})

describe('Sundays entered out of order (art. 151¹² KP)', () => {
  // What the latest Sunday shows after each step; the steps run once, as HR would take them.
  const seen: { alone: string[]; complete: string[]; withdrawn: string[] } = { alone: [], complete: [], withdrawn: [] }
  beforeAll(async () => {
    // Days 105–126 back are used by no other test of the colleague.
    const last = sundayBefore(daysAgo(105))
    const sundays = [21, 14, 7, 0].map((n) => addDays(last, -n))
    const save = async (day: string) => (await hr.action<{ id: string }>('saveEntry', { person: people.colleague.id, start: warsaw(day, '08:00'), end: warsaw(day, '12:00'), reason: 'From the paper sheet' })).id
    const rules = async () => (await dayOf('admin', people.colleague.id, last))?.findings.map((f) => f.rule) ?? []
    // The latest Sunday first: when it is counted, the three before it are not in yet.
    await save(last)
    await settle()
    seen.alone = await rules()
    const earlier: string[] = []
    for (const day of sundays.slice(0, 3)) earlier.push(await save(day))
    await settle()
    seen.complete = await rules()
    await hr.action('withdrawEntry', { id: earlier[0]!, reason: 'Not worked after all' })
    await settle()
    seen.withdrawn = await rules()
  }, 60_000)

  it('[S155] as HR backfills a month, the latest Sunday warns once the three before it are in, and no longer once one of them is withdrawn', () => {
    expect(seen.alone).not.toContain('pl.PL38.free-sunday')
    expect(seen.complete).toContain('pl.PL38.free-sunday')
    expect(seen.withdrawn).not.toContain('pl.PL38.free-sunday')
  })
})
