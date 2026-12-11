import { addDays, addMonths, addYears, createValues, daysBetween, weekday, type DatedValue, type Day } from '../core'
import { packFunctions, periodEnd, type ExitDocument, type Handover, type LegalStep, type NoticePeriod, type OffboardingPack, type StopCheck } from '../offboarding'
import table from './values.json'

/**
 * Poland at the end (obligations-pl.md OP19–OP34): the work certificate
 * (OP23–OP25) and the notice of the retention period given with it (OP26).
 * The certificate is never held back for open equipment or settlement steps
 * (art. 97 § 1³ KP). Not legal advice; a lawyer reviews it before go-live (CP1).
 */
const VALUES = table.values as DatedValue[]
const values = createValues(VALUES)

const LEAVE = (key: string, unit = false) => ({ from: 'leave' as const, key, ...(unit ? { unit: true } : {}) })
const HR = { from: 'hr' as const }

const HR_ROLE = [{ role: 'hr' as const }]
const MANAGER = [{ role: 'manager' as const }]

/** The legal steps of a Polish exit (OP15, OP19, OP25, OP28, OP29); OP23, OP24 and OP26 are exit documents. */
const STEPS: LegalStep[] = [
  { code: 'pl.OP19.notice', obligation: 'OP19', items: [{ key: 'signedOnPaper', type: 'checkbox', required: true }, { key: 'reasonStated', type: 'checkbox', required: true }, { key: 'appealInstruction', type: 'checkbox', required: true }, { key: 'copy', type: 'upload', file: 'correspondence' }], responsible: HR_ROLE, deadline: { anchor: 'notice', offsetKey: 'pl.offboarding.OP19-notice-days', unit: 'days' }, when: { fact: 'byEmployer', is: true }, form: 'paper' },
  { code: 'pl.OP15.foreigner', obligation: 'OP15', items: [{ key: 'toldOn', type: 'date', required: true }, { key: 'confirmation', type: 'upload', file: 'correspondence' }], responsible: HR_ROLE, deadline: { anchor: 'exit', offsetKey: 'pl.offboarding.OP15-days', unit: 'days' }, when: { fact: 'permit', is: true } },
  { code: 'pl.OP25.correction', obligation: 'OP25', items: [{ key: 'requestedOn', type: 'date', required: true }, { key: 'answeredOn', type: 'date', required: true }, { key: 'corrected', type: 'checkbox' }], responsible: HR_ROLE, deadline: { anchor: 'exit', offsetKey: 'pl.offboarding.OP25-days', unit: 'days' }, when: { ask: true } },
  { code: 'pl.OP28.nonCompete', obligation: 'OP28', items: [{ key: 'until', type: 'date', required: true }, { key: 'compensationToPayroll', type: 'checkbox', required: true }, { key: 'agreement', type: 'upload', file: 'contract' }], responsible: HR_ROLE, deadline: { anchor: 'lastWorkingDay', offsetKey: 'pl.offboarding.OP28-days', unit: 'days' }, when: { ask: true } },
  { code: 'pl.OP29.property', obligation: 'OP29', items: [{ key: 'returned', type: 'checkbox', required: true }, { key: 'items', type: 'textField' }, { key: 'damage', type: 'textField' }], responsible: MANAGER, deadline: { anchor: 'lastWorkingDay', offsetKey: 'pl.offboarding.OP29-days', unit: 'days' }, when: { always: true } },
]

/** Hand-over to Payroll data (OP27, OP32): ZUS deregistration, final pay and leave in lieu, PIT-11 are payroll's; HR confirms them. */
const HANDOVERS: Handover[] = [
  { code: 'pl.payroll.deregistration', obligations: ['OP27', 'OP32'], items: [{ key: 'confirmed', type: 'checkbox', required: true }], responsible: HR_ROLE, deadline: { anchor: 'exit', offsetKey: 'pl.offboarding.handover-zus-days', unit: 'days' } },
]

/** Art. 30 § 2¹ KP: a notice in weeks ends on a Saturday, counted in whole weeks from the Sunday after it was received. */
function weeksEnd(on: Day, n: number): Day {
  const sunday = addDays(on, weekday(on) === 7 ? 7 : 7 - weekday(on))
  return addDays(sunday, 7 * n - 1)
}

