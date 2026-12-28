import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { importCollections } from '@openbase/app-sdk/import'
import { ASKED_CONTRACTS } from './shared/hr'
import { LIMITS } from './shared/settings'
import { SETTING_BASES } from './rules/core'
import { ACCOUNT_KINDS, ENTRY_SOURCES, ENTRY_STATES, WEEK_STATES } from './shared/states'
import { CONTRACTS, MONTH_FIGURES } from './contract'
import { MAX_BREAK_MINUTES } from './shared/time'
import { strings } from './shared/strings'
import { withFieldTitles } from './shared/field-titles'

/** HR runs Time: settings per legal entity, flags, corrections in closed months, the exports. */
const HR = ['role:timeAdmin', 'app'] as const
/** HR for some legal entities only: the people a scope names, stamped on each record of those legal entities (§17). */
const SCOPED = 'field:hrTeam' as const
const SETUP = ['role:timeAdmin', 'role:timeSetup', 'app'] as const
const PAYROLL = ['role:timeAdmin', 'role:timePayroll', 'app'] as const
const hrTeam = () => f.people({ label: 'HR for this legal entity', description: 'People HR named as HR for the record’s legal entity only; HR Time keeps it (§17).' })

/**
 * What a legal entity decided for Time, from `validFrom` until the next
 * record of the same legal entity. Only plain company choices live here; a
 * value the law sets comes from the country pack and is never stored.
 */
const settings = defineCollection({
  label: 'Settings', titles: strings.byLanguage('settings'),
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: [...SETUP] },
  unique: [['legalEntity', 'validFrom']],
  fields: {
    legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity', description: 'The legal-entity@1 ref as HR Core gave it.' }),
    name: f.string({ maxLength: 200, search: true, label: 'Name', description: 'The legal entity’s name when the setting was saved.' }),
    validFrom: f.date({ required: true, label: 'Valid from' }),
    closeDay: f.number({ min: LIMITS.closeDay.min, max: LIMITS.closeDay.max, integer: true, label: 'Month closes on day', description: 'The day of the next month on which a month closes by itself (T3, default 10).' }),
    editDays: f.number({ min: LIMITS.editDays.min, max: LIMITS.editDays.max, integer: true, label: 'Days people change their entries', description: 'How many days back people add and change their own entries without approval (T3, default 14).' }),
    splitHours: f.number({ min: LIMITS.splitHours.min, max: LIMITS.splitHours.max, integer: true, label: 'Break that starts a new workday', description: 'Hours without work after which the next entry starts a new workday (T4, default 4).' }),
    livePresence: f.boolean({ label: 'Managers see who is clocked in', description: 'Only when a works agreement allows it (T18); off by default.' }),
    liveAnnouncedOn: f.date({ label: 'Live presence announced on', description: 'The day people were told about it; where the law asks for notice ahead (Poland: two weeks, PL40), live presence starts no earlier.' }),
    weekly: f.boolean({ label: 'Count overtime per week', description: 'The difference to the target per week instead of per day (T11), for a running account.' }),
    approvalExpiryDays: f.number({ min: 0, max: 365, integer: true, label: 'Approvals expire after days', description: 'A week asked about and not decided within this many days expires: its late changes count for nothing. 0: never. Default 30.' }),
    countDeficits: f.boolean({ label: 'Count hours below target', description: 'Off: only hours above target go to the account (T11). On by default.' }),
    coveredHours: f.number({ min: 0, max: 100, label: 'Hours a month covered by the salary', description: 'Overtime up to this many hours a month is not credited (T11).' }),
    lowerCap: f.number({ min: -500, max: 0, label: 'Lowest balance', description: 'How far below zero the account may go; time off is refused below it (T11, T13). Default 0.' }),
    upperCap: f.number({ min: 0, max: 2000, label: 'Highest balance', description: 'Above it HR and the manager are warned (T11).' }),
    timeOffFactor: f.number({ min: 0.5, max: 3, label: 'Hours off per overtime hour', description: 'Where the law sets no ratio (Germany): the contractual factor for time off in lieu (T13). Default 1.' }),
    values: f.json({ label: 'Values within the law', description: 'Company values the country pack lets a legal entity set, by key, e.g. { "pl.time.periodMonths": 3, "pl.time.nightWindow": { "from": "22:00", "to": "06:00" } }; each is checked against the pack’s room.' }),
    basis: f.enum(SETTING_BASES, { label: 'Basis', description: 'company, or the agreement a value beyond the company’s room rests on (CP2).' }),
    reference: f.string({ maxLength: 300, label: 'Agreement', description: 'Name and date of the collective agreement, works agreement or work regulations.' }),
    note: f.text({ maxLength: 1000, label: 'Note', description: 'Why it changed, or the agreement it follows.' }),
  },
})

