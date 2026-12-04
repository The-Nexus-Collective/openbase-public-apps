import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { ASKED_CONTRACTS } from './shared/hr'
import { PRORATION, VARIABLE_ITEMS } from './shared/settings'
import { AREAS } from './rules/fields'
import { PROPOSAL_STATES, SOURCES } from './shared/master'
import { CONTRACTS } from './contract'

/** HR running payroll: the admin role, and the app itself in triggers. */
const SETUP = ['role:payrollAdmin', 'app'] as const
/** Payroll work: both payroll roles and the app. */
const PAYROLL = ['role:payrollAdmin', 'role:payroll', 'app'] as const

/**
 * What a legal entity decided for payroll preparation, from `validFrom` until
 * the next record of the same legal entity (CP3). A value the law sets comes
 * from the country pack and is never stored here.
 */
const settings = defineCollection({
  label: 'Settings',
  classification: 'internal',
  writes: 'actions',
  access: { read: ['role:payrollAdmin', 'role:payroll', 'app'], write: [...SETUP] },
  unique: [['legalEntity', 'validFrom']],
  fields: {
    legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity', description: 'The legal-entity@1 ref as HR Core gave it.' }),
    name: f.string({ maxLength: 200, search: true, label: 'Name', description: 'The legal entity’s name when the setting was saved.' }),
    validFrom: f.date({ required: true, label: 'Valid from' }),
    notOnPayroll: f.json({ label: 'Not on payroll', description: 'Relationships of HR Core that this legal entity does not pay through payroll, e.g. ["contractor"]. Everyone else with an employment of the legal entity is.' }),
    variableItems: f.enum(VARIABLE_ITEMS, { label: 'Variable items from', description: 'previous-month (default): overtime, premiums and hours of the month before go with this month’s payroll; same-month for companies that pay later (P8).' }),
    payDay: f.number({ min: 1, max: 31, integer: true, label: 'Payday', description: 'Day of the month pay is due; in Poland by the 10th of the next month at the latest (art. 85 § 2 KP).' }),
    reminderDay: f.number({ min: 1, max: 28, integer: true, label: 'Close reminder on day', description: 'Day of the month on which people with the payroll role are reminded to close the month before.' }),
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
  label: 'Payroll master data',
  classification: 'personal',
  writes: 'actions',
  access: { owner: 'person', read: ['owner', ...PAYROLL], write: [...PAYROLL], sensitive: ['owner', ...PAYROLL] },
  unique: [['employment', 'area', 'validFrom']],
  fields: {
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
  label: 'Proposed changes',
  classification: 'personal',
  writes: 'actions',
  // The person writes only through proposeChange and withdrawProposal; the payroll roles decide through decideProposal.
  access: { owner: 'person', read: ['owner', ...PAYROLL], write: ['owner', ...PAYROLL], sensitive: ['owner', ...PAYROLL] },
  lifecycle: {
    field: 'state',
    initial: 'open',
    transitions: {
      apply: { from: ['open'], to: 'applied', label: 'Apply', by: [...PAYROLL], sets: ['decidedBy', 'decidedAt', 'note', 'record'] },
      decline: { from: ['open'], to: 'declined', label: 'Decline', by: [...PAYROLL], sets: ['decidedBy', 'decidedAt', 'note'] },
      withdraw: { from: ['open'], to: 'withdrawn', label: 'Withdraw', by: ['owner', ...PAYROLL], sets: ['decidedBy', 'decidedAt', 'note'] },
      fail: { from: ['open'], to: 'failed', label: 'Could not apply', by: [...PAYROLL], sets: ['decidedAt', 'note'] },
    },
  },
  fields: {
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
  label: 'Employer numbers',
  classification: 'internal',
  writes: 'actions',
  access: { read: [...PAYROLL], write: [...SETUP] },
  unique: [['legalEntity', 'validFrom']],
  fields: {
    legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity' }),
    name: f.string({ maxLength: 200, search: true, label: 'Name' }),
    country: f.string({ maxLength: 2, label: 'Country' }),
    validFrom: f.date({ required: true, label: 'Valid from' }),
    values: f.json<Record<string, unknown>>({ label: 'Values', description: 'The employer fields of the country pack.' }),
    note: f.text({ maxLength: 1000, label: 'Note' }),
  },
  guarantees: { revision: true },
})

/** The apps a payroll admin lets ask payroll-facts@1 as themselves (`callers`). */
const connections = defineCollection({
  label: 'Connected apps',
  classification: 'internal',
  writes: 'actions',
  access: { read: [...PAYROLL], write: [...SETUP] },
  fields: { apps: f.apps({ label: 'Apps', description: 'Apps that may ask payroll facts: Leave, Time.' }) },
})

export default defineApp({
  name: 'Payroll data',
  description:
    'Payroll preparation for every employment HR Core holds: the payroll master data no other app keeps, the month’s figures from HR Core, Leave and Time, a close per legal entity and month, and the files for the tax advisor or the accounting office. Germany and Poland as country rules; payroll itself is computed by the advisor’s software.',
  subtitle: 'Prepare payroll, never retype it',
  icon: 'banknote',
  color: 'purple',
  category: 'hr',
  roles: {
    payrollAdmin: { label: 'Payroll admin', description: 'HR: sets up payroll per legal entity and does everything the payroll role does.', default: 'admin' },
    payroll: { label: 'Payroll', description: 'Keeps payroll master data, closes months and makes the exports.' },
  },
  collections: { settings, records, proposals, employers, connections },
  contracts: {
    defines: CONTRACTS,
    asks: [...ASKED_CONTRACTS, 'approval@1'],
    holds: {
      'payroll-facts@1': {
        collection: 'records',
        fields: { employment: 'employment', area: 'area', validFrom: 'validFrom' },
        actions: { insurance: 'insuranceFact', children: 'childrenFact', minimumWageRecords: 'minimumWageRecords' },
        callers: 'connections.apps',
      },
    },
  },
})
