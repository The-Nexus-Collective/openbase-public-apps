import { beforeAll, describe, expect, it } from 'vitest'
import { bookOf, changes, snapshot, type Dataset, type Employment } from '../shared/analytics'
import { groupsCsv, type SnapshotResult } from '../src/csv'
import { textFor } from '../src/i18n'
import { company, hr, type Company } from './helpers'

type Money = { amount: string; currency: string }
type GroupPay = { median: Money | null; count: number; mixedCurrencies: boolean } | null
type Snapshot = {
  groups: { key: string; label: string | null; headcount: number; pay: GroupPay; payHidden?: boolean }[]
  payHidden?: boolean
  payMinimum?: number | null
  people: { name: string; fte: number | null; pay: Money | null; payFullTime: Money | null }[]
  pay: { currency: string; median: string; average: string; count: number }[]
}
type PayValue = { amount: Money; interval: string; paymentsPerYear: number | null; yearly: Money | null }
type Change = { date: string; kind: string; name: string; from: { key: string | null; label: string | null; pay?: PayValue } | null; to: { key: string | null; label: string | null; pay?: PayValue } | null; percent?: number | null; reason?: string | null }
type Changes = { total: number; changes: Change[] }

const eur = (amount: string): Money => ({ amount, currency: 'EUR' })

let c: Company
beforeAll(async () => {
  c = await company()
})

const personOf = (s: Snapshot, name: string) => s.people.find((p) => p.name === name)

