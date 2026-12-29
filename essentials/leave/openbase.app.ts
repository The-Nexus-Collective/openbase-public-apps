import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { importCollections } from '@openbase/app-sdk/import'
import { CONTRACTS, AWAY, HALF, SICK_DETAILS } from './contract'
import { SETTING_BASES } from './rules/core/rooms'
import { CATEGORIES } from './rules/leave'
import { ABSENCE_STATES, APPROVAL_MODES, WAIT_STATES, COLOURS, COUNTS, DRAW_ORDERS, ENTRY_KINDS, PARTS, ROUNDINGS, UNITS } from './shared/catalog'
import { strings } from './shared/strings'
import { withFieldTitles } from './shared/field-titles'

/** HR for leave (the app role) and workspace admins. */
const HR = ['role:leaveAdmin', 'admin'] as const

/** What a manager sees of their reports' absences, and the person of their own. */
const TEAM = ['owner', 'manager', ...HR, 'app'] as const

/**
 * Health data (sick notes, the kind of sickness, births): only the person and HR with the narrower role, never
 * HR (leave) by itself (Till, 2026-12-03), as HR Core keeps health data to HR with the personal-details right.
 */
const HEALTH = ['role:leaveHealth', 'app'] as const

/**
 * The contracts Leave reads at HR Core (ADR 0007): who works where, from when, how many hours on which day and
 * with how many contractual days, in which country the legal entity is, which picks the country pack, the
 * departments and teams the team calendar filters by, and the time zones a person's and the company's days count in.
 * `personal-details@1` only for the e-ZLA import (PL63): the PESEL a note names, read as the HR person who imports,
 * so only HR with HR Core's personal-details right finds people by it.
 */
export const READS = ['employee@1', 'employment@1', 'legal-entity@1', 'location@1', 'team@1', 'working-time@1', 'approval@1', 'overtime-account@1', 'payroll-facts@1', 'personal-details@1'] as const

/**
 * A company setting of one legal entity from a day on (country-rule-packs.md, 1.3): the notice date, the
 * certificate day, whether reductions are declared, the leave plan. A setting that touches a legal value is
 * checked against the pack's room when saved and clamped to it on the day it applies, so the law wins from
 * its date. Resting on an agreement, it names the agreement.
 */
const settings = defineCollection({
  label: 'Company settings', titles: strings.byLanguage('collection_settings'),
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: [...HR, 'app'] },
  unique: [['legalEntity', 'key', 'validFrom']],
  fields: {
    legalEntity: f.string({ required: true, maxLength: 300, label: 'Legal entity', description: 'The legal-entity@1 ref of HR Core.' }),
    key: f.string({ required: true, maxLength: 120, label: 'Setting', description: 'The setting’s key, e.g. de.leave.noticeDate.' }),
    value: f.json({ label: 'Value' }),
    validFrom: f.date({ required: true, label: 'From' }),
    basis: f.enum(SETTING_BASES, { required: true, label: 'Basis', description: 'The company alone, or a collective agreement, works agreement or work regulations.' }),
    reference: f.string({ maxLength: 300, label: 'Agreement', description: 'Name and date of the agreement the setting rests on.' }),
  },
})

/**
 * The company's own absence types, and the company's choices about the built-in and statutory ones (on or off,
 * shown to colleagues by name). Statutory types come from the country pack and cannot be deleted.
 */
const types = defineCollection({
  label: 'Absence types', titles: strings.byLanguage('area_types'),
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: [...HR, 'app'] },
  unique: [['key']],
  fields: {
    key: f.string({ required: true, maxLength: 60, label: 'Key', description: 'A built-in or statutory type’s key, or the company type’s own, starting with c-.' }),
    name: f.string({ maxLength: 100, search: true, label: 'Name', description: 'The name of a company type; built-in and statutory types are named in every language by HR Leave.' }),
    category: f.enum(CATEGORIES, { label: 'Payroll category' }),
    counts: f.enum(COUNTS, { label: 'Takes', description: 'annual: takes annual leave; own: has its own yearly limit; none: takes nothing.' }),
    limitDays: f.number({ min: 0, max: 366, label: 'Days a year', description: 'The yearly limit of a company type that has its own.' }),
    approval: f.enum(APPROVAL_MODES, { label: 'Approval', description: 'request: Approvals decides; grant: booked at once, the manager told; none: booked at once.' }),
    away: f.boolean({ label: 'Away', description: 'Off for work elsewhere: a business trip, training, a home-office day.' }),
    shown: f.boolean({ label: 'Shown to colleagues', description: 'Colleagues see the type’s name in the team calendar; never for sickness.' }),
    halfDays: f.boolean({ label: 'Half days' }),
    active: f.boolean({ label: 'On' }),
    color: f.enum(COLOURS, { label: 'Colour', description: 'The type’s colour in calendars.' }),
    archived: f.boolean({ label: 'Archived', description: 'A company type HR archived: off and out of the list; its bookings stay.' }),
    legalEntities: f.json({ label: 'Legal entities', description: 'The legal-entity@1 refs where people may ask for the type; empty: every legal entity.' }),
  },
})

