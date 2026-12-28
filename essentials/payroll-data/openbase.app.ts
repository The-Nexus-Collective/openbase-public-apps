import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { importCollections } from '@openbase/app-sdk/import'
import { ASKED_CONTRACTS } from './shared/hr'
import { PRORATION, VARIABLE_ITEMS } from './shared/settings'
import { AREAS } from './rules/fields'
import { PROPOSAL_STATES, SOURCES } from './shared/master'
import { APPROVAL_ISSUES, CLOSE_STATES, EXPORT_KINDS, EXPORT_STATUSES, FIGURE_KINDS, TEAM_KINDS } from './shared/settings'
import { MAPPING_TABLES } from './shared/exports'
import { CONTRACTS } from './contract'
import { strings } from './shared/strings'
import { withFieldTitles } from './shared/field-titles'

/** HR running payroll: the admin role, and the app itself in triggers. */
const SETUP = ['role:payrollAdmin', 'app'] as const
/** Payroll work: both payroll roles and the app. */
const PAYROLL = ['role:payrollAdmin', 'role:payroll', 'app'] as const
/** Payroll for some legal entities only (section 13): the people a payroll admin named for the record's legal entity, stamped on each of its records. */
const TEAM = 'field:team' as const
/** The tax advisor or accounting office of the record's legal entity, also as a guest (ADR 0021): reads closes, figures and exports, makes exports. */
const ADVISORS = 'field:advisors' as const
const team = () => f.people({ label: 'Payroll for this legal entity', description: 'People named for payroll of the record’s legal entity only; kept by HR Payroll data.' })
const advisors = () => f.people({ label: 'Advisors of this legal entity', description: 'The tax advisor or accounting office of the record’s legal entity; kept by HR Payroll data.' })

/**
 * What a legal entity decided for payroll preparation, from `validFrom` until
 * the next record of the same legal entity (CP3). A value the law sets comes
 * from the country pack and is never stored here.
 */
const settings = defineCollection({
  label: 'Settings', titles: strings.byLanguage('settings'),
  classification: 'internal',
  writes: 'actions',
  access: { read: ['role:payrollAdmin', 'role:payroll', 'app', TEAM], write: [...SETUP] },
  unique: [['legalEntity', 'validFrom']],
  fields: {
    team: team(),
    legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity', description: 'The legal-entity@1 ref as HR Core gave it.' }),
    name: f.string({ maxLength: 200, search: true, label: 'Name', description: 'The legal entity’s name when the setting was saved.' }),
    validFrom: f.date({ required: true, label: 'Valid from' }),
    notOnPayroll: f.json({ label: 'Not on payroll', description: 'Relationships of HR Core that this legal entity does not pay through payroll, e.g. ["contractor"]. Everyone else with an employment of the legal entity is.' }),
    variableItems: f.enum(VARIABLE_ITEMS, { label: 'Variable items from', description: 'previous-month (default): overtime, premiums and hours of the month before go with this month’s payroll; same-month for companies that pay later (P8).' }),
    payDay: f.number({ min: 1, max: 31, integer: true, label: 'Payday', description: 'Day of the month pay is due; in Poland by the 10th of the next month at the latest (art. 85 § 2 KP).' }),
    reminderDay: f.number({ min: 1, max: 28, integer: true, label: 'Close reminder on day', description: 'Day of the month on which people with the payroll role are reminded to close the month before.' }),
    fourEyes: f.boolean({ label: 'Four eyes', description: 'A month closes only once a second person approves it through the Approvals app (P8).' }),
    exportColumns: f.json({ label: 'Readable export parts', description: 'Which parts the readable export carries, in order.' }),
    proration: f.enum(PRORATION, { label: 'Pro rata hint by', description: 'How the hint for an entry or exit month divides pay: calendar days, 30 days or working days (P7). The payroll software’s result counts.' }),
    note: f.text({ maxLength: 1000, label: 'Note' }),
  },
  guarantees: { revision: true },
})

/**
 * A person's payroll master data for one employment and one area (category,
 * tax, insurance, bank, family), valid from a day until the next row of the
 * same area (PD31, PL49). The fields are the country pack's (P2) and are kept
 * sealed: the person and the payroll roles read them, every read is logged
 * (P10), managers never see them. A change is a new row; history keeps who
 * changed what and when.
 */
