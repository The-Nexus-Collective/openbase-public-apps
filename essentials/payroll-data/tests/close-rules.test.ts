import { describe, expect, it } from 'vitest'
import { checklist, componentsIn, corrections, figuresOf, prorata, type AbsenceRow, type CloseInput, type PersonMonth } from '../shared/close'
import { scenarioFacts } from '../rules/core'
import { PACKS } from '../rules/registry'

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

const input = (country: 'DE' | 'PL', over: Partial<CloseInput> = {}): CloseInput => {
  const pack = PACKS[country]!
  return {
    month: '2026-10',
    timeMonth: '2026-09',
    pack,
    fields: pack.fields,
    facts: scenarioFacts({ id: 'x', obligations: [], title: '', fn: '', facts: {}, input: {}, expect: null }, country),
    proration: 'calendar-days',
    employer: {},
    sources: { leave: 'ok', time: 'ok', pay: 'ok', personal: 'ok' },
    ...over,
  }
}

const sick = (a: Partial<AbsenceRow>): AbsenceRow => ({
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

const rules = (checks: { rule: string; level: string }[]) => checks.map((c) => `${c.level}:${c.rule}`)

describe('the checklist of a person’s month (P8)', () => {
  it('[S36] the pro rata hint divides base pay by calendar days, 30 days or working days, for checking', () => {
    const entry = person({ startDate: '2026-10-16' })
    expect(prorata(entry, '2026-10', 'calendar-days')).toMatchObject({ amount: { amount: 1600, currency: 'EUR' }, share: 0.5161 })
    expect(prorata(entry, '2026-10', 'thirty-days')).toMatchObject({ amount: { amount: 1550, currency: 'EUR' }, share: 0.5 })
    // October 2026 has 22 weekdays; from Friday the 16th, 11 of them.
    expect(prorata(entry, '2026-10', 'working-days')).toMatchObject({ amount: { amount: 1550 }, share: 0.5 })
    expect(prorata(person(), '2026-10', 'calendar-days')).toBeNull()
  })

  it('[S37] components go with the month they are due in: monthly ones in force, quarterly ones every third month, one-time ones once', () => {
    const c = (recurrence: string, dueOn: string | null) => ({ kind: 'allowance', name: recurrence, amount: { amount: 50, currency: 'EUR' }, recurrence, validFrom: '2026-01-01', validTo: null, dueOn })
    const list = [c('monthly', null), c('quarterly', '2026-01-15'), c('once', '2026-10-01'), c('once', '2026-11-01'), c('yearly', '2026-12-01')]
    expect(componentsIn(list, '2026-10').map((x) => x.name)).toEqual(['monthly', 'quarterly', 'once'])
    expect(componentsIn(list, '2026-12').map((x) => x.name)).toEqual(['monthly', 'yearly'])
  })

  it('[S38] missing master data, no pay and a DATEV number that does not fit are errors; changes in the month are notes', () => {
    const p = person({ personnelNumber: 'A-123456', startDate: '2026-10-16', basePay: [] })
    const checks = checklist(p, input('DE', { employer: { sector: 'construction' } }))
    expect(rules(checks)).toEqual(expect.arrayContaining(['error:core.missing-data', 'error:core.no-pay', 'error:de.datev.personnel-number', 'info:core.entry', 'warning:de.PD26.immediate']))
    const complete = person({ master: { category: { category: 'de.regular' }, tax: { taxId: '86095742719', employer: 'main' }, insurance: { insuranceKind: 'private', personGroup: '101', contributionGroup: '0110' }, bank: { iban: 'DE89370400440532013000' } } })
    expect(checklist(complete, input('DE')).filter((c) => c.level === 'error')).toEqual([])
  })

  it('[S39] Time’s month open or missing, a sick note not received and the end of continued pay are warnings', () => {
    const open = person({ time: { month: '2026-09', state: 'open' }, absences: [sick({ certificate: 'expected', counters: [{ rule: 'de.LD13.continued-pay', used: 42, limit: 42, unit: 'days', endsOn: '2026-10-08' }] })] })
    expect(rules(checklist(open, input('DE')))).toEqual(expect.arrayContaining(['warning:core.time-open', 'warning:core.certificate-missing', 'warning:de.LD13.continued-pay-end']))
    expect(rules(checklist(person({ time: null }), input('DE', { sources: { leave: 'refused', time: 'none', pay: 'ok', personal: 'ok' } })))).toEqual(expect.arrayContaining(['warning:core.time-missing', 'warning:core.leave-missing']))
  })

  it('[S40] country checks: no continued pay in the first four weeks (DE), the waiting period and PPK (PL), a month unpaid (DE)', () => {
    expect(rules(checklist(person({ startDate: '2026-09-20', absences: [sick({})] }), input('DE')))).toContain('warning:de.PD2.waiting')
    expect(rules(checklist(person({ absences: [sick({ category: 'unpaid', type: 'unpaid', startDate: '2026-09-15', endDate: '2026-11-15', from: '2026-10-01', to: '2026-10-31' })] }), input('DE')))).toContain('warning:de.PD56.unpaid-month')
    const pl = person({ startDate: '2026-06-01', basePay: [{ validFrom: '2026-06-01', validTo: null, amount: { amount: 4700, currency: 'PLN' }, interval: 'month', paymentsPerYear: 12 }], absences: [sick({ startDate: '2026-06-20', from: '2026-10-01' })], master: { insurance: { insuredSince: '2026-06-01' } } })
    expect(rules(checklist(pl, input('PL')))).toEqual(expect.arrayContaining(['warning:pl.PL60.waiting', 'warning:pl.PL72.ppk-due', 'warning:pl.PL78.minimum-wage']))
  })

  it('[S41] a change after a close is a correction marked with its month, field by field', () => {
    const before = figuresOf(person(), { month: '2026-09', timeMonth: '2026-08', proration: 'calendar-days' })
    const after = figuresOf(person({ basePay: [{ validFrom: '2020-01-01', validTo: null, amount: { amount: 3200, currency: 'EUR' }, interval: 'month', paymentsPerYear: 12 }], master: { bank: { iban: 'DE02120300000000202051' } } }), { month: '2026-09', timeMonth: '2026-08', proration: 'calendar-days' })
    expect(corrections('2026-09', before, after)).toEqual([
      { month: '2026-09', part: 'master', field: 'bank.iban', before: null, after: 'DE02120300000000202051' },
      { month: '2026-09', part: 'pay', field: 'base', before: '3100 EUR/month', after: '3200 EUR/month' },
    ])
    expect(corrections('2026-09', before, before)).toEqual([])
    // Holiday hours of the hourly paid and hours HR set go with the figures, and their change is a correction too.
    const hourly = figuresOf(person({ holidayHours: 8, hoursOverride: { hours: 150, reason: 'Paper sheet' } }), { month: '2026-09', timeMonth: '2026-08', proration: 'calendar-days' })
    expect(hourly).toMatchObject({ holidayHours: 8, hoursOverride: { hours: 150 } })
    expect(corrections('2026-09', before, hourly).map((c) => c.field)).toEqual(['holidayHours', 'override'])
  })
})