/**
 * The rules of one type in one legal entity from a leave year on (L1, L7, L20): days the company adds on top,
 * the yearly days when the working time names none, how far below zero, how contractual days round and when
 * those carried over expire. A change applies from the next leave year.
 */
const policies = defineCollection({
  label: 'Policies', titles: strings.byLanguage('area_policies'),
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: [...HR, 'app'] },
  // One policy per type, legal entity (or *), person's employment (empty: the legal entity's) and first year.
  unique: [['type', 'legalEntity', 'fromYear', 'employment']],
  fields: {
    type: f.string({ required: true, maxLength: 60, label: 'Type', description: 'vacation, or a company type with its own yearly limit.' }),
    legalEntity: f.string({ required: true, maxLength: 300, label: 'Legal entity', description: 'The legal-entity@1 ref, or * for every legal entity without its own.' }),
    fromYear: f.number({ required: true, integer: true, min: 2000, max: 2200, label: 'From year' }),
    employment: f.string({ maxLength: 300, label: 'Employment', description: 'One person’s employment@1 ref: the policy overrides the legal entity’s for them. Empty: the legal entity’s policy.' }),
    person: f.person({ label: 'Person', description: 'The person of a policy for one employment.' }),
    name: f.string({ maxLength: 100, search: true, label: 'Name' }),
    description: f.text({ maxLength: 1000, label: 'Description', description: 'A note for HR; people do not see it.', access: { read: [...HR, 'app'] } }),
    changeNote: f.text({ maxLength: 500, label: 'Change note', description: 'Why it was last changed; the record history keeps the earlier ones.', access: { read: [...HR, 'app'] } }),
    archived: f.boolean({ label: 'Archived', description: 'No longer applies; kept with the years it applied to.' }),
    carryCap: f.number({ min: 0, max: 366, label: 'Contractual days carried over at most', description: 'Contractual days left at the end of a leave year beyond this expire on the first day of the next. Empty: no cap.' }),
    limitDays: f.number({ min: 0, max: 366, label: 'Days a year', description: 'For a company type with its own limit: its yearly days under this policy.' }),
    extraDays: f.number({ min: 0, max: 100, label: 'Extra days', description: 'Days the company adds each year, on top of the contract.' }),
    defaultDays: f.number({ min: 0, max: 366, label: 'Days when the contract names none' }),
    negativeDays: f.number({ min: 0, max: 100, label: 'Below zero', description: 'How many days a request may take beyond the balance.' }),
    rounding: f.enum(ROUNDINGS, { label: 'Rounding of contractual days' }),
    contractualExpires: f.string({ maxLength: 5, label: 'Contractual days expire', description: 'MM-DD of the next year on which carried-over contractual days expire; empty: as the statutory ones.' }),
    drawOrder: f.enum(DRAW_ORDERS, { label: 'Leave taken counts first against', description: 'statutory (empty): the statutory days, then the contractual and company days; contractual: when the contract says the contractual and company days go first.' }),
  },
})

/**
 * Dated facts about one employment that a country pack reads and HR Core does not keep yet (L15, PQ3): flags
 * such as a first job ever or a lower daily norm, and the figures of the previous employer from the work
 * certificate. Only HR; no reason is kept.
 */
const facts = defineCollection({
  label: 'Facts for the rules', titles: strings.byLanguage('collection_facts'),
  classification: 'personal',
  writes: 'actions',
  access: { owner: 'person', read: ['owner', ...HR, 'app'], write: [...HR, 'app'] },
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    employment: f.string({ required: true, maxLength: 300, label: 'Employment' }),
    kind: f.enum(['flag', 'previous', 'figure'] as const, { required: true, label: 'Kind', description: 'flag: a dated flag the pack reads; previous: a figure of the previous employer; figure: a figure about the person, such as how many children (§ 45 SGB V).' }),
    key: f.string({ required: true, maxLength: 80, label: 'Fact', description: 'A flag the pack declares, or a figure of the previous employer.' }),
    value: f.number({ label: 'Figure' }),
    from: f.date({ label: 'From' }),
    to: f.date({ label: 'Until' }),
  },
})

/**
 * One absence of one person in one employment (L12). Colleagues see that someone is away and, for types HR
 * shows, the type's name (L11); the manager sees the type, every sickness only as sick; the kind of sickness, health
 * data, only the person, HR and the app. Approvals decides requests (L13); bookings on the account are
 * the app's, so no one books days by hand around the rules.
 */
