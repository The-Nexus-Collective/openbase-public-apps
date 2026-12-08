import { describe, expect, it } from 'vitest'
import { createSettings, type Facts } from '../rules/core'
import { available, bucketsOf, companyTargets, DEFAULT_POLICY, draw, grantEntries, leaveYearOf, roundDays, type Entry } from '../shared/account'
import { typesFor } from '../shared/catalog'
import { countDays } from '../shared/counting'

const facts = (over: Partial<Facts> = {}): Facts => ({
  employment: 'e',
  legalEntity: 'le',
  country: null,
  start: '2020-01-01',
  exit: null,
  lastWorkingDay: null,
  relationship: 'employee',
  collectiveAgreement: null,
  workingTime: [{ from: '2020-01-01', to: null, kind: 'fixed', weeklyHours: 40, daysPerWeek: 5, fte: 1, contractualLeave: 30 }],
  leaveSeniority: null,
  flags: [],
  previous: {},
  settings: createSettings([]),
  ...over,
})

const week = [
  { date: '2027-03-01', hours: 8, scheduled: 8, reason: 'working' as const },
  { date: '2027-03-02', hours: 4, scheduled: 8, reason: 'company-day' as const },
  { date: '2027-03-03', hours: 0, scheduled: 8, reason: 'holiday' as const },
  { date: '2027-03-04', hours: 8, scheduled: 8, reason: 'working' as const },
  { date: '2027-03-05', hours: 0, scheduled: 0, reason: 'day-off' as const },
]

describe('counting a day', () => {
  it('in days a day takes its share of a working day; a company half day half, a holiday or day off nothing', () => {
    const days = countDays({ unit: { unit: 'days', halfDays: true }, plan: week, from: '2027-03-01', to: '2027-03-05', half: 'none', takes: true })
    expect(days.map((d) => d.amount)).toEqual([1, 0.5, 0, 1, 0])
  })

  it('half days at the edges take half; in hours a day takes its planned hours', () => {
    const days = countDays({ unit: { unit: 'hours', hoursPerDay: 8, partDays: 'below-one-day' }, plan: week, from: '2027-03-01', to: '2027-03-04', half: 'both', takes: true })
    expect(days.map((d) => d.amount)).toEqual([4, 4, 0, 4])
    expect(countDays({ unit: { unit: 'days', halfDays: true }, plan: week, from: '2027-03-01', to: '2027-03-01', half: 'none', takes: false })[0]).toMatchObject({ amount: 0, hours: 8 })
  })
})

describe('the order of use (L6)', () => {
  it('takes the part that expires first, then the older year, statutory before contractual', () => {
    const buckets = [
      { year: 2027, part: 'statutory' as const, left: 20, expiresOn: null },
      { year: 2026, part: 'contractual' as const, left: 2, expiresOn: '2027-03-31' },
      { year: 2026, part: 'statutory' as const, left: 3, expiresOn: '2027-03-31' },
    ]
    const days = Array.from({ length: 7 }, (_, i) => ({ date: `2027-03-0${i + 1}`, share: 1, hours: 8, amount: 1 }))
    expect(draw(buckets, days, '01-01')).toEqual([
      { year: 2026, part: 'statutory', amount: 3, on: '2027-03-01' },
      { year: 2026, part: 'contractual', amount: 2, on: '2027-03-04' },
      { year: 2027, part: 'statutory', amount: 2, on: '2027-03-06' },
    ])
  })

  it('never takes days that expired before the day, nor next year’s; what is missing leaves the year below zero', () => {
    const buckets = [
      { year: 2026, part: 'statutory' as const, left: 5, expiresOn: '2027-03-31' },
      { year: 2028, part: 'statutory' as const, left: 30, expiresOn: null },
    ]
    expect(draw(buckets, [{ date: '2027-04-01', share: 1, hours: 8, amount: 1 }], '01-01')).toEqual([{ year: 2027, part: 'statutory', amount: 1, on: '2027-04-01' }])
    expect(buckets.find((b) => b.year === 2027)?.left).toBe(-1)
    expect(available(buckets, '2027-04-01', '01-01')).toBe(-1)
    expect(leaveYearOf('2027-05-31', '06-01')).toBe(2026)
  })
})

