import { createTestClient, fakeHolder, TEST_APPS } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import app from '../openbase.app'
import { oldestOpenCredit } from '../server/account'
import { settle as settleOwed, type OwedDay } from '../shared/owed'
import { berlin, berlinYesterday, daysAgo, entities, hr, people, settle, warsaw } from './helpers'

/**
 * The pack results the core uses: days off owed, people whose hours are only
 * offered, overtime findings and supplements, the time-off ratio. This file's
 * HR Core: the admin works for the German GmbH, the member for the Polish
 * company; every other file sets HR Core again.
 */
type DayRow = { date: string; owed: OwedDay[]; owedOpen: number; missing?: boolean }
type Balance = { employment: string; hours: number; findings: { rule: string }[] }

const leave = createTestClient(app, { app: 'caller' })
const lastMonth = (() => {
  const d = new Date()
  d.setUTCDate(1)
  d.setUTCMonth(d.getUTCMonth() - 1)
  return d.toISOString().slice(0, 7)
})()
const dayA = `${lastMonth}-05`
const dayB = `${lastMonth}-06`
const yesterday = daysAgo(1)
/** A Sunday four weeks back: its fortnight around lies in the past. */
const sunday = (() => {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() - 28 - d.getUTCDay())
  return d.toISOString().slice(0, 10)
})()

let deJob = ''
let plJob = ''
let pl = ''
beforeAll(async () => {
  const le = await entities()
  pl = le.pl
  const locs = await fakeHolder('location@1', {
    records: [
      { name: 'Berlin', country: 'DE', legalEntity: le.de, timeZone: 'Europe/Berlin' },
      { name: 'Warsaw', country: 'PL', legalEntity: le.pl, timeZone: 'Europe/Warsaw' },
    ],
  })
  const emps = await fakeHolder('employee@1', {
    records: [
      { firstName: 'Ada', lastName: 'Admin', account: people.admin.id },
      { firstName: 'Mia', lastName: 'Member', account: people.member.id },
    ],
  })
  const jobs = await fakeHolder('employment@1', {
    records: [
      { employee: emps.refs[0]!, legalEntity: le.de, location: locs.refs[0]!, startDate: '2020-01-01', personnelNumber: '3001' },
      { employee: emps.refs[1]!, legalEntity: le.pl, location: locs.refs[1]!, startDate: `${lastMonth}-01`, personnelNumber: '3002' },
    ],
  })
  ;[deJob, plJob] = jobs.refs as [string, string]
  await fakeHolder('working-time@1', {
    records: [{ employment: plJob, validFrom: '2020-01-01', kind: 'fixed', weeklyHours: 40, daysPerWeek: 5, fte: 1 }],
    answers: {
      personDays: {
        result: {
          employment: plJob,
          from: `${lastMonth}-01`,
          to: yesterday,
          total: 24,
          days: [
            { date: dayA, hours: 8, scheduled: 8, reason: 'working' },
            { date: dayB, hours: 8, scheduled: 8, reason: 'working' },
            { date: yesterday, hours: 8, scheduled: 8, reason: 'working' },
          ],
        },
      },
    },
  })
  await hr.action('saveEntry', { person: people.member.id, start: warsaw(dayA, '08:00'), end: warsaw(dayA, '18:00'), reason: 'From the paper sheet' })
  await hr.action('saveEntry', { person: people.member.id, start: warsaw(dayB, '08:00'), end: warsaw(dayB, '16:00'), reason: 'From the paper sheet' })
  await settle()
})

const daysOf = async (person: string, date: string): Promise<DayRow[]> => (await hr.collection('days').list({ where: { person, date }, limit: 5 })) as never

describe('days off owed', () => {
  it('[S70] work on a Sunday owes a rest day, given on the first free weekday of its fortnight', async () => {
    await hr.action('saveEntry', { start: berlin(sunday, '08:00'), end: berlin(sunday, '12:00'), reason: 'Trade fair setup' })
    await settle()
    const [day] = await daysOf(people.admin.id, sunday)
    expect(day!.owed).toEqual([expect.objectContaining({ kind: 'rest-day', rule: 'de.G5.sunday-rest', state: 'given' })])
    expect(day!.owedOpen).toBe(0)
  })

  it('[S71] what is owed stays open in its span, then becomes overdue; a Polish day off counts only when given', () => {
    const owed: OwedDay = { kind: 'rest-day', rule: 'de.G5.sunday-rest', because: '2026-03-08', from: '2026-02-23', to: '2026-03-21', state: 'open' }
    const allWorked = new Set(['2026-02-23', '2026-02-24', '2026-02-25', '2026-02-26', '2026-02-27', '2026-02-28', '2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06', '2026-03-07', '2026-03-09', '2026-03-10', '2026-03-11', '2026-03-12', '2026-03-13', '2026-03-14', '2026-03-16', '2026-03-17', '2026-03-18', '2026-03-19', '2026-03-20', '2026-03-21'])
    const none = { worked: allWorked, plan: new Map(), absent: new Set<string>() }
    expect(settleOwed(owed, none, '2026-03-15').state).toBe('open')
    expect(settleOwed(owed, none, '2026-03-22').state).toBe('overdue')
    const dayOff: OwedDay = { kind: 'day-off', rule: 'pl.PL38.sunday-day-off', because: '2026-03-08', from: '2026-03-02', to: '2026-03-14', state: 'open', supplement: 100 }
    const plan = new Map([['2026-03-10', { hours: 8, reason: 'working' }]])
    expect(settleOwed(dayOff, { worked: new Set(), plan, absent: new Set() }, '2026-03-20').state).toBe('overdue')
    expect(settleOwed(dayOff, { worked: new Set(), plan, absent: new Set(['2026-03-10']) }, '2026-03-20')).toMatchObject({ state: 'given', givenOn: '2026-03-10' })
  })
})

