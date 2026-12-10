import { beforeAll, describe, expect, it } from 'vitest'
import { bookOf, changes, snapshot, type Dataset, type Employment } from '../shared/analytics'
import { company, hr, type Company } from './helpers'

type Money = { amount: string; currency: string }
type GroupPay = { median: Money | null; count: number; mixedCurrencies: boolean } | null
type Snapshot = {
  groups: { key: string; label: string | null; headcount: number; pay: GroupPay }[]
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

  it('[S18] gives a group its full-time median when everyone is paid in one currency, marks it mixed otherwise, and sums up per currency', async () => {
    const byTeam = await hr.action<Snapshot>('headcountOn', { date: '2025-10-01', groupBy: 'team', showPay: true })
    const group = (label: string) => byTeam.groups.find((g) => g.label === label)?.pay
    // Dee in GBP, Eli in EUR.
    expect(group('Sales')).toEqual({ median: null, count: 2, mixedCurrencies: true })
    // Gil is not readable, so Engineering's median is Bo's alone.
    expect(group('Engineering')).toEqual({ median: eur('120000.00'), count: 1, mixedCurrencies: false })
    expect(byTeam.pay).toEqual([
      { currency: 'EUR', median: '75000.00', average: '75400.00', count: 3 },
      { currency: 'GBP', median: '70000.00', average: '70000.00', count: 1 },
    ])
    const byEntity = await hr.action<Snapshot>('headcountOn', { date: '2025-10-01', groupBy: 'legalEntity', showPay: true })
    expect(byEntity.groups.map((g) => [g.label, g.pay?.median])).toEqual([
      ['Acme GmbH', eur('75000.00')],
      ['Acme Ltd', { amount: '70000.00', currency: 'GBP' }],
    ])
  })

  it('[S19] shows the pay of a group of one, since whoever sees it may read that person’s pay anyway', async () => {
    const ran = await hr.action<{ kind: string; result: Snapshot }>('runReport', { template: 'payByTeam', date: '2025-10-01' })
    expect(ran.kind).toBe('snapshot')
    expect(ran.result.groups.find((g) => g.label === 'Platform')?.pay).toEqual({ median: eur('75000.00'), count: 1, mixedCurrencies: false })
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