const absences = defineCollection({
  label: 'Absences', titles: strings.byLanguage('importAbsences'),
  classification: 'personal',
  writes: 'actions',
  opens: '/absences/:id',
  access: { owner: 'person', read: ['members', 'app'], write: ['owner', 'manager', ...HR, 'app'] },
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    employment: f.string({ required: true, maxLength: 300, label: 'Employment', description: 'The employment@1 ref of HR Core.' }),
    type: f.string({ required: true, maxLength: 60, label: 'Type', description: 'The type; sick for every kind of sickness, whose kind is in healthType.', access: { read: [...TEAM] } }),
    healthType: f.string({ maxLength: 60, label: 'Kind of sickness', description: 'A health type other than plain sickness (a sick child, maternity protection): only the person and HR (leave, health).', access: { read: ['owner', ...HEALTH], write: ['owner', ...HEALTH] } }),
    shownAs: f.string({ maxLength: 60, label: 'Shown to colleagues', description: 'The type when HR shows it to colleagues; empty: away.' }),
    startDate: f.date({ required: true, label: 'From' }),
    endDate: f.date({ required: true, label: 'Until' }),
    half: f.enum(HALF, { label: 'Half days' }),
    away: f.enum(AWAY, { required: true, label: 'Away' }),
    amount: f.number({ label: 'Takes', description: 'Days or hours it takes from the account.', access: { read: [...TEAM] } }),
    unit: f.enum(UNITS, { label: 'Unit' }),
    days: f.json({ label: 'Days', description: 'Each day with its share, planned hours and amount: [{ date, share, hours, amount }].', access: { read: [...TEAM] } }),
    comment: f.text({ maxLength: 1000, label: 'Comment', access: { read: [...TEAM] } }),
    bookedBy: f.person({ label: 'Booked by', description: 'HR or the manager who booked it for the person.' }),
    approval: f.string({ maxLength: 300, label: 'Approval', description: 'The approval@1 ref of the request in Approvals.' }),
    state: f.enum(ABSENCE_STATES, { required: true, label: 'State' }),
    decidedBy: f.person({ label: 'Decided by' }),
    decidedAt: f.datetime({ label: 'Decided at' }),
    note: f.text({ maxLength: 1000, label: 'Note', access: { read: [...TEAM] } }),
    partTimeWork: f.boolean({ label: 'Part-time work during it', description: 'Months with part-time work are left out of a reduction (L17).', access: { read: [...TEAM] } }),
    givenBack: f.json({ label: 'Days given back', description: 'Days a certified sickness gave back to the account (L8): [{ date, amount, sick, undone }]; undone: HR took the day back.', access: { read: [...TEAM] } }),
    child: f.number({ integer: true, min: 1, max: 20, label: 'Child', description: 'Which of the person’s children a sick-child absence is for; no data about the child.', access: { read: ['owner', ...HR, 'app'], write: ['owner', ...HR, 'app'] } }),
    inHours: f.boolean({ label: 'In hours', description: 'A release taken in hours (PL18, PL19); the first of the year decides for the year.' }),
    planned: f.boolean({ label: 'In the leave plan', description: 'Part of the year’s leave plan of the legal entity (PL11, PQ5).' }),
    openEnd: f.boolean({ label: 'Open end', description: 'Asked for without a last day (sickness): the end runs a week ahead until someone sets the last day.' }),
    cancelAsked: f.boolean({ label: 'Cancellation asked', description: 'The person asked to cancel this approved absence; Approvals or the manager decides.' }),
    recountedAt: f.datetime({ label: 'Counted again', description: 'When HR Leave last counted its days again because HR Core’s holidays, company days or working time changed.' }),
    cancelApproval: f.string({ maxLength: 300, label: 'Cancellation approval', description: 'The approval@1 ref of the cancellation request in Approvals.' }),
    companyLeave: f.string({ maxLength: 60, label: 'Company leave', description: 'The company leave that took days of this absence: they count once, as company leave, and the absence was shortened, split or ended.' }),
    splitFrom: f.string({ maxLength: 60, label: 'Split from', description: 'The absence this one was part of before company leave split it; it keeps that one’s decision.' }),
    team: f.string({ maxLength: 300, label: 'Team', description: 'The team@1 ref of HR Core the employment belongs to, for the team calendar’s filter; HR Leave keeps it in line with HR Core.' }),
    kept: f.boolean({ label: 'Kept by HR', description: 'HR keeps it past its retention date, e.g. for a dispute.', access: { read: [...HR, 'app'], write: [...HR, 'app'] } }),
  },
  lifecycle: {
    field: 'state',
    initial: 'requested',
    transitions: {
      approve: { from: ['requested'], to: 'approved', label: 'Approve', by: ['manager', ...HR, 'app'], sets: ['decidedBy', 'decidedAt', 'note', 'approval'] },
      reject: { from: ['requested'], to: 'rejected', label: 'Reject', by: ['manager', ...HR, 'app'], sets: ['decidedBy', 'decidedAt', 'note', 'approval'] },
      withdraw: { from: ['requested'], to: 'withdrawn', label: 'Withdraw', by: ['owner', ...HR, 'app'], sets: ['note'] },
      cancel: { from: ['approved'], to: 'cancelled', label: 'Cancel', by: ['manager', ...HR, 'app'], sets: ['decidedBy', 'decidedAt', 'note'] },
    },
    // No state is final: the retention job deletes absences of every state once the law no longer keeps them.
    final: [],
  },
})

