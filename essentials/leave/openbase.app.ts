import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { CONTRACTS, AWAY, HALF } from './contract'
import { SETTING_BASES } from './rules/core/rooms'
import { CATEGORIES } from './rules/leave'
import { ABSENCE_STATES, APPROVAL_MODES, COUNTS, ENTRY_KINDS, PARTS, ROUNDINGS, UNITS } from './shared/catalog'

/** HR for leave (the app role) and workspace admins. */
const HR = ['role:leaveAdmin', 'admin'] as const

/** What a manager sees of their reports' absences, and the person of their own. */
const TEAM = ['owner', 'manager', ...HR, 'app'] as const

/**
 * The contracts Leave reads at HR Core (ADR 0007): who works where, from when, how many hours on which day and
 * with how many contractual days, and in which country the legal entity is, which picks the country pack.
 */
export const READS = ['employee@1', 'employment@1', 'legal-entity@1', 'working-time@1', 'approval@1'] as const

/**
 * A company setting of one legal entity from a day on (country-rule-packs.md, 1.3): the notice date, the
 * certificate day, whether reductions are declared, the leave plan. A setting that touches a legal value is
 * checked against the pack's room when saved and clamped to it on the day it applies, so the law wins from
 * its date. Resting on an agreement, it names the agreement.
 */
const settings = defineCollection({
  label: 'Company settings',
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
  label: 'Absence types',
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: [...HR, 'app'] },
  unique: [['key']],
  fields: {
    key: f.string({ required: true, maxLength: 60, label: 'Key', description: 'A built-in or statutory type’s key, or the company type’s own, starting with c-.' }),
    name: f.string({ maxLength: 100, search: true, label: 'Name', description: 'The name of a company type; built-in and statutory types are named in every language by Leave.' }),
    category: f.enum(CATEGORIES, { label: 'Payroll category' }),
    counts: f.enum(COUNTS, { label: 'Takes', description: 'annual: takes annual leave; own: has its own yearly limit; none: takes nothing.' }),
    limitDays: f.number({ min: 0, max: 366, label: 'Days a year', description: 'The yearly limit of a company type that has its own.' }),
    approval: f.enum(APPROVAL_MODES, { label: 'Approval', description: 'request: Approvals decides; grant: booked at once, the manager told; none: booked at once.' }),
    away: f.boolean({ label: 'Away', description: 'Off for work elsewhere: a business trip, training, a home-office day.' }),
    shown: f.boolean({ label: 'Shown to colleagues', description: 'Colleagues see the type’s name in the team calendar; never for sickness.' }),
    halfDays: f.boolean({ label: 'Half days' }),
    active: f.boolean({ label: 'On' }),
  },
})

/**
 * The rules of one type in one legal entity from a leave year on (L1, L7, L20): days the company adds on top,
 * the yearly days when the working time names none, how far below zero, how contractual days round and when
 * those carried over expire. A change applies from the next leave year.
 */
const policies = defineCollection({
  label: 'Policies',
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: [...HR, 'app'] },
  unique: [['type', 'legalEntity', 'fromYear']],
  fields: {
    type: f.string({ required: true, maxLength: 60, label: 'Type' }),
    legalEntity: f.string({ required: true, maxLength: 300, label: 'Legal entity', description: 'The legal-entity@1 ref, or * for every legal entity without its own.' }),
    fromYear: f.number({ required: true, integer: true, min: 2000, max: 2200, label: 'From year' }),
    extraDays: f.number({ min: 0, max: 100, label: 'Extra days', description: 'Days the company adds each year, on top of the contract.' }),
    defaultDays: f.number({ min: 0, max: 366, label: 'Days when the contract names none' }),
    negativeDays: f.number({ min: 0, max: 100, label: 'Below zero', description: 'How many days a request may take beyond the balance.' }),
    rounding: f.enum(ROUNDINGS, { label: 'Rounding of contractual days' }),
    contractualExpires: f.string({ maxLength: 5, label: 'Contractual days expire', description: 'MM-DD of the next year on which carried-over contractual days expire; empty: as the statutory ones.' }),
  },
})

