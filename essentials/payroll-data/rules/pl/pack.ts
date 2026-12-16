import { addDays, addMonths, createValues, yearOf, type DatedValue, type Day, type Facts, type Finding, type Flag } from '../core'
import { BANK_FIELDS, type FieldDef, type Fields } from '../fields'
import { cents, finding, fteOn, lawValue, missingDetails, money, noTimeRecords, type Category, type MonthCheckInput, type PayrollPack, type RecordClass } from '../payroll'
import table from './values.json'

/**
 * Poland: the minimum wage per month for employment contracts, by FTE, and
 * per hour for mandate contracts (PL78, PL79), and how long each record class
 * is kept (PL32, PL91). The accounting office computes pay, ZUS and PIT
 * (P1, P9). Checked against sources, as of its `asOf` date (CP1, PQ16).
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

const RULES = ['pl.PL78.minimum-wage', 'pl.PL78.minimum-hourly', 'pl.PL74.re-enrolment', 'pl.PL55.exemption-ended', 'pl.PL55.after-leave', 'pl.PL55.age', 'pl.PL45.personal-missing', 'pl.PL68.turns-26'] as const

const CATEGORIES: Category[] = [{ key: 'pl.employment' }, { key: 'pl.mandate' }, { key: 'pl.specific-task' }]

/**
 * Polish payroll master data (PL45–PL76, P10): the tax office and the
 * statements (PIT-2, costs, relief), the ZUS title with its pension and
 * disability digits, PPK, and the family members insured through the person
 * (PL48). PESEL, names and address come from HR Core's personal details.
 */
const FIELDS: Fields = {
  category: [{ key: 'category', kind: 'enum', values: CATEGORIES.map((c) => c.key), required: true }],
  tax: [
    { key: 'taxOffice', kind: 'text', check: 'pl-tax-office', required: true, self: true },
    { key: 'pit2', kind: 'boolean', self: true },
    { key: 'pit2On', kind: 'date', self: true, when: { field: 'pit2', is: [true] } },
    { key: 'costs', kind: 'enum', values: ['basic', 'commuter', 'none'], self: true },
    { key: 'youthReliefWaived', kind: 'boolean', self: true },
    { key: 'deductions', kind: 'boolean' },
  ],
  insurance: [
    { key: 'zusTitle', kind: 'text', check: 'pl-zus-title', required: true },
    { key: 'voluntarySickness', kind: 'boolean', self: true },
    { key: 'insuredSince', kind: 'date', self: true },
    { key: 'otherPayersAboveCeiling', kind: 'boolean', self: true },
    { key: 'sickDaysPreviousEmployer', kind: 'number', min: 0, max: 182, self: true },
    { key: 'ppk', kind: 'enum', values: ['enrolled', 'opted-out', 'not-eligible'], self: true },
    { key: 'ppkOptOutOn', kind: 'date', self: true, when: { field: 'ppk', is: ['opted-out'] } },
    { key: 'ppkReduced', kind: 'boolean', self: true, when: { field: 'ppk', is: ['enrolled'] } },
    { key: 'ppkEmployeeAdditional', kind: 'number', min: 0, max: 2, self: true, when: { field: 'ppk', is: ['enrolled'] } },
    { key: 'ppkEmployerAdditional', kind: 'number', min: 0, max: 2.5, when: { field: 'ppk', is: ['enrolled'] } },
    { key: 'ppkShareContact', kind: 'boolean', self: true, when: { field: 'ppk', is: ['enrolled'] } },
    { key: 'ppkEmail', kind: 'text', maxLength: 254, self: true, when: { field: 'ppkShareContact', is: [true] } },
    { key: 'ppkPhone', kind: 'text', maxLength: 30, self: true, when: { field: 'ppkShareContact', is: [true] } },
    { key: 'fundsExemption', kind: 'enum', values: ['none', 'age', 'after-leave', 'over-50-unemployed', 'under-30-first-job'] },
    { key: 'fundsExemptionUntil', kind: 'date', when: { field: 'fundsExemption', is: ['after-leave', 'over-50-unemployed', 'under-30-first-job'] } },
  ],
  bank: BANK_FIELDS,
  family: [{ key: 'members', kind: 'members', self: true }],
}