/** Art. 30 § 2¹ KP: a notice in months ends on the last day of a month, counted from the first of the next month. */
function monthsEnd(on: Day, n: number): Day {
  const first = addMonths(`${on.slice(0, 7)}-01`, 1)
  return addDays(addMonths(first, n), -1)
}

/** Working days Monday to Friday; public holidays are not taken off here (see "Not verified"). */
function workingDaysEnd(on: Day, n: number): Day {
  let d = on
  for (let left = n; left > 0; ) {
    d = addDays(d, 1)
    if (weekday(d) <= 5) left--
  }
  return d
}

function endOf(on: Day, n: number, unit: NoticePeriod['unit']): Day {
  return unit === 'weeks' ? weeksEnd(on, n) : unit === 'months' ? monthsEnd(on, n) : workingDaysEnd(on, n)
}

/**
 * OP20, art. 34 and 36 § 1 KP: the notice period by the contract and the employment with this employer
 * (`served`: HR Core's seniority date where it counts earlier periods, art. 36 § 2 and 302¹ § 8). A threshold
 * reached during the notice gives the longer period.
 */
function noticePeriod({ contractKind, served, trialEnd, on }: { contractKind: string | null; served: Day; trialEnd: Day | null; on: Day }): NoticePeriod | null {
  if (!contractKind) return null
  if (contractKind === 'trial') {
    if (!trialEnd) return null
    const length = daysBetween(served, trialEnd) + 1
    const pick = length <= values.get<number>('pl.offboarding.OP20-trial-short-limit-days', on)
      ? { n: values.get<number>('pl.offboarding.OP20-trial-short-days', on), unit: 'workingDays' as const }
      : trialEnd >= addDays(addMonths(served, values.get<number>('pl.offboarding.OP20-trial-long-months', on)), -1)
        ? { n: values.get<number>('pl.offboarding.OP20-trial-long-weeks', on), unit: 'weeks' as const }
        : { n: values.get<number>('pl.offboarding.OP20-trial-medium-weeks', on), unit: 'weeks' as const }
    return { ...pick, end: endOf(on, pick.n, pick.unit) }
  }
  const medium = addMonths(served, values.get<number>('pl.offboarding.OP20-medium-from-months', on))
  const long = addYears(served, values.get<number>('pl.offboarding.OP20-long-from-years', on))
  const periods = [
    { n: values.get<number>('pl.offboarding.OP20-short-weeks', on), unit: 'weeks' as const, from: served },
    { n: values.get<number>('pl.offboarding.OP20-medium-months', on), unit: 'months' as const, from: medium },
    { n: values.get<number>('pl.offboarding.OP20-long-months', on), unit: 'months' as const, from: long },
  ]
  let i = periods.filter((p) => p.from <= on).length - 1
  // The longer period applies when the employment reaches its threshold before the shorter notice ends.
  while (i < periods.length - 1 && periods[i + 1]!.from <= endOf(on, periods[i]!.n, periods[i]!.unit)) i++
  const p = periods[Math.max(0, i)]!
  return { n: p.n, unit: p.unit, end: endOf(on, p.n, p.unit) }
}

/**
 * § 2 of the regulation on the work certificate [SW]: what the certificate states, in the model's order. The model
 * carries the employer's NIP or REGON-PKD, which HR Core does not keep yet, so HR fills it; a temporary work agency
 * also lists each user employer (§ 2 ust. 2); the protection of art. 186⁸ § 1 pkt 2 KP (reduced working time instead of
 * parental leave) is a period HR states.
 */
