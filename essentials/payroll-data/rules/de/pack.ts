import { createValues, yearOf, type DatedValue, type Day, type Facts } from '../core'
import { BANK_FIELDS, type FieldDef, type Fields } from '../fields'
import { cents, finding, money, monthlyHours, type Band, type Category, type PayrollPack, type RecordClass } from '../payroll'
import table from './values.json'

/**
 * Germany: the minimum wage per hour (PD17), the mini-job limit and the
 * transition zone (PD16, PD21) as hints for the tax advisor, and how long
 * each record class is kept (PD45–PD49). Not legal advice; Max and a lawyer
 * review it (CP1).
 */
const VALUES = table.values as DatedValue[]
const values = createValues(VALUES)

const RULES = ['de.PD16.limit-exceeded', 'de.PD16.below-limit', 'de.PD17.minimum-wage', 'de.PD21.outside-zone', 'de.PD21.in-zone'] as const

const CATEGORIES: Category[] = [
  { key: 'de.regular', band: 'regular' },
  { key: 'de.mini-job', band: 'mini-job' },
  { key: 'de.midijob', band: 'transition-zone' },
  { key: 'de.short-term' },
  { key: 'de.trainee' },
  { key: 'de.working-student' },
]

const CONFESSIONS = ['none', 'ev', 'rk', 'ak', 'fr', 'jd', 'other'] as const
const SECTORS = ['none', ...(VALUES.filter((v) => v.key === 'de.ss.immediateSectors').flatMap((v) => v.value as string[]))]

/**
 * German payroll master data (section 2, PD30, PD33, PD42, P5): tax data as
 * the person gave it, with the day (ELStAM stays the authority, PD34), the
 * social security keys HR confirms, children with the day proof was received.
 */
const FIELDS: Fields = {
  category: [{ key: 'category', kind: 'enum', values: CATEGORIES.map((c) => c.key), required: true }],
  tax: [
    { key: 'taxId', kind: 'text', check: 'de-tax-id', required: true, self: true },
    { key: 'employer', kind: 'enum', values: ['main', 'secondary'], required: true, self: true },
    { key: 'taxClass', kind: 'enum', values: ['1', '2', '3', '4', '5', '6'], self: true },
    { key: 'factor', kind: 'number', min: 0.001, max: 0.999, self: true, when: { field: 'taxClass', is: ['4'] } },
    { key: 'childAllowances', kind: 'number', min: 0, max: 12.5, self: true },
    { key: 'confession', kind: 'enum', values: CONFESSIONS, self: true },
    { key: 'spouseConfession', kind: 'enum', values: CONFESSIONS, self: true },
    { key: 'allowanceYear', kind: 'number', min: 0, max: 1_000_000 },
    { key: 'allowanceMonth', kind: 'number', min: 0, max: 100_000 },
    { key: 'additionalAmount', kind: 'number', min: 0, max: 100_000 },
    { key: 'flatTax', kind: 'boolean' },
    { key: 'givenOn', kind: 'date', self: true },
  ],
  insurance: [
    { key: 'svNumber', kind: 'text', check: 'de-sv-number', self: true },
    { key: 'insuranceKind', kind: 'enum', values: ['statutory', 'private', 'other'], required: true, self: true },
    { key: 'insurerName', kind: 'text', maxLength: 100, required: true, self: true, when: { field: 'insuranceKind', is: ['statutory'] } },
    { key: 'insurerNumber', kind: 'text', check: 'de-company-number', self: true, when: { field: 'insuranceKind', is: ['statutory'] } },
    { key: 'privateHealth', kind: 'number', min: 0, max: 10_000, self: true, when: { field: 'insuranceKind', is: ['private'] } },
    { key: 'privateCare', kind: 'number', min: 0, max: 10_000, self: true, when: { field: 'insuranceKind', is: ['private'] } },
    { key: 'employerSubsidy', kind: 'boolean', when: { field: 'insuranceKind', is: ['private'] } },
    { key: 'personGroup', kind: 'text', check: 'digits', digits: 3, required: true },
    { key: 'contributionGroup', kind: 'text', check: 'digits', digits: 4, required: true },
    { key: 'activityKey', kind: 'text', check: 'digits', digits: 9 },
    { key: 'multipleEmployment', kind: 'boolean', self: true },
    { key: 'multipleEmploymentOn', kind: 'date', self: true, when: { field: 'multipleEmployment', is: [true] } },
    { key: 'pensionExemption', kind: 'boolean', self: true },
    { key: 'pensionExemptionOn', kind: 'date', self: true, when: { field: 'pensionExemption', is: [true] } },
    { key: 'trainingStart', kind: 'date' },
    { key: 'trainingEnd', kind: 'date' },
    { key: 'agencyWork', kind: 'boolean' },
    { key: 'disabilityAuthority', kind: 'text', maxLength: 100, self: true },
    { key: 'disabilityFile', kind: 'text', maxLength: 50, self: true },
  ],
  bank: BANK_FIELDS,
  family: [
    { key: 'children', kind: 'children', self: true },
    { key: 'singleParent', kind: 'boolean', self: true },
    { key: 'maritalStatus', kind: 'enum', values: ['single', 'married', 'partnership', 'divorced', 'widowed'], self: true },
  ],
}

