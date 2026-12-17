import { describe, expect, it } from 'vitest'
import { createSettings, type Facts } from '../rules/core'
import { dePack } from '../rules/de/pack'
import type { LeavePack } from '../rules/leave'
import { neutralPack } from '../rules/neutral'
import { plPack } from '../rules/pl/pack'
import { typesFor } from '../shared/catalog'
import { accountLines, deadlinesDue, planAccount, policyIn, type AccountState } from '../server/account'

const facts = (over: Partial<Facts> = {}): Facts => ({
  employment: 'e',
  legalEntity: 'le',
  country: 'XX',
  start: '2025-01-01',
  exit: null,
  lastWorkingDay: null,
  relationship: 'employee',
  collectiveAgreement: null,
  workingTime: [{ from: '2025-01-01', to: null, kind: 'fixed', weeklyHours: 40, daysPerWeek: 5, fte: 1, contractualLeave: 30 }],
  leaveSeniority: null,
  flags: [],
  previous: {},
  settings: createSettings([]),
  ...over,
})

/** 20 statutory days a year; an exit in the first quarter leaves a quarter of them, as § 5 BUrlG would. */
const pack: LeavePack = {
  ...neutralPack,
  country: 'XX',
  entitlement: ({ facts: f, year }) => [{ year, on: `${year}-01-01`, amount: f.exit && f.exit < `${year}-04-01` ? 5 : 20, kind: 'annual', rule: 'xx.grant', keys: [] }],
}

const state = (over: Partial<AccountState> = {}): AccountState => ({
  employment: { ref: 'e', employee: 'p', legalEntity: 'le', start: '2025-01-01', exit: null, lastWorkingDay: null, relationship: 'employee', collectiveAgreement: null, location: null, team: null, leaveSeniorityFrom: null, seniorityMasked: false },
  facts: facts(),
  pack,
  unit: { unit: 'days', halfDays: true },
  yearStart: '01-01',
  posted: [],
  absences: [],
  policies: [],
  types: [],
  notices: [],
  sick: [],
  reductions: [],
  today: '2027-01-04',
  ...over,
})

/** Posts what a sync of `s` would post, as the ledger keeps it. */
function synced(s: AccountState): AccountState['posted'] {
  const plan = planAccount(s)
  return [...s.posted, ...[...plan.grants, ...plan.bookings].map((e, i) => ({ ...e, id: `${s.posted.length + i}`, label: e.label ?? null, rule: e.rule ?? null, absence: e.absence ?? null, on: e.on ?? null, reverses: null }))]
}

const line = (s: AccountState, year: number, part: string) => accountLines(s).lines.find((l) => l.year === year && l.part === part)

describe('an exit taken back (OPEN-250)', () => {
  it('leaves granted and taken as if the exit was never recorded; what is left was right before and stays so', () => {
    const before = state()
    const posted = synced(before)
    // The dismissal for 31 March 2027 is recorded: the year's grants are prorated to it.
    const leaving = state({ posted, facts: facts({ exit: '2027-03-31' }) })
    expect(line(leaving, 2027, 'statutory')).toMatchObject({ granted: 5, taken: 0, left: 5 })
    const withExit = synced(leaving)
    expect(withExit.length).toBeGreaterThan(posted.length)
    // Taken back the same day: the grants are posted back, and the account reads as before.
    const back = state({ posted: withExit })
    const after = state({ posted: synced(back) })
    for (const part of ['statutory', 'contractual'] as const) {
      expect(line(after, 2027, part)).toEqual(line(before, 2027, part))
      expect(line(after, 2027, part)?.taken).toBe(0)
    }
    expect(line(after, 2027, 'statutory')).toMatchObject({ granted: 20, taken: 0, left: 20 })
    expect(line(after, 2027, 'contractual')).toMatchObject({ granted: 10, taken: 0, left: 10 })
  })

  it('still shows the days the previous employer granted as taken, as before', () => {
    const credited: LeavePack = { ...pack, entitlement: ({ year }) => [{ year, on: `${year}-01-01`, amount: 20, kind: 'annual', rule: 'xx.grant', keys: [] }, { year, on: `${year}-01-01`, amount: -12, kind: 'previous', rule: 'xx.previous', keys: [] }] }
    const s = state({ pack: credited, facts: facts({ start: '2027-01-01' }) })
    expect(line(state({ pack: credited, facts: facts({ start: '2027-01-01' }), posted: synced(s) }), 2027, 'statutory')).toMatchObject({ granted: 20, taken: 12, left: 8 })
  })
})