/** What the payer keeps per legal entity (PL51, PL54, PL69): NIP, REGON, payer kind for the declaration day, tax office, accident rate. */
const EMPLOYER: readonly FieldDef[] = [
  { key: 'nip', kind: 'text', check: 'pl-nip', required: true },
  { key: 'regon', kind: 'text', check: 'pl-regon', required: true },
  { key: 'payerKind', kind: 'enum', values: ['legal-person', 'other', 'budget-unit'], required: true },
  { key: 'taxOffice', kind: 'text', check: 'pl-tax-office' },
  { key: 'accidentRate', kind: 'number', min: 0.4, max: 8.12 },
]

/**
 * Questions on a sick period (PL58, PL64): sick pay at 80 % or 100 % (the
 * letter code of the certificate; never the diagnosis), and a ZUS or employer
 * control with its result.
 */
function questions(category: string): readonly FieldDef[] {
  if (category !== 'sick') return []
  return [
    { key: 'rate', kind: 'enum', values: ['80', '100'] },
    { key: 'letterCode', kind: 'enum', values: ['none', 'A', 'B', 'C', 'D', 'E'] },
    { key: 'controlOn', kind: 'date' },
    { key: 'controlResult', kind: 'enum', values: ['upheld', 'benefit-lost'] },
  ]
}

/**
 * PL74: PPK re-enrolment every `pl.ppk.reEnrolmentYears` (next on 1 April 2027): someone who
 * opted out is enrolled again unless they decline anew; the employer tells
 * them by the end of February. A hint in the months before.
 */
/**
 * The Polish checks of a month: the PPK re-enrolment every four years (PL74), and the FP, FGŚP and FS exemption
 * (PL55): one that ended while it is still set, and a return from maternity, parental or childcare leave, which frees
 * the employer for 36 months.
 */
/** What the ZUS registration (PL45) and the PIT-11 (PL70) carry of a person; the PESEL for a Polish citizen. */
const PERSONAL_NEEDED = ['dateOfBirth', 'nationality', 'street', 'postalCode', 'city', 'country'] as const

function monthChecks({ month, insurance, absences, personal }: MonthCheckInput) {
  const out: Finding[] = []
  const last = addDays(addMonths(month, 1), -1)
  if (personal) {
    const missing = missingDetails(personal, [...PERSONAL_NEEDED, ...(personal.nationality === 'PL' ? ['nationalId'] : [])])
    if (missing.length) out.push(finding('pl.PL45.personal-missing', month, { fields: missing.join(',') }))
    const born = typeof personal.dateOfBirth === 'string' ? personal.dateOfBirth : null
    if (born) {
      // The relief for young people covers pay up to the day before the birthday of the pack's age (art. 21 (1) 148 PIT).
      const turns = addMonths(born, law<number>('pl.tax.youthReliefAgeUnder', month) * 12)
      if (turns >= month && turns <= last) out.push(finding('pl.PL68.turns-26', month, { day: turns }, 'info'))
      // FP and FGŚP stop from the month after a woman or a man reaches the pack's age.
      const age = personal.gender === 'female' ? law<number>('pl.funds.exemptAgeWomen', month) : personal.gender === 'male' ? law<number>('pl.funds.exemptAgeMen', month) : null
      if (age && addMonths(born, age * 12) <= last && insurance.fundsExemption !== 'age') out.push(finding('pl.PL55.age', month, { from: addMonths(`${addMonths(born, age * 12).slice(0, 7)}-01`, 1) }, 'info'))
    }
  }
  if (insurance.ppk === 'opted-out') {
    const restart = `${month.slice(0, 4)}-${law<string>('pl.ppk.reEnrolmentDay', month)}`
    // Counted from the first re-enrolment, 1 April 2023 (art. 27 ust. 6 ustawy o PPK: every four years from the start in 2019).
    const due = (Number(month.slice(0, 4)) - 2023) % law<number>('pl.ppk.reEnrolmentYears', month) === 0
    if (due && month <= restart) out.push(finding('pl.PL74.re-enrolment', month, { day: restart }, 'info'))
  }
  const until = typeof insurance.fundsExemptionUntil === 'string' ? insurance.fundsExemptionUntil : null
  if (until && until < last && insurance.fundsExemption !== 'none' && insurance.fundsExemption !== 'age') out.push(finding('pl.PL55.exemption-ended', month, { until }))
  for (const a of absences) {
    const leave = a.category === 'maternity' || (a.category === 'parental' && a.type !== 'pl.paternity')
    if (leave && a.endDate === a.to && a.endDate < last && insurance.fundsExemption !== 'after-leave') out.push(finding('pl.PL55.after-leave', month, { day: addDays(a.endDate, 1) }, 'info'))
  }
  return out
}