const WORK_CERTIFICATE: ExitDocument = {
  kind: 'pl.workCertificate',
  obligation: 'OP24',
  category: 'contract',
  part: 'c',
  fields: [
    { key: 'employer', type: 'text', source: { from: 'entity', key: 'name' } },
    { key: 'employerId', type: 'text', source: HR, required: true },
    { key: 'person', type: 'text', source: { from: 'employee', key: 'name' } },
    { key: 'birthDate', type: 'date', source: HR, required: true },
    { key: 'from', type: 'date', source: { from: 'employment', key: 'startDate' } },
    { key: 'to', type: 'date', source: { from: 'employment', key: 'exitDate' } },
    { key: 'fte', type: 'number', source: { from: 'workingTime', key: 'fte' }, required: true },
    { key: 'posts', type: 'text', source: { from: 'employment', key: 'jobTitle' }, required: true },
    { key: 'userEmployers', type: 'text', source: HR, multiline: true },
    { key: 'exitMode', type: 'text', source: { from: 'employment', key: 'exitMode' }, required: true },
    { key: 'exitLegalBasis', type: 'text', source: { from: 'employment', key: 'exitLegalBasis' }, required: true },
    { key: 'shortenedNotice', type: 'text', source: HR },
    { key: 'leaveYear', type: 'number', source: LEAVE('year'), required: true },
    { key: 'leaveDueDays', type: 'number', source: LEAVE('pl.leaveDueDays'), required: true },
    { key: 'leaveDueHours', type: 'number', source: LEAVE('pl.leaveDueHoursBeyond') },
    { key: 'leaveUsedDays', type: 'number', source: LEAVE('pl.leaveUsedDays'), required: true },
    { key: 'leaveUsedHours', type: 'number', source: LEAVE('pl.leaveUsedHoursBeyond') },
    { key: 'inLieuDays', type: 'number', source: LEAVE('pl.inLieuDays') },
    { key: 'inLieuHours', type: 'number', source: LEAVE('pl.inLieuHoursBeyond') },
    { key: 'onDemand', type: 'number', source: LEAVE('pl.onDemandUsed') },
    { key: 'forceMajeure', type: 'number', source: LEAVE('pl.forceMajeureUsed') },
    { key: 'carer', type: 'number', source: LEAVE('pl.carerDays'), health: true },
    { key: 'unpaid', type: 'number', source: LEAVE('pl.unpaidDays') },
    { key: 'unpaidBasis', type: 'text', source: HR },
    { key: 'paternity', type: 'number', source: LEAVE('pl.paternityDays') },
    { key: 'paternityParts', type: 'number', source: LEAVE('pl.paternityParts') },
    { key: 'parental', type: 'number', source: LEAVE('pl.parentalDays') },
    { key: 'parentalParts', type: 'number', source: LEAVE('pl.parentalParts') },
    { key: 'childcareLeave', type: 'number', source: LEAVE('pl.childcareLeaveDays') },
    { key: 'childcareLeaveParts', type: 'number', source: LEAVE('pl.childcareLeaveParts') },
    { key: 'children', type: 'text', source: { from: 'payroll', key: 'children' }, multiline: true },
    { key: 'protection1868', type: 'text', source: HR },
    { key: 'childcare188', type: 'number', source: LEAVE('pl.childcare188Used') },
    { key: 'remoteWork', type: 'number', source: LEAVE('pl.remoteWorkDays') },
    { key: 'sickPay', type: 'number', source: LEAVE('pl.sickPayDays'), health: true },
    { key: 'military', type: 'text', source: HR },
    { key: 'specialConditions', type: 'text', source: HR },
    { key: 'otherRights', type: 'text', source: HR, multiline: true },
    { key: 'nonContributory', type: 'text', source: HR },
    { key: 'garnishment', type: 'text', source: { from: 'payroll', key: 'garnishments' }, multiline: true },
    { key: 'unpaidDues', type: 'text', source: { from: 'payroll', key: 'unpaidDues' }, multiline: true },
    { key: 'payOnRequest', type: 'text', source: { from: 'pay' }, multiline: true, onRequest: true },
  ],
  texts: ['correction'],
}

/** OP26, art. 94⁶ KP: with the certificate, the retention period of the file and the right to collect it. */
const RETENTION_NOTICE: ExitDocument = {
  kind: 'pl.retentionNotice',
  obligation: 'OP26',
  category: 'correspondence',
  part: 'c',
  fields: [
    { key: 'employer', type: 'text', source: { from: 'entity', key: 'name' } },
    { key: 'person', type: 'text', source: { from: 'employee', key: 'name' } },
    { key: 'to', type: 'date', source: { from: 'employment', key: 'exitDate' } },
    { key: 'years', type: 'number', source: { from: 'computed', key: 'years' }, required: true },
    { key: 'retainUntil', type: 'date', source: { from: 'computed', key: 'retainUntil' }, required: true },
    { key: 'collectBy', type: 'date', source: { from: 'computed', key: 'collectBy' }, required: true },
  ],
  texts: ['body', 'destroy'],
}