const records = defineCollection({
  label: 'Payroll master data', titles: strings.byLanguage('collection_records'),
  classification: 'personal',
  writes: 'actions',
  access: { owner: 'person', read: ['owner', ...PAYROLL, TEAM], write: [...PAYROLL, TEAM], sensitive: ['owner', ...PAYROLL, TEAM] },
  unique: [['employment', 'area', 'validFrom']],
  fields: {
    team: team(),
    person: f.person({ label: 'Person', description: 'The account of the person, when HR Core knows one.' }),
    employee: f.string({ required: true, maxLength: 200, label: 'Employee', description: 'The employee@1 ref.' }),
    employment: f.string({ required: true, maxLength: 200, label: 'Employment', description: 'The employment@1 ref.' }),
    legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity' }),
    country: f.string({ maxLength: 2, label: 'Country', description: 'Of the legal entity when the row was written; picks the fields.' }),
    area: f.enum(AREAS, { required: true, label: 'Area' }),
    validFrom: f.date({ required: true, label: 'Valid from' }),
    values: f.json<Record<string, unknown>>({ sensitive: 'personal', label: 'Values', description: 'The area’s fields as the country pack names them, all of them as in force from this day.' }),
    document: f.file({ accept: ['application/pdf', 'image/png', 'image/jpeg'], label: 'Document', description: 'A statement or proof behind the values, e.g. a PIT-2 or a pension exemption request.' }),
    source: f.enum(SOURCES, { required: true, label: 'Entered by', description: 'hr, the person through a proposal, or the import.' }),
    proposal: f.string({ maxLength: 200, label: 'Proposal', description: 'The proposal it came from.' }),
    note: f.text({ maxLength: 1000, label: 'Note' }),
    filed: f.string({ maxLength: 100, label: 'In the personnel file', description: 'HR Core’s id of the document once filed through employee@1 file.' }),
  },
  guarantees: { reads: 'logged' },
})

/**
 * A change the person proposes to their own payroll master data (P10): HR
 * confirms it through the Approvals app (`approval@1`), or in Payroll data
 * while no Approvals app is installed. Applied, it becomes a row of
 * `records`.
 */
const proposals = defineCollection({
  label: 'Proposed changes', titles: strings.byLanguage('proposals'),
  classification: 'personal',
  writes: 'actions',
  // The person writes only through proposeChange and withdrawProposal; the payroll roles decide through decideProposal.
  access: { owner: 'person', read: ['owner', ...PAYROLL, TEAM], write: ['owner', ...PAYROLL, TEAM], sensitive: ['owner', ...PAYROLL, TEAM] },
  lifecycle: {
    field: 'state',
    initial: 'open',
    transitions: {
      apply: { from: ['open'], to: 'applied', label: 'Apply', by: [...PAYROLL, TEAM], sets: ['decidedBy', 'decidedAt', 'note', 'record'] },
      decline: { from: ['open'], to: 'declined', label: 'Decline', by: [...PAYROLL, TEAM], sets: ['decidedBy', 'decidedAt', 'note'] },
      withdraw: { from: ['open'], to: 'withdrawn', label: 'Withdraw', by: ['owner', ...PAYROLL, TEAM], sets: ['decidedBy', 'decidedAt', 'note'] },
      fail: { from: ['open'], to: 'failed', label: 'Could not apply', by: [...PAYROLL, TEAM], sets: ['decidedAt', 'note'] },
    },
  },
  fields: {
    team: team(),
    person: f.person({ required: true, label: 'Person' }),
    employee: f.string({ required: true, maxLength: 200, label: 'Employee' }),
    employment: f.string({ required: true, maxLength: 200, label: 'Employment' }),
    legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity' }),
    country: f.string({ maxLength: 2, label: 'Country' }),
    area: f.enum(AREAS, { required: true, label: 'Area' }),
    validFrom: f.date({ required: true, label: 'From' }),
    changes: f.json<Record<string, unknown>>({ sensitive: 'personal', label: 'Changes', description: 'The fields and their new values; null clears one.' }),
    document: f.file({ accept: ['application/pdf', 'image/png', 'image/jpeg'], label: 'Document' }),
    language: f.string({ maxLength: 5, label: 'Language', description: 'The person’s language, in which approvers read the request.' }),
    state: f.enum(PROPOSAL_STATES, { required: true, label: 'State' }),
    approval: f.string({ maxLength: 200, label: 'Approval', description: 'The request in the Approvals app (approval@1).' }),
    decidedBy: f.person({ label: 'Decided by' }),
    decidedAt: f.datetime({ label: 'Decided at' }),
    note: f.text({ maxLength: 2000, label: 'Note' }),
    record: f.string({ maxLength: 200, label: 'Row written' }),
  },
  guarantees: { reads: 'logged' },
})