describe('pay on one day', () => {
  it('[S16] works out the yearly base pay of a monthly salary, a yearly salary and an hourly wage', async () => {
    const october = await hr.action<Snapshot>('headcountOn', { date: '2025-10-01', showPay: true })
    expect(personOf(october, 'Ada Lovelace')?.pay).toEqual(eur('60000.00'))
    expect(personOf(october, 'Bo Berg')?.pay).toEqual(eur('120000.00'))
    // 15 EUR an hour for the 20 hours a week of that day, 52 weeks.
    expect(personOf(october, 'Eli Ek')?.pay).toEqual(eur('15600.00'))
    expect(personOf(october, 'Dee Dunn')?.pay).toEqual({ amount: '70000.00', currency: 'GBP' })
    // At the GmbH Dee was paid 14 monthly salaries a year.
    const february = await hr.action<Snapshot>('headcountOn', { date: '2025-02-15', showPay: true })
    expect(personOf(february, 'Dee Dunn')?.pay).toEqual(eur('84000.00'))
  })

  it('[S17] converts the yearly pay to full time with the FTE of the day, and has no figure without one', async () => {
    const october = await hr.action<Snapshot>('headcountOn', { date: '2025-10-01', showPay: true })
    expect(personOf(october, 'Ada Lovelace')).toMatchObject({ fte: 0.8, pay: eur('60000.00'), payFullTime: eur('75000.00') })
    expect(personOf(october, 'Eli Ek')).toMatchObject({ fte: 0.5, pay: eur('15600.00'), payFullTime: eur('31200.00') })
    expect(personOf(october, 'Bo Berg')).toMatchObject({ fte: 1, payFullTime: eur('120000.00') })

    const e: Employment = { ref: 'e', employee: 'p', legalEntity: null, relationship: null, startDate: '2024-01-01', seniorityDate: null, exitDate: null, exitType: null, exitTypeHidden: false, team: null, manager: null, location: null, jobTitle: null, costCenter: null, workMode: null }
    const data = (fte: number | null, weeklyHours: number | null, interval: string): Dataset => ({
      people: [{ ref: 'p', name: 'P' }],
      employments: [e],
      org: [],
      work: [{ employment: 'e', validFrom: '2024-01-01', validTo: null, fte, weeklyHours }],
      pay: [{ employment: 'e', validFrom: '2024-01-01', validTo: null, amount: eur('20.00'), interval, paymentsPerYear: null, reason: 'hire' }],
      teams: [],
      locations: [],
      legalEntities: [],
    })
    const one = (d: Dataset) => snapshot(bookOf(d), '2025-01-01').people[0]
    expect(one(data(0, 0, 'month'))).toMatchObject({ pay: eur('240.00'), payFullTime: null })
    expect(one(data(null, null, 'month'))).toMatchObject({ pay: eur('240.00'), payFullTime: null })
    expect(one(data(0.5, null, 'hour'))).toMatchObject({ pay: null, payFullTime: null })
    expect(snapshot(bookOf(data(0.5, null, 'hour')), '2025-01-01').pay).toEqual([])
  })

  it('[S18] gives a group its full-time median when everyone is paid in one currency, marks it mixed otherwise, and sums up per currency', () => {
    const job = (ref: string, employee: string, team: string): Employment => ({ ref, employee, legalEntity: null, relationship: null, startDate: '2024-01-01', seniorityDate: null, exitDate: null, exitType: null, exitTypeHidden: false, team, manager: null, location: null, jobTitle: null, costCenter: null, workMode: null })
    const paid = (employment: string, amount: string, currency: string, interval: string) => ({ employment, validFrom: '2024-01-01', validTo: null, amount: { amount, currency }, interval, paymentsPerYear: null, reason: 'hire' })
    const data: Dataset = {
      people: ['a', 'b', 'c', 'd'].map((ref) => ({ ref, name: ref.toUpperCase() })),
      employments: [job('ea', 'a', 'sales'), job('eb', 'b', 'sales'), job('ec', 'c', 'eng'), job('ed', 'd', 'eng')],
      org: [],
      work: ['ea', 'eb', 'ec', 'ed'].map((employment) => ({ employment, validFrom: '2024-01-01', validTo: null, fte: 1, weeklyHours: 40 })),
      pay: [paid('ea', '60000.00', 'EUR', 'year'), paid('eb', '70000.00', 'GBP', 'year'), paid('ec', '50000.00', 'EUR', 'year'), paid('ed', '90000.00', 'EUR', 'year')],
      teams: [],
      locations: [],
      legalEntities: [],
    }
    // Without a guard (HR Analytics' own arithmetic): the server always passes one, see S36.
    const day = snapshot(bookOf(data), '2025-10-01', {}, 'team')
    expect(day.groups.find((g) => g.key === 'sales')?.pay).toEqual({ median: null, count: 2, mixedCurrencies: true })
    expect(day.groups.find((g) => g.key === 'eng')?.pay).toEqual({ median: eur('70000.00'), count: 2, mixedCurrencies: false })
    expect(day.pay).toEqual([
      { currency: 'EUR', median: '60000.00', average: '66666.67', count: 3 },
      { currency: 'GBP', median: '70000.00', average: '70000.00', count: 1 },
    ])
  })

  it('[S36] HR sees a group’s pay figures only from the minimum group size of people with readable pay; the export leaves the others empty', async () => {
    // HR Core's minimum is 3. On 1 October 2025: Ada (Platform), Bo (Engineering), Eli and Dee (Sales); Gil is not readable.
    const byTeam = await hr.action<Snapshot>('headcountOn', { date: '2025-10-01', groupBy: 'team', showPay: true })
    expect(byTeam.payMinimum).toBe(3)
    expect(byTeam.groups.map((g) => [g.label, g.pay, g.payHidden ?? false])).toEqual([
      ['Sales', null, true],
      ['Engineering', null, true],
      ['Platform', null, true],
    ])
    // The summary per currency is a group too: EUR from Ada, Bo and Eli; Dee alone in GBP is held back.
    expect(byTeam.pay).toEqual([{ currency: 'EUR', median: '75000.00', average: '75400.00', count: 3 }])
    expect(byTeam.payHidden).toBe(true)
    // Each person's own row keeps their pay.
    expect(personOf(byTeam, 'Dee Dunn')?.pay).toEqual({ amount: '70000.00', currency: 'GBP' })
    const byEntity = await hr.action<Snapshot>('headcountOn', { date: '2025-10-01', groupBy: 'legalEntity', showPay: true })
    expect(byEntity.groups.map((g) => [g.label, g.pay?.median ?? null, g.payHidden ?? false])).toEqual([
      ['Acme GmbH', eur('75000.00'), false],
      ['Acme Ltd', null, true],
    ])
    const csv = groupsCsv(byEntity as unknown as SnapshotResult, 'legalEntity', textFor('en'), 'en-GB').replace(/^\uFEFF/, '').trimEnd().split('\r\n')
    expect(csv).toEqual(['Legal entity,Headcount,FTE,Median full-time pay,People with pay', 'Acme GmbH,3,2.3,"€75,000",3', 'Acme Ltd,1,1,,'])
  })

  it('[S19] shows no pay figures for a group of one, though each person’s row keeps their pay', async () => {
    const ran = await hr.action<{ kind: string; result: Snapshot }>('runReport', { template: 'payByTeam', date: '2025-10-01' })
    expect(ran.kind).toBe('snapshot')
    expect(ran.result.groups.find((g) => g.label === 'Platform')).toMatchObject({ pay: null, payHidden: true })
    expect(personOf(ran.result, 'Ada Lovelace')?.payFullTime).toEqual(eur('75000.00'))
  })

  it('[S35] a manager who may read only their own pay sees no team median: they do not count towards the minimum', () => {
    const job = (ref: string, employee: string): Employment => ({ ref, employee, legalEntity: null, relationship: null, startDate: '2024-01-01', seniorityDate: null, exitDate: null, exitType: null, exitTypeHidden: false, team: 'eng', manager: null, location: null, jobTitle: null, costCenter: null, workMode: null })
    const people = ['m', 'a', 'b', 'c', 'd', 'e']
    const data = (paidOthers: number): Dataset => ({
      people: people.map((ref) => ({ ref, name: ref.toUpperCase(), account: ref === 'm' ? 'acc-m' : null })),
      employments: people.map((p) => job(`e${p}`, p)),
      org: [],
      work: people.map((p) => ({ employment: `e${p}`, validFrom: '2024-01-01', validTo: null, fte: 1, weeklyHours: 40 })),
      // The manager's own pay, and as many others' as the reader may read.
      pay: ['m', ...people.slice(1, 1 + paidOthers)].map((p) => ({ employment: `e${p}`, validFrom: '2024-01-01', validTo: null, amount: eur('60000.00'), interval: 'year', paymentsPerYear: null, reason: 'hire' })),
      teams: [],
      locations: [],
      legalEntities: [],
    })
    const guard = { minimum: 3, self: new Set(['m']) }
    const own = snapshot(bookOf(data(0)), '2025-10-01', {}, 'team', guard)
    expect(own.groups[0]).toMatchObject({ pay: null, payHidden: true })
    expect(own.pay).toEqual([])
    expect(own.payHidden).toBe(true)
    expect(own.people.find((p) => p.employee === 'm')?.pay).toEqual(eur('60000.00'))
    // Two others plus their own is three, still too few: with one other they would subtract their own.
    expect(snapshot(bookOf(data(2)), '2025-10-01', {}, 'team', guard).groups[0]).toMatchObject({ pay: null, payHidden: true })
    expect(snapshot(bookOf(data(3)), '2025-10-01', {}, 'team', guard).groups[0]?.pay).toEqual({ median: eur('60000.00'), count: 4, mixedCurrencies: false })
  })
})