describe('policies of one legal entity (OPEN-249)', () => {
  it('a legal entity’s policy never reaches a person of another, also one hired after it exists', () => {
    const gmbh = { id: 'p', type: 'vacation', legalEntity: 'le-de', fromYear: 2026, extraDays: 10, contractualExpires: '03-31' } as unknown as AccountState['policies'][number]
    // Hired at the sp. z o.o. on 14 December 2026, with no contractual days of their own.
    const hire = facts({ legalEntity: 'le-pl', start: '2026-12-14', workingTime: [{ from: '2026-12-14', to: null, kind: 'fixed', weeklyHours: 40, daysPerWeek: 5, fte: 1, contractualLeave: null }] })
    const s = state({ facts: hire, policies: [gmbh], employment: { ...state().employment, legalEntity: 'le-pl', start: '2026-12-14' } })
    expect(policyIn(s, 2027)).toMatchObject({ extraDays: 0, contractualExpires: null })
    const parts = accountLines(state({ ...s, posted: synced(s) })).lines.filter((l) => l.part !== 'statutory')
    expect(parts.every((l) => l.granted === 0)).toBe(true)
    // The GmbH's own person gets it.
    expect(policyIn(state({ facts: facts({ legalEntity: 'le-de' }), policies: [gmbh] }), 2027).extraDays).toBe(10)
  })
})

describe('the figures of the demo company (OPEN-220)', () => {
  it('D04: joined 15 June 2026 with 30 days: the full statutory 20 by § 4 BUrlG and 5.5 contractual days', () => {
    const d04 = state({
      pack: dePack,
      facts: facts({ country: 'DE', start: '2026-06-15', workingTime: [{ from: '2026-06-15', to: null, kind: 'fixed', weeklyHours: 40, daysPerWeek: 5, fte: 1, contractualLeave: 30 }] }),
      today: '2026-12-08',
    })
    const after = state({ ...d04, posted: synced(d04) })
    expect(line(after, 2026, 'statutory')?.granted).toBe(20)
    expect(line(after, 2026, 'contractual')?.granted).toBe(5.5)
    expect(line(after, 2027, 'contractual')?.granted).toBe(10)
  })

  it('P08: with the 7-hour norm her 35-hour week is full time: 140 hours a year, 20 days of 7 hours', () => {
    const p08 = state({
      pack: plPack,
      unit: { unit: 'hours', hoursPerDay: 7, partDays: 'below-one-day' },
      facts: facts({ country: 'PL', start: '2021-06-01', flags: [{ kind: 'reduced-daily-norm', from: '2021-06-01', to: null }], workingTime: [{ from: '2021-06-01', to: null, kind: 'fixed', weeklyHours: 35, daysPerWeek: 5, fte: 0.875, contractualLeave: null }] }),
    })
    const after = state({ ...p08, posted: synced(p08) })
    expect(line(after, 2027, 'statutory')?.granted).toBe(140)
    expect(line(after, 2027, 'contractual')?.granted ?? 0).toBe(0)
  })

  it('D10: a minor gets § 19 JArbSchG’s days as the statutory part, the contract’s days beyond them as contractual', () => {
    const d10 = state({
      pack: dePack,
      facts: facts({ country: 'DE', start: '2026-08-03', flags: [{ kind: 'under-18', from: '2026-08-03', to: '2027-09-23' }], workingTime: [{ from: '2026-08-03', to: null, kind: 'fixed', weeklyHours: 40, daysPerWeek: 5, fte: 1, contractualLeave: 30 }] }),
    })
    const after = state({ ...d10, posted: synced(d10) })
    // 25 working days on a six-day week at the start of 2027 (17 then): 20.83 at five days; 30 − 20.83 rounds up to 9.5.
    expect(line(after, 2027, 'statutory')?.granted).toBe(20.8333)
    expect(line(after, 2027, 'contractual')?.granted).toBe(9.5)
  })
})