/**
 * What a legal entity keeps as employer, from a day on: the company number,
 * tax number and DATEV advisor numbers in Germany; NIP, REGON, payer kind
 * and accident rate in Poland (sections 2, 15, 16). Fields from the pack.
 */
const employers = defineCollection({
  label: 'Employer numbers', titles: strings.byLanguage('employerNumbers'),
  classification: 'internal',
  writes: 'actions',
  access: { read: [...PAYROLL, TEAM, ADVISORS], write: [...SETUP] },
  unique: [['legalEntity', 'validFrom']],
  fields: {
    team: team(),
    advisors: advisors(),
    legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity' }),
    name: f.string({ maxLength: 200, search: true, label: 'Name' }),
    country: f.string({ maxLength: 2, label: 'Country' }),
    validFrom: f.date({ required: true, label: 'Valid from' }),
    values: f.json<Record<string, unknown>>({ label: 'Values', description: 'The employer fields of the country pack.' }),
    note: f.text({ maxLength: 1000, label: 'Note' }),
  },
  guarantees: { revision: true },
})

/**
 * One legal entity's month for payroll (P8, section 9): open while HR checks
 * it, closed once HR approves (with four eyes through the Approvals app where
 * the legal entity asks for it), reopened only with a reason and only while
 * the next month is open. Key figures are the snapshot at the close.
 */
const closes = defineCollection({
  label: 'Month closes', titles: strings.byLanguage('collection_closes'),
  classification: 'personal',
  writes: 'actions',
  access: { read: [...PAYROLL, TEAM, ADVISORS], write: [...PAYROLL, TEAM] },
  unique: [['legalEntity', 'month']],
  lifecycle: {
    field: 'state',
    initial: 'open',
    transitions: {
      close: { from: ['open'], to: 'closed', label: 'Close', by: [...PAYROLL, TEAM], sets: ['closedAt', 'closedBy', 'note', 'people', 'blocked', 'starters', 'leavers', 'totals', 'timeMonth'] },
      // Payroll data asks the Approvals app from a trigger as itself once a close is submitted (OPEN-230).
      submit: { from: ['open'], to: 'inApproval', label: 'Ask for approval', by: [...PAYROLL, TEAM], sets: ['submittedBy', 'note', 'people', 'blocked', 'starters', 'leavers', 'totals', 'timeMonth'] },
      approve: { from: ['inApproval'], to: 'closed', label: 'Approved', by: ['app'], sets: ['closedAt', 'closedBy'] },
      decline: { from: ['inApproval'], to: 'open', label: 'Declined', by: ['app'], sets: ['note'] },
      withdraw: { from: ['inApproval'], to: 'open', label: 'Take back', by: [...PAYROLL, TEAM], sets: ['note'] },
      reopen: { from: ['closed'], to: 'open', label: 'Reopen', by: [...PAYROLL, TEAM], sets: ['reopenReason', 'reopenedAt', 'reopenedBy'] },
    },
  },
  fields: {
    team: team(),
    advisors: advisors(),
    legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity' }),
    name: f.string({ maxLength: 200, search: true, label: 'Name' }),
    country: f.string({ maxLength: 2, label: 'Country' }),
    month: f.string({ required: true, maxLength: 7, label: 'Month', description: 'YYYY-MM.' }),
    timeMonth: f.string({ maxLength: 7, label: 'Variable items of', description: 'The month whose hours, overtime and premiums go with this payroll (P8).' }),
    state: f.enum(CLOSE_STATES, { required: true, label: 'State' }),
    closedAt: f.datetime({ label: 'Closed at' }),
    closedBy: f.person({ label: 'Closed by' }),
    approval: f.string({ maxLength: 200, label: 'Approval', description: 'The request in the Approvals app (approval@1) when four eyes apply.' }),
    submittedBy: f.person({ label: 'Submitted by', description: 'Who asked for the second pair of eyes.' }),
    approvalIssue: f.enum(APPROVAL_ISSUES, { label: 'Approval not asked', description: 'Why the Approvals app could not be asked: the month waits until HR takes the close back.' }),
    note: f.text({ maxLength: 2000, label: 'Note' }),
    reopenReason: f.text({ maxLength: 2000, label: 'Reopened because' }),
    reopenedAt: f.datetime({ label: 'Reopened at' }),
    reopenedBy: f.person({ label: 'Reopened by' }),
    people: f.number({ min: 0, integer: true, label: 'People' }),
    blocked: f.number({ min: 0, integer: true, label: 'Held back', description: 'People with an error, left out of the export until it is fixed.' }),
    starters: f.number({ min: 0, integer: true, label: 'Starters' }),
    leavers: f.number({ min: 0, integer: true, label: 'Leavers' }),
    totals: f.json({ label: 'Base pay by currency', description: 'The sum of the month’s base pay per currency, for the payroll roles.' }),
  },
  guarantees: { revision: true },
})