/**
 * One period of work with start and end (T2), recorded by the clock or on
 * the timesheet. It counts for the workday it starts on, or for the one
 * before when it follows within the workday split (T4). An entry is never
 * deleted while it must be kept (two years at least, T17): a mistaken one
 * is withdrawn, and history keeps every old and new value (T3).
 */
const entries = defineCollection({
  label: 'Time entries', titles: strings.byLanguage('collection_entries'),
  classification: 'personal',
  writes: 'actions',
  access: {
    owner: 'person',
    // The manager is the workspace's: they read their reports' days, totals and warnings (T18).
    read: ['owner', 'manager', SCOPED, ...HR],
    // Managers correct their reports' time where the policy lets them; the actions check it and ask for a reason.
    write: ['owner', 'manager', SCOPED, ...HR],
  },
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    employment: f.string({ maxLength: 200, label: 'Employment', description: 'The employment@1 ref the time counts for; empty while HR Core has none for the person.' }),
    legalEntity: f.string({ maxLength: 200, label: 'Legal entity', description: 'The legal-entity@1 ref of the employment.' }),
    start: f.datetime({ required: true, label: 'Start' }),
    end: f.datetime({ required: true, label: 'End' }),
    breakMinutes: f.number({ min: 0, max: MAX_BREAK_MINUTES, integer: true, label: 'Break (minutes)', description: 'Break taken inside the entry.' }),
    workday: f.date({ required: true, label: 'Workday', description: 'The day the entry counts for (T4).' }),
    timeZone: f.string({ maxLength: 60, label: 'Time zone', description: 'The time zone the workday was counted in: the location’s, else the legal entity’s, else the company’s; the device’s only where HR Core names none.' }),
    source: f.enum(ENTRY_SOURCES, { required: true, label: 'Recorded by' }),
    state: f.enum(ENTRY_STATES, { required: true, label: 'State', description: 'confirmed counts; pending waits for an approval; rejected and withdrawn do not count.' }),
    note: f.text({ maxLength: 500, label: 'Note' }),
    reason: f.text({ maxLength: 500, label: 'Reason for the change', description: 'Asked when an entry is changed after the edit window or by HR.' }),
    changedBy: f.person({ label: 'Last changed by', description: 'Set when someone other than the person changed the entry.' }),
    hrTeam: hrTeam(),
  },
  guarantees: { revision: true, retention: { years: 2 } },
})

/**
 * The clock running for a person: one at most. It becomes an entry when the
 * person clocks out. The person, HR and the app read it; a manager reads it
 * only when the legal entity allows live presence (T18), through `visibleTo`.
 */
const clocks = defineCollection({
  label: 'Running clocks', titles: strings.byLanguage('collection_clocks'),
  classification: 'personal',
  writes: 'actions',
  access: { owner: 'person', read: ['owner', 'field:visibleTo', ...HR], write: ['owner', ...HR] },
  unique: [['person']],
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    employment: f.string({ maxLength: 200, label: 'Employment' }),
    legalEntity: f.string({ maxLength: 200, label: 'Legal entity' }),
    start: f.datetime({ required: true, label: 'Clocked in at' }),
    timeZone: f.string({ maxLength: 60, label: 'Time zone' }),
    note: f.text({ maxLength: 500, label: 'Note' }),
    visibleTo: f.people({ label: 'Managers who see it', description: 'Filled only while the legal entity allows live presence.' }),
    remindedAt: f.datetime({ label: 'Reminded at', description: 'When the person was reminded of a clock running over 12 hours (T5).' }),
  },
})

/**
 * A dated fact about a person the country pack reads (T7): under 18, under
 * maternity protection, exempt from hour records and the like. Never the
 * reason: no birth date, no pregnancy, no diagnosis. HR sets it; the person
 * and HR read it, a manager never does.
 */
const flags = defineCollection({
  label: 'Flags', titles: strings.byLanguage('flags'),
  classification: 'personal',
  writes: 'actions',
  access: { owner: 'person', read: ['owner', ...HR], write: [...HR] },
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    employment: f.string({ maxLength: 200, label: 'Employment', description: 'The employment@1 ref it applies to; every employment of the person when empty.' }),
    kind: f.string({ required: true, maxLength: 60, label: 'Kind', description: 'A flag the country pack declares, e.g. under-18 or exempt-from-hour-records.' }),
    from: f.date({ required: true, label: 'From' }),
    to: f.date({ label: 'Until' }),
  },
  guarantees: { revision: true },
})

