import { describe, expect, it } from 'vitest'
import { createSettings, type Facts } from '../rules/core'
import type { LeavePack } from '../rules/leave'
import { neutralPack } from '../rules/neutral'
import { giveBack, noticesDue, restore, ruleKey } from '../shared/duties'
import { planAccount, type AccountState } from '../server/account'

const facts: Facts = {
  employment: 'e',
  legalEntity: 'le',
  country: 'XX',
  start: '2025-01-01',
  exit: null,
  lastWorkingDay: null,
  relationship: 'employee',
  collectiveAgreement: null,
  workingTime: [{ from: '2025-01-01', to: null, kind: 'fixed', weeklyHours: 40, daysPerWeek: 5, fte: 1, contractualLeave: 20 }],
  leaveSeniority: null,
  flags: [],
  previous: {},
  settings: createSettings([]),
}

/** A pack that grants 20 days and lets them expire on 31 March after a notice on 1 October, as a stand-in for a country. */
const fake: LeavePack = {
  ...neutralPack,
  country: 'XX',
  entitlement: ({ year }) => [{ year, on: `${year}-01-01`, amount: 20, kind: 'annual', rule: 'xx.grant', keys: [] }],
  afterYear: ({ year, left, notices }) => ({
    expiresOn: notices.some((n) => n.year === year) ? `${year + 1}-03-31` : null,
    overdueFrom: null,
    notices: left > 0 ? [{ on: `${year}-10-01`, to: 'person', rule: 'xx.notice' }] : [],
    deadlines: [],
  }),
}

const state = (over: Partial<AccountState> = {}): AccountState => ({
  employment: { ref: 'e', employee: 'p', legalEntity: 'le', start: '2025-01-01', exit: null, lastWorkingDay: null, relationship: 'employee', collectiveAgreement: null, location: null, team: null, leaveSeniorityFrom: null, seniorityMasked: false },
  facts,
  pack: fake,
  unit: { unit: 'days', halfDays: true },
  yearStart: '01-01',
  posted: [],
  absences: [],
  policies: [],
  types: [],
  notices: [],
  sick: [],
  reductions: [],
  today: '2026-06-01',
  ...over,
})

describe('notices and expiry (L5)', () => {
  it('a notice the pack schedules is due once per year, rule and recipient', () => {
    const due = noticesDue({ pack: fake, facts, years: [2025, 2026], left: () => 5, sent: [{ year: 2025, on: '2025-10-01', rule: 'xx.notice', to: 'person' }], sick: [], today: '2026-10-02' })
    expect(due).toEqual([{ year: 2026, rule: 'xx.notice', to: 'person', due: '2026-10-01', expiresOn: null }])
    expect(noticesDue({ pack: fake, facts, years: [2026], left: () => 0, sent: [], sick: [], today: '2026-12-31' })).toEqual([])
  })

  it('days left after their expiry date expire, and only after the notice; a cancelled booking that gives days back to an expired year expires them again', () => {
    const without = planAccount(state({ today: '2026-06-01' }))
    expect(without.grants.filter((g) => g.kind === 'expiry')).toEqual([])
    const told = planAccount(state({ today: '2026-06-01', notices: [{ year: 2025, on: '2025-10-01', rule: 'xx.notice' }] }))
    expect(told.grants.filter((g) => g.kind === 'expiry')).toEqual([{ year: 2025, part: 'statutory', kind: 'expiry', amount: -20, label: 'expiry', rule: 'core.L5.expiry', on: '2026-03-31' }])
    const posted = [
      { id: 'g', year: 2025, part: 'statutory' as const, kind: 'grant' as const, amount: 20, label: 'annual' },
      { id: 'x', year: 2025, part: 'statutory' as const, kind: 'expiry' as const, amount: -20, label: 'expiry' },
      { id: 'a', year: 2025, part: 'statutory' as const, kind: 'adjustment' as const, amount: 2, label: 'correction' },
    ]
    const again = planAccount(state({ today: '2026-06-01', posted, notices: [{ year: 2025, on: '2025-10-01', rule: 'xx.notice' }] }))
    expect(again.grants.filter((g) => g.kind === 'expiry' && g.year === 2025)).toEqual([expect.objectContaining({ amount: -2 })])
  })

  it('a declared reduction is posted once', () => {
    const r = { id: 'r1', person: 'p', employment: 'e', year: 2026, amount: 3, from: '2026-02-01', to: '2026-04-30', rule: 'xx.reduction', mode: 'proposed', state: 'declared' } as never
    const first = planAccount(state({ reductions: [r] }))
    expect(first.grants.filter((g) => g.kind === 'reduction')).toEqual([expect.objectContaining({ year: 2026, amount: -3, rule: 'xx.reduction#r1' })])
    const posted = [{ id: 'p1', year: 2026, part: 'statutory' as const, kind: 'reduction' as const, amount: -3, rule: 'xx.reduction#r1' }]
    expect(planAccount(state({ reductions: [r], posted })).grants.filter((g) => g.kind === 'reduction')).toEqual([])
  })
})

describe('sick during leave (L8)', () => {
  it('gives back the days a certified sickness covers, and HR can take them back', () => {
    const days = ['2027-03-01', '2027-03-02', '2027-03-03'].map((date) => ({ date, share: 1, hours: 8, amount: 1 }))
    const { days: after, back } = giveBack(days, { from: '2027-03-02', to: '2027-03-05' })
    expect(after.map((d) => d.amount)).toEqual([1, 0, 0])
    expect(back).toEqual([{ date: '2027-03-02', amount: 1 }, { date: '2027-03-03', amount: 1 }])
    expect(restore(after, back).map((d) => d.amount)).toEqual([1, 1, 1])
    expect(ruleKey('de.LD6.notice')).toBe('rule_de-LD6-notice')
  })
})