/**
 * The leave account (L6): grants and bookings per employment, leave year and part (statutory, contractual,
 * company) in the account's unit. Entries are never edited; a change is a reversal and a new entry. Each grant
 * keeps the pack's rule and the value keys it used, so a past year stays explainable after the law changed.
 * Only the app posts, from the rules and the absences; HR adds adjustments with a reason.
 */
const ledger = defineCollection({
  label: 'Leave account', titles: strings.byLanguage('leaveAccount'),
  kind: 'journal',
  classification: 'personal',
  writes: 'actions',
  access: { owner: 'person', read: [...TEAM], write: [...HR, 'app'] },
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    employment: f.string({ required: true, maxLength: 300, label: 'Employment' }),
    account: f.string({ required: true, maxLength: 60, label: 'Account', description: 'annual for the leave account.' }),
    year: f.number({ required: true, integer: true, min: 2000, max: 2200, label: 'Leave year' }),
    part: f.enum(PARTS, { required: true, label: 'Part' }),
    kind: f.enum(ENTRY_KINDS, { required: true, label: 'Kind' }),
    amount: f.number({ required: true, label: 'Amount', description: 'Positive: granted; negative: taken or expired.' }),
    unit: f.enum(UNITS, { required: true, label: 'Unit' }),
    // Why an entry exists can be health data (the extra leave for a disability, LD20, PL17): managers see the days, not why.
    label: f.string({ maxLength: 60, label: 'What', description: 'annual, supplementary, disability, carry-over …', access: { read: ['owner', ...HR, 'app'] } }),
    rule: f.string({ maxLength: 120, label: 'Rule', description: 'The pack’s rule code, e.g. de.LD2.pro-rata.', access: { read: ['owner', ...HR, 'app'] } }),
    keys: f.json({ label: 'Values used', description: 'The dated value keys the rule read.', access: { read: ['owner', ...HR, 'app'] } }),
    absence: f.string({ maxLength: 60, label: 'Absence', description: 'The absence a booking belongs to.' }),
    on: f.date({ label: 'For day' }),
    note: f.text({ maxLength: 500, label: 'Reason', access: { read: ['owner', ...HR, 'app'] } }),
  },
  amounts: ['amount'],
})

/**
 * One record per employment that every sync of its leave account books through: the entries go with its `book`
 * transition at the version read before the account was. A second sync that read the account at the same
 * moment finds the version moved, reads the account again and books only what is still missing, so the same
 * absence is never booked twice (OPEN-199). Journal entries cannot carry a unique key, and `atomic` takes no
 * journals; a transition takes both.
 */
const accountSyncs = defineCollection({
  label: 'Account syncs', titles: strings.byLanguage('collection_accountSyncs'),
  classification: 'internal',
  writes: 'actions',
  access: { read: [...HR, 'app'], write: ['app'] },
  unique: [['employment']],
  fields: {
    employment: f.string({ required: true, maxLength: 300, label: 'Employment' }),
    employee: f.string({ maxLength: 300, label: 'Person at HR Core', description: 'The employee@1 ref, so Leave finds the account when HR Core erases the person.' }),
    state: f.enum(['open'] as const, { required: true, label: 'State' }),
  },
  lifecycle: {
    field: 'state',
    initial: 'open',
    transitions: { book: { from: ['open'], to: 'open', label: 'Book', by: ['app'] } },
    final: [],
  },
})

/**
 * Every notice Leave sent about leave days (LD6, L5, PQ4) or to HR about a duty (BEM, a deadline), as evidence:
 * who was told, when, what was left per part and until when. Revision-safe, only added.
 */
const notices = defineCollection({
  label: 'Notices', titles: strings.byLanguage('collection_notices'),
  classification: 'personal',
  writes: 'actions',
  access: { owner: 'person', read: ['owner', ...HR, 'app'], write: [...HR, 'app'] },
  fields: {
    person: f.person({ required: true, label: 'About' }),
    employment: f.string({ required: true, maxLength: 300, label: 'Employment' }),
    year: f.number({ required: true, integer: true, min: 2000, max: 2200, label: 'Leave year' }),
    rule: f.string({ required: true, maxLength: 120, label: 'Rule', description: 'The pack’s rule code, e.g. de.LD6.notice.' }),
    to: f.enum(['person', 'hr'] as const, { required: true, label: 'To' }),
    due: f.date({ required: true, label: 'Due' }),
    sentAt: f.datetime({ required: true, label: 'Sent' }),
    recipients: f.people({ label: 'Told' }),
    content: f.json({ label: 'What it said', description: 'The days left per part with their expiry, or the finding, and the language.' }),
    kept: f.boolean({ label: 'Kept by HR', access: { read: [...HR, 'app'], write: [...HR, 'app'] } }),
  },
  guarantees: { revision: true },
})