/**
 * The figures frozen for one person at a close (P7, P8): the master data in
 * force, base pay and components, Leave's absences and Time's month, the
 * checklist and the corrections to earlier months. `kind` correction keeps
 * what a later close reported about an earlier month, so it is reported once.
 * The person reads what was handed over about them (PL82).
 */
const figures = defineCollection({
  label: 'Month figures', titles: strings.byLanguage('collection_figures'),
  classification: 'personal',
  writes: 'actions',
  access: { owner: 'person', read: ['owner', ...PAYROLL, TEAM, ADVISORS], write: [...PAYROLL, TEAM, ADVISORS], sensitive: ['owner', ...PAYROLL, TEAM, ADVISORS] },
  fields: {
    team: team(),
    advisors: advisors(),
    close: f.ref('closes', { required: true, onDelete: 'restrict', label: 'Close' }),
    legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity' }),
    month: f.string({ required: true, maxLength: 7, label: 'Closed month' }),
    forMonth: f.string({ required: true, maxLength: 7, label: 'Month of the values' }),
    kind: f.enum(FIGURE_KINDS, { required: true, label: 'Kind' }),
    employment: f.string({ required: true, maxLength: 200, label: 'Employment' }),
    person: f.person({ label: 'Person' }),
    employee: f.string({ maxLength: 200, label: 'Employee' }),
    name: f.string({ maxLength: 200, search: true, label: 'Name' }),
    personnelNumber: f.string({ maxLength: 40, label: 'Personnel number' }),
    values: f.json({ sensitive: 'personal', label: 'Figures', description: 'Master data, pay, absences and hours as handed over.' }),
    checks: f.json({ label: 'Checklist', description: '[{ rule, level, data, passed? }]' }),
    blocked: f.boolean({ label: 'Held back', description: 'An error kept the person out of the export.' }),
    corrections: f.json({ sensitive: 'personal', label: 'Corrections', description: 'Changes to earlier closed months found at this close: [{ month, part, field, before, after }].' }),
    superseded: f.boolean({ label: 'Superseded', description: 'The month was reopened; a later close holds the figures that count.' }),
  },
  guarantees: { reads: 'logged', retention: { years: 5 } },
})

/** What HR noted about a person in a month before the close: warnings passed with a reason, and a note (section 9). Kept like the month's figures, then deleted for good (section 13). */
const reviews = defineCollection({
  label: 'Reviews', titles: strings.byLanguage('collection_reviews'),
  classification: 'personal',
  writes: 'actions',
  access: { read: [...PAYROLL, TEAM], write: [...PAYROLL, TEAM] },
  unique: [['legalEntity', 'month', 'employment']],
  fields: {
    team: team(),
    legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity' }),
    month: f.string({ required: true, maxLength: 7, label: 'Month' }),
    employment: f.string({ required: true, maxLength: 200, label: 'Employment' }),
    passed: f.json({ label: 'Passed warnings', description: '[{ rule, reason, by, at }]' }),
    note: f.text({ maxLength: 2000, label: 'Note' }),
    hours: f.number({ min: 0, max: 744, label: 'Hours for payroll', description: 'Hours HR sets for the month instead of HR Time’s, with a reason; HR Time stays the record (section 7).' }),
    hoursReason: f.text({ maxLength: 1000, label: 'Why these hours' }),
    // For a leaver's exit month: what the exit documents carry from payroll (OP24), given through payroll-exit@1.
    garnishments: f.text({ maxLength: 2000, label: 'Garnishments at the exit', description: 'Bailiff or court, case number and the amounts deducted, as the payroll software shows them.' }),
    unpaidDues: f.text({ maxLength: 2000, label: 'Unpaid dues at the exit', description: 'Dues acknowledged but not paid for lack of funds.' }),
  },
  guarantees: { revision: true },
})