describe('years after the exit (OPEN-260)', () => {
  it('takes back the grants of a year that begins after the last day, with its rule; an exit taken back grants it again', () => {
    // On 4 January 2027 the account already holds 2028, granted ahead.
    const before = state()
    const posted = synced(before)
    expect(line(state({ posted }), 2028, 'statutory')).toMatchObject({ granted: 20, left: 20 })
    // The resignation for 15 January 2027 is recorded: nothing is owed for 2028.
    const leaving = state({ posted, facts: facts({ exit: '2027-01-15' }) })
    const withExit = synced(leaving)
    const back = withExit.slice(posted.length).filter((e) => e.year === 2028)
    expect(back.map((e) => [e.part, e.amount, e.rule]).sort()).toEqual([
      ['contractual', -10, 'core.L11.after-exit'],
      ['statutory', -20, 'core.L11.after-exit'],
    ])
    const left = state({ posted: withExit, facts: facts({ exit: '2027-01-15' }) })
    expect(accountLines(left).lines.filter((l) => l.year === 2028)).toEqual([])
    expect(synced(left)).toHaveLength(withExit.length)
    // Taken back, the employment runs on and 2028 is granted again.
    const again = state({ posted: synced(state({ posted: withExit })) })
    expect(line(again, 2028, 'statutory')).toMatchObject({ granted: 20, taken: 0, left: 20 })
    expect(line(again, 2028, 'contractual')).toMatchObject({ granted: 10, taken: 0, left: 10 })
  })
})

describe('expired days (OPEN-262)', () => {
  it('shows what expired apart from what was taken, on every line', () => {
    // 2026: 20 statutory and 10 contractual days, 8 taken, the rest expired on 31 March 2027.
    const expiring: LeavePack = { ...pack, afterYear: ({ year }) => ({ expiresOn: `${year + 1}-03-31`, overdueFrom: null, notices: [], deadlines: [] }) }
    const s = state({ pack: expiring, facts: facts({ start: '2026-01-01' }), today: '2026-12-31' })
    const taken = { id: 'taken', year: 2026, part: 'statutory' as const, kind: 'adjustment' as const, amount: -8, label: 'taken-before-openbase', rule: null, absence: null, on: '2026-08-10', reverses: null }
    const granted = [...synced(s), taken]
    const after = state({ ...s, posted: synced(state({ ...s, posted: granted, today: '2027-04-01' })), today: '2027-04-01' })
    expect(line(after, 2026, 'statutory')).toMatchObject({ granted: 20, taken: 8, expired: 12, left: 0 })
    expect(line(after, 2026, 'contractual')).toMatchObject({ granted: 10, taken: 0, expired: 10, left: 0 })
  })
})

describe('Polish days that may be time-barred (PL10)', () => {
  /** P04 of the demo company: Polish, full time, books no leave; the daily run syncs the account each year. */
  const p04 = (over: Partial<AccountState> = {}) =>
    state({
      pack: plPack,
      unit: { unit: 'hours', hoursPerDay: 8, partDays: 'below-one-day' },
      facts: facts({ country: 'PL', start: '2024-03-01', workingTime: [{ from: '2024-03-01', to: null, kind: 'fixed', weeklyHours: 40, daysPerWeek: 5, fte: 1, contractualLeave: null }] }),
      types: typesFor(plPack.types, []),
      ...over,
    })
  const through = (s: AccountState, days: readonly string[]) => days.reduce((acc, today) => ({ ...acc, today, posted: synced({ ...acc, today }) }), s)
  const SYNCS = ['2026-12-07', '2027-01-04', '2028-01-03', '2029-01-02', '2030-01-02', '2031-01-02']

  it('[S136] HR sees on 2 October 2031 that the 160 hours of 2027 may be time-barred, though the year left the account’s window', () => {
    const on = { ...through(p04(), SYNCS), today: '2031-10-02' }
    const { lines } = accountLines(on)
    expect(lines.find((l) => l.year === 2027 && l.part === 'statutory')?.left).toBe(160)
    expect(deadlinesDue(on, lines)).toContainEqual({ year: 2027, left: 160, on: '2031-10-01', rule: 'pl.PL10.time-barred' })
  })

  it('[S137] three months of childcare leave in 2029 move the day the 2027 hours may be time-barred to 30 December 2031', () => {
    const childcare = { id: 'c', type: 'pl.childcare-leave', healthType: null, state: 'approved', startDate: '2029-01-01', endDate: '2029-03-31', amount: 0, days: [] } as unknown as AccountState['absences'][number]
    const synced2031 = through(p04({ absences: [childcare] }), SYNCS)
    const barred = (today: string) => {
      const on = { ...synced2031, today }
      return deadlinesDue(on, accountLines(on).lines).filter((d) => d.year === 2027 && d.rule === 'pl.PL10.time-barred')
    }
    expect(barred('2031-10-02')).toEqual([])
    expect(barred('2031-12-30')).toEqual([{ year: 2027, left: 160, on: '2031-12-30', rule: 'pl.PL10.time-barred' }])
  })
})
