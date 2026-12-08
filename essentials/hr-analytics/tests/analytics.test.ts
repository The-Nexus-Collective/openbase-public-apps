import { beforeAll, describe, expect, it } from 'vitest'
import { bookOf, employmentOf, overview, trend, type Dataset } from '../shared/analytics'
import { periodOf } from '../shared/reports'
import { company, hr, type Company } from './helpers'

type Group = { key: string; label: string | null; headcount: number; fte: number }
type Snapshot = { date: string; headcount: number; fte: number; withoutFte: number; groups: Group[]; people: { name: string; teamName: string | null; jobTitle: string | null; fte: number | null; tenureYears: number }[] }
type Trend = { months: { month: string; headcount: number; fte: number; hires: number; exits: number }[]; hires: number; exits: number; headcountStart: number; headcountEnd: number; averageHeadcount: number; turnover: number; voluntaryTurnover: number; exitTypes: Record<string, number> }
type Change = { date: string; kind: string; name: string; from: { key: string | null; label: string | null } | null; to: { key: string | null; label: string | null } | null; exitType?: string | null }
type Changes = { total: number; changes: Change[]; more: boolean }

let c: Company
beforeAll(async () => {
  c = await company()
})

describe('figures on a past day', () => {
  it('[S1] counts who worked here on that day in the team they were in then, not the one they are in today', async () => {
    const may = await hr.action<Snapshot>('headcountOn', { date: '2025-05-15', groupBy: 'team' })
    // Ada, Bo and Dee; Cy left on 30 April, Eli and Fay had not started, Gil is not readable.
    expect(may.headcount).toBe(3)
    expect(may.groups).toMatchObject([
      { key: c.engineering, label: 'Engineering', headcount: 2, fte: 1.8 },
      { key: c.sales, label: 'Sales', headcount: 1, fte: 1 },
    ])
    expect(may.people.find((p) => p.name === 'Ada Lovelace')).toMatchObject({ teamName: 'Engineering', jobTitle: 'Engineer' })
    const july = await hr.action<Snapshot>('headcountOn', { date: '2025-07-01', groupBy: 'team' })
    expect(july.people.find((p) => p.name === 'Ada Lovelace')).toMatchObject({ teamName: 'Platform', jobTitle: 'Senior Engineer' })
    // The last day still counts.
    expect((await hr.action<Snapshot>('headcountOn', { date: '2025-04-30' })).headcount).toBe(4)
  })

  it('[S2] sums FTE from the working time valid that day, and counts a person with two employments once', async () => {
    expect((await hr.action<Snapshot>('headcountOn', { date: '2025-02-15' })).fte).toBe(4)
    const may = await hr.action<Snapshot>('headcountOn', { date: '2025-05-15', groupBy: 'legalEntity' })
    expect(may.fte).toBe(2.8)
    expect(may.withoutFte).toBe(0)
    expect(may.groups.map((g) => [g.label, g.headcount])).toEqual([['Acme GmbH', 2], ['Acme Ltd', 1]])
    // Dee's tenure runs from 2022 over the move to the Ltd.
    const dee = (await hr.action<Snapshot>('headcountOn', { date: '2025-12-31' })).people.find((p) => p.name === 'Dee Dunn')
    expect(dee?.tenureYears).toBe(4)
  })

  it('[S3] filters by team with the teams inside it, by location, legal entity and relationship', async () => {
    const day = '2025-10-01'
    expect((await hr.action<Snapshot>('headcountOn', { date: day, team: c.engineering })).headcount).toBe(2)
    expect((await hr.action<Snapshot>('headcountOn', { date: day, team: c.platform })).headcount).toBe(1)
    expect((await hr.action<Snapshot>('headcountOn', { date: day, location: c.london })).headcount).toBe(1)
    expect((await hr.action<Snapshot>('headcountOn', { date: day, legalEntity: c.gmbh })).headcount).toBe(3)
    const students = await hr.action<Snapshot>('headcountOn', { date: day, relationship: 'working-student' })
    expect(students).toMatchObject({ headcount: 1, fte: 0.5 })
  })
})

