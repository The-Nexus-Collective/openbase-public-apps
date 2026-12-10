import { describe, expect, it } from 'vitest'
import { checklist, entityChecks, type AbsenceRow, type CloseInput, type EntityPerson, type PersonMonth } from '../shared/close'
import { scenarioFacts, type Value } from '../rules/core'
import type { MonthCheckInput, PayrollPack } from '../rules/payroll'
import { PACKS } from '../rules/registry'

/**
 * The checks read the law only from the country pack (R5): the value the rules dialog shows is the value the check
 * uses. Each scenario changes one row of the pack's table and sees the check follow.
 */
const DE = PACKS.DE!
const PL = PACKS.PL!

/** Every row of `key` reads `value` while `run` runs; the table is back as it was after. */
function withValue<T>(pack: PayrollPack, key: string, value: Value, run: () => T): T {
  const rows = pack.values.filter((v) => v.key === key) as { value: Value }[]
  if (!rows.length) throw new Error(`no row of ${key}`)
  const before = rows.map((r) => r.value)
  for (const r of rows) r.value = value
  try {
    return run()
  } finally {
    rows.forEach((r, i) => (r.value = before[i]!))
  }
}

const person = (p: Partial<PersonMonth> = {}): PersonMonth => ({
  employment: 'e1',
  employee: 'emp1',
  person: null,
  name: 'Emil Employee',
  personnelNumber: '1001',
  relationship: 'employee',
  startDate: '2020-01-01',
  exitDate: null,
  master: {},
  basePay: [{ validFrom: '2020-01-01', validTo: null, amount: { amount: 3100, currency: 'EUR' }, interval: 'month', paymentsPerYear: 12 }],
  components: [],
  absences: [],
  time: { month: '2026-09', state: 'closed', workedHours: 168 },
  exit: null,
  personal: null,
  answers: {},
  changes: [],
  ...p,
})

const facts = (country: 'DE' | 'PL') => scenarioFacts({ id: 'x', obligations: [], title: '', fn: '', facts: {}, input: {}, expect: null }, country)

const input = (pack: PayrollPack, month = '2026-10'): CloseInput => ({
  month,
  timeMonth: month,
  pack,
  fields: pack.fields,
  facts: facts(pack.country as 'DE' | 'PL'),
  proration: 'calendar-days',
  employer: {},
  sources: { leave: 'ok', time: 'ok', pay: 'ok', personal: 'ok' },
})

const absence = (a: Partial<AbsenceRow>): AbsenceRow => ({
  absence: 'a1',
  type: 'sick',
  category: 'sick',
  unit: 'days',
  startDate: '2026-10-05',
  endDate: '2026-10-09',
  half: 'none',
  from: '2026-10-05',
  to: '2026-10-09',
  calendarDays: 5,
  days: 5,
  hours: 40,
  amount: 0,
  certificate: 'received',
  certificateKind: 'eau',
  followsIllness: null,
  counters: [],
  ...a,
})

const rulesOf = (pack: PayrollPack, p: PersonMonth, month = '2026-10') => checklist(p, input(pack, month)).map((c) => c.rule)

const monthChecks = (pack: PayrollPack, over: Partial<MonthCheckInput>) =>
  pack.monthChecks({ facts: facts(pack.country as 'DE' | 'PL'), month: '2026-10-01', category: null, insurance: {}, regular: null, hourly: false, absences: [], personal: null, ...over }).map((f) => f.rule)

const staff = (n: number, p: Partial<EntityPerson> = {}): EntityPerson[] => Array.from({ length: n }, () => ({ startDate: '2020-01-01', exitDate: null, relationship: 'employee', fte: 1, ...p }))