/**
 * HR's answers to the questions payroll asks about one of Leave's absences
 * (sections 6, 8): accident and third party in Germany, the sick pay rate and
 * controls in Poland. Health data: only the payroll roles read them, every
 * read is logged. Kept like the month's figures they go into, from the last
 * month they were answered for, and deleted for good after (section 13).
 */
const answers = defineCollection({
  label: 'Absence answers', titles: strings.byLanguage('collection_answers'),
  classification: 'sensitive',
  writes: 'actions',
  access: { read: [...PAYROLL, TEAM], write: [...PAYROLL, TEAM], sensitive: [...PAYROLL, TEAM] },
  unique: [['legalEntity', 'absence']],
  fields: {
    team: team(),
    legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity' }),
    employment: f.string({ required: true, maxLength: 200, label: 'Employment' }),
    absence: f.string({ required: true, maxLength: 200, label: 'Absence', description: 'HR Leave’s absence id.' }),
    category: f.string({ maxLength: 40, label: 'Category' }),
    month: f.string({ maxLength: 7, label: 'Answered for', description: 'YYYY-MM: the last month the answers were given for; their retention counts from it.' }),
    values: f.json({ sensitive: 'health', label: 'Answers' }),
  },
})

/**
 * A file made for a legal entity's month (P9, section 10): draft before the
 * close, final after it, updated when made again; kept with the month and
 * downloadable (section 13). The report says who was sent, who not and why.
 */
const exports = defineCollection({
  label: 'Exports', titles: strings.byLanguage('exports'),
  classification: 'personal',
  writes: 'actions',
  access: { read: [...PAYROLL, TEAM, ADVISORS], write: [...PAYROLL, TEAM, ADVISORS] },
  fields: {
    team: team(),
    advisors: advisors(),
    legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity' }),
    name: f.string({ maxLength: 200, search: true, label: 'Name' }),
    country: f.string({ maxLength: 2, label: 'Country' }),
    month: f.string({ required: true, maxLength: 7, label: 'Month' }),
    kind: f.enum(EXPORT_KINDS, { required: true, label: 'Kind' }),
    status: f.enum(EXPORT_STATUSES, { required: true, label: 'Status', description: 'draft before the close, final the first time after it, updated after that.' }),
    close: f.string({ maxLength: 200, label: 'Close' }),
    people: f.number({ min: 0, integer: true, label: 'People' }),
    held: f.number({ min: 0, integer: true, label: 'Held back' }),
    file: f.file({ accept: ['text/csv', 'text/html', 'text/plain'], label: 'File' }),
    report: f.file({ accept: ['text/csv'], label: 'Report' }),
    reportLines: f.json({ label: 'Report lines', description: '[{ personnelNumber, name, level, code, data }]: not sent, dropped, unmapped, to note.' }),
  },
  guarantees: { retention: { years: 5 } },
})

/**
 * A payslip the tax advisor's or accounting office's software made, uploaded
 * by HR per person and month (sections 10, 12). The person reads it from its
 * release day on (`reader` is set then); until the personnel file takes
 * documents (`employee@1` file, ADR 0007 §7) it stays here.
 */
