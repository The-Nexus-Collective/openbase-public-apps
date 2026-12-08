import { describe, expect, it } from 'vitest'
import { createSettings, type Facts } from '../rules/core'
import { dePack } from '../rules/de/pack'
import type { LeavePack } from '../rules/leave'
import { neutralPack } from '../rules/neutral'
import { plPack } from '../rules/pl/pack'
import { draw } from '../shared/account'
import { giveBack, restore } from '../shared/duties'
import { inEveryLanguage, inNumber, inPeriod } from '../shared/strings'
import { accountLines, expiryOf, planAccount, type AccountState } from '../server/account'
import { noticeVars } from '../server/duties'

const facts = (over: Partial<Facts> = {}): Facts => ({
  employment: 'e',
  legalEntity: 'le',
  country: 'XX',
  start: '2026-01-01',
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

/** 20 statutory days a year that expire on 31 March after a notice; the contract gives 30, so 10 are contractual. */
const fake: LeavePack = {
  ...neutralPack,
  country: 'XX',
  entitlement: ({ year }) => [{ year, on: `${year}-01-01`, amount: 20, kind: 'annual', rule: 'xx.grant', keys: [] }],
  afterYear: ({ year, notices, protection = [] }) => {
    const kept = protection.some((p) => p.from <= `${year + 1}-03-31` && p.to >= `${year}-01-01`) ? `${year + 2}-12-31` : null
    const told = notices.some((n) => n.year === year)
    return { expiresOn: told ? (kept ?? `${year + 1}-03-31`) : null, keptUntil: kept, overdueFrom: null, notices: [], deadlines: [] }
  },
}

const types = [
  { key: 'vacation', category: 'paid-vacation', counts: 'annual' },
  { key: 'xx.maternity', category: 'maternity', counts: 'none' },
] as unknown as AccountState['types']

const state = (over: Partial<AccountState> = {}): AccountState => ({
  employment: { ref: 'e', employee: 'p', legalEntity: 'le', start: '2025-01-01', exit: null, lastWorkingDay: null, relationship: 'employee', collectiveAgreement: null, location: null, team: null, leaveSeniorityFrom: null, seniorityMasked: false },
  facts: facts(),
  pack: fake,
  unit: { unit: 'days', halfDays: true },
  yearStart: '01-01',
  posted: [],
  absences: [],
  policies: [],
  types,
  notices: [],
  sick: [],
  reductions: [],
  today: '2026-06-01',
  ...over,
})

const policy = (over: Record<string, unknown>) => ({ id: 'p', type: 'vacation', legalEntity: '*', fromYear: 2020, archived: false, ...over }) as never
const days = (dates: string[]) => dates.map((date) => ({ date, share: 1, hours: 8, amount: 1 }))
const vacation = (id: string, from: string, to: string, dates: string[], over: Record<string, unknown> = {}) =>
  ({ id, person: 'p', employment: 'e', type: 'vacation', state: 'approved', startDate: from, endDate: to, amount: dates.length, days: days(dates), ...over }) as never
const sum = (list: { amount: number }[]) => Math.round(list.reduce((s, e) => s + e.amount, 0) * 1e4) / 1e4

describe('the order of use (L6, OPEN-231)', () => {
  it('[S92] the older year first; within a year the statutory days before the contractual ones, unless the policy says the contract puts them first', () => {
    const buckets = () => [
      { year: 2026, part: 'contractual' as const, left: 10, expiresOn: '2027-03-31' },
      { year: 2026, part: 'statutory' as const, left: 20, expiresOn: null },
      { year: 2025, part: 'contractual' as const, left: 1, expiresOn: null },
    ]
    const week = days(['2026-12-28', '2026-12-29', '2026-12-30'])
    // Before, the part that expires first went first: the contractual days, into minus while statutory days were left (D04).
    expect(draw(buckets(), week, '01-01')).toEqual([
      { year: 2025, part: 'contractual', amount: 1, on: '2026-12-28' },
      { year: 2026, part: 'statutory', amount: 2, on: '2026-12-29' },
    ])
    expect(draw(buckets(), week, '01-01', () => 'contractual')).toEqual([
      { year: 2025, part: 'contractual', amount: 1, on: '2026-12-28' },
      { year: 2026, part: 'contractual', amount: 2, on: '2026-12-29' },
    ])
    const planned = planAccount(state({ today: '2026-12-31', absences: [vacation('a', '2026-12-28', '2026-12-30', ['2026-12-28', '2026-12-29', '2026-12-30'])] }))
    expect(planned.bookings).toEqual([expect.objectContaining({ year: 2026, part: 'statutory', amount: -3 })])
    const theirs = planAccount(state({ today: '2026-12-31', policies: [policy({ drawOrder: 'contractual' })], absences: [vacation('a', '2026-12-28', '2026-12-30', ['2026-12-28', '2026-12-29', '2026-12-30'])] }))
    expect(theirs.bookings).toEqual([expect.objectContaining({ year: 2026, part: 'contractual', amount: -3 })])
  })

  it('[S93] a contractual part booked below zero is drawn again in the order of use, and a second sync finds nothing to do', () => {
    const posted = [
      { id: 'g1', year: 2026, part: 'statutory' as const, kind: 'grant' as const, amount: 20, label: 'annual', on: '2026-01-01' },
      { id: 'g2', year: 2026, part: 'contractual' as const, kind: 'grant' as const, amount: 10, label: 'annual' },
      // Booked while the rules counted 13 contractual days that are 10 now: three days below zero.
      { id: 'b1', year: 2026, part: 'contractual' as const, kind: 'booking' as const, amount: -13, label: 'booking', absence: 'a', on: '2026-08-03' },
    ]
    const dates = ['2026-08-03', '2026-08-04', '2026-08-05', '2026-08-06', '2026-08-07', '2026-08-10', '2026-08-11', '2026-08-12', '2026-08-13', '2026-08-14', '2026-08-17', '2026-08-18', '2026-08-19']
    const s = state({ today: '2026-09-01', posted, absences: [vacation('a', '2026-08-03', '2026-08-19', dates)] })
    const plan = planAccount(s)
    expect(plan.reversals).toEqual(['b1'])
    expect(plan.bookings).toEqual([expect.objectContaining({ year: 2026, part: 'statutory', amount: -13 })])
    const after = [...posted, { id: 'r1', year: 2026, part: 'contractual' as const, kind: 'booking' as const, amount: 13, reverses: 'b1' }, ...plan.bookings.map((b, i) => ({ ...b, id: `n${i}` }))]
    const again = planAccount(state({ today: '2026-09-01', posted: after, absences: s.absences }))
    expect(again.reversals).toEqual([])
    expect(again.bookings).toEqual([])
    expect(accountLines(state({ today: '2026-09-01', posted: after, absences: s.absences })).lines.every((l) => l.left >= 0)).toBe(true)
  })
})

describe('expiry never below zero (L5, OPEN-231)', () => {
  const told = [{ year: 2026, on: '2026-10-01', rule: 'xx.notice' }]

  it('[S94] a part already below zero loses nothing to expiry, and one that expired too much gets the difference back', () => {
    const statutory = (g: { kind: string; year: number; part: string }) => g.kind === 'expiry' && g.year === 2026 && g.part === 'statutory'
    const negative = [
      { id: 'g', year: 2026, part: 'statutory' as const, kind: 'grant' as const, amount: 20, label: 'annual', on: '2026-01-01' },
      { id: 'a', year: 2026, part: 'statutory' as const, kind: 'adjustment' as const, amount: -22, label: 'correction' },
    ]
    expect(planAccount(state({ today: '2027-04-15', notices: told, posted: negative })).grants.filter(statutory)).toEqual([])
    const shrunk = [
      { id: 'g', year: 2026, part: 'statutory' as const, kind: 'grant' as const, amount: 20, label: 'annual', on: '2026-01-01' },
      { id: 'x', year: 2026, part: 'statutory' as const, kind: 'expiry' as const, amount: -5, label: 'expiry', rule: 'core.L5.expiry' },
      { id: 'a', year: 2026, part: 'statutory' as const, kind: 'adjustment' as const, amount: -17, label: 'correction' },
    ]
    expect(planAccount(state({ today: '2027-04-15', notices: told, posted: shrunk })).grants.filter(statutory)).toEqual([expect.objectContaining({ amount: 2 })])
  })

  it('[S95] leave not taken before a maternity period survives the expiry, the contractual part’s own date too; what had expired comes back (§ 24 MuSchG)', () => {
    const maternity = { id: 'm', person: 'p', employment: 'e', type: 'xx.maternity', state: 'approved', startDate: '2027-02-01', endDate: '2027-07-31', amount: 0, days: [] } as never
    const s = state({ today: '2027-04-15', notices: told, policies: [policy({ contractualExpires: '03-31' })] })
    expect(expiryOf(s, 2026, 'statutory')).toBe('2027-03-31')
    expect(expiryOf(s, 2026, 'contractual')).toBe('2027-03-31')
    const kept = { ...s, absences: [maternity] }
    expect(expiryOf(kept, 2026, 'statutory')).toBe('2028-12-31')
    expect(expiryOf(kept, 2026, 'contractual')).toBe('2028-12-31')
    // The expiry booked on 31 March before the maternity period was known is given back.
    const posted = [
      { id: 'g', year: 2026, part: 'contractual' as const, kind: 'grant' as const, amount: 10, label: 'annual' },
      { id: 'x', year: 2026, part: 'contractual' as const, kind: 'expiry' as const, amount: -10, label: 'expiry', rule: 'core.L5.expiry', on: '2027-03-31' },
    ]
    const back = planAccount({ ...kept, posted }).grants.filter((g) => g.kind === 'expiry' && g.year === 2026 && g.part === 'contractual')
    expect(back).toEqual([expect.objectContaining({ amount: 10 })])
  })

  it('[S96] the packs keep the year’s leave through maternity and parental leave: Germany to the end of the next year, Poland to 30 September of it', () => {
    const de = facts({ country: 'DE', start: '2020-01-01' })
    const notices = [{ year: 2026, on: '2026-10-01', rule: 'de.LD6.notice' }]
    expect(dePack.afterYear({ facts: de, year: 2026, left: 5, notices, sick: [] })).toMatchObject({ expiresOn: '2027-03-31', keptUntil: null })
    expect(dePack.afterYear({ facts: de, year: 2026, left: 5, notices, sick: [], protection: [{ from: '2027-01-10', to: '2027-09-30' }] })).toMatchObject({ expiresOn: '2028-12-31', keptUntil: '2028-12-31' })
    // A protection that began after the days could no longer be taken keeps nothing.
    expect(dePack.afterYear({ facts: de, year: 2026, left: 5, notices, sick: [], protection: [{ from: '2027-05-01', to: '2027-09-30' }] })).toMatchObject({ expiresOn: '2027-03-31', keptUntil: null })
    const pl = facts({ country: 'PL', start: '2020-01-01' })
    expect(plPack.afterYear({ facts: pl, year: 2026, left: 5, notices: [], sick: [], protection: [{ from: '2026-11-01', to: '2027-05-31' }] })).toMatchObject({ expiresOn: null, keptUntil: '2028-09-30' })
  })
})

describe('payout at the exit (L11, OPEN-232)', () => {
  const grants = [
    { id: 'g1', year: 2026, part: 'statutory' as const, kind: 'grant' as const, amount: 20, label: 'annual', on: '2026-01-01' },
    { id: 'g2', year: 2026, part: 'contractual' as const, kind: 'grant' as const, amount: 10, label: 'annual' },
  ]
  const leaving = (today: string, posted: AccountState['posted'] = grants) =>
    state({ today, posted, facts: facts({ exit: '2026-12-31', start: '2026-01-01' }), absences: [vacation('a', '2026-07-06', '2026-07-10', ['2026-07-06', '2026-07-07', '2026-07-08', '2026-07-09', '2026-07-10'])] })

  it('[S97] from the last day, what is left is paid out, statutory days first; it shows as paid out, not taken, and is booked once', () => {
    expect(planAccount(leaving('2026-12-30')).grants.filter((g) => g.kind === 'payout')).toEqual([])
    const plan = planAccount(leaving('2026-12-31'))
    const payout = plan.grants.filter((g) => g.kind === 'payout')
    expect(payout).toEqual([
      expect.objectContaining({ year: 2026, part: 'statutory', amount: -15, rule: 'core.L11.payout', on: '2026-12-31' }),
      expect.objectContaining({ year: 2026, part: 'contractual', amount: -10, rule: 'core.L11.payout', on: '2026-12-31' }),
    ])
    const posted = [...grants, ...plan.bookings.map((b, i) => ({ ...b, id: `b${i}` })), ...payout.map((p, i) => ({ ...p, id: `p${i}` }))]
    const after = leaving('2027-04-01', posted)
    expect(planAccount(after).grants.filter((g) => g.kind === 'payout' || g.kind === 'expiry')).toEqual([])
    const { lines } = accountLines(after)
    expect(sum(lines.map((l) => ({ amount: l.paidOut })))).toBe(25)
    expect(sum(lines.map((l) => ({ amount: l.taken })))).toBe(5)
    expect(sum(lines.map((l) => ({ amount: l.left })))).toBe(0)
  })
})

describe('sickness during leave (L8, OPEN-232)', () => {
  it('[S98] a day given back stays given back when the absence is counted again; a day HR took back is not given back again', () => {
    const leave = days(['2027-03-01', '2027-03-02', '2027-03-03'])
    const first = giveBack(leave, { from: '2027-03-02', to: '2027-03-02' })
    expect(first.back).toEqual([{ date: '2027-03-02', amount: 1 }])
    // The nightly recount restored the day; the sickness now runs a day longer.
    const second = giveBack(leave, { from: '2027-03-02', to: '2027-03-03' }, first.back)
    expect(second.days.map((d) => d.amount)).toEqual([1, 0, 0])
    expect(second.back.map((b) => b.date)).toEqual(['2027-03-02', '2027-03-03'])
    const undone = second.back.map((b) => ({ ...b, undone: true }))
    expect(restore(second.days, second.back).map((d) => d.amount)).toEqual([1, 1, 1])
    expect(giveBack(leave, { from: '2027-03-02', to: '2027-03-03' }, undone)).toEqual({ days: leave, back: undone })
  })
})

describe('dates, numbers and plurals in each language (OPEN-229)', () => {
  it('[S99] notices write dates and amounts as each language does, with the unit in the form the amount takes', () => {
    expect(inEveryLanguage('notifyApproved', { period: inPeriod('2026-12-28', '2026-12-30') })).toMatchObject({
      en: 'Your absence Dec 28, 2026 – Dec 30, 2026 is approved',
      de: 'Deine Abwesenheit 28.12.2026 – 30.12.2026 ist genehmigt',
    })
    expect(inEveryLanguage('notifyGivenBack', { days: inNumber(1), count: 1 })).toMatchObject({ en: 'Sickness gave you back 1 day of leave', de: 'Krankheit hat dir 1 Urlaubstag zurückgegeben' })
    expect(inEveryLanguage('notifyGivenBack', { days: inNumber(2), count: 2 }).pl).toBe('Choroba zwróciła ci 2 dni urlopu')
    expect(noticeVars({ days: '1', unit: 'days', year: '2026', date: '2027-03-31' }, 'de')).toEqual({ days: '1', unit: 'Tag', year: '2026', date: '31.03.2027' })
    expect(noticeVars({ days: '8.5', unit: 'days', year: '2026' }, 'de')).toMatchObject({ days: '8,5', unit: 'Tage' })
    expect(noticeVars({ days: '5', unit: 'hours', year: '2026' }, 'pl')).toMatchObject({ unit: 'godzin' })
    expect(noticeVars({ days: '24', unit: 'hours', year: '2026' }, 'pl')).toMatchObject({ unit: 'godziny' })
  })
})