/**
 * One workday as Time computed it with the country pack (T8, T9, T16):
 * worked and break minutes, a break the system deducted, the warnings and
 * the hours per premium window. Written only by Time; the person, their
 * manager and HR read it. Warnings that follow from a flag are in
 * `hrFindings`, which the manager never reads.
 */
const days = defineCollection({
  label: 'Workdays', titles: strings.byLanguage('collection_days'),
  classification: 'personal',
  writes: 'actions',
  access: { owner: 'person', read: ['owner', 'manager', SCOPED, ...HR], write: ['app'] },
  unique: [['key']],
  fields: {
    hrTeam: hrTeam(),
    key: f.string({ required: true, maxLength: 300, label: 'Key', description: 'Person, employment and day.' }),
    person: f.person({ required: true, label: 'Person' }),
    employment: f.string({ maxLength: 200, label: 'Employment' }),
    legalEntity: f.string({ maxLength: 200, label: 'Legal entity' }),
    date: f.date({ required: true, label: 'Day' }),
    workedMinutes: f.number({ min: 0, integer: true, label: 'Worked (minutes)', description: 'After any break the system deducted.' }),
    breakMinutes: f.number({ min: 0, integer: true, label: 'Breaks (minutes)', description: 'Recorded breaks and pauses between entries.' }),
    deductedMinutes: f.number({ min: 0, integer: true, label: 'Deducted break (minutes)', description: 'Added by the system where the legal entity turned it on (T8).' }),
    plannedHours: f.number({ min: 0, max: 24, label: 'Target hours', description: 'From HR Core; empty when HR Core gave none.' }),
    missing: f.boolean({ label: 'Nothing recorded', description: 'A planned workday without time and without an absence, found the next morning (T5).' }),
    warnings: f.number({ min: 0, integer: true, label: 'Warnings', description: 'How many warnings the day has, for the manager’s lists.' }),
    findings: f.json({ label: 'Warnings', description: 'What the country rules found: [{ rule, severity, data }]; never blocks.' }),
    hrFindings: f.json({ label: 'Protected warnings', description: 'Warnings that follow from a flag, for the person and HR only.', access: { read: ['owner', SCOPED, ...HR], write: ['app'] } }),
    windows: f.json({ label: 'Premium windows', description: 'Hours per window kind, e.g. { "night": 2.5, "sunday": 8 } (T16).' }),
    owed: f.json({ label: 'Days off owed', description: 'What the law owes for work on this day, with its span and whether it was given: [{ kind, rule, from, to, state, givenOn }] (G5, PL38).' }),
    owedOpen: f.number({ min: 0, integer: true, label: 'Days off still owed', description: 'How many of them are open or overdue.' }),
  },
})

/**
 * The exceptions of one person's week that need an approval (T10): changes
 * after the edit window, rule breaks, work on a day off, a holiday or an
 * absence day. Time asks Approvals once per person and week; without
 * Approvals the manager or HR decides here. Trust-based time is never asked
 * about (T6). Written only by Time.
 */