describe('a timeframe', () => {
  it('[S4] counts hires and exits month by month; a move to another legal entity of the group is neither', async () => {
    const year = await hr.action<Trend>('turnoverOver', { period: 'custom', from: '2025-01-01', until: '2025-12-31' })
    expect(year).toMatchObject({ hires: 1, exits: 1, headcountStart: 4, headcountEnd: 4, exitTypes: { resignation: 1 } })
    expect(year.months).toHaveLength(12)
    expect(year.months.map((m) => m.headcount)).toEqual([4, 4, 4, 4, 3, 3, 3, 3, 4, 4, 4, 4])
    expect(year.months.find((m) => m.month === '2025-04')).toMatchObject({ exits: 1, hires: 0 })
    expect(year.months.find((m) => m.month === '2025-09')).toMatchObject({ hires: 1, fte: 3.3 })
    // 48 people-months over 13 counts: 3.7 on average; one resignation in it.
    expect(year.averageHeadcount).toBe(3.7)
    expect(year.turnover).toBe(0.2703)
    expect(year.voluntaryTurnover).toBe(0.2703)
    const next = await hr.action<Trend>('turnoverOver', { from: '2026-01-01', until: '2026-08-31' })
    expect(next).toMatchObject({ hires: 1, exits: 1, exitTypes: { dismissal: 1 }, voluntaryTurnover: 0 })
  })

  it('[S5] refuses a timeframe longer than ten years', async () => {
    await expect(hr.action('turnoverOver', { period: 'custom', from: '2000-01-01', until: '2025-12-31' })).rejects.toMatchObject({ status: 400 })
  })

  it('[S6] keeps relative timeframes relative to the day they run', () => {
    expect(periodOf({ period: 'last12Months' }, '2026-11-27')).toEqual({ from: '2025-11-28', until: '2026-11-27' })
    expect(periodOf({ period: 'thisYear' }, '2026-11-27')).toEqual({ from: '2026-01-01', until: '2026-11-27' })
    expect(periodOf({ period: 'lastYear' }, '2026-11-27')).toEqual({ from: '2025-01-01', until: '2025-12-31' })
    expect(periodOf({ period: 'lastQuarter' }, '2026-11-27')).toEqual({ from: '2026-07-01', until: '2026-09-30' })
    expect(periodOf({ period: 'lastQuarter' }, '2026-02-10')).toEqual({ from: '2025-10-01', until: '2025-12-31' })
    expect(periodOf({ period: 'lastMonth' }, '2026-03-31')).toEqual({ from: '2026-02-01', until: '2026-02-28' })
    expect(periodOf({ period: 'custom', from: '2026-05-01', until: '2026-01-01' }, '2026-11-27')).toEqual({ from: '2026-01-01', until: '2026-05-01' })
  })
})

describe('what changed', () => {
  it('[S7] lists each change on the day it took effect with the value before and after, the exit with its type', async () => {
    const res = await hr.action<Changes>('changeReport', { period: 'custom', from: '2025-01-01', until: '2025-12-31' })
    const seen = res.changes.map((x) => [x.date, x.name, x.kind])
    expect(seen).toEqual([
      ['2025-03-01', 'Ada Lovelace', 'workingTime'],
      ['2025-03-01', 'Dee Dunn', 'location'],
      ['2025-03-01', 'Dee Dunn', 'legalEntity'],
      ['2025-04-30', 'Cy Chen', 'left'],
      ['2025-06-01', 'Ada Lovelace', 'team'],
      ['2025-06-01', 'Ada Lovelace', 'jobTitle'],
      ['2025-09-01', 'Eli Ek', 'hired'],
    ])
    const byKind = (kind: string) => res.changes.find((x) => x.kind === kind)
    expect(byKind('team')).toMatchObject({ from: { label: 'Engineering' }, to: { label: 'Platform' } })
    expect(byKind('jobTitle')).toMatchObject({ from: { key: 'Engineer' }, to: { key: 'Senior Engineer' } })
    expect(byKind('legalEntity')).toMatchObject({ from: { label: 'Acme GmbH' }, to: { label: 'Acme Ltd' } })
    expect(byKind('workingTime')).toMatchObject({ from: { key: '1', label: '40' }, to: { key: '0.8', label: '32' } })
    expect(byKind('left')).toMatchObject({ exitType: 'resignation' })
    expect(res).toMatchObject({ total: 7, more: false })
  })

  it('[S8] keeps to the kinds of change and the people asked for', async () => {
    const titles = await hr.action<Changes>('changeReport', { from: '2025-01-01', until: '2025-12-31', kinds: ['jobTitle'] })
    expect(titles.changes.map((x) => x.name)).toEqual(['Ada Lovelace'])
    // Dee's move to London shows under London: a change counts where the person was before or after it.
    const london = await hr.action<Changes>('changeReport', { from: '2025-01-01', until: '2025-12-31', location: c.london })
    expect(london.changes.map((x) => x.kind)).toEqual(['location', 'legalEntity'])
    await expect(hr.action('changeReport', { from: '2025-01-01', until: '2025-12-31', kinds: ['salary'] })).rejects.toMatchObject({ status: 400 })
  })
})

