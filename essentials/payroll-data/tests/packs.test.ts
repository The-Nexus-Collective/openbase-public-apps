import { describe, expect, it } from 'vitest'
import { coverageProblems, createValues, matches, moneyOf, type Money, packFor, rulesState, scenarioFacts, tableProblems, unverified, type DatedValue, type Obligation, type Scenario } from '../rules/core'
import { neutralPack } from '../rules/neutral'
import { PAYROLL_FUNCTIONS, type MonthPay, type PayrollPack } from '../rules/payroll'
import { PACKS, payrollPackFor } from '../rules/registry'
import deObligations from '../rules/de/obligations.json'
import plObligations from '../rules/pl/obligations.json'

const scenarioFiles = import.meta.glob<Scenario>('../rules/*/scenarios/*.json', { eager: true, import: 'default' })
const scenariosOf = (cc: string): Scenario[] =>
  Object.entries(scenarioFiles)
    .filter(([path]) => path.includes(`/rules/${cc}/scenarios/`))
    .map(([, s]) => s)

const OBLIGATIONS: Record<string, Obligation[]> = { de: deObligations as Obligation[], pl: plObligations as Obligation[] }

/** Calls the scenario's function with its facts and input, as the core would. */
function run(pack: PayrollPack, s: Scenario): unknown {
  const facts = scenarioFacts(s, pack.country)
  const input = s.input as { pay: MonthPay; category?: string | null; month: string; regular?: Money | null; record: string; date: string; insurance?: Record<string, unknown>; hourly?: boolean; absences?: Parameters<PayrollPack['monthChecks']>[0]['absences']; personal?: Record<string, unknown> }
  switch (s.fn) {
    case 'minimumWage':
      return pack.minimumWage({ facts, pay: input.pay, category: input.category ?? null })
    case 'payBand':
      return pack.payBand({ facts, month: input.month, regular: input.regular ?? null, category: input.category ?? null })
    case 'suggest':
      return pack.suggest({ category: input.category ?? null, insurance: input.insurance ?? {} })
    case 'questions':
      return pack.questions(input.category ?? '')
    case 'monthChecks':
      return pack.monthChecks({ facts, month: input.month, category: input.category ?? null, insurance: input.insurance ?? {}, regular: input.regular ?? null, hourly: input.hourly ?? false, absences: input.absences ?? [], personal: input.personal ?? null })
    case 'retention':
      return pack.retention({ record: input.record, facts, date: input.date })
    default:
      throw new Error(`no function ${s.fn}`)
  }
}

const row = (key: string, value: DatedValue['value'], unit: DatedValue['unit']): DatedValue => ({ key, value, unit, validFrom: '2026-01-01', validUntil: null, source: '§ 1 Test', country: 'XX', basis: 'law', checked: 'primary' })

describe('money units of the shared core', () => {
  it('money and money per hour carry an amount and an ISO currency', () => {
    const pack = { country: 'XX', firstDay: '2026-01-01', values: [row('xx.pay.min', { amount: 13.9, currency: 'EUR' }, 'money-per-hour'), row('xx.pay.limit', { amount: 603, currency: 'EUR' }, 'money')], rooms: [] }
    expect(tableProblems(pack)).toEqual([])
    expect(moneyOf(createValues(pack.values).get('xx.pay.limit', '2026-06-01'))).toEqual({ amount: 603, currency: 'EUR' })
  })

  it('a money row without a currency, a day of the month of 32 and points that are no number are refused', () => {
    const pack = {
      country: 'XX',
      firstDay: '2026-01-01',
      values: [row('xx.pay.min', 13.9, 'money-per-hour'), row('xx.pay.limit', { amount: 603, currency: 'euro' }, 'money'), row('xx.tax.due', 32, 'day-of-month'), row('xx.ss.extra', '0.6', 'percentage-points')],
      rooms: [],
    }
    expect(tableProblems(pack)).toEqual([
      expect.stringContaining('xx.pay.min from 2026-01-01: value is not { amount, currency }'),
      expect.stringContaining('xx.pay.limit from 2026-01-01: value is not { amount, currency }'),
      expect.stringContaining('xx.tax.due from 2026-01-01: value is not a day of the month'),
      expect.stringContaining('xx.ss.extra from 2026-01-01: value is not a number'),
    ])
  })
})

describe('country packs', () => {
  it.each(Object.entries(PACKS))('the %s table is complete: sources, units, no gaps, in force today', (_cc, pack) => {
    expect(tableProblems(pack)).toEqual([])
  })

  it('the neutral pack has no values, categories or findings, and keeps nothing by law', () => {
    expect(tableProblems(neutralPack)).toEqual([])
    expect(neutralPack.categories).toEqual([])
    expect(neutralPack.retention({ record: 'close', facts: scenarioFacts({ id: 'n', obligations: [], title: '', fn: 'retention', facts: { exit: '2026-01-31' }, input: {}, expect: null }, null), date: '2026-01-31' })).toBeNull()
  })

  it('an employment gets the pack of its legal entity’s country, any other country the neutral pack', () => {
    expect(payrollPackFor('de').country).toBe('DE')
    expect(payrollPackFor('PL').country).toBe('PL')
    expect(payrollPackFor('NL')).toBe(neutralPack)
    expect(packFor(PACKS, neutralPack, null)).toBe(neutralPack)
  })

  it('HR sees that country rules apply, with the day they were last checked against their sources (CP1)', () => {
    expect(rulesState(PACKS.DE!, 'DE')).toBe('active')
    expect(rulesState(PACKS.PL!, 'PL')).toBe('active')
    expect(PACKS.DE!.asOf).toBe('2026-12-10')
    expect(PACKS.PL!.asOf).toBe('2026-12-10')
    expect(rulesState(neutralPack, 'NL')).toBe('no-rules')
    expect(rulesState(neutralPack, null)).toBe('no-country')
  })

  it('the rows whose source was not read in the primary text are listed for the next source check', () => {
    // The yearly declaration on other jobs is practice, not law; the FP and FGŚP ages may have moved to the 2025 labour market act.
    expect(unverified(PACKS.DE!).map((r) => r.key).sort()).toEqual(['de.minijob.declarationRenewMonths', 'de.records.taxVouchersYears'])
    expect(unverified(PACKS.PL!).map((r) => r.key).sort()).toEqual(['pl.funds.exemptAgeMen', 'pl.funds.exemptAgeWomen', 'pl.sick.employerDaysOver50'])
  })

  it('a value of a key the pack has no row of is an error, never a default; a day before the first row reads that row', () => {
    expect(() => createValues(PACKS.DE!.values).get('pl.pay.minimumWage', '2026-06-01')).toThrow(/no row/)
    expect(moneyOf(createValues(PACKS.DE!.values).get('de.pay.minimumWage', '2024-06-01'))).toEqual(moneyOf(createValues(PACKS.DE!.values).get('de.pay.minimumWage', '2025-01-01')))
  })

  it.each(['de', 'pl'])('every obligation the %s pack carries has a scenario, and every scenario names a known obligation', (cc) => {
    expect(coverageProblems(OBLIGATIONS[cc]!, scenariosOf(cc), PAYROLL_FUNCTIONS)).toEqual([])
  })

  for (const cc of ['de', 'pl']) {
    const pack = PACKS[cc.toUpperCase()]!
    for (const s of scenariosOf(cc)) {
      it(`${s.id}: ${s.title}`, () => {
        const actual = run(pack, s)
        expect(matches(actual, s.expect), JSON.stringify(actual)).toBe(true)
      })
    }
  }
})