const weeks = defineCollection({
  label: 'Weeks to approve', titles: strings.byLanguage('collection_weeks'),
  classification: 'personal',
  writes: 'actions',
  access: { owner: 'person', read: ['owner', 'manager', SCOPED, ...HR], write: ['app'] },
  unique: [['key']],
  fields: {
    hrTeam: hrTeam(),
    key: f.string({ required: true, maxLength: 300, label: 'Key', description: 'Person, employment and week.' }),
    person: f.person({ required: true, label: 'Person' }),
    employment: f.string({ maxLength: 200, label: 'Employment' }),
    legalEntity: f.string({ maxLength: 200, label: 'Legal entity' }),
    week: f.date({ required: true, label: 'Week of', description: 'Its Monday.' }),
    reasons: f.json({ label: 'Exceptions', description: '[{ kind, date }]: late-change, rule, free-day, absence-day.' }),
    state: f.enum(WEEK_STATES, { required: true, label: 'State' }),
    approval: f.string({ maxLength: 300, label: 'Approval', description: 'The approval@1 ref while Approvals decides; empty while HR Time decides itself.' }),
    askedAt: f.datetime({ label: 'Asked at' }),
    decidedBy: f.person({ label: 'Decided by' }),
    decidedAt: f.datetime({ label: 'Decided at' }),
    note: f.text({ maxLength: 1000, label: 'Note' }),
  },
  lifecycle: {
    field: 'state',
    initial: 'open',
    transitions: {
      ask: { from: ['open'], to: 'asked', label: 'Ask', by: ['app'], sets: ['approval', 'askedAt', 'reasons'] },
      // The person's manager or HR decide while no Approvals app does; the person never approves their own week.
      approve: { from: ['asked'], to: 'approved', label: 'Approve', by: ['manager', 'role:timeAdmin', 'app'], sets: ['decidedBy', 'decidedAt', 'note'] },
      reject: { from: ['asked'], to: 'rejected', label: 'Reject', by: ['manager', 'role:timeAdmin', 'app'], sets: ['decidedBy', 'decidedAt', 'note'] },
      withdraw: { from: ['asked'], to: 'withdrawn', label: 'Withdrawn in Approvals', by: ['app'], sets: ['decidedAt', 'note'] },
      expire: { from: ['asked'], to: 'expired', label: 'Expired', by: ['app'], sets: ['decidedAt', 'note'] },
      reopen: { from: ['approved', 'rejected', 'withdrawn', 'expired', 'none'], to: 'open', label: 'Reopen', by: ['app'], sets: ['reasons'] },
      clear: { from: ['open'], to: 'none', label: 'Nothing to approve', by: ['app'], sets: ['reasons'] },
    },
  },
})

/**
 * The overtime account of each employment (T11, T13): one booking per
 * closed period, opening balance, correction, payout or time off in lieu.
 * Bookings are never changed; a wrong one is reversed. The open period's
 * overtime is computed live from the workdays, so the balance always
 * follows the last change (T14). Holds `overtime-account@1` for Leave.
 */
const account = defineCollection({
  label: 'Overtime account', titles: strings.byLanguage('account'),
  kind: 'journal',
  classification: 'personal',
  writes: 'actions',
  access: { owner: 'person', read: ['owner', 'manager', SCOPED, ...PAYROLL, 'field:callerApp'], write: [...PAYROLL] },
  amounts: ['hours'],
  fields: {
    hrTeam: hrTeam(),
    person: f.person({ required: true, label: 'Person' }),
    employment: f.string({ required: true, maxLength: 200, label: 'Employment', description: 'The employment@1 ref.' }),
    hours: f.number({ required: true, label: 'Hours', description: 'Plus adds to the account, minus takes from it.' }),
    kind: f.enum(ACCOUNT_KINDS, { required: true, label: 'Kind' }),
    date: f.date({ required: true, label: 'Day' }),
    until: f.date({ label: 'Period until', description: 'For a period booking: its last day.' }),
    factor: f.number({ min: 0, max: 10, label: 'Factor', description: 'For a payout: the supplement factor payroll pays the hours with (T13).' }),
    source: f.string({ maxLength: 300, label: 'Source', description: 'For time off: the absence of the app that drew it.' }),
    callerApp: f.apps({ label: 'Drawn by', description: 'The app that drew time off; it reads its bookings.' }),
    note: f.text({ maxLength: 1000, label: 'Note' }),
  },
  guarantees: { revision: true, retention: { years: 2 } },
})

/** The apps HR connects: those drawing time off in lieu from the account (`callers` of overtime-account@1), those reading the months for payroll (time-month@1) and those asking the working-time values (time-settings@1). */
const connections = defineCollection({
  label: 'Connected apps', titles: strings.byLanguage('collection_connections'),
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: [...HR] },
  fields: {
    apps: f.apps({ label: 'Apps', description: 'Apps that may draw time off in lieu.' }),
    monthReaders: f.apps({ label: 'Apps reading months', description: 'Apps that read the months for payroll as themselves (time-month@1), e.g. HR Payroll data; none by default (T15).' }),
    settingsReaders: f.apps({ label: 'Apps reading settings', description: 'Apps that ask a legal entity’s working-time values as themselves (time-settings@1), e.g. HR Core for the statement of terms; none by default.' }),
  },
})

/**
 * Whether HR finished setting HR Time up: while `doneAt` is empty, Settings shows HR the setup checklist (Till,
 * 2026-12-09). One record for the workspace.
 */
const setup = defineCollection({
  label: 'Setup', titles: strings.byLanguage('collection_setup'),
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: [...HR] },
  fields: {
    doneAt: f.datetime({ label: 'Done at', description: 'When HR marked the setup done; empty while the checklist shows.' }),
  },
})