describe('the start page', () => {
  it('[S9] shows headcount, FTE, the twelve months before, tenure and who joins or leaves soon', async () => {
    const o = await hr.action<{ headcount: number; fte: number; hires: number; exits: number; turnover: number; averageTenureYears: number; joining: number; leaving: number; months: unknown[]; byTeam: Group[]; byRelationship: { key: string; headcount: number }[]; readable: number }>(
      'analyticsOverview',
      { date: '2025-12-31' },
    )
    expect(o).toMatchObject({ headcount: 4, fte: 3.3, hires: 1, exits: 1, joining: 1, leaving: 0, readable: 7 })
    expect(o.months).toHaveLength(12)
    expect(o.byTeam.map((g) => [g.label, g.headcount])).toEqual([['Sales', 2], ['Engineering', 1], ['Platform', 1]])
    expect(o.byRelationship).toEqual([{ key: 'employee', headcount: 3 }, { key: 'working-student', headcount: 1 }])
    // Ada 6.0, Bo 7.0, Dee 4.0, Eli 0.3 years.
    expect(o.averageTenureYears).toBe(4.3)
    expect((await hr.action<{ leaving: number }>('analyticsOverview', { date: '2026-05-01' })).leaving).toBe(1)
  })

  it('[S10] offers the teams, locations and legal entities to filter by', async () => {
    const opts = await hr.action<{ teams: { name: string; parent: string | null }[]; locations: { name: string }[]; legalEntities: { name: string }[]; relationships: string[] }>('filterOptions', {})
    expect(opts.teams.map((t) => t.name)).toEqual(['Engineering', 'Platform', 'Sales'])
    expect(opts.teams.find((t) => t.name === 'Platform')?.parent).toBe(c.engineering)
    expect(opts.locations.map((l) => l.name)).toEqual(['Berlin', 'London'])
    expect(opts.legalEntities.map((l) => l.name)).toEqual(['Acme GmbH', 'Acme Ltd'])
    expect(opts.relationships).toEqual(['employee', 'working-student'])
  })

  it('[S15] leaves out everyone HR Core does not let the reader read, in every figure', async () => {
    expect((await hr.action<Snapshot>('headcountOn', { date: '2025-10-01', team: c.engineering })).people.map((p) => p.name)).toEqual(['Ada Lovelace', 'Bo Berg'])
    const since = await hr.action<Changes>('changeReport', { from: '2021-01-01', until: '2021-12-31' })
    expect(since.changes).toEqual([])
    expect((await hr.action<{ readable: number }>('analyticsOverview', { date: '2021-06-01' })).readable).toBe(7)
  })

  it('OPEN-237: a fixed term counts as an exit on its contract end, also among who leaves in the next 90 days', () => {
    const shared = { ref: 'e', employee: 'p', legalEntity: null, relationship: 'employee', startDate: '2026-03-01', seniorityDate: null, exitDate: null, exitType: null, team: null, manager: null, location: null, jobTitle: null, costCenter: null, workMode: null, masked: ['exitType'] }
    const fixed = employmentOf({ ...shared, contractEndDate: '2027-02-28' })
    expect(fixed).toMatchObject({ exitDate: '2027-02-28', exitType: 'fixed-term-end', exitTypeHidden: false })
    // An exit HR entered wins over the contract end, as at HR Core.
    expect(employmentOf({ ...shared, contractEndDate: '2027-02-28', exitDate: '2026-12-31', exitType: 'resignation', masked: [] })).toMatchObject({ exitDate: '2026-12-31', exitType: 'resignation' })
    expect(employmentOf({ ...shared, contractEndDate: null })).toMatchObject({ exitDate: null, exitTypeHidden: true })
    const base: Dataset = { people: [{ ref: 'p', name: 'P' }], employments: [fixed], org: [], work: [], pay: [], teams: [], locations: [], legalEntities: [] }
    expect(overview(bookOf(base), '2027-01-11')).toMatchObject({ headcount: 1, leaving: 1 })
    expect(overview(bookOf(base), '2026-11-01')).toMatchObject({ leaving: 0 })
    const after = trend(bookOf(base), '2027-01-01', '2027-12-31')
    expect(after.exitTypes).toEqual({ 'fixed-term-end': 1 })
    expect(overview(bookOf(base), '2027-03-01')).toMatchObject({ headcount: 0 })
  })

  it('[S11] counts an exit whose type HR Core does not show the reader as of unknown type', () => {
    const base: Dataset = { people: [{ ref: 'p', name: 'P' }], employments: [], org: [], work: [], pay: [], teams: [], locations: [], legalEntities: [] }
    const exit = { ref: 'e', employee: 'p', legalEntity: null, relationship: null, startDate: '2024-01-01', seniorityDate: null, exitDate: '2025-03-31', exitType: null, exitTypeHidden: true, team: null, manager: null, location: null, jobTitle: null, costCenter: null, workMode: null }
    const t = trend(bookOf({ ...base, employments: [exit] }), '2025-01-01', '2025-12-31')
    expect(t.exitTypes).toEqual({ unknown: 1 })
    expect(t.voluntaryTurnover).toBe(0)
  })
})
