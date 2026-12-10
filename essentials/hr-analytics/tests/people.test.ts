import { fakeHolder } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import { nextBirthday } from '../shared/birthdays'
import { genderReport, type FigureRecord } from '../shared/gender'
import { ACCOUNTS, company, hr, type Company } from './helpers'

type Birthdays = { date: string; ahead: number; birthdays: { employee: string; name: string; monthDay: string; inDays: number; teamName: string | null }[] }
type Money = { amount: string; currency: string }
type Row = { key: string; label: string | null; headcount: number; female: number | null; male: number | null; diverse: number | null; notStated: number | null }
type Pay = {
  key: string
  label: string | null
  currency: string
  meanFemale: Money | null
  meanMale: Money | null
  medianFemale: Money | null
  medianMale: Money | null
  meanGap: number | null
  medianGap: number | null
}
type Gender = { day: string | null; minimum: number | null; groupBy: string | null; company: Row | null; groups: Row[]; pay: Pay[] }

const [ada, , cy, , eli, fay, gil] = ACCOUNTS as [string, string, string, string, string, string, string]
const stranger = '00000000-0000-4000-8000-000000000999'

let c: Company
beforeAll(async () => {
  c = await company()
  // Shared by HR Core only for people who agreed; Bo and Dee did not.
  await fakeHolder('birthday@1', {
    records: [
      { person: ada, monthDay: '03-25' },
      { person: cy, monthDay: '03-12' },
      { person: eli, monthDay: '02-29' },
      { person: fay, monthDay: '04-01' },
      { person: gil, monthDay: '03-11' },
      { person: stranger, monthDay: '03-15' },
    ],
  })
  const eur = (amount: string): Money => ({ amount, currency: 'EUR' })
  const at = { day: '2026-12-01', minimum: 5 }
  await fakeHolder('gender-figures@1', {
    records: [
      { ...at, measure: 'headcount', dimension: 'company', group: 'all', headcount: 23, female: 11, male: 12 },
      { ...at, measure: 'headcount', dimension: 'team', group: 'sales', team: c.sales, headcount: 12, female: 6, male: 6 },
      { ...at, measure: 'headcount', dimension: 'team', group: 'engineering', team: c.engineering, headcount: 9, male: 6 },
      { ...at, measure: 'headcount', dimension: 'team', group: 'none', headcount: 2 },
      // Its team is gone; HR Core's next count drops the row.
      { ...at, measure: 'headcount', dimension: 'team', group: 'gone', headcount: 7, female: 7 },
      { ...at, measure: 'headcount', dimension: 'location', group: 'berlin', location: c.berlin, headcount: 20, female: 10, male: 10 },
      {
        ...at,
        measure: 'pay',
        dimension: 'company',
        group: 'all',
        currency: 'EUR',
        paidFemale: 10,
        paidMale: 11,
        meanFemale: eur('54000.00'),
        meanMale: eur('60000.00'),
        medianFemale: eur('52000.00'),
        medianMale: eur('58000.00'),
        meanGap: 10,
        medianGap: 10.3,
      },
      {
        ...at,
        measure: 'pay',
        dimension: 'team',
        group: 'sales',
        team: c.sales,
        currency: 'EUR',
        paidFemale: 6,
        paidMale: 6,
        meanFemale: eur('50000.00'),
        meanMale: eur('55000.00'),
        medianFemale: eur('49000.00'),
        medianMale: eur('56000.00'),
        meanGap: 9.1,
        medianGap: 12.5,
      },
      // Pay of engineering: HR Core lets this reader read no pay there.
      { ...at, measure: 'pay', dimension: 'team', group: 'engineering', team: c.engineering, currency: 'EUR', readable: false },
    ],
  })
})