/**
 * One person's month for payroll (T3, T15): open while people still change
 * it, closed on the legal entity's close day, then fixed (T14). The totals
 * are the snapshot at closing; only HR reopens it, with a reason.
 */
const months = defineCollection({
  label: 'Months', titles: strings.byLanguage('months'),
  classification: 'personal',
  writes: 'actions',
  access: { owner: 'person', read: ['owner', 'manager', SCOPED, ...PAYROLL], write: ['app'] },
  unique: [['key']],
  fields: {
    hrTeam: hrTeam(),
    key: f.string({ required: true, maxLength: 300, label: 'Key', description: 'Person, employment and month.' }),
    person: f.person({ required: true, label: 'Person' }),
    employment: f.string({ maxLength: 200, label: 'Employment' }),
    legalEntity: f.string({ maxLength: 200, label: 'Legal entity' }),
    month: f.string({ required: true, maxLength: 7, label: 'Month', description: 'YYYY-MM.' }),
    state: f.enum(['open', 'closed'] as const, { required: true, label: 'State' }),
    totals: f.json({ label: 'Totals', description: 'Target, worked, overtime change, balance, paid out, hours per premium window, warnings: the snapshot at closing.' }),
    closedAt: f.datetime({ label: 'Closed at' }),
    closedBy: f.person({ label: 'Closed by', description: 'Empty when the month closed by itself.' }),
    reason: f.text({ maxLength: 1000, label: 'Reason', description: 'Why HR reopened or closed it by hand.' }),
    drift: f.json({ label: 'Would change', description: 'For a closed month: what a change since its close would alter (target, worked, overtime: { closed, now }), so HR decides whether to reopen it (T14). Empty when nothing would.' }),
  },
  lifecycle: {
    field: 'state',
    initial: 'open',
    transitions: {
      close: { from: ['open'], to: 'closed', label: 'Close', by: [...PAYROLL], sets: ['totals', 'closedAt', 'closedBy', 'reason'] },
      reopen: { from: ['closed'], to: 'open', label: 'Reopen', by: [...PAYROLL], sets: ['reason', 'drift'] },
    },
  },
})

/**
 * One employment's month for payroll, held as `time-month@1` (T15, P3): Time
 * keeps it in step with `months` and fills the hours when the month closes.
 * HR-only, unlike `months`, which the person and their manager read: Time
 * admins, Time payroll, HR for the legal entity, and the apps HR names
 * (`connections.monthReaders`, stamped as `readers`). Written only by Time:
 * the hours first, then the transition, so a reader hearing `closed` finds them.
 */
const payrollMonths = defineCollection({
  label: 'Months for payroll', titles: strings.byLanguage('collection_payrollMonths'),
  classification: 'personal',
  writes: 'actions',
  access: { read: [SCOPED, ...PAYROLL, 'field:readers'], write: ['app'] },
  unique: [['key']],
  fields: {
    hrTeam: hrTeam(),
    readers: f.apps({ label: 'Apps reading it', description: 'The apps HR lets read months for payroll; kept by HR Time.' }),
    key: f.string({ required: true, maxLength: 300, label: 'Key', description: 'Person, employment and month, as on the month.' }),
    person: f.person({ required: true, label: 'Person' }),
    employment: f.string({ required: true, maxLength: 200, label: 'Employment', description: 'The employment@1 ref.' }),
    legalEntity: f.string({ maxLength: 200, label: 'Legal entity', description: 'The legal-entity@1 ref.' }),
    month: f.string({ required: true, maxLength: 7, label: 'Month', description: 'YYYY-MM.' }),
    state: f.enum(['open', 'closed'] as const, { required: true, label: 'State' }),
    closedAt: f.datetime({ label: 'Closed at' }),
    targetHours: f.number({ label: 'Target hours' }),
    workedHours: f.number({ label: 'Worked hours' }),
    absentHours: f.number({ label: 'Absent hours' }),
    overtimeHours: f.number({ label: 'Overtime change' }),
    balanceHours: f.number({ label: 'Balance' }),
    paidOutHours: f.number({ label: 'Paid out hours' }),
    payoutFactor: f.number({ label: 'Payout factor' }),
    timeOffHours: f.number({ label: 'Time off in lieu' }),
    overtime50Hours: f.number({ label: 'Overtime at 50 %' }),
    overtime100Hours: f.number({ label: 'Overtime at 100 %' }),
    nightHours: f.number({ label: 'Night hours' }),
    nightHighHours: f.number({ label: 'Night hours 0–4' }),
    sundayHours: f.number({ label: 'Sunday hours' }),
    holidayHours: f.number({ label: 'Holiday hours' }),
    holidayHighHours: f.number({ label: 'Holiday hours, high rate' }),
    noDayOffHours: f.number({ label: 'Sunday and holiday hours without a day off' }),
    normHours: f.number({ label: 'Norm of the month' }),
    periodNormHours: f.number({ label: 'Norm of the settlement period' }),
    periodWorkedHours: f.number({ label: 'Worked in the settlement period' }),
    periodFrom: f.date({ label: 'Settlement period from' }),
    periodTo: f.date({ label: 'Settlement period until' }),
    warnings: f.number({ min: 0, integer: true, label: 'Warnings' }),
  },
  lifecycle: {
    field: 'state',
    initial: 'open',
    transitions: {
      close: { from: ['open'], to: 'closed', label: 'Close', by: ['app'], sets: ['closedAt'] },
      reopen: { from: ['closed'], to: 'open', label: 'Reopen', by: ['app'], sets: ['closedAt'] },
    },
  },
})