describe('grants', () => {
  it('[S3] the contractual part is the contract’s days per working-time period beyond a whole statutory year at that working time, pro rata and rounded up to the half day (L1, L7)', () => {
    const unit = { unit: 'days' as const, halfDays: true }
    const twenty = () => 20
    expect(companyTargets({ facts: facts(), year: 2027, yearStart: '01-01', unit, fullYear: twenty, policy: DEFAULT_POLICY })).toEqual({ contractual: 10, company: 0 })
    const joiner = facts({ start: '2027-08-01' })
    expect(companyTargets({ facts: joiner, year: 2027, yearStart: '01-01', unit, fullYear: twenty, policy: { ...DEFAULT_POLICY, extraDays: 2 } })).toEqual({ contractual: 4.5, company: 1 })
    const parttime = facts({ workingTime: [{ from: '2020-01-01', to: '2027-06-30', kind: 'fixed', weeklyHours: 40, daysPerWeek: 5, fte: 1, contractualLeave: 30 }, { from: '2027-07-01', to: null, kind: 'fixed', weeklyHours: 24, daysPerWeek: 3, fte: 0.6, contractualLeave: 18 }] })
    expect(companyTargets({ facts: parttime, year: 2027, yearStart: '01-01', unit, fullYear: (w) => (20 * w.daysPerWeek) / 5, policy: DEFAULT_POLICY }).contractual).toBe(8)
    expect(companyTargets({ facts: facts(), year: 2027, yearStart: '01-01', unit: { unit: 'hours', hoursPerDay: 8, partDays: 'always' }, fullYear: () => 160, policy: DEFAULT_POLICY }).contractual).toBe(80)
    expect(roundDays(12.26, 'nearest-half')).toBe(12.5)
    expect(roundDays(12.01, 'up-half')).toBe(12.5)
  })

  it('[S3] someone who joins in the first half of a year gets the full statutory year by law and their share of the contractual days (OPEN-220 D04)', () => {
    const unit = { unit: 'days' as const, halfDays: true }
    // Joined 15 June 2026 with 30 days: § 4 BUrlG gives the full 20 statutory days; the 10 contractual days are prorated.
    const d04 = facts({ start: '2026-06-15', workingTime: [{ from: '2026-06-15', to: null, kind: 'fixed', weeklyHours: 40, daysPerWeek: 5, fte: 1, contractualLeave: 30 }] })
    expect(companyTargets({ facts: d04, year: 2026, yearStart: '01-01', unit, fullYear: () => 20, policy: DEFAULT_POLICY }).contractual).toBe(5.5)
    // A contract that gives no more than the law has no contractual part.
    const atLaw = facts({ workingTime: [{ from: '2020-01-01', to: null, kind: 'fixed', weeklyHours: 40, daysPerWeek: 5, fte: 1, contractualLeave: 20 }] })
    expect(companyTargets({ facts: atLaw, year: 2027, yearStart: '01-01', unit, fullYear: () => 20, policy: DEFAULT_POLICY }).contractual).toBe(0)
  })

  it('posts only the difference to what is there, so a change is a new entry, never an edit', () => {
    const posted: Entry[] = [
      { year: 2027, part: 'statutory', kind: 'grant', amount: 20, label: 'annual', on: '2027-01-01' },
      { year: 2027, part: 'contractual', kind: 'grant', amount: 10, label: 'annual' },
    ]
    const grants = [{ year: 2027, on: '2027-01-01', amount: 16, kind: 'annual', rule: 'xx.pro-rata', keys: ['xx.leave.base'] }]
    expect(grantEntries({ year: 2027, grants, contractual: 10, company: 0, posted })).toEqual([
      { year: 2027, part: 'statutory', kind: 'grant', amount: -4, label: 'annual', rule: 'xx.pro-rata', keys: ['xx.leave.base'], on: '2027-01-01' },
    ])
    expect(grantEntries({ year: 2027, grants: [{ ...grants[0]!, amount: 20, on: '2027-03-01' }], contractual: 10, company: 0, posted }).map((e) => [e.amount, e.on])).toEqual([
      [20, '2027-03-01'],
      [-20, '2027-01-01'],
    ])
    expect(bucketsOf(posted, () => null)).toEqual([
      { year: 2027, part: 'statutory', left: 20, expiresOn: null },
      { year: 2027, part: 'contractual', left: 10, expiresOn: null },
    ])
  })
})

describe('types', () => {
  it('sickness is never shown to colleagues; a company may switch a type off or show it', () => {
    const types = typesFor([], [
      { key: 'sick', shown: true },
      { key: 'vacation', shown: true },
      { key: 'home-office', active: true },
      { key: 'c-wedding', name: 'Wedding', counts: 'own', limitDays: 2, approval: 'grant' },
    ])
    expect(types.find((x) => x.key === 'sick')?.shown).toBe(false)
    expect(types.find((x) => x.key === 'vacation')?.shown).toBe(true)
    expect(types.find((x) => x.key === 'home-office')).toMatchObject({ active: true, away: false })
    expect(types.find((x) => x.key === 'c-wedding')).toMatchObject({ source: 'company', name: 'Wedding', limitDays: 2, approval: 'grant' })
  })
})