describe('birthdays', () => {
  it('[S24] lists the next birthdays of the people who share theirs and whom the reader may read, day and month only', async () => {
    const r = await hr.action<Birthdays>('birthdaysAhead', { date: '2026-03-10', ahead: 30 })
    // Cy left in 2025, Gil is not readable, the stranger is no one HR Core shares; Bo and Dee share none.
    expect(r.birthdays.map((b) => [b.name, b.monthDay, b.inDays])).toEqual([
      ['Ada Lovelace', '03-25', 15],
      ['Fay Fox', '04-01', 22],
    ])
    // No birth year and no age anywhere. Contract refs (`employee@1:<holder>:<id>`) carry random ids, which may hold any digits, so they are left out of the check.
    const shown = JSON.stringify(r, (_key, value: unknown) => (typeof value === 'string' && /^[a-z][a-z-]*@\d+:/.test(value) ? undefined : value))
    expect(shown).not.toMatch(/\b19\d\d\b|"age"|"birthDate"|"birthYear"/)
    const year = await hr.action<Birthdays>('birthdaysAhead', { date: '2026-03-10', ahead: 365, team: c.sales })
    expect(year.birthdays.map((b) => [b.name, b.inDays])).toEqual([
      ['Fay Fox', 22],
      ['Eli Ek', 355],
    ])
    await expect(hr.action('birthdaysAhead', { date: '2026-03-10', ahead: 12 })).rejects.toMatchObject({ status: 400 })
  })

  it('[S25] 29 February falls on the 28th in other years; the template looks 30 days ahead', async () => {
    expect(nextBirthday('02-29', '2026-02-01')).toBe('2026-02-28')
    expect(nextBirthday('02-29', '2028-02-01')).toBe('2028-02-29')
    expect(nextBirthday('01-05', '2026-12-30')).toBe('2027-01-05')
    expect(nextBirthday('13-01', '2026-01-01')).toBeNull()
    const run = await hr.action<{ kind: string; settings: { ahead?: number }; result: Birthdays }>('runReport', { template: 'birthdays', date: '2026-03-20' })
    expect(run).toMatchObject({ kind: 'birthdays', settings: { ahead: 30 } })
    expect(run.result.birthdays.map((b) => b.name)).toEqual(['Ada Lovelace', 'Fay Fox'])
  })
})

describe('by gender', () => {
  it('[S26] shows HR Core’s counts by gender for the company and per team, with names, hidden counts empty and gone groups left out', async () => {
    const r = await hr.action<Gender>('genderFigures', { groupBy: 'team' })
    expect(r).toMatchObject({ day: '2026-12-01', minimum: 5, groupBy: 'team', company: { key: 'all', headcount: 23, female: 11, male: 12 } })
    expect(r.groups.map((g) => [g.label, g.headcount, g.female, g.male])).toEqual([
      ['Sales', 12, 6, 6],
      ['Engineering', 9, null, 6],
      [null, 2, null, null],
    ])
    const company = await hr.action<Gender>('genderFigures', {})
    expect(company.groups).toEqual([])
    expect(company.company?.headcount).toBe(23)
  })

  it('[S27] the pay gap per group and currency, only where HR Core lets the reader read the pay', async () => {
    const r = await hr.action<Gender>('genderFigures', { groupBy: 'team', showPay: true })
    expect(r.pay.map((p) => [p.label ?? p.key, p.currency, p.meanGap, p.medianGap])).toEqual([
      ['all', 'EUR', 10, 10.3],
      ['Sales', 'EUR', 9.1, 12.5],
    ])
    const run = await hr.action<{ kind: string; result: Gender }>('runReport', { template: 'genderPayGap' })
    expect(run.kind).toBe('gender')
    expect(run.result.groupBy).toBe('legalEntity')
  })

  it('[S34] counts by gender without the pay gap unless the report asks for it; the gender pay gap template does', async () => {
    const counts = await hr.action<{ pay: unknown[]; payReadable: boolean }>('genderFigures', { groupBy: 'team' })
    expect(counts).toMatchObject({ pay: [], payReadable: true })
    const gap = await hr.action<{ settings: { showPay?: boolean }; result: { pay: unknown[] } }>('runReport', { template: 'genderPayGap' })
    expect(gap.settings.showPay).toBe(true)
    expect(gap.result.pay.length).toBeGreaterThan(0)
  })

  it('[S28] HR Analytics counts nothing by gender itself: it only names and orders what HR Core shares', () => {
    const base = {
      day: '2026-12-01',
      minimum: 5,
      team: null,
      location: null,
      legalEntity: null,
      relationship: null,
      headcount: null,
      female: null,
      male: null,
      diverse: null,
      notStated: null,
      currency: null,
      paidFemale: null,
      paidMale: null,
      meanFemale: null,
      medianFemale: null,
      meanMale: null,
      medianMale: null,
      meanGap: null,
      medianGap: null,
    }
    const records: FigureRecord[] = [
      { ...base, measure: 'headcount', dimension: 'relationship', group: 'apprentice', relationship: 'apprentice', headcount: 3 },
      { ...base, measure: 'headcount', dimension: 'relationship', group: 'employee', relationship: 'employee', headcount: 20, female: 10, male: 10 },
    ]
    const r = genderReport(records, 'relationship', new Map())
    expect(r.company).toBeNull()
    expect(r.groups.map((g) => [g.key, g.female])).toEqual([
      ['employee', 10],
      ['apprentice', null],
    ])
  })
})