const payslips = defineCollection({
  label: 'Payslips', titles: strings.byLanguage('payslips'),
  classification: 'personal',
  writes: 'actions',
  access: { read: ['field:reader', ...PAYROLL, TEAM], write: [...PAYROLL, TEAM] },
  fields: {
    team: team(),
    person: f.person({ required: true, label: 'Person' }),
    reader: f.person({ label: 'Readable by', description: 'The person, from the release day on; set by HR Payroll data.' }),
    employment: f.string({ required: true, maxLength: 200, label: 'Employment' }),
    legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity' }),
    month: f.string({ required: true, maxLength: 7, label: 'Month' }),
    file: f.file({ accept: ['application/pdf'], label: 'Payslip' }),
    releaseOn: f.date({ required: true, label: 'Released on' }),
    employee: f.string({ maxLength: 200, label: 'Employee', description: 'The employee@1 ref, for the personnel file.' }),
    filed: f.string({ maxLength: 100, label: 'In the personnel file', description: 'HR Core’s id of the payslip once filed through employee@1 file, from the release day.' }),
  },
  guarantees: { reads: 'logged' },
})

/** A legal entity's mapping to the tax advisor's numbers: wage types, absence keys, cost centres (section 10). */
const mappings = defineCollection({
  label: 'Mappings', titles: strings.byLanguage('collection_mappings'),
  classification: 'internal',
  writes: 'actions',
  access: { read: [...PAYROLL, TEAM, ADVISORS], write: [...PAYROLL, TEAM] },
  unique: [['legalEntity', 'table', 'source']],
  fields: {
    team: team(),
    advisors: advisors(),
    legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity' }),
    table: f.enum(MAPPING_TABLES, { required: true, label: 'Table' }),
    source: f.string({ required: true, maxLength: 200, label: 'Source' }),
    target: f.string({ required: true, maxLength: 20, label: 'Number' }),
    options: f.json({ label: 'Options', description: 'Polish flags per component: in the contribution base, counts toward the minimum wage, variable, creative work.' }),
  },
  guarantees: { revision: true },
})

/**
 * Who works on one legal entity's payroll besides the payroll roles (section
 * 13): `payroll` people do payroll for it only, `advisor` people are its tax
 * advisor or accounting office, members or guests (ADR 0021). Payroll data
 * stamps them on every record of the legal entity, so the platform scopes
 * them. Kept by payroll admins.
 */
const teams = defineCollection({
  label: 'Payroll teams', titles: strings.byLanguage('collection_teams'),
  classification: 'internal',
  writes: 'actions',
  access: { read: [...PAYROLL, 'field:people'], write: [...SETUP] },
  unique: [['legalEntity', 'kind']],
  fields: {
    legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity' }),
    name: f.string({ maxLength: 200, search: true, label: 'Name' }),
    country: f.string({ maxLength: 2, label: 'Country' }),
    kind: f.enum(TEAM_KINDS, { required: true, label: 'Kind' }),
    people: f.people({ label: 'People' }),
  },
  guarantees: { revision: true },
})

/** A hold on a person's payroll records (a dispute, an audit): nothing of theirs is deleted while it lasts (section 13). */
const holds = defineCollection({
  label: 'Retention holds', titles: strings.byLanguage('collection_holds'),
  classification: 'personal',
  writes: 'actions',
  access: { read: [...PAYROLL], write: [...SETUP] },
  fields: {
    employment: f.string({ required: true, maxLength: 200, label: 'Employment' }),
    note: f.text({ required: true, maxLength: 1000, label: 'Why' }),
    until: f.date({ label: 'Until', description: 'Empty while it lasts.' }),
  },
})

/**
 * What the retention of an ended employment needs once HR Core no longer
 * answers for it (after `employee@1` `erased`): its legal entity, its days and
 * HR Core's Polish retention answer, kept every night while HR Core still has
 * them. Never the person's name; `employee` goes when HR Core erases them.
 * Deleted once nothing of the employment is left.
 */
const leavers = defineCollection({
  label: 'Ended employments', titles: strings.byLanguage('collection_leavers'),
  classification: 'personal',
  writes: 'actions',
  access: { read: ['role:payrollAdmin', 'app'], write: ['app'] },
  unique: [['employment']],
  fields: {
    employment: f.string({ required: true, maxLength: 200, label: 'Employment' }),
    employee: f.string({ maxLength: 200, label: 'Employee', description: 'The employee@1 ref; empty once HR Core erased the person.' }),
    legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity' }),
    startDate: f.date({ label: 'Start' }),
    exitDate: f.date({ required: true, label: 'Exit' }),
    polishYears: f.number({ min: 1, max: 100, integer: true, label: 'Kept for (years)', description: 'HR Core’s employment@1 polishRetention: 10 or 50.' }),
    deleteFrom: f.date({ label: 'Not deleted before', description: 'HR Core’s first day of destruction of the employee documentation.' }),
    erasedOn: f.date({ label: 'Erased on', description: 'When HR Core reduced or erased the person.' }),
  },
})