/**
 * The certificate of a sick period (L9, L10, PQ15): expected from the day the pack says, marked received by HR
 * by hand with the eAU or e-ZLA reference or a file. Health data: the person and HR only.
 */
const certificates = defineCollection({
  label: 'Sick notes', titles: strings.byLanguage('sickNotes'),
  classification: 'sensitive',
  writes: 'actions',
  // The person sends their own sick note (the file, through `sendCertificate`); everything else is HR's (leave, health).
  access: { owner: 'person', read: ['owner', ...HEALTH], write: ['owner', ...HEALTH], sensitive: ['owner', ...HEALTH] },
  guarantees: { reads: 'logged' },
  // Optional unique key rather than `unique: [['absence']]` so live workspaces that already hold duplicates still publish and upgrade; new inserts set it to the absence id.
  unique: [['absenceKey']],
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    employment: f.string({ required: true, maxLength: 300, label: 'Employment', access: { write: [...HEALTH] } }),
    absence: f.string({ required: true, maxLength: 60, label: 'Absence', access: { write: [...HEALTH] } }),
    absenceKey: f.string({ maxLength: 60, label: 'Key', description: 'The absence id, set on new sick notes so two runs never record two for one sickness.' }),
    state: f.enum(['expected', 'received', 'none'] as const, { required: true, label: 'Certificate', access: { write: [...HEALTH] } }),
    dueFrom: f.date({ label: 'Due from', access: { write: [...HEALTH] } }),
    kind: f.string({ maxLength: 20, label: 'Kind', description: 'eau, e-zla or paper, by the country pack.', access: { write: [...HEALTH] } }),
    reference: f.string({ maxLength: 120, label: 'Reference', sensitive: 'health', description: 'The eAU or e-ZLA number HR entered.', access: { write: [...HEALTH] } }),
    file: f.file({ label: 'File', accept: ['application/pdf', 'image/jpeg', 'image/png'], maxSizeMb: 10 }),
    sentOn: f.date({ label: 'Sent', description: 'When the person sent the file.' }),
    receivedOn: f.date({ label: 'Received', access: { write: [...HEALTH] } }),
    remindedOn: f.date({ label: 'Person reminded', description: 'When the person was asked for the sick note.', access: { write: [...HEALTH] } }),
    followsIllness: f.string({ maxLength: 60, label: 'Follows', description: 'The absence of the same illness it follows (LD13); HR links it, no diagnosis is kept.', access: { write: [...HEALTH] } }),
    kept: f.boolean({ label: 'Kept by HR', access: { write: [...HEALTH] } }),
    // PL63: what the e-ZLA import of PUE ZUS wrote. The code letters can be health data (B pregnancy, D tuberculosis).
    codes: f.string({ maxLength: 8, label: 'Code letters', sensitive: 'health', description: 'The e-ZLA’s code letters (A to E), e.g. B; empty when it has none.', access: { write: [...HEALTH] } }),
    issuedOn: f.date({ label: 'Issued', description: 'The day the doctor issued the e-ZLA.', access: { write: [...HEALTH] } }),
    imported: f.enum(['created', 'completed'] as const, { label: 'From the e-ZLA import', description: 'created: the import made the sick period; completed: it filled in one that was there. Empty: entered by hand.', access: { write: [...HEALTH] } }),
    cancelled: f.boolean({ label: 'e-ZLA cancelled', description: 'The doctor cancelled the e-ZLA; PUE ZUS lists it as anulowane.', access: { write: [...HEALTH] } }),
  },
})

/**
 * One e-ZLA import (PL63, P6): the CSV HR exported from PUE ZUS, kept in object storage, and what Leave found in it
 * before anything was written: per row new, completed, cancelled, unchanged or not imported with the reason. Applied
 * row by row; importing the same file again changes nothing. Health data: HR (leave, health) only, every read logged.
 */
const ezlaImports = defineCollection({
  label: 'e-ZLA imports', titles: strings.byLanguage('collection_ezlaImports'),
  classification: 'sensitive',
  writes: 'actions',
  access: { read: [...HEALTH], write: [...HEALTH], sensitive: [...HEALTH] },
  guarantees: { reads: 'logged' },
  trash: { purgeAfterDays: 30 },
  fields: {
    startedBy: f.person({ required: true, label: 'Started by' }),
    source: f.file({ required: true, label: 'File', accept: ['text/csv', 'text/plain', 'application/vnd.ms-excel'], maxSizeMb: 5 }),
    fileName: f.string({ maxLength: 300, label: 'File name' }),
    state: f.enum(['checked', 'applying', 'applied'] as const, { required: true, label: 'State' }),
    rows: f.json({ label: 'Rows', sensitive: 'health', description: 'Per row of the file: its line, the e-ZLA number, period, what the import does and why; never the PESEL or a name.' }),
    counts: f.json({ label: 'Counts' }),
    checkedAt: f.datetime({ label: 'Checked' }),
    appliedAt: f.datetime({ label: 'Applied' }),
  },
})