/** What the employer keeps per legal entity (PD10, PD26, PD36, PD47) and the DATEV numbers of the tax advisor (section 10). */
const EMPLOYER: readonly FieldDef[] = [
  { key: 'companyNumber', kind: 'text', check: 'de-company-number', required: true },
  { key: 'taxNumber', kind: 'text', maxLength: 20, required: true },
  { key: 'taxOfficeNumber', kind: 'text', check: 'digits', digits: 4 },
  { key: 'advisorNumber', kind: 'text', maxLength: 7 },
  { key: 'clientNumber', kind: 'text', maxLength: 5 },
  { key: 'establishments', kind: 'establishments' },
  { key: 'sector', kind: 'enum', values: SECTORS },
  { key: 'u1', kind: 'boolean' },
  { key: 'eauBy', kind: 'enum', values: ['advisor', 'employer', 'sv-net'] },
  { key: 'lastAuditOn', kind: 'date' },
]

/** Vocational training is outside the minimum wage (§ 22 (3) MiLoG); so are people who are not employees. */
const exempt = (facts: Facts, category: string | null) => category === 'de.trainee' || ['apprentice', 'managing-director', 'contractor'].includes(facts.relationship)

function minimumWage({ facts, pay, category }: Parameters<PayrollPack['minimumWage']>[0]) {
  if (exempt(facts, category)) return []
  const min = money(values, 'de.pay.minimumWage', pay.month)
  const hours = pay.hours ?? monthlyHours(facts, pay.month)
  const rate = pay.hourly ?? (pay.counting && hours ? { amount: cents(pay.counting.amount / hours), currency: pay.counting.currency } : null)
  // A rate in another currency is not compared: HR Core's pay names its currency, the law speaks of euros.
  if (!rate || rate.currency !== min.currency) return []
  return rate.amount < min.amount ? [finding('de.PD17.minimum-wage', pay.month, { rate: rate.amount, minimum: min.amount, currency: min.currency })] : []
}

function payBand({ month, regular, category }: Parameters<PayrollPack['payBand']>[0]): { band: Band | null; findings: ReturnType<typeof finding>[] } {
  if (!regular) return { band: null, findings: [] }
  const limit = money(values, 'de.minijob.limit', month)
  const upper = money(values, 'de.ss.transitionUpper', month)
  if (regular.currency !== limit.currency) return { band: null, findings: [] }
  const band: Band = regular.amount <= limit.amount ? 'mini-job' : regular.amount <= upper.amount ? 'transition-zone' : 'regular'
  const data = { pay: regular.amount, limit: limit.amount, upper: upper.amount, currency: limit.currency }
  const out = []
  if (category === 'de.mini-job' && band !== 'mini-job') out.push(finding('de.PD16.limit-exceeded', month, data))
  if ((category === null || category === 'de.regular') && band === 'mini-job') out.push(finding('de.PD16.below-limit', month, data, 'info'))
  if (category === 'de.midijob' && band !== 'transition-zone') out.push(finding('de.PD21.outside-zone', month, data))
  if ((category === null || category === 'de.regular') && band === 'transition-zone') out.push(finding('de.PD21.in-zone', month, data, 'info'))
  return { band, findings: out }
}

/**
 * DEÜV keys suggested from the category and the insurance (PD30), for HR to
 * confirm; the tax advisor's software decides. Person groups: 101 subject to
 * insurance, 102 trainee, 106 working student, 109 mini job, 110 short-term.
 * Contribution groups (health, pension, unemployment, care): 1111 insured in
 * all four, 0110 privately health insured, 6100 / 6500 mini job with or
 * without pension insurance (0100 / 0500 when privately insured), 0000
 * short-term, 0100 working student. From the DEÜV key lists as read, not
 * verified against the current GKV-Spitzenverband list.
 */
function suggest({ category, insurance }: { category: string | null; insurance: Record<string, unknown> }): Record<string, unknown> {
  const statutory = insurance.insuranceKind !== 'private'
  const exempt = insurance.pensionExemption === true
  switch (category) {
    case 'de.mini-job':
      return { personGroup: '109', contributionGroup: `${statutory ? '6' : '0'}${exempt ? '5' : '1'}00` }
    case 'de.short-term':
      return { personGroup: '110', contributionGroup: '0000' }
    case 'de.working-student':
      return { personGroup: '106', contributionGroup: '0100' }
    case 'de.trainee':
      return { personGroup: '102', contributionGroup: statutory ? '1111' : '0110' }
    case 'de.regular':
    case 'de.midijob':
      return { personGroup: '101', contributionGroup: statutory ? '1111' : '0110' }
    default:
      return {}
  }
}

const endOfYear = (year: number) => `${year}-12-31`

/**
 * PD45–PD49: the Lohnkonto and the payroll records to the end of the sixth
 * calendar year after the last entry (§ 41 EStG); the exports handed to the
 * tax advisor as vouchers for the § 147 AO period valid when they were made.
 * Master data and statements run with the employment: kept while it runs,
 * then six years after the year of the exit.
 */
function retention({ record, facts, date }: { record: string; facts: Facts; date: Day }): Day | null {
  const kind = record as RecordClass
  if (kind === 'export') return endOfYear(yearOf(date) + values.get<number>('de.records.taxVouchersYears', date))
  if (kind === 'close') return endOfYear(yearOf(date) + values.get<number>('de.records.lohnkontoYears', date))
  if (!facts.exit) return null
  return endOfYear(yearOf(facts.exit) + values.get<number>('de.records.lohnkontoYears', facts.exit))
}

export const dePack: PayrollPack = {
  country: 'DE',
  firstDay: '2026-01-01',
  values: VALUES,
  rooms: [],
  flags: [],
  reviewed: null,
  rules: RULES,
  categories: CATEGORIES,
  fields: FIELDS,
  employer: EMPLOYER,
  minimumWage,
  payBand,
  suggest,
  retention,
}