/**
 * An export as a CSV file: a legal entity's month for payroll (T15), kept for
 * HR, or one person's timesheet over a span for an inspection or at their
 * request (G9, PL31), which the person reads too.
 */
const exports = defineCollection({
  label: 'Exports', titles: strings.byLanguage('exports'),
  classification: 'personal',
  writes: 'actions',
  access: { read: [...PAYROLL, 'field:person'], write: [...PAYROLL, 'field:person'] },
  fields: {
    kind: f.enum(['month', 'timesheet'] as const, { label: 'Kind' }),
    person: f.person({ label: 'Person', description: 'Whose timesheet; empty for a month export.' }),
    from: f.date({ label: 'From' }),
    to: f.date({ label: 'Until' }),
    legalEntity: f.string({ maxLength: 200, label: 'Legal entity' }),
    name: f.string({ maxLength: 200, search: true, label: 'Name' }),
    month: f.string({ maxLength: 7, label: 'Month' }),
    people: f.number({ min: 0, integer: true, label: 'People' }),
    open: f.number({ min: 0, integer: true, label: 'Months still open' }),
    file: f.file({ accept: ['text/csv'], label: 'File' }),
    pdf: f.file({ accept: ['application/pdf'], label: 'PDF', description: 'The timesheet as PDF, once drawn (§15).' }),
    pdfJob: f.string({ maxLength: 100, label: 'PDF being drawn', description: 'The job drawing the PDF; empty once it is collected.' }),
  },
  guarantees: { retention: { years: 2 } },
})

/** A hold HR puts on a person's records (a dispute): nothing of theirs is deleted while it lasts (T17). */
const holds = defineCollection({
  label: 'Retention holds', titles: strings.byLanguage('collection_holds'),
  classification: 'personal',
  writes: 'actions',
  access: { read: [...HR], write: [...HR] },
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    note: f.text({ required: true, maxLength: 1000, label: 'Why' }),
    until: f.date({ label: 'Until', description: 'Empty while the dispute lasts.' }),
  },
})

/**
 * A policy for a group of people inside their legal entity (§1, §3, §11):
 * what they record with, whether they have an overtime account (not for the
 * hourly paid), whether managers correct their time, and the company values
 * that differ for them. Empty fields keep the legal entity's settings; a
 * value the law sets stays the country pack's.
 */
const policies = defineCollection({
  label: 'Policies', titles: strings.byLanguage('policies'),
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: [...SETUP] },
  unique: [['name']],
  fields: {
    name: f.string({ required: true, maxLength: 120, search: true, label: 'Name' }),
    note: f.text({ maxLength: 1000, label: 'Note', description: 'Who it is for and why.' }),
    clock: f.boolean({ label: 'Clock in and out', description: 'Off: these people do not use the clock.' }),
    timesheet: f.boolean({ label: 'Own timesheet', description: 'Off: these people read their timesheet but only their manager or HR changes it.' }),
    account: f.boolean({ label: 'Overtime account', description: 'Off: no account, e.g. for the hourly paid.' }),
    managersCorrect: f.boolean({ label: 'Managers correct time', description: 'Their managers add and change their time, with a reason.' }),
    editDays: f.number({ min: LIMITS.editDays.min, max: LIMITS.editDays.max, integer: true, label: 'Days people change their entries' }),
    splitHours: f.number({ min: LIMITS.splitHours.min, max: LIMITS.splitHours.max, integer: true, label: 'Break that starts a new workday' }),
    countDeficits: f.boolean({ label: 'Count hours below target' }),
    weekly: f.boolean({ label: 'Count overtime per week' }),
    coveredHours: f.number({ min: 0, max: 100, label: 'Hours a month covered by the salary' }),
    lowerCap: f.number({ min: -500, max: 0, label: 'Lowest balance' }),
    upperCap: f.number({ min: 0, max: 2000, label: 'Highest balance' }),
    timeOffFactor: f.number({ min: 0.5, max: 3, label: 'Hours off per overtime hour' }),
  },
  guarantees: { revision: true },
})

