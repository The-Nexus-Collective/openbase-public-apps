import { addDays, addMonths, createValues, daysBetween, eachDay, firstOfMonth, lastOfMonth, weekday, yearOf, type DatedValue, type Day, type Facts, type Finding, type Money } from '../core'
import { BANK_FIELDS, type FieldDef, type Fields } from '../fields'
import { cents, finding, lawValue, missingDetails, money, monthlyHours, type Band, type Category, type MonthCheckInput, type PayrollPack, type RecordClass, type TimeRecords, type TimeRecordsReason } from '../payroll'
import table from './values.json'

/**
 * Germany: the minimum wage per hour (PD17), the mini-job limit and the
 * transition zone (PD16, PD21) as hints for the tax advisor, and how long
 * each record class is kept (PD45–PD49). Checked against sources, as of its
 * `asOf` date (CP1).
 */
const VALUES = table.values as DatedValue[]
const values = createValues(VALUES)

/** A period that applies to a record older than the table: its earliest row, which the law had before too (checked: the rows say "in force earlier"). */
const yearsFor = (key: string, date: Day): number => {
  const first = VALUES.filter((v) => v.key === key).map((v) => v.validFrom).sort()[0] ?? date
  return values.get<number>(key, date < first ? first : date)
}

/** A value of the table on a day; before the table its first row (see lawValue). */
const law = <T extends number | string>(key: string, on: Day): T => lawValue<T>({ values: VALUES }, key, on)

const RULES = ['de.PD16.limit-exceeded', 'de.PD16.below-limit', 'de.PD17.minimum-wage', 'de.PD21.outside-zone', 'de.PD21.in-zone', 'de.PD20.short-term-limit', 'de.PD43.above-threshold', 'de.PD11.minijob-sick', 'de.PD37.letter-u', 'de.PD4.hourly-sick', 'de.PD19.ask', 'de.PD19.renew', 'de.PD30.personal-missing'] as const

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
    { key: 'garnishment', kind: 'boolean' },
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
    { key: 'pensionConversion', kind: 'boolean', self: true },
    { key: 'pensionAmount', kind: 'number', min: 0, max: 10_000, self: true, when: { field: 'pensionConversion', is: [true] } },
    { key: 'pensionProvider', kind: 'text', maxLength: 100, self: true, when: { field: 'pensionConversion', is: [true] } },
    { key: 'pensionContract', kind: 'text', maxLength: 50, self: true, when: { field: 'pensionConversion', is: [true] } },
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

/**
 * Questions on an absence that change pay or what the insurer refunds (§ 6
 * EFZG: a third party liable; an accident at work goes to the accident
 * insurer; earlier days of the same illness at another employer count
 * towards the six weeks), and which kind of care leave (section 6).
 */
function questions(category: string): readonly FieldDef[] {
  if (category === 'sick')
    return [
      { key: 'accident', kind: 'enum', values: ['none', 'work', 'commute', 'other'] },
      { key: 'thirdParty', kind: 'boolean' },
      { key: 'priorDays', kind: 'number', min: 0, max: 42 },
    ]
  if (category === 'care') return [{ key: 'careKind', kind: 'enum', values: ['short-term-care', 'care-leave', 'family-care'] }]
  return []
}

const workdaysIn = (from: Day, to: Day) => eachDay({ from, to }).filter((d) => weekday(d) <= 5).length

/**
 * The German checks of a month (hints for HR and the tax advisor): a
 * short-term job past three months or 70 working days in the calendar year
 * (PD20), regular pay above the yearly insurance threshold (PD43), a mini
 * job's sickness for the Minijob-Zentrale (PD11), five or more working days
 * without pay that bring the letter U (PD37), and continued pay of the hourly
 * paid from the hours they would have worked (PD4), and for a mini or
 * short-term job the declaration on other jobs: missing, or a yes older than a
 * year, since jobs are added up and the person is asked again yearly (PD19).
 */
/** What every DEÜV report and the DATEV master data carry of a person (PD30, PD33); without a social security number also the birth data the request needs. */
const PERSONAL_NEEDED = ['dateOfBirth', 'gender', 'nationality', 'street', 'postalCode', 'city', 'country'] as const
const WITHOUT_SV_NUMBER = ['birthName', 'birthPlace', 'birthCountry'] as const