describe('pay only when a report asks for it', () => {
  it('[S34] a headcount shows no pay without showPay but says pay is readable; Pay by team asks for it, Headcount by team does not', async () => {
    const plain = await hr.action<Snapshot & { payReadable: boolean }>('headcountOn', { date: '2025-10-01', groupBy: 'team' })
    expect(plain.payReadable).toBe(true)
    expect(plain.pay).toEqual([])
    expect(plain.people.every((p) => p.pay === null && p.payFullTime === null)).toBe(true)
    expect(plain.groups.every((g) => g.pay === null)).toBe(true)
    const shares = await hr.action<{ groups: { cost?: unknown }[] }>('headcountOn', { date: '2026-03-15', groupBy: 'costShare' })
    expect(shares.groups.every((g) => g.cost === null)).toBe(true)

    const headcount = await hr.action<{ settings: { showPay?: boolean }; result: Snapshot & { payReadable: boolean } }>('runReport', { template: 'headcount', date: '2025-10-01' })
    expect(headcount.settings.showPay).toBeUndefined()
    expect(headcount.result).toMatchObject({ pay: [], payReadable: true })
    const pay = await hr.action<{ settings: { showPay?: boolean }; result: Snapshot }>('runReport', { template: 'payByTeam', date: '2025-10-01' })
    expect(pay.settings.showPay).toBe(true)
    expect(pay.result.pay.length).toBeGreaterThan(0)

  })

  it('[S34] a saved report keeps showPay, and only when it is ticked', async () => {
    const on = await hr.action<{ id: string; settings: { showPay?: boolean } }>('saveReport', { name: 'Pay by location', kind: 'snapshot', settings: { groupBy: 'location', showPay: true } })
    expect(on.settings.showPay).toBe(true)
    const off = await hr.action<{ id: string; settings: { showPay?: boolean } }>('saveReport', { name: 'Headcount by location', kind: 'snapshot', settings: { groupBy: 'location', showPay: 'yes' } })
    expect(off.settings.showPay).toBeUndefined()
    await hr.action('deleteReport', { report: on.id })
    await hr.action('deleteReport', { report: off.id })
  })
})

