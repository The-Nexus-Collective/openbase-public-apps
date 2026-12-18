import { createTestClient, fakeHolder, TEST_APPS } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import app from '../openbase.app'
import { figuresOf, lastClosedMonth } from '../server/payroll'
import { as, entities, hr, inZone, people } from './helpers'

/**
 * Time's month for payroll (T15, P3, P8): `time-month@1` on `payrollMonths`,
 * for the colleague at the Polish company in a month long past that no other
 * file touches. The fakes are this file's own; every other file sets HR Core
 * again.
 */

/** Payroll data, calling as itself once HR names it. */
const payroll = createTestClient(app, { app: 'caller' })
const PAYROLL = TEST_APPS.caller

type PayrollRow = Record<string, unknown> & { id: string; key: string; state: string; employment: string; month: string }

const month = (() => {
  const d = new Date()
  d.setUTCDate(1)
  d.setUTCMonth(d.getUTCMonth() - 17)
  return d.toISOString().slice(0, 7)
})()
const days = (() => {
  const out: string[] = []
  for (let d = new Date(`${month}-01T00:00:00Z`); d.toISOString().slice(0, 7) === month; d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10))
  return out
})()
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay()
const sunday = days.filter((d) => weekday(d) === 0)[1]!
const tuesday = days.find((d) => d > sunday && weekday(d) === 2)!
const workdays = days.filter((d) => weekday(d) >= 1 && weekday(d) <= 5).length

let job = ''
let pl = ''
beforeAll(async () => {
  const legal = await entities()
  pl = legal.pl
  const warsaw = (await fakeHolder('location@1', { records: [{ name: 'Warsaw', country: 'PL', legalEntity: pl, timeZone: 'Europe/Warsaw' }] })).refs[0]!
  const employee = (await fakeHolder('employee@1', { records: [{ firstName: 'Cora', lastName: 'Colleague', account: people.colleague.id }] })).refs[0]!
  job = (await fakeHolder('employment@1', { records: [{ employee, legalEntity: pl, location: warsaw, startDate: '2020-01-01', personnelNumber: '2001' }] })).refs[0]!
  const plan = days.map((date) => (weekday(date) >= 1 && weekday(date) <= 5 ? { date, hours: 8, scheduled: 8, reason: 'working' } : { date, hours: 0, scheduled: 0, reason: 'day-off' }))
  await fakeHolder('working-time@1', {
    records: [{ employment: job, validFrom: '2020-01-01', kind: 'fixed', weeklyHours: 40, daysPerWeek: 5, fte: 1 }],
    answers: { personDays: { result: { employment: job, from: days[0], to: days.at(-1), total: workdays * 8, days: plan } } },
  })
  // Four hours on a Sunday without a day off, and ten hours on a Tuesday: two of them overtime at 50 %.
  await hr.action('saveEntry', { person: people.colleague.id, start: inZone(sunday, '08:00', 'Europe/Warsaw'), end: inZone(sunday, '12:00', 'Europe/Warsaw'), reason: 'From the paper sheet' })
  await hr.action('saveEntry', { person: people.colleague.id, start: inZone(tuesday, '07:00', 'Europe/Warsaw'), end: inZone(tuesday, '17:30', 'Europe/Warsaw'), breakMinutes: 30, reason: 'From the paper sheet' })
  await hr.triggers.settle()
})

/** Empty fields are left out of a record: none of these may carry a value. */
const blank = (row: Record<string, unknown> | undefined, keys: string[]) => keys.filter((k) => row?.[k] !== undefined && row?.[k] !== null)

const record = async (client = hr): Promise<PayrollRow | undefined> => ((await client.collection('payrollMonths').list({ where: { employment: job, month }, limit: 5 })) as unknown as PayrollRow[])[0]
const monthRecord = async () => ((await hr.collection('months').list({ where: { person: people.colleague.id, month }, limit: 5 })) as unknown as { id: string; employment: string | null }[]).find((m) => m.employment === job)!

describe('the month for payroll (time-month@1)', () => {
  it('[S105] every month of an employment has a payroll record, open and without hours until it closes', async () => {
    const open = await record()
    expect(open).toMatchObject({ person: people.colleague.id, employment: job, legalEntity: pl, month, state: 'open' })
    expect(blank(open, ['workedHours', 'overtimeHours', 'closedAt'])).toEqual([])
  })
})