/** Which policy applies to a person from a day, until a day or for good; without one, the legal entity's settings. */
const assignments = defineCollection({
  label: 'Policy assignments', titles: strings.byLanguage('collection_assignments'),
  classification: 'personal',
  writes: 'actions',
  access: { owner: 'person', read: ['owner', 'manager', ...SETUP], write: [...SETUP] },
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    policy: f.ref('policies', { required: true, onDelete: 'restrict', label: 'Policy' }),
    from: f.date({ required: true, label: 'From' }),
    to: f.date({ label: 'Until', description: 'Empty: until another assignment starts.' }),
  },
  guarantees: { revision: true },
})

/**
 * Someone who is HR for some legal entities only (§17): they read and
 * correct the time of the people of those legal entities, as Time admins do
 * for everyone. Kept by Time admins; Time stamps the people on each record.
 */
const hrScopes = defineCollection({
  label: 'HR scopes', titles: strings.byLanguage('collection_hrScopes'),
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: [...HR] },
  unique: [['person']],
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    legalEntities: f.json({ required: true, label: 'Legal entities', description: 'The legal-entity@1 refs they are HR for.' }),
  },
})

/**
 * What Time keeps of an employment that ended, so its own retention still
 * applies after HR Core deleted the employment and erased the person
 * (OPEN-263): whose it was, its legal entity and dates, and HR Core's answer
 * on Polish retention. Written by Time's nightly run for every employment
 * with an exit. Once HR Core erased the person it keeps only the employment's
 * dates and legal entity, naming no one, and goes for good with the last
 * working-time record of the employment.
 */
const leavers = defineCollection({
  label: 'Ended employments', titles: strings.byLanguage('collection_leavers'),
  classification: 'personal',
  writes: 'actions',
  access: { read: [...HR], write: ['app'] },
  unique: [['employment']],
  fields: {
    employment: f.string({ required: true, maxLength: 200, label: 'Employment', description: 'The employment@1 ref.' }),
    employee: f.string({ maxLength: 200, label: 'Person in HR Core', description: 'The employee@1 ref; empty once HR Core erased the person.' }),
    person: f.person({ label: 'Person' }),
    legalEntity: f.string({ maxLength: 200, label: 'Legal entity' }),
    location: f.string({ maxLength: 200, label: 'Location' }),
    startDate: f.date({ label: 'Start' }),
    exitDate: f.date({ label: 'Exit' }),
    polishYears: f.number({ min: 0, max: 100, integer: true, label: 'Years kept in Poland', description: 'HR Core’s answer: 10 or 50 (PL32).' }),
    deleteFrom: f.date({ label: 'Deleted from', description: 'HR Core’s first day of destruction in Poland (OP34).' }),
    erasedOn: f.date({ label: 'Erased on', description: 'When HR Core reduced or erased the person; from then on the row names no one.' }),
  },
})

/**
 * Each time HR Core reduced or erased a person, what Time deleted and what it
 * keeps under the retention of working-time records, per collection, with the
 * last day kept (OPEN-263). Names no one: only HR Core's reference.
 */
const erasures = defineCollection({
  label: 'Erasures', titles: strings.byLanguage('collection_erasures'),
  classification: 'internal',
  writes: 'actions',
  access: { read: [...HR], write: ['app'] },
  fields: {
    employee: f.string({ required: true, maxLength: 200, label: 'Person in HR Core', description: 'The employee@1 ref HR Core reduced or erased.' }),
    event: f.enum(['reduced', 'erased'] as const, { required: true, label: 'Event' }),
    on: f.date({ required: true, label: 'Day' }),
    removed: f.json({ label: 'Deleted', description: 'Records deleted, per collection.' }),
    kept: f.json({ label: 'Kept', description: 'Records kept, per collection: working-time records still under their retention, active holds, or a record its collection keeps two years from creation.' }),
    keptUntil: f.date({ label: 'Kept until', description: 'The last day a kept working-time record is for; the nightly retention deletes it once its period has passed.' }),
    retainedUntil: f.date({ label: 'Kept by the platform until', description: 'The day the platform deletes the last record it still keeps two years from its creation (an account booking or a record made late); the nightly retention deletes it then. Empty: nothing is kept for that reason.' }),
  },
  guarantees: { revision: true },
})