describe('pay changes', () => {
  it('[S20] lists a change of base pay on its day with before, after, the percent and the reason', async () => {
    const year = await hr.action<Changes>('changeReport', { from: '2026-01-01', until: '2026-12-31', kinds: ['pay'] })
    expect(year.changes.map((x) => [x.date, x.name, x.kind])).toEqual([
      ['2026-01-01', 'Ada Lovelace', 'pay'],
      ['2026-03-01', 'Eli Ek', 'pay'],
    ])
    const [ada, eli] = year.changes as [Change, Change]
    expect(ada).toMatchObject({
      percent: 5,
      reason: 'raise',
      from: { key: '5000.00', label: 'EUR', pay: { amount: eur('5000.00'), interval: 'month', paymentsPerYear: 12, yearly: eur('60000.00') } },
      to: { key: '5250.00', label: 'EUR', pay: { amount: eur('5250.00'), interval: 'month', yearly: eur('63000.00') } },
    })
    // From an hourly wage to a monthly salary: no percent across intervals.
    expect(eli).toMatchObject({ percent: null, reason: 'other', from: { pay: { interval: 'hour', yearly: eur('15600.00') } }, to: { pay: { interval: 'month', yearly: eur('15600.00') } } })
    const template = await hr.action<{ result: Changes }>('runReport', { template: 'payChanges', date: '2026-12-31' })
    expect(template.result.changes.map((x) => x.name)).toEqual(['Ada Lovelace', 'Eli Ek'])
  })

  it('[S21] counts no first entry of an employment and no entry that repeats the pay before it', async () => {
    const all = await hr.action<Changes>('changeReport', { period: 'custom', from: '2019-01-01', until: '2026-12-31', kinds: ['pay'] })
    // Not Fay's or anyone's first pay, not Dee's pay at the Ltd (a new employment), not Bo's entry of April 2026.
    expect(all.changes.map((x) => x.name)).toEqual(['Ada Lovelace', 'Eli Ek'])
    const everything = await hr.action<Changes>('changeReport', { from: '2025-01-01', until: '2025-12-31' })
    expect(everything.changes.filter((x) => x.kind === 'pay')).toEqual([])
  })
})

describe('a reader without pay rights', () => {
  it('[S22] sees no pay figures and no pay changes, and no error', () => {
    const e: Employment = { ref: 'e', employee: 'p', legalEntity: null, relationship: 'employee', startDate: '2024-01-01', seniorityDate: null, exitDate: null, exitType: null, exitTypeHidden: false, team: 't', manager: null, location: null, jobTitle: null, costCenter: null, workMode: null }
    const book = bookOf({
      people: [{ ref: 'p', name: 'P' }],
      employments: [e],
      org: [],
      work: [
        { employment: 'e', validFrom: '2024-01-01', validTo: '2024-12-31', fte: 1, weeklyHours: 40 },
        { employment: 'e', validFrom: '2025-01-01', validTo: null, fte: 0.5, weeklyHours: 20 },
      ],
      pay: [],
      teams: [{ ref: 't', name: 'T' }],
      locations: [],
      legalEntities: [],
    })
    const day = snapshot(book, '2025-06-01', {}, 'team')
    expect(day).toMatchObject({ headcount: 1, fte: 0.5, pay: [] })
    expect(day.people[0]).toMatchObject({ pay: null, payFullTime: null })
    expect(day.groups[0]?.pay).toBeNull()
    expect(changes(book, '2024-01-01', '2025-12-31').changes.map((x) => x.kind)).toEqual(['hired', 'workingTime'])
    expect(changes(book, '2024-01-01', '2025-12-31', {}, ['pay']).changes).toEqual([])
  })
})