describe('the month for payroll (time-month@1)', () => {
  beforeAll(async () => {
    await hr.action('closeMonth', { month: (await monthRecord()).id, reason: 'Payroll run' })
    await hr.triggers.settle()
  })

  it('[S106] closing the month fills the hours payroll needs: target, worked, overtime by 50 and 100 %, Sunday hours without a day off, the settlement norm', async () => {
    const closed = await record()
    expect(closed).toMatchObject({
      state: 'closed',
      targetHours: workdays * 8,
      workedHours: 14,
      absentHours: 0,
      overtimeHours: 2,
      balanceHours: 2,
      overtime50Hours: 2,
      sundayHours: 4,
      noDayOffHours: 4,
      normHours: workdays * 8,
      periodFrom: `${month}-01`,
      periodTo: days.at(-1),
      periodNormHours: workdays * 8,
      periodWorkedHours: 14,
    })
    expect(closed?.closedAt).toEqual(expect.any(String))
    expect(blank(closed, ['overtime100Hours', 'nightHours', 'holidayHours'])).toEqual([])
  })

  it('[S107] only HR reads it: not the person, not their manager, not a colleague', async () => {
    expect(await record()).toBeDefined()
    expect(await record(as('colleague'))).toBeUndefined()
    expect(await record(as('manager'))).toBeUndefined()
    expect(await record(as('employee'))).toBeUndefined()
    expect(((await as('colleague').collection('months').list({ where: { month }, limit: 5 })) as unknown[]).length).toBeGreaterThan(0)
  })

  it('[S108] HR for the Polish company only reads its months; ending the scope ends it', async () => {
    await hr.action('saveHrScope', { person: people.member.id, legalEntities: [pl] })
    await hr.triggers.settle()
    expect(await record(as('member'))).toMatchObject({ state: 'closed' })
    await hr.action('saveHrScope', { person: people.member.id, legalEntities: [] })
    await hr.triggers.settle()
    expect(await record(as('member'))).toBeUndefined()
  })

  // A test client calling as another app reads collections as Time itself, so this checks the grant the platform reads by (`field:readers`), not a read through ctx.formats.
  it('[S109] no app reads the months until HR names it; then Payroll data is granted them as itself, and loses them when HR takes it back', async () => {
    expect((await record())?.readers ?? []).toEqual([])
    await expect(payroll.action('closedThrough', { legalEntity: pl })).rejects.toMatchObject({ status: 403 })
    await expect(as('employee').action('allowMonthReader', { app: PAYROLL.id, allowed: true })).rejects.toMatchObject({ status: 403 })
    await hr.action('allowMonthReader', { app: PAYROLL.id, allowed: true })
    await hr.triggers.settle()
    expect((await hr.action<{ items: { id: string; allowed: boolean }[] }>('monthReaderApps', {})).items.find((a) => a.id === PAYROLL.id)).toMatchObject({ allowed: true })
    expect((await record())?.readers).toEqual([PAYROLL.id])
    expect(await payroll.action('closedThrough', { legalEntity: pl })).toMatchObject({ month: expect.any(String) })
    await hr.action('allowMonthReader', { app: PAYROLL.id, allowed: false })
    await hr.triggers.settle()
    expect((await record())?.readers ?? []).toEqual([])
    await expect(payroll.action('closedThrough', { legalEntity: pl })).rejects.toMatchObject({ status: 403 })
  })

  it('[S110] HR reopens the month: the payroll record opens and loses its hours; closed again, it carries the new ones', async () => {
    const m = await monthRecord()
    await hr.action('reopenMonth', { month: m.id, reason: 'A missing hour' })
    await hr.triggers.settle()
    const reopened = await record()
    expect(reopened).toMatchObject({ state: 'open' })
    expect(blank(reopened, ['workedHours', 'targetHours', 'normHours', 'closedAt'])).toEqual([])
    await hr.action('saveEntry', { person: people.colleague.id, start: inZone(tuesday, '18:00', 'Europe/Warsaw'), end: inZone(tuesday, '19:00', 'Europe/Warsaw'), reason: 'One more hour' })
    await hr.triggers.settle()
    await hr.action('closeMonth', { month: m.id, reason: 'Corrected' })
    await hr.triggers.settle()
    expect(await record()).toMatchObject({ state: 'closed', workedHours: 15, overtime50Hours: 3 })
  })

  it('[S115] nobody moves a payroll record but Time, not even HR: it follows the month', async () => {
    const row = await record()
    await expect(hr.collection('payrollMonths').transition(row!.id, 'reopen', { data: { closedAt: null } })).rejects.toMatchObject({ status: expect.any(Number) })
    expect(await record()).toMatchObject({ state: 'closed' })
  })

  it('[S111] a month without an employment in HR Core has no payroll record', async () => {
    const day = days[10]!
    await hr.action('saveEntry', { person: people.member.id, start: inZone(day, '08:00', 'Europe/Berlin'), end: inZone(day, '09:00', 'Europe/Berlin'), reason: 'From the paper sheet' })
    await hr.triggers.settle()
    expect(await hr.collection('payrollMonths').list({ where: { person: people.member.id, month }, limit: 5 })).toEqual([])
  })
})

describe('which month closed (P8)', () => {
  it('[S112] the last closed month is the one before, from its close day; before it, the one before that', () => {
    const tenth = () => 10
    expect(lastClosedMonth('2026-12-10', tenth)).toBe('2026-11')
    expect(lastClosedMonth('2026-12-09', tenth)).toBe('2026-10')
    expect(lastClosedMonth('2027-01-01', () => 1)).toBe('2026-12')
  })

  it('[S113] HR and the named payroll app ask a legal entity which month closed, and how many of its months are still open', async () => {
    const answer = await hr.action<{ month: string; closed: number; open: number; nextClosesOn: string }>('closedThrough', { legalEntity: pl })
    expect(answer.month).toMatch(/^\d{4}-\d{2}$/)
    expect(answer.nextClosesOn > `${answer.month}-28`).toBe(true)
    await expect(as('employee').action('closedThrough', { legalEntity: pl })).rejects.toMatchObject({ status: 403 })
    await hr.action('allowMonthReader', { app: PAYROLL.id, allowed: true })
    expect(await payroll.action('closedThrough', { legalEntity: pl })).toEqual(answer)
    await hr.action('allowMonthReader', { app: PAYROLL.id, allowed: false })
  })

  it('[S114] an open month carries no hours; trust-based time carries no overtime', () => {
    const totals = { target: 160, worked: 150, absent: 0, overtime: 3, balance: 9, paidOut: 0, payoutFactor: null, timeOff: 0, warnings: 0, owedOpen: 0, supplements: { '50': 3 }, findings: [], windows: { night: 2 }, trustBased: false, rules: 'PL' }
    expect(Object.values(figuresOf('open', totals)).every((v) => v === null)).toBe(true)
    expect(figuresOf('closed', totals)).toMatchObject({ workedHours: 150, overtimeHours: 3, overtime50Hours: 3, nightHours: 2 })
    expect(figuresOf('closed', { ...totals, trustBased: true })).toMatchObject({ workedHours: 150, overtimeHours: null, balanceHours: null })
  })
})