/**
 * A statutory reduction of a year's leave for a long absence (L17, PQ7): proposed by the pack, declared or
 * dismissed by HR, the date recorded. Only a declared one reduces the account.
 */
const reductions = defineCollection({
  label: 'Reductions', titles: strings.byLanguage('reductions'),
  classification: 'personal',
  writes: 'actions',
  access: { owner: 'person', read: ['owner', ...HR, 'app'], write: [...HR, 'app'] },
  unique: [['employment', 'year', 'rule', 'from']],
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    employment: f.string({ required: true, maxLength: 300, label: 'Employment' }),
    year: f.number({ required: true, integer: true, min: 2000, max: 2200, label: 'Leave year' }),
    amount: f.number({ required: true, label: 'Reduces by' }),
    from: f.date({ required: true, label: 'Absence from' }),
    to: f.date({ required: true, label: 'Absence until' }),
    rule: f.string({ required: true, maxLength: 120, label: 'Rule' }),
    mode: f.enum(['proposed', 'by-law'] as const, { required: true, label: 'Mode' }),
    state: f.enum(['open', 'declared', 'dismissed'] as const, { required: true, label: 'State' }),
    decidedBy: f.person({ label: 'Decided by' }),
    decidedOn: f.date({ label: 'Decided on' }),
  },
  lifecycle: {
    field: 'state',
    initial: 'open',
    transitions: {
      declare: { from: ['open'], to: 'declared', label: 'Declare', by: [...HR, 'app'], sets: ['decidedBy', 'decidedOn'] },
      dismiss: { from: ['open'], to: 'dismissed', label: 'Dismiss', by: [...HR, 'app'], sets: ['decidedBy', 'decidedOn'] },
    },
    final: ['declared', 'dismissed'],
  },
})

/**
 * A birth HR records for maternity protection or leave (L16, LD17, PL23): the expected and actual date and what
 * lengthens the period. Health data: the person and HR only, every read logged. Children's data stays in
 * Payroll data (Q10); Leave keeps only what the period needs.
 */
const births = defineCollection({
  label: 'Births', titles: strings.byLanguage('collection_births'),
  classification: 'sensitive',
  writes: 'actions',
  access: { owner: 'person', read: ['owner', ...HEALTH], write: [...HEALTH], sensitive: ['owner', ...HEALTH] },
  guarantees: { reads: 'logged' },
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    employment: f.string({ required: true, maxLength: 300, label: 'Employment' }),
    expectedBirth: f.date({ required: true, label: 'Expected birth', sensitive: 'health' }),
    actualBirth: f.date({ label: 'Birth', sensitive: 'health' }),
    children: f.number({ integer: true, min: 1, max: 9, label: 'Children at once' }),
    premature: f.boolean({ label: 'Premature' }),
    disabled: f.boolean({ label: 'Child with a disability' }),
    hospitalWeeks: f.number({ integer: true, min: 0, max: 52, label: 'Weeks in hospital' }),
    veryPremature: f.boolean({ label: 'Before week 28 or at most 1000 g' }),
    startOn: f.date({ label: 'Leave starts', description: 'Where the law lets the person start before the birth (PL).' }),
    absence: f.string({ maxLength: 60, label: 'Absence' }),
    periodFrom: f.date({ label: 'Period from' }),
    periodTo: f.date({ label: 'Period until' }),
    protectedUntil: f.date({ label: 'Protected against dismissal until' }),
    notes: f.json({ label: 'Notes', description: 'Rule codes for HR, e.g. the period still counts from the expected date.' }),
    recordedOn: f.date({ label: 'Recorded', description: 'The day HR recorded it, on the workspace’s clock.' }),
  },
})

/**
 * The public holidays and company days of one employment for about a year ahead, as HR Core planned them on
 * `readOn` (OPEN-248). The nightly run keeps it, so `holidays` still answers a request that may only read data (an
 * agent or a key), where asking HR Core is refused. Only the app writes it.
 */
const holidaysAhead = defineCollection({
  label: 'Holidays ahead', titles: strings.byLanguage('collection_holidaysAhead'),
  classification: 'personal',
  writes: 'actions',
  access: { owner: 'person', read: [...TEAM], write: ['app'] },
  unique: [['employment']],
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    employment: f.string({ required: true, maxLength: 300, label: 'Employment' }),
    from: f.date({ required: true, label: 'From' }),
    to: f.date({ required: true, label: 'Until' }),
    days: f.json({ label: 'Days', description: 'Each holiday or company day: date, kind (holiday or company-day), name and whether it is a half day.' }),
    readOn: f.date({ required: true, label: 'Read on', description: 'The day the days were read from HR Core.' }),
  },
})