function monthChecks({ facts, month, category, insurance, regular, hourly, absences, personal }: MonthCheckInput): Finding[] {
  const out: Finding[] = []
  if (personal) {
    const missing = missingDetails(personal, [...PERSONAL_NEEDED, ...(insurance.svNumber ? [] : WITHOUT_SV_NUMBER)])
    if (missing.length) out.push(finding('de.PD30.personal-missing', month, { fields: missing.join(',') }))
  }
  const last = addDays(addMonths(month, 1), -1)
  if (category === 'de.short-term') {
    const yearStart = `${month.slice(0, 4)}-01-01`
    const from = facts.start > yearStart ? facts.start : yearStart
    const to = facts.exit && facts.exit < last ? facts.exit : last
    const months = values.get<number>('de.minijob.shortTermMonths', month)
    const days = values.get<number>('de.minijob.shortTermDays', month)
    if (to >= from && (addMonths(from, months) <= to || workdaysIn(from, to) > days)) out.push(finding('de.PD20.short-term-limit', month, { months, days, from }))
  }
  if (regular && insurance.insuranceKind === 'statutory') {
    const threshold = money(values, 'de.ss.insuranceThreshold', month)
    if (regular.currency === threshold.currency && regular.amount * 12 > threshold.amount) out.push(finding('de.PD43.above-threshold', month, { year: cents(regular.amount * 12), threshold: threshold.amount, currency: threshold.currency }, 'info'))
  }
  const sick = absences.filter((a) => a.category === 'sick')
  if (category === 'de.mini-job' && sick.length) out.push(finding('de.PD11.minijob-sick', month, { from: sick[0]!.from, to: sick[sick.length - 1]!.to }))
  const unpaid = absences.filter((a) => a.category === 'unpaid')
  for (const a of unpaid) {
    const days = law<number>('de.tax.letterUWorkdays', a.startDate)
    if (workdaysIn(a.startDate, a.endDate) >= days && daysBetween(a.startDate, a.endDate) >= days - 1) out.push(finding('de.PD37.letter-u', month, { from: a.startDate, to: a.endDate }, 'info'))
  }
  if (hourly && sick.length) out.push(finding('de.PD4.hourly-sick', month, { hours: cents(sick.reduce((s, a) => s + a.hours, 0)) }, 'info'))
  if (category === 'de.mini-job' || category === 'de.short-term') {
    const on = typeof insurance.multipleEmploymentOn === 'string' ? insurance.multipleEmploymentOn : null
    if (typeof insurance.multipleEmployment !== 'boolean') out.push(finding('de.PD19.ask', month))
    else if (insurance.multipleEmployment && (!on || addMonths(on, law<number>('de.minijob.declarationRenewMonths', last)) <= last)) out.push(finding('de.PD19.renew', month, { on: on ?? '' }))
  }
  return out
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
  if (kind === 'export') return endOfYear(yearOf(date) + yearsFor('de.records.taxVouchersYears', date))
  if (kind === 'close') {
    const lohnkonto = endOfYear(yearOf(date) + yearsFor('de.records.lohnkontoYears', date))
    // § 28f SGB IV: payroll records stay until the end of the year after the audit that covered them; an audit comes at
    // the latest after the pack's audit interval (§ 28p SGB IV), so a month no audit covered yet stays that long and the
    // years after the audit past its year.
    const audit = facts.settings.get<string>('de.lastAuditOn', date)
    const afterAudit = audit && audit >= date ? endOfYear(yearOf(audit) + yearsFor('de.records.payrollAfterAuditYears', audit)) : endOfYear(yearOf(date) + yearsFor('de.ss.auditIntervalYears', date) + yearsFor('de.records.payrollAfterAuditYears', date))
    return lohnkonto > afterAudit ? lohnkonto : afterAudit
  }
  if (!facts.exit) return null
  return endOfYear(yearOf(facts.exit) + yearsFor('de.records.lohnkontoYears', facts.exit))
}

/** § 17 (1) MiLoG: mini jobs (§ 8 (1) SGB IV) and short-term jobs, and everyone in a sector of § 2a SchwarzArbG (the legal entity's `sector`, the same list as § 28a (4) SGB IV). */
const RECORD_CATEGORIES: Readonly<Record<string, TimeRecordsReason>> = { 'de.mini-job': 'mini-job', 'de.short-term': 'short-term' }

function timeRecords({ category, sector }: { category: string | null; sector: string | null }): TimeRecords {
  const reason = (category ? RECORD_CATEGORIES[category] : undefined) ?? (sector && sector !== 'none' ? 'sector' : undefined)
  // Without a duty from either, only a known category tells: a missing sector may still be one of § 2a.
  return reason ? { known: true, required: true, reason } : { known: category !== null, required: false, reason: 'none' }
}

const above = (pay: Money | null, limit: Money) => pay !== null && pay.currency === limit.currency && pay.amount > limit.amount

/**
 * § 1 (1) MiLoDokV: no records for a regular monthly pay above the threshold,
 * or above the lower one once it was paid for the last twelve full months.
 * Regular pay is base pay with the monthly cash components; hourly pay is
 * unknown, so the duty stays. Months without a pay entitlement are not left
 * out of the twelve (Payroll data does not know them), which keeps the duty
 * longer, never shorter.
 */
function timeRecordsExempt({ on, start, monthlyPay }: { on: Day; start: Day | null; monthlyPay: (day: Day) => Money | null }): TimeRecordsReason | null {
  const limit = (key: string) => (VALUES.some((v) => v.key === key && v.validFrom <= on && (v.validUntil === null || on <= v.validUntil)) ? money(values, key, on) : null)
  const upper = limit('de.milog.recordsThreshold')
  const lower = limit('de.milog.recordsThresholdAfterYear')
  const now = monthlyPay(on)
  if (upper && above(now, upper)) return 'above-threshold'
  if (!lower || !above(now, lower)) return null
  const first = addMonths(firstOfMonth(on), -12)
  if (!start || start > first) return null
  for (let m = first; m < firstOfMonth(on); m = addMonths(m, 1)) if (!above(monthlyPay(m), lower) || !above(monthlyPay(lastOfMonth(m)), lower)) return null
  return 'above-threshold-year'
}

export const dePack: PayrollPack = {
  country: 'DE',
  firstDay: '2026-01-01',
  values: VALUES,
  rooms: [],
  flags: [],
  asOf: '2026-12-10',
  rules: RULES,
  personalNeeded: PERSONAL_NEEDED,
  categories: CATEGORIES,
  fields: FIELDS,
  employer: EMPLOYER,
  minimumWage,
  payBand,
  suggest,
  questions,
  monthChecks,
  timeRecords,
  timeRecordsExempt,
  retention,
}
