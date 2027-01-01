import { describe, expect, it } from 'vitest'
import { createSettings, type Facts } from '../rules/core'
import { plPack } from '../rules/pl/pack'
import { typesFor } from '../shared/catalog'
import { accountLines, balanceOn, leftSoFar, planAccount, shortfall, type AccountState } from '../server/account'

/** Full time in Poland: 160 hours a year, 48 more from 1 March 2027, when the 10 years are reached. */
const facts: Facts = {
  employment: 'e',
  legalEntity: 'le',
  country: 'PL',
  start: '2020-01-01',
  exit: null,
  lastWorkingDay: null,
  relationship: 'employee',
  collectiveAgreement: null,
  workingTime: [{ from: '2020-01-01', to: null, kind: 'fixed', weeklyHours: 40, daysPerWeek: 5, fte: 1, contractualLeave: null }],
  leaveSeniority: { years: 0, on: '2017-03-01' },
  flags: [],
  previous: {},
  settings: createSettings([]),
}

const state = (today: string, over: Partial<AccountState> = {}): AccountState => ({
  employment: { ref: 'e', employee: 'p', legalEntity: 'le', start: '2020-01-01', exit: null, lastWorkingDay: null, relationship: 'employee', collectiveAgreement: null, location: null, team: null, leaveSeniorityFrom: '2017-03-01', seniorityMasked: false },
  facts,
  pack: plPack,
  unit: { unit: 'hours', hoursPerDay: 8, partDays: 'below-one-day' },
  yearStart: '01-01',
  posted: [2023, 2024, 2025, 2026].flatMap((year) => [
    { id: `g${year}`, year, part: 'statutory' as const, kind: 'grant' as const, amount: 160, label: 'annual', on: `${year}-01-01` },
    { id: `a${year}`, year, part: 'statutory' as const, kind: 'adjustment' as const, amount: -160, label: 'used' },
  ]),
  absences: [],
  policies: [],
  types: typesFor(plPack.types, []),
  notices: [],
  sick: [],
  reductions: [],
  today,
  ...over,
})

/** `n` days of 8 hours in a row from `from`; what the days are does not matter to the account. */
const days = (from: string, n: number) => Array.from({ length: n }, (_, i) => ({ date: new Date(Date.parse(from) + i * 864e5).toISOString().slice(0, 10), share: 1, hours: 8, amount: 8 }))
const leave = (id: string, from: string, n: number) => ({ id, person: 'p', employment: 'e', type: 'vacation', state: 'approved', startDate: from, endDate: days(from, n).at(-1)!.date, amount: n * 8, days: days(from, n) }) as never
const synced = (s: AccountState): AccountState['posted'] => {
  const plan = planAccount(s)
  return [...s.posted, ...[...plan.grants, ...plan.bookings].map((e, i) => ({ ...e, id: `n${s.posted.length + i}` }) as AccountState['posted'][number])]
}
const line = (s: AccountState) => accountLines(s).lines.find((l) => l.year === 2027)

describe('supplementary leave before its day (PL4)', () => {
  it('stays on the account over New Year, and the account says from when it counts', () => {
    const posted = synced(state('2026-12-31'))
    expect(line(state('2026-12-31', { posted }))).toMatchObject({ granted: 208, left: 208, later: { on: '2027-03-01', amount: 48 } })
    expect(planAccount(state('2027-01-01', { posted })).grants.filter((g) => g.year === 2027)).toEqual([])
    expect(line(state('2027-01-01', { posted }))).toMatchObject({ granted: 208, left: 208, later: { on: '2027-03-01', amount: 48 } })
    expect(line(state('2027-03-01', { posted }))).not.toHaveProperty('later')
  })

  it('is asked for from January on for days after it, and for no day before it', () => {
    const s = state('2027-01-01')
    expect(shortfall(s, days('2027-10-01', 26))).toBe(0)
    expect(shortfall(s, days('2027-10-01', 27))).toBe(8)
    expect(shortfall(s, days('2027-02-01', 20))).toBe(0)
    expect(shortfall(s, days('2027-02-01', 21))).toBe(8)
  })

  it('leaves the rest of the year to days before it when later days already took it', () => {
    const october = leave('o', '2027-10-01', 6)
    const s = state('2027-01-01', { posted: synced(state('2027-01-01', { absences: [october] })), absences: [october] })
    expect(accountLines(s).available).toBe(160)
    expect(shortfall(s, days('2027-02-01', 20))).toBe(0)
    expect(shortfall(s, days('2027-02-01', 21))).toBe(8)
  })

  it('counts a leave that runs over its day by the days on each side', () => {
    const s = state('2027-01-01')
    expect(shortfall(s, days('2027-02-09', 26))).toBe(0)
    expect(shortfall(s, days('2027-02-08', 26))).toBe(8)
  })

  it('is not taken for leave another tool forgot when a balance is imported before its day', () => {
    const left = (today: string) => leftSoFar(state(today), accountLines(state(today)).lines, 2027, 'statutory')
    expect([left('2027-01-15'), left('2027-03-01')]).toEqual([160, 208])
  })

  it('is available from its day on, and a balance of a day before leaves it out', () => {
    expect(accountLines(state('2027-02-28')).available).toBe(160)
    expect(accountLines(state('2027-03-01')).available).toBe(208)
    const s = state('2027-06-01')
    expect(balanceOn(s, '2027-01-31').lines.find((l) => l.year === 2027)).toMatchObject({ granted: 160, left: 160 })
    expect(balanceOn(s, '2027-03-31').lines.find((l) => l.year === 2027)).toMatchObject({ granted: 208, left: 208 })
  })
})