/** A mandate contract (umowa zlecenie) has the hourly minimum; a contract for a specific task (umowa o dzieło) none. */
function minimumWage({ facts, pay, category }: Parameters<PayrollPack['minimumWage']>[0]) {
  if (category === 'pl.specific-task') return []
  if (category === 'pl.mandate' || facts.relationship === 'contractor') {
    const min = money(values, 'pl.pay.minimumHourly', pay.month)
    const rate = pay.hourly ?? (pay.counting && pay.hours ? { amount: cents(pay.counting.amount / pay.hours), currency: pay.counting.currency } : null)
    if (!rate || rate.currency !== min.currency) return []
    return rate.amount < min.amount ? [finding('pl.PL78.minimum-hourly', pay.month, { rate: rate.amount, minimum: min.amount, currency: min.currency })] : []
  }
  if (!pay.counting) return []
  const full = money(values, 'pl.pay.minimumWage', pay.month)
  if (pay.counting.currency !== full.currency) return []
  const minimum = cents(full.amount * fteOn(facts, pay.month))
  return pay.counting.amount < minimum ? [finding('pl.PL78.minimum-wage', pay.month, { pay: pay.counting.amount, minimum, currency: full.currency })] : []
}

const flagOn = (flags: readonly Flag[], kind: string, day: Day) => flags.some((f) => f.kind === kind && f.from <= day && (f.to === null || day <= f.to))

/**
 * Employee documentation, the pay card and the statements: ten years after
 * the end of the year the employment ended (art. 94 pkt 9b KP), fifty for
 * people first employed before 2019 without ZUS OSW and RIA (PL32). The app
 * enforces these terms; the collections guarantee five years. Tax and ZUS
 * documents of a month: five years from the end of the year of the payment
 * deadline, which falls in the next month (PL91).
 */
function retention({ record, facts, date }: { record: string; facts: Facts; date: Day }): Day | null {
  if ((record as RecordClass) === 'export') return `${yearOf(addMonths(date, 1)) + yearsFor('pl.records.taxYears', date)}-12-31`
  if (!facts.exit) return null
  const key = flagOn(facts.flags, 'records-50-years', facts.start) ? 'pl.records.retentionYearsLong' : 'pl.records.retentionYears'
  return `${yearOf(facts.exit) + values.get<number>(key, facts.exit < '2019-01-01' ? '2019-01-01' : facts.exit)}-12-31`
}

export const plPack: PayrollPack = {
  country: 'PL',
  firstDay: '2026-01-01',
  values: VALUES,
  rooms: [],
  flags: ['records-50-years'],
  asOf: '2026-12-10',
  rules: RULES,
  personalNeeded: PERSONAL_NEEDED,
  // Polish working-time records (art. 149 KP) cover everyone and are Time's own; no minimum-wage duty to answer here.
  timeRecords: noTimeRecords,
  timeRecordsExempt: () => null,
  categories: CATEGORIES,
  fields: FIELDS,
  employer: EMPLOYER,
  minimumWage,
  payBand: () => ({ band: null, findings: [] }),
  suggest: () => ({}),
  questions,
  monthChecks,
  retention,
}