/**
 * HR for leave per legal entity (OPEN-242, OPEN-258): a holder of HR (leave) or HR (leave, health) HR limited to some
 * legal entities. Leave's notices to HR about a person, and the escalation of their requests in Approvals, reach only
 * HR of that person's legal entity; one nobody is named for falls to the holders named for none, else to every holder.
 */
const hrScopes = defineCollection({
  label: 'HR per legal entity', titles: strings.byLanguage('hrScopes'),
  classification: 'personal',
  writes: 'actions',
  // Who is HR for which legal entity is no secret, and a person's own request (a cancellation) reads it to escalate to their HR.
  access: { read: ['members', 'app'], write: [...HR, 'app'] },
  unique: [['person']],
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    legalEntities: f.json({ required: true, label: 'Legal entities', description: 'The legal-entity@1 refs they are HR for leave for; empty: every legal entity.' }),
  },
})

/** The apps admins allowed to call absence@1 as themselves (`absentOn`, `days`): Time, Approvals, shift planning. */
const connections = defineCollection({
  label: 'Connected apps', titles: strings.byLanguage('collection_connections'),
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: [...HR, 'app'] },
  fields: { apps: f.apps({ label: 'Apps', description: 'Apps that may ask who is absent.' }) },
})

/**
 * The apps HR named to read the absences for payroll (`absence-payroll@1`, L19): one record per app and legal
 * entity (empty: every legal entity). Never by default. Only HR (leave, health) lets the sick details go with
 * them, as health data stays with that role (Till, 2026-12-03). A named app reads its own records as itself.
 */
const payrollReaders = defineCollection({
  label: 'Payroll apps', titles: strings.byLanguage('payrollApps'),
  classification: 'internal',
  writes: 'actions',
  access: { read: [...HR, 'field:apps', 'app'], write: [...HR, 'app'] },
  fields: {
    apps: f.apps({ required: true, label: 'App', description: 'The app that reads, one per record.' }),
    legalEntity: f.string({ maxLength: 300, label: 'Legal entity', description: 'The legal-entity@1 ref of HR Core; empty: every legal entity.' }),
    sickDetails: f.enum(SICK_DETAILS, { required: true, label: 'Sick details', description: 'yes: the sick details go with the absences (certificate, follow-up illness, counters); only HR (leave, health) sets it.' }),
  },
})

/**
 * The days people came back from maternity, paternity, parental or carers' leave (leave-return@1, CE27): only the
 * day, never which leave; kept by Leave from the approved absences every night. For the share of women and men with
 * a pay rise after such a return (Art. 10(2)(e) Directive 2023/970), so HR for leave reads it, and another app only
 * in an action such a person runs. Leave itself reads it to keep it (OPEN-305): `'app'` is Leave alone, as
 * `leave-return@1` names no callers.
 */
const leaveReturns = defineCollection({
  label: 'Returns from leave', titles: strings.byLanguage('collection_leaveReturns'),
  classification: 'personal',
  writes: 'actions',
  access: { read: [...HR, 'app'], write: ['app'] },
  unique: [['employment', 'returnedOn']],
  fields: {
    employment: f.string({ required: true, maxLength: 300, label: 'Employment', description: 'The employment@1 ref of HR Core.' }),
    legalEntity: f.string({ required: true, maxLength: 300, label: 'Legal entity', description: 'The legal-entity@1 ref of HR Core.' }),
    returnedOn: f.date({ required: true, label: 'Back on', description: 'The first day after an unbroken stretch of maternity, paternity, parental or carers’ leave.' }),
  },
})

/**
 * Whether HR finished setting the app up: while `doneAt` is empty, Settings shows HR the setup checklist (Till,
 * 2026-12-09). One row for the workspace, so the checklist is gone for every HR person once one marks it done.
 */
const setup = defineCollection({
  label: 'Setup', titles: strings.byLanguage('setup'),
  classification: 'internal',
  writes: 'actions',
  access: { read: [...HR], write: [...HR] },
  fields: {
    doneAt: f.datetime({ label: 'Done at', description: 'When HR marked the setup done; empty while Settings shows the setup checklist.' }),
  },
})

/**
 * Rows of an import that wait for the person's Openbase account (personio-migration.md, F3): HR imported absences or
 * balances of someone HR Core knows who has not signed in yet. A row keeps only the values the import needs to book it
 * and the file's own name for the person; the app books it with the import's rules once HR Core links the account.
 * The run's undo removes it, and so does HR Core's erasure of the person. Only the person who imported reads it.
 */