export const plPack: OffboardingPack = {
  country: 'PL',
  firstDay: '2023-01-01',
  values: VALUES,
  rooms: [],
  flags: [],
  reviewed: null,
  retention: () => null,
  stopChecks({ facts, hearing, consents, on }) {
    if (!facts.byEmployer) return []
    const out: StopCheck[] = []
    // Art. 38 KP: before a notice of an indefinite contract the employer tells the company union representing the
    // person, which may object within 5 days; the legal entity's "works council or employee representation" (O18).
    if (!facts.contractKind || facts.contractKind === 'indefinite') {
      if (facts.worksCouncil === null) out.push({ code: 'pl.OP19.union', obligation: 'OP19', state: 'unknown', needs: 'unionUnknown' })
      else if (facts.worksCouncil) {
        if (!hearing) out.push({ code: 'pl.OP19.union', obligation: 'OP19', state: 'open', needs: 'hearUnion' })
        else {
          const until = periodEnd(values, 'pl.offboarding.OP19-union-days', hearing.heardOn)
          const ok = (hearing.answer !== 'none' && !!hearing.answerOn) || on > until
          out.push({ code: 'pl.OP19.union', obligation: 'OP19', state: ok ? 'ok' : 'open', until, ...(ok ? {} : { needs: 'waitUnion' }) })
        }
      }
    }
    // Art. 177 § 1 KP: no notice during pregnancy and maternity leave; art. 186⁸ § 1 pkt 1 KP: none from the request
    // for parental leave to its end. No authority can allow it. The only ways are the employer's bankruptcy or
    // liquidation (art. 177 § 4, 186⁸ § 2) and a dismissal without notice for the person's fault with the union's
    // consent (art. 177 § 1): HR records the day that exception applies.
    const protection = [
      ['maternity', 'pl.OP19.maternity', facts.maternity, facts.maternityUntil ?? null],
      ['parentalLeave', 'pl.OP19.parentalLeave', facts.parentalLeave, facts.parentalLeaveUntil ?? null],
    ] as const
    for (const [kind, code, fact, until] of protection) {
      if (fact === false) continue
      if (fact === null) out.push({ code, obligation: 'OP19', state: 'unknown', needs: `${kind}Unknown` })
      else out.push({ code, obligation: 'OP19', state: consents[kind] && consents[kind] <= on ? 'ok' : 'open', needs: until ? `${kind}Protected` : `${kind}ProtectedOpenEnd`, consent: `${kind}Exception`, ...(until ? { until } : {}) })
    }
    return out
  },
  claimEnd: () => null,
  representation: 'union',
  // Art. 30 § 3 KP asks for writing; art. 78¹ KC makes a qualified electronic signature equal to it.
  dismissalForms: ['paper', 'qualified'],
  documents: [WORK_CERTIFICATE, RETENTION_NOTICE],
  steps: STEPS,
  handovers: HANDOVERS,
  noticePeriod,
  // Art. 30 § 3 KP (notice and termination in writing), art. 101³ KP (non-compete in writing, else void); a
  // reference or opinia on paper (O25); simple e-signing never meets the written form of art. 78 KC.
  formOf: (document) => (['dismissal', 'terminationAgreement', 'reference', 'nonCompete'].includes(document) ? 'paper' : 'simple'),
  ...packFunctions(values),
  computed({ start, exit, filedReported }) {
    // 1999–2018: 50 years unless the employer filed the ZUS OSW statement and RIA reports; not known, HR decides.
    const mixed = start >= '1999-01-01' && start < '2019-01-01'
    const years = mixed ? (filedReported === null ? null : values.get<number>(filedReported ? 'pl.offboarding.PL32-file-years-reported' : 'pl.offboarding.PL32-file-years', start)) : values.get<number>('pl.offboarding.PL32-file-years', start)
    if (years === null) return { years: null, retainUntil: null, collectBy: null }
    const retainUntil = `${String(Number(exit.slice(0, 4)) + years).padStart(4, '0')}-12-31`
    const months = values.get<number>('pl.offboarding.OP26-collect-months', exit)
    const next = `${String(Number(retainUntil.slice(0, 4)) + 1).padStart(4, '0')}-01-01`
    // The end of the calendar month(s) after the period: the day before the first day of the month after them.
    return { years, retainUntil, collectBy: addDays(addMonths(next, months), -1) }
  },
}
