import { addDays, addMonths, createValues, type DatedValue } from '../core'
import type { ExitDocument, OffboardingPack } from '../offboarding'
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

/** § 2 of the regulation on the work certificate [SW]: what the certificate states, in the model's order. */
const WORK_CERTIFICATE: ExitDocument = {
  kind: 'pl.workCertificate',
  obligation: 'OP24',
  category: 'contract',
  part: 'c',
  fields: [
    { key: 'employer', type: 'text', source: { from: 'entity', key: 'name' } },
    { key: 'person', type: 'text', source: { from: 'employee', key: 'name' } },
    { key: 'birthDate', type: 'date', source: HR, required: true },
    { key: 'from', type: 'date', source: { from: 'employment', key: 'startDate' } },
    { key: 'to', type: 'date', source: { from: 'employment', key: 'exitDate' } },
    { key: 'fte', type: 'number', source: { from: 'workingTime', key: 'fte' }, required: true },
    { key: 'posts', type: 'text', source: { from: 'employment', key: 'jobTitle' }, required: true },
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
    { key: 'children', type: 'text', source: HR, multiline: true },
    { key: 'childcare188', type: 'number', source: LEAVE('pl.childcare188Used') },
    { key: 'remoteWork', type: 'number', source: LEAVE('pl.remoteWorkDays') },
    { key: 'sickPay', type: 'number', source: LEAVE('pl.sickPayDays'), health: true },
    { key: 'military', type: 'text', source: HR },
    { key: 'specialConditions', type: 'text', source: HR },
    { key: 'otherRights', type: 'text', source: HR, multiline: true },
    { key: 'nonContributory', type: 'text', source: HR },
    { key: 'garnishment', type: 'text', source: HR, multiline: true },
    { key: 'unpaidDues', type: 'text', source: HR, multiline: true },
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
  // The union's consultation before a notice (OP19) comes with the Polish legal steps.
  stopChecks: () => [],
  claimEnd: () => null,
  documents: [WORK_CERTIFICATE, RETENTION_NOTICE],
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