const importWaits = defineCollection({
  label: 'Waiting import rows', titles: strings.byLanguage('collection_importWaits'),
  classification: 'personal',
  writes: 'actions',
  access: { read: ['field:startedBy', 'app'], write: ['field:startedBy', 'app'] },
  unique: [['run', 'line']],
  fields: {
    run: f.string({ required: true, maxLength: 60, label: 'Import' }),
    startedBy: f.person({ required: true, label: 'Started by' }),
    target: f.enum(['absences', 'balances'] as const, { required: true, label: 'Kind' }),
    line: f.number({ required: true, integer: true, min: 2, label: 'Row' }),
    employee: f.string({ required: true, maxLength: 300, label: 'Person at HR Core' }),
    employment: f.string({ required: true, maxLength: 300, label: 'Employment' }),
    named: f.string({ maxLength: 320, label: 'Person in the file', description: 'What the file named the person by: a work email or a personnel number.' }),
    values: f.json<Record<string, unknown>>({ label: 'Values', description: 'The row’s values the import books, nothing else of the file.' }),
    language: f.string({ maxLength: 20, label: 'Language' }),
    state: f.enum(WAIT_STATES, { required: true, label: 'State' }),
    reason: f.text({ maxLength: 2000, label: 'Reason' }),
  },
})

/**
 * What the app booked for a waiting row once the account came (F3), one record each: an absence or a balance's
 * entries, at the version it wrote them, so the run's undo reverses them. Goes with its waiting row.
 */
const importBooked = defineCollection({
  label: 'Records booked for waiting import rows', titles: strings.byLanguage('collection_importBooked'),
  classification: 'personal',
  writes: 'actions',
  access: { read: ['field:startedBy', 'app'], write: ['field:startedBy', 'app'] },
  unique: [['wait', 'record']],
  fields: {
    wait: f.ref('importWaits', { required: true, label: 'Waiting import row' }),
    startedBy: f.person({ required: true, label: 'Started by' }),
    collection: f.string({ required: true, maxLength: 60, label: 'Collection' }),
    record: f.string({ required: true, maxLength: 60, label: 'Record' }),
    recordVersion: f.number({ required: true, integer: true, min: 1, label: 'Record version', description: 'The version the app wrote; a later change by someone else keeps the record at the undo.' }),
  },
})

export default defineApp({
  name: 'HR Leave',
  description:
    'Leave, sickness and other absences of a company’s people, with the law of each legal entity’s country: leave accounts in days or hours, requests through Approvals, the team calendar, notices before days expire and exports for payroll. Germany and Poland first; other countries get the company’s own rules.',
  subtitle: 'Leave and absences with the law of each country',
  icon: 'calendar',
  color: 'green',
  category: 'hr',
  roles: {
    leaveAdmin: { label: 'HR (leave)', titles: strings.byLanguage('role_leaveAdmin'), description: 'Keeps the company settings, types and policies, books absences for others and sees every absence; sickness only as sick, never sick notes or the kind of sickness.', descriptions: strings.byLanguage('role_leaveAdmin_description'), default: 'admin' },
    leaveHealth: { label: 'HR (leave, health)', titles: strings.byLanguage('role_leaveHealth'), description: 'Sees and marks sick notes, the kind of sickness and births, and hears of the duties around sickness (BEM). HR (leave) does not include it; workspace admins assign it to the people who may see health data.', descriptions: strings.byLanguage('role_leaveHealth_description') },
  },
  collections: withFieldTitles({ settings, types, policies, facts, absences, ledger, accountSyncs, notices, certificates, reductions, births, ezlaImports, holidaysAhead, hrScopes, connections, payrollReaders, leaveReturns, setup, importWaits, importBooked, ...importCollections() }, strings),
  // Each HR person's own "checklist hidden"; HR now marks the setup done for everyone (`setup`).
  removedCollections: ['prefs'],
  contracts: {
    defines: CONTRACTS,
    asks: [...READS],
    callsAsApp: ['employment@1', 'working-time@1', 'approval@1', 'overtime-account@1', 'payroll-facts@1'],
    holds: {
      'absence@1': {
        collection: 'absences',
        fields: { person: 'person', employment: 'employment', startDate: 'startDate', endDate: 'endDate', half: 'half', away: 'away' },
        actions: { absentOn: 'absentOn', days: 'absentDays' },
        states: { requested: ['requested'], approved: ['approved'], cancelled: ['rejected', 'withdrawn', 'cancelled'] },
        callers: 'connections.apps',
      },
      'absence-payroll@1': {
        collection: 'payrollReaders',
        fields: { legalEntity: 'legalEntity', sickDetails: 'sickDetails' },
        actions: { month: 'payrollMonth', exit: 'payrollExit', balance: 'payrollBalance', previousEmployer: 'savePreviousEmployer', protection: 'payrollProtection' },
        callers: 'payrollReaders.apps',
      },
      'leave-return@1': { collection: 'leaveReturns', fields: { employment: 'employment', legalEntity: 'legalEntity', returnedOn: 'returnedOn' }, actions: {} },
    },
  },
  // HR Core shows Leave as a section of its own navigation (ADR 0040).
  surfaces: { 'nav:employee@1': { title: 'Leave', titles: strings.byLanguage('surfaceTitle') } },
})
