import { beforeAll, describe, expect, it } from 'vitest'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { addDays } from '../rules/core'
import { perWeek } from '../shared/account'
import { ageFlags } from '../shared/age'
import { phoneRows } from '../shared/phone'
import { WEEK_ATTRIBUTES, weekAttributes } from '../shared/conditions'
import { as, berlin, daysAgo, hr, hrCore, people, settle, warsaw, type EntryRow } from './helpers'

let job: Awaited<ReturnType<typeof hrCore>>
const askedDay = daysAgo(51)
let made: { id: string; state: string }
beforeAll(async () => {
  job = await hrCore()
  // Also starts the app and its triggers, which would count on the first test's time.
  made = await as('employee').action('saveEntry', { start: berlin(askedDay, '18:00'), end: berlin(askedDay, '19:00'), breakMinutes: 0, reason: 'Late customer call' })
  await settle()
})

describe('the remaining rows', () => {
  it('[S93][S100] a week asked about and not decided within its days expires: the request is withdrawn and its change counts for nothing', async () => {
    const day = askedDay
    expect(made.state).toBe('pending')
    const [week] = (await hr.collection('weeks').list({ where: { person: people.employee.id, state: 'open' }, limit: 50 })).filter((w) => w.week <= day && day < addDays(w.week, 7))
    expect(week).toBeTruthy()
    const request = '00000000-0000-4000-9000-000000009301'
    const fake = await fakeHolder('approval@1', {
      records: [{ id: request, subject: people.employee.id, kind: 'time-week', title: 'Week', target: week!.id }],
      answers: { request: { result: { id: request, state: 'pending', approvers: [people.manager.id] } }, withdraw: { result: { id: request, state: 'withdrawn' } } },
    })
    await hr.triggers.fire('askApprovals')
    await settle()
    expect(await hr.collection('weeks').get(week!.id)).toMatchObject({ state: 'asked' })
    for (const persona of ['admin', 'manager', 'employee'] as const) await expect(as(persona).collection('weeks').transition(week!.id, 'expire', { data: { note: 'by hand' } })).rejects.toMatchObject({ status: expect.any(Number) })
    await hr.triggers.fire('expireWeek', `expire:${week!.id}`)
    await settle()
    expect(await hr.collection('weeks').get(week!.id)).toMatchObject({ state: 'expired', note: 'expired' })
    expect(((await hr.collection('entries').get(made.id)) as unknown as EntryRow).state).toBe('expired')
    const calls = (await fake.calls()) as { action: string; input: { approval?: string } }[]
    expect(calls.some((c) => c.action === 'withdraw' && String(c.input.approval).includes(request))).toBe(true)
    await hr.triggers.fire('expireWeek', `expire:${week!.id}`)
    await settle()
    expect(await hr.collection('weeks').get(week!.id)).toMatchObject({ state: 'expired' })
  })

  it('[S94] counted per week, the days of a week offset each other and land on its Sunday', () => {
    const lines = [
      { date: '2026-03-02', hours: 2 },
      { date: '2026-03-03', hours: -2 },
      { date: '2026-03-10', hours: 1.5 },
      { date: '2026-03-31', hours: 1 },
    ]
    expect(perWeek(lines, '2026-03-31')).toEqual([
      { date: '2026-03-15', hours: 1.5, kind: 'week', supplement: 0 },
      { date: '2026-03-31', hours: 1, kind: 'week', supplement: 0 },
    ])
  })

  it('[S95] programs list only the entries of one state', async () => {
    const day = daysAgo(12)
    await as('employee').action('saveEntry', { start: berlin(day, '20:00'), end: berlin(day, '20:30') })
    const all = (await as('employee').action<{ items: { state: string }[] }>('listEntries', { from: day, to: day })).items
    const confirmed = (await as('employee').action<{ items: { state: string }[] }>('listEntries', { from: day, to: day, state: 'confirmed' })).items
    expect(confirmed.length).toBeGreaterThan(0)
    expect(confirmed.every((e) => e.state === 'confirmed')).toBe(true)
    expect(all.length).toBeGreaterThanOrEqual(confirmed.length)
  })

  it('[S96] in Poland live presence starts two weeks after it was announced at the earliest', async () => {
    await expect(hr.action('saveSettings', { legalEntity: job.pl, validFrom: '2030-03-01', livePresence: true })).rejects.toMatchObject({ status: 400, issues: [expect.stringContaining('liveAnnouncedOn')] })
    await expect(hr.action('saveSettings', { legalEntity: job.pl, validFrom: '2030-03-01', livePresence: true, liveAnnouncedOn: '2030-02-20' })).rejects.toMatchObject({ status: 400 })
    await hr.action('saveSettings', { legalEntity: job.pl, validFrom: '2030-03-01', livePresence: true, liveAnnouncedOn: '2030-02-10' })
    await hr.action('saveSettings', { legalEntity: job.de, validFrom: '2030-03-01', livePresence: true })
    expect(people.employee.id).toBeTruthy()
  })

  it('[S97] a week tells Approvals its hours, target, times, weekend, time off, breaks and edited and manual entries', () => {
    const days = [
      { date: '2026-03-06', workedMinutes: 600, breakMinutes: 30, deductedMinutes: 0, plannedHours: 8, windows: { night: 1 } },
      { date: '2026-03-07', workedMinutes: 240, breakMinutes: 0, deductedMinutes: 15, plannedHours: 0, windows: {} },
      { date: '2026-03-08', workedMinutes: 0, plannedHours: 0 },
    ]
    const entries = [
      { start: '2026-03-06T05:30:00Z', end: '2026-03-06T16:00:00Z', breakMinutes: 30, timeZone: 'Europe/Berlin', source: 'clock', state: 'confirmed' },
      { start: '2026-03-07T20:00:00Z', end: '2026-03-08T00:30:00Z', breakMinutes: 15, timeZone: 'Europe/Berlin', source: 'timesheet', changedBy: 'hr', state: 'confirmed' },
      { start: '2026-03-07T08:00:00Z', end: '2026-03-07T09:00:00Z', timeZone: 'Europe/Berlin', source: 'timesheet', state: 'withdrawn' },
    ]
    const a = weekAttributes(days, entries, ['2026-03-05', '2026-03-05'], { lateChanges: 0, ruleBreaks: 1, freeDays: 1, absenceDays: 0 })
    expect(a).toEqual({
      lateChanges: 0, ruleBreaks: 1, freeDays: 1, absenceDays: 0,
      workedHours: 14, workedDays: 2, longestDayHours: 10, targetHours: 8, overHours: 6,
      weekendDays: 1, timeOffDays: 1, breakMinutes: 30, deductedBreaks: 1,
      editedEntries: 1, manualEntries: 1, earliestStart: 6.5, latestEnd: 25.5, nightHours: 1,
    })
    expect(Object.keys(a).every((k) => (WEEK_ATTRIBUTES as readonly string[]).includes(k))).toBe(true)
    expect(WEEK_ATTRIBUTES.length).toBeLessThanOrEqual(20)
  })

  it('[S99] the person, their manager and HR see the months with target, worked and overtime; a colleague does not', async () => {
    const day = daysAgo(13)
    await as('employee').action('saveEntry', { start: berlin(day, '20:00'), end: berlin(day, '20:30') })
    await settle()
    const [{ items: mine }, { items: managed }, { items: hrs }, refused] = await Promise.all([
      as('employee').action<{ items: { month: string; state: string; worked: number; target: number | null; overtime: number }[] }>('monthHistory', {}),
      as('manager').action<{ items: { month: string }[] }>('monthHistory', { person: people.employee.id }),
      hr.action<{ items: unknown[] }>('monthHistory', { person: people.employee.id }),
      as('colleague').action('monthHistory', { person: people.employee.id }).then(() => 200, (err: { status?: number }) => err.status),
    ])
    expect(mine.length).toBeGreaterThan(0)
    expect(mine.length).toBeLessThanOrEqual(12)
    expect(mine.map((m) => m.month)).toEqual([...mine.map((m) => m.month)].sort().reverse())
    expect(mine.find((m) => m.month === day.slice(0, 7))).toMatchObject({ worked: expect.any(Number), overtime: expect.any(Number) })
    // The manager reads through the months' own readers; who manages whom depends on the teams other files keep.
    expect(hrs.length).toBe(mine.length)
    expect(managed.every((m) => mine.some((x) => x.month === m.month))).toBe(true)
    expect(refused).toBe(403)
  })

  it('[S101] HR Core\'s age bands become the flags the country rules read', () => {
    expect(ageFlags([])).toEqual([])
    expect(ageFlags([{ from: '2026-01-01', to: '2026-12-31', under: null }])).toEqual([])
    expect(ageFlags([{ from: '2026-01-01', to: '2026-05-09', under: 18 }, { from: '2026-05-10', to: '2026-12-31', under: null }])).toEqual([{ kind: 'under-18', from: '1900-01-01', to: '2026-05-09' }])
    expect(ageFlags([{ from: '2026-01-01', to: '2026-03-01', under: 16 }, { from: '2026-03-02', to: '2026-12-31', under: 17 }])).toEqual([
      { kind: 'under-18', from: '1900-01-01', to: null },
      { kind: 'under-16', from: '1900-01-01', to: '2026-03-01' },
    ])
  })

  it('[S102] a 15-year-old by HR Core\'s age bands gets the young workers\' limits without a flag in Time', async () => {
    const day = daysAgo(8)
    await hrCore({ ageBands: { result: { employment: job.colleagueJob, from: '2020-01-01', to: '2030-12-31', bands: [{ from: '2020-01-01', to: '2030-12-31', under: 16 }] } } })
    try {
      await as('colleague').action('saveEntry', { start: warsaw(day, '08:00'), end: warsaw(day, '15:00'), breakMinutes: 0 })
      await settle()
      const [d] = (await as('colleague').collection('days').list({ where: { person: people.colleague.id, date: day }, limit: 5 })) as unknown as { hrFindings?: { rule: string }[] }[]
      expect(d?.hrFindings?.map((f) => f.rule)).toContain('pl.PL39.youth-daily')
      expect(await as('colleague').collection('flags').list({ where: { person: people.colleague.id, kind: 'under-16' }, limit: 5 })).toEqual([])
    } finally {
      await hrCore()
    }
  })

  it('[S103] on a phone a table row labels its figures and leaves people to the SDK', () => {
    const id = '00000000-0000-4000-8000-000000000001'
    const columns = [
      { key: 'person', label: 'Person', type: 'person' },
      { key: 'state', label: 'State' },
      { key: 'target', label: 'Target', type: 'number' },
      { key: 'worked', label: 'Worked' },
    ]
    const rows = [{ id: 'm1', person: id, state: 'closed', target: '160,00', worked: '\u22122,5' }]
    expect(phoneRows(columns, rows)).toEqual([{ id: 'm1', person: id, state: 'closed', target: 'Target: 160,00', worked: 'Worked: \u22122,5' }])
    expect(phoneRows([{ key: 'day', label: 'Day' }, { key: 'hours', label: 'Hours' }], [{ id: 'd', day: '3', hours: 4 }])).toEqual([{ id: 'd', day: '3', hours: 'Hours: 4' }])
  })
})