/** The apps a payroll admin lets call as themselves: payroll-facts@1 (`apps`), payroll-exit@1 (`exitReaders`) and payroll-proposal@1 (`proposers`), each its own list. */
const connections = defineCollection({
  label: 'Connected apps', titles: strings.byLanguage('collection_connections'),
  classification: 'internal',
  writes: 'actions',
  access: { read: [...PAYROLL], write: [...SETUP] },
  fields: {
    apps: f.apps({ label: 'Apps', description: 'Apps that may ask payroll facts: HR Leave, HR Time.' }),
    exitReaders: f.apps({ label: 'Apps reading the exit', description: 'Apps that may read what payroll holds about an employment’s last month (payroll-exit@1), e.g. HR Offboarding; none by default.' }),
    proposers: f.apps({ label: 'Apps handing in payroll data', description: 'Apps that may hand in payroll data a person entered there as the person’s proposal (payroll-proposal@1), e.g. HR Onboarding; none by default.' }),
  },
})

/**
 * Whether a payroll admin finished setting HR Payroll data up: while `doneAt` is empty, Settings shows payroll admins
 * the setup checklist, as HR Time does (Till, 2026-12-09). One record for the workspace.
 */
const setup = defineCollection({
  label: 'Setup', titles: strings.byLanguage('collection_setup'),
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: [...SETUP] },
  fields: {
    doneAt: f.datetime({ label: 'Done at', description: 'When a payroll admin marked the setup done; empty while the checklist shows.' }),
  },
})

export default defineApp({
  name: 'HR Payroll data',
  description:
    'Payroll preparation for every employment HR Core holds: the payroll master data no other app keeps, the month’s figures from HR Core, HR Leave and HR Time, a close per legal entity and month, and the files for the tax advisor or the accounting office. Germany and Poland as country rules; payroll itself is computed by the advisor’s software.',
  subtitle: 'Prepare payroll, never retype it',
  icon: 'banknote',
  color: 'purple',
  category: 'hr',
  roles: {
    payrollAdmin: { label: 'Payroll admin', titles: strings.byLanguage('role_payrollAdmin'), description: 'HR: sets up payroll per legal entity and does everything the payroll role does.', descriptions: strings.byLanguage('role_payrollAdmin_description'), default: 'admin' },
    payroll: { label: 'Payroll', titles: strings.byLanguage('role_payroll'), description: 'Keeps payroll master data, closes months and makes the exports, for every legal entity. Payroll admins also name people for one legal entity only, and its tax advisor or accounting office.', descriptions: strings.byLanguage('role_payroll_description') },
  },
  collections: withFieldTitles({ settings, records, proposals, employers, connections, closes, figures, reviews, answers, exports, mappings, payslips, teams, holds, leavers, setup, ...importCollections() }, strings),
  contracts: {
    defines: CONTRACTS,
    asks: [...ASKED_CONTRACTS, 'approval@1', 'compensation@1', 'pay-component@1', 'personal-details@1', 'absence-payroll@1', 'time-month@1'],
    callsAsApp: ['employment@1', 'approval@1'],
    holds: {
      'payroll-facts@1': {
        collection: 'records',
        fields: { employment: 'employment', area: 'area', validFrom: 'validFrom' },
        actions: { insurance: 'insuranceFact', children: 'childrenFact', minimumWageRecords: 'minimumWageRecords' },
        callers: 'connections.apps',
      },
      'payroll-exit@1': {
        collection: 'closes',
        fields: { legalEntity: 'legalEntity', month: 'month' },
        actions: { exit: 'exitMonth' },
        callers: 'connections.exitReaders',
      },
      'payroll-proposal@1': {
        collection: 'proposals',
        fields: { employment: 'employment', area: 'area', validFrom: 'validFrom' },
        actions: { fields: 'proposalFields', propose: 'proposeFor' },
        callers: 'connections.proposers',
      },
    },
  },
})