describe('the checks read the law from the country pack, as the rules dialog shows it (R5)', () => {
  it('[S90] PD2: the waiting period before continued pay is the pack’s de.sick.waitingWeeks', () => {
    // Sick 20 days after the start: inside four weeks, outside two.
    const p = person({ startDate: '2026-09-15', absences: [absence({})] })
    expect(rulesOf(DE, p)).toContain('de.PD2.waiting')
    withValue(DE, 'de.sick.waitingWeeks', 2, () => expect(rulesOf(DE, p)).not.toContain('de.PD2.waiting'))
  })

  it('[S91] PD10: the U1 levy hint counts up to the pack’s de.sick.u1MaxEmployees', () => {
    expect(entityChecks(DE, staff(25), {}, '2026-10').map((c) => c.rule)).toEqual(['de.PD10.u1'])
    withValue(DE, 'de.sick.u1MaxEmployees', 20, () => expect(entityChecks(DE, staff(25), {}, '2026-10')).toEqual([]))
    expect(entityChecks(DE, staff(25), { u1: true }, '2026-10')).toEqual([])
  })

  it('[S92] PL61: the employer pays sickness benefit itself from the pack’s pl.sick.selfPayerMinInsured', () => {
    expect(entityChecks(PL, staff(21), {}, '2026-12').map((c) => c.rule)).toEqual(['pl.PL61.self-payer'])
    expect(entityChecks(PL, staff(20), {}, '2026-12')).toEqual([])
    withValue(PL, 'pl.sick.selfPayerMinInsured', 30, () => expect(entityChecks(PL, staff(21), {}, '2026-12')).toEqual([]))
    withValue(PL, 'pl.sick.selfPayerMinInsured', 20, () => expect(entityChecks(PL, staff(20), {}, '2026-12').map((c) => c.rule)).toEqual(['pl.PL61.self-payer']))
  })

  it('[S93] PL61: the insured are counted on the pack’s pl.sick.selfPayerCountingDate', () => {
    // 21 insured until mid-November, 20 after.
    const people = [...staff(20), ...staff(1, { exitDate: '2026-11-15' })]
    expect(entityChecks(PL, people, {}, '2026-12')).toEqual([])
    withValue(PL, 'pl.sick.selfPayerCountingDate', '11-10', () => expect(entityChecks(PL, people, {}, '2026-12').map((c) => c.rule)).toEqual(['pl.PL61.self-payer']))
  })

  it('[S94] PL60: the waiting period for sickness benefit is the pack’s pl.sick.waitingDays', () => {
    const p = person({ master: { insurance: { insuredSince: '2026-09-20' } }, absences: [absence({})] })
    expect(rulesOf(PL, p)).toContain('pl.PL60.waiting')
    withValue(PL, 'pl.sick.waitingDays', 10, () => expect(rulesOf(PL, p)).not.toContain('pl.PL60.waiting'))
  })

  it('[S95] PD56: the interruption report follows the pack’s de.ss.interruptionAfterFullMonths', () => {
    const unpaid = absence({ type: 'unpaid', category: 'unpaid', startDate: '2026-09-01', endDate: '2026-10-31', from: '2026-10-01', to: '2026-10-31' })
    const p = person({ absences: [unpaid] })
    expect(rulesOf(DE, p)).toContain('de.PD56.unpaid-month')
    withValue(DE, 'de.ss.interruptionAfterFullMonths', 3, () => expect(rulesOf(DE, p)).not.toContain('de.PD56.unpaid-month'))
    withValue(DE, 'de.ss.interruptionAfterFullMonths', 2, () => expect(rulesOf(DE, p)).toContain('de.PD56.unpaid-month'))
  })

  it('[S96] PL72: PPK is due after the pack’s pl.ppk.enrolmentAfterMonths', () => {
    const p = person({ startDate: '2026-07-01' })
    expect(rulesOf(PL, p)).toContain('pl.PL72.ppk-due')
    withValue(PL, 'pl.ppk.enrolmentAfterMonths', 6, () => expect(rulesOf(PL, p)).not.toContain('pl.PL72.ppk-due'))
  })

  it('[S97] PD19: the declaration on other jobs is asked again after the pack’s de.minijob.declarationRenewMonths', () => {
    const insurance = { multipleEmployment: true, multipleEmploymentOn: '2025-08-01' }
    const p = person({ master: { category: { category: 'de.mini-job' }, insurance } })
    expect(rulesOf(DE, p)).toEqual(expect.arrayContaining(['de.PD19.declaration-old', 'de.PD19.renew']))
    withValue(DE, 'de.minijob.declarationRenewMonths', 18, () => expect(rulesOf(DE, p).filter((r) => r.startsWith('de.PD19'))).toEqual([]))
  })

  it('[S98] PD37: the letter U comes from the pack’s de.tax.letterUWorkdays', () => {
    // Monday to Friday without pay: five working days.
    const absences = [absence({ type: 'unpaid', category: 'unpaid' })]
    expect(monthChecks(DE, { absences })).toContain('de.PD37.letter-u')
    withValue(DE, 'de.tax.letterUWorkdays', 6, () => expect(monthChecks(DE, { absences })).not.toContain('de.PD37.letter-u'))
  })

  it('[S99] PL68: the youth relief ends at the pack’s pl.tax.youthReliefAgeUnder', () => {
    const personal = { dateOfBirth: '2000-10-15', gender: 'male' }
    expect(monthChecks(PL, { personal })).toContain('pl.PL68.turns-26')
    withValue(PL, 'pl.tax.youthReliefAgeUnder', 27, () => expect(monthChecks(PL, { personal })).not.toContain('pl.PL68.turns-26'))
  })

  it('[S100] PL55: FP and FGŚP stop for a woman at the pack’s pl.funds.exemptAgeWomen', () => {
    const personal = { dateOfBirth: '1971-05-10', gender: 'female' }
    expect(monthChecks(PL, { personal })).toContain('pl.PL55.age')
    withValue(PL, 'pl.funds.exemptAgeWomen', 60, () => expect(monthChecks(PL, { personal })).not.toContain('pl.PL55.age'))
  })

  it('[S101] PL55: FP and FGŚP stop for a man at the pack’s pl.funds.exemptAgeMen', () => {
    const personal = { dateOfBirth: '1966-05-10', gender: 'male' }
    expect(monthChecks(PL, { personal })).toContain('pl.PL55.age')
    withValue(PL, 'pl.funds.exemptAgeMen', 65, () => expect(monthChecks(PL, { personal })).not.toContain('pl.PL55.age'))
  })

  it('[S102] PL74: PPK re-enrolment comes every pack’s pl.ppk.reEnrolmentYears', () => {
    const insurance = { ppk: 'opted-out' }
    expect(monthChecks(PL, { month: '2027-02-01', insurance })).toContain('pl.PL74.re-enrolment')
    withValue(PL, 'pl.ppk.reEnrolmentYears', 3, () => expect(monthChecks(PL, { month: '2027-02-01', insurance })).not.toContain('pl.PL74.re-enrolment'))
  })

  it('[S103] PL74: PPK re-enrolment falls on the pack’s pl.ppk.reEnrolmentDay', () => {
    const insurance = { ppk: 'opted-out' }
    expect(monthChecks(PL, { month: '2027-02-01', insurance })).toContain('pl.PL74.re-enrolment')
    withValue(PL, 'pl.ppk.reEnrolmentDay', '01-15', () => expect(monthChecks(PL, { month: '2027-02-01', insurance })).not.toContain('pl.PL74.re-enrolment'))
  })

  it('[S104] PD47: a month no audit covered yet is kept the pack’s de.ss.auditIntervalYears and the year after', () => {
    const kept = () => DE.retention({ record: 'close', facts: facts('DE'), date: '2026-03-31' })
    // The Lohnkonto's six years are longer than an audit four years on.
    expect(kept()).toBe('2032-12-31')
    withValue(DE, 'de.ss.auditIntervalYears', 8, () => expect(kept()).toBe('2035-12-31'))
  })
})