describe('people whose hours are only offered', () => {
  it('[S72] the morning reminder skips them, and still reminds the others', async () => {
    const yesterday = berlinYesterday()
    await hr.action('setFlag', { person: people.member.id, kind: 'exempt-from-hour-records', from: '2020-01-01' })
    await fakeHolder('working-time@1', {
      records: [{ employment: deJob, validFrom: '2020-01-01', kind: 'fixed', weeklyHours: 40, daysPerWeek: 5, fte: 1 }],
      answers: { personDays: { result: { employment: deJob, from: yesterday, to: yesterday, total: 8, days: [{ date: yesterday, hours: 8, scheduled: 8, reason: 'working' }] } } },
    })
    await hr.triggers.fire('remindMissing')
    await settle()
    expect((await daysOf(people.member.id, yesterday)).filter((d) => d.missing)).toEqual([])
    expect((await daysOf(people.admin.id, yesterday)).filter((d) => d.missing)).toHaveLength(1)
  })
})

describe('overtime findings, supplements and the time-off ratio', () => {
  it('[S73][S74] Polish overtime shows above the cap, and the closed month splits it by supplement', async () => {
    await fakeHolder('working-time@1', {
      records: [{ employment: plJob, validFrom: '2020-01-01', kind: 'fixed', weeklyHours: 40, daysPerWeek: 5, fte: 1 }],
      answers: {
        personDays: {
          result: { employment: plJob, from: `${lastMonth}-01`, to: yesterday, total: 16, days: [{ date: dayA, hours: 8, scheduled: 8, reason: 'working' }, { date: dayB, hours: 8, scheduled: 8, reason: 'working' }] },
        },
      },
    })
    await hr.action('saveSettings', { legalEntity: pl, validFrom: '2020-01-01', upperCap: 1 })
    await settle()
    const { items } = await hr.action<{ items: Balance[] }>('myBalances', { people: [people.member.id] })
    const b = items.find((x) => x.employment === plJob)!
    expect(b.hours).toBe(2)
    expect(b.findings.map((f) => f.rule)).toContain('time.balance-above-cap')
    const [m] = (await hr.collection('months').list({ where: { person: people.member.id, month: lastMonth }, limit: 5 })) as unknown as { id: string }[]
    await hr.action('closeMonth', { month: m!.id, reason: 'Payroll run' })
    const closed = (await hr.collection('months').get(m!.id)) as unknown as { totals: { supplements: Record<string, number>; findings: { rule: string }[] } }
    expect(closed.totals.supplements).toEqual({ '50': 2 })
    const made = await hr.action<{ id: string }>('exportMonth', { legalEntity: pl, month: lastMonth })
    const row = (await hr.collection('exports').get(made.id)) as unknown as { file: { id: string } }
    expect(await (await hr.files.download(row.file.id)).text()).toContain('Overtime at 50 %')
  })

  it('[S75] time off the employer sets in Poland takes 1 hour off the account for 1.5 hours off', async () => {
    await hr.action('allowApp', { app: TEST_APPS.caller.id, allowed: true })
    const drawn = await leave.action<{ id: string; balance: number }>('drawTimeOff', { employment: plJob, hours: 3, date: yesterday, source: 'absence@1:leave:pl-1', by: 'employer' })
    expect(drawn.balance).toBe(0)
    const booking = (await hr.collection('account').get(drawn.id)) as unknown as { hours: number; factor: number }
    expect(booking).toMatchObject({ hours: -2, factor: 1.5 })
    await leave.action('releaseTimeOff', { source: 'absence@1:leave:pl-1' })
  })

  it('[S76] account hours stay open from their oldest day, the hours taken out counted against the oldest first', () => {
    expect(oldestOpenCredit([{ date: '2025-01-31', hours: 5 }, { date: '2025-06-30', hours: 4 }, { date: '2025-08-01', hours: -5 }])).toBe('2025-06-30')
    expect(oldestOpenCredit([{ date: '2025-01-31', hours: 5 }, { date: '2025-08-01', hours: -5 }])).toBeNull()
  })
})