/**
 * Dated facts about one employment that a country pack reads and HR Core does not keep yet (L15, PQ3): flags
 * such as a first job ever or a lower daily norm, and the figures of the previous employer from the work
 * certificate. Only HR; no reason is kept.
 */
const facts = defineCollection({
  label: 'Facts for the rules',
  classification: 'personal',
  writes: 'actions',
  access: { owner: 'person', read: ['owner', ...HR, 'app'], write: [...HR, 'app'] },
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    employment: f.string({ required: true, maxLength: 300, label: 'Employment' }),
    kind: f.enum(['flag', 'previous'] as const, { required: true, label: 'Kind' }),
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
  label: 'Absences',
  classification: 'personal',
  writes: 'actions',
  opens: '/absences/:id',
  access: { owner: 'person', read: ['members', 'app'], write: ['owner', 'manager', ...HR, 'app'] },
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    employment: f.string({ required: true, maxLength: 300, label: 'Employment', description: 'The employment@1 ref of HR Core.' }),
    type: f.string({ required: true, maxLength: 60, label: 'Type', description: 'The type; sick for every kind of sickness, whose kind is in healthType.', access: { read: [...TEAM] } }),
    healthType: f.string({ maxLength: 60, label: 'Kind of sickness', description: 'A health type other than plain sickness (a sick child, maternity protection): only the person and HR.', access: { read: ['owner', ...HR, 'app'], write: ['owner', ...HR, 'app'] } }),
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
    final: ['rejected', 'withdrawn', 'cancelled'],
  },
})

/**
 * The leave account (L6): grants and bookings per employment, leave year and part (statutory, contractual,
 * company) in the account's unit. Entries are never edited; a change is a reversal and a new entry. Each grant
 * keeps the pack's rule and the value keys it used, so a past year stays explainable after the law changed.
 * Only the app posts, from the rules and the absences; HR adds adjustments with a reason.
 */
const ledger = defineCollection({
  label: 'Leave account',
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
    label: f.string({ maxLength: 60, label: 'What', description: 'annual, supplementary, disability, carry-over …' }),
    rule: f.string({ maxLength: 120, label: 'Rule', description: 'The pack’s rule code, e.g. de.LD2.pro-rata.' }),
    keys: f.json({ label: 'Values used', description: 'The dated value keys the rule read.' }),
    absence: f.string({ maxLength: 60, label: 'Absence', description: 'The absence a booking belongs to.' }),
    on: f.date({ label: 'For day' }),
    note: f.text({ maxLength: 500, label: 'Reason' }),
  },
  amounts: ['amount'],
})

/** The apps admins allowed to call absence@1 as themselves (`absentOn`, `days`): Time, Approvals, shift planning. */
const connections = defineCollection({
  label: 'Connected apps',
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: [...HR, 'app'] },
  fields: { apps: f.apps({ label: 'Apps', description: 'Apps that may ask who is absent.' }) },
})

export default defineApp({
  name: 'Leave',
  description:
    'Leave, sickness and other absences of a company’s people, with the law of each legal entity’s country: leave accounts in days or hours, requests through Approvals, the team calendar, notices before days expire and exports for payroll. Germany and Poland first; other countries get the company’s own rules.',
  subtitle: 'Leave and absences with the law of each country',
  icon: 'calendar',
  color: 'green',
  category: 'hr',
  roles: {
    leaveAdmin: { label: 'HR (leave)', description: 'Keeps the company settings, types and policies, books absences for others, sees sickness and certificates.', default: 'admin' },
  },
  collections: { settings, types, policies, facts, absences, ledger, connections },
  contracts: {
    defines: CONTRACTS,
    asks: [...READS],
    holds: {
      'absence@1': {
        collection: 'absences',
        fields: { person: 'person', employment: 'employment', startDate: 'startDate', endDate: 'endDate', half: 'half', away: 'away' },
        actions: { absentOn: 'absentOn', days: 'absentDays' },
        states: { requested: ['requested'], approved: ['approved'], cancelled: ['rejected', 'withdrawn', 'cancelled'] },
        callers: 'connections.apps',
      },
    },
  },
  // HR Core shows Leave as a section of its own navigation (ADR 0040).
  surfaces: { 'nav:employee@1': { title: 'Leave' } },
})