/**
 * Opening balances of an import that wait for the person's Openbase account (personio-migration.md, F3): HR imported
 * them before the person signed in. A row keeps only what the import books and the file's own name for the person;
 * the app books it with the import's rules once HR Core links the account. The run's undo removes it, and so does
 * HR Core's reduction or erasure of the person. Only the person who imported reads it.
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
    line: f.number({ required: true, integer: true, min: 2, label: 'Row' }),
    employee: f.string({ required: true, maxLength: 200, label: 'Person in HR Core' }),
    employment: f.string({ required: true, maxLength: 200, label: 'Employment' }),
    named: f.string({ maxLength: 320, label: 'Person in the file', description: 'What the file named the person by: a work email or a personnel number.' }),
    values: f.json<Record<string, unknown>>({ label: 'Values', description: 'The row’s hours, day and note, nothing else of the file.' }),
    language: f.string({ maxLength: 20, label: 'Language' }),
    state: f.enum(['waiting', 'booked', 'skipped', 'failed'] as const, { required: true, label: 'State' }),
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
  name: 'HR Time',
  description: 'Working time for every employment: clock in and out or a timesheet with start and end, breaks and limits per country, approvals of exceptions, the overtime account against HR Core’s target hours and the month export for payroll.',
  subtitle: 'Working time, recorded lawfully',
  icon: 'clock',
  color: 'teal',
  category: 'hr',
  roles: {
    timeAdmin: { label: 'HR Time admin', titles: strings.byLanguage('role_timeAdmin'), description: 'HR: sets up HR Time per legal entity, reads everyone’s time, corrects closed months and runs the exports.', descriptions: strings.byLanguage('role_timeAdmin_description'), default: 'admin' },
    timeSetup: { label: 'HR Time setup', titles: strings.byLanguage('role_timeSetup'), description: 'Keeps the settings per legal entity and the policies and who they apply to; reads no one’s time.', descriptions: strings.byLanguage('role_timeSetup_description') },
    timePayroll: { label: 'HR Time payroll', titles: strings.byLanguage('role_timePayroll'), description: 'Closes and reopens months, books on overtime accounts and runs the exports for payroll.', descriptions: strings.byLanguage('role_timePayroll_description') },
  },
  collections: withFieldTitles({ settings, entries, clocks, flags, days, weeks, account, connections, setup, months, payrollMonths, exports, holds, policies, assignments, hrScopes, leavers, erasures, importWaits, importBooked, ...importCollections() }, strings),
  contracts: {
    defines: CONTRACTS,
    asks: [...ASKED_CONTRACTS, 'approval@1', 'absence@1', 'payroll-facts@1'],
    callsAsApp: ['employment@1', 'working-time@1', 'approval@1', 'absence@1', 'payroll-facts@1'],
    holds: {
      'overtime-account@1': {
        collection: 'account',
        fields: { person: 'person', employment: 'employment', hours: 'hours', kind: 'kind', date: 'date', note: 'note' },
        actions: { balance: 'accountBalance', draw: 'drawTimeOff', release: 'releaseTimeOff' },
        callers: 'connections.apps',
      },
      'time-month@1': {
        collection: 'payrollMonths',
        fields: Object.fromEntries(['person', 'employment', 'legalEntity', 'month', 'state', 'closedAt', 'periodFrom', 'periodTo', ...MONTH_FIGURES].map((k) => [k, k])),
        actions: { closedThrough: 'closedThrough' },
        states: { open: ['open'], closed: ['closed'] },
        // Payroll data asks which months closed from its own schedule, as itself, once HR names it.
        callers: 'connections.monthReaders',
      },
      'time-settings@1': {
        collection: 'settings',
        fields: { legalEntity: 'legalEntity', validFrom: 'validFrom' },
        actions: { settings: 'legalEntityValues' },
        // HR Core and Onboarding state the values on their papers, as themselves, once HR names them.
        callers: 'connections.settingsReaders',
      },
    },
  },
})
