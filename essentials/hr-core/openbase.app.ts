import { importCollections } from '@openbase/app-sdk/import'
import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { CONTRACTS } from './contract'
import { CONTRACT_KINDS, EXIT_TYPES, PL_EXIT_MODES, PROBATION_OUTCOMES } from './shared/exits'
import { PL_DISABILITY_CLASSES } from './shared/disability'
import { TERM_CHANGE_KINDS } from './shared/term-changes'
import { REMINDER_DATES } from './shared/reminders'
import { COPY_FORMS, DOCUMENT_SOURCES, FILE_PARTS, MAX_DOCUMENT_RETENTION_YEARS, PERSON_ACCESS, RETENTION_FROM, SYSTEM_CATEGORIES } from './shared/documents'
import { KEEPING_STATUSES } from './shared/kept-teams'
import { GROUP_KEEPING_STATUSES } from './shared/kept-groups'
import { VIEW_LISTS } from './shared/views'
import { COMPONENT_KINDS, MAX_PAYMENTS, MAX_PERCENT, MIN_PAYMENTS, MIN_PERCENT, PAY_FOR_MANAGERS, PAY_INTERVALS, PAY_REASONS, RECURRENCES } from './shared/pay'
import { PROPOSAL_AREAS, PROPOSAL_REASONS, PROPOSAL_STATES, SELF_MODES } from './shared/proposals'
import { SIGNING_STATES } from './shared/signing'
import { DEFAULT_MIN_GROUP, GENDER_DIMENSIONS, GENDER_MEASURES, MIN_GROUP_CEILING, MIN_GROUP_FLOOR } from './shared/gender-figures'
import { NATIONAL_ID_TYPES } from './shared/national-ids'
import { MAX_CHECKUPS, POSTINGS } from './shared/legal-facts'
import { COLLECTIVE_BINDINGS, DAY_RULES, EMPLOYEE_STATES, EMPLOYMENT_STATES, GENDERS, PERSONAL_CHANGE_KINDS, RELATIONSHIPS, TEAM_KINDS, WORK_MODES, WORKING_TIME_KINDS } from './shared/hr'
import { withFieldTitles } from './shared/field-titles'
import { fieldNames } from './shared/field-names'

/** HR (workspace admins and the `hr` role) and the app's own schedule change master data; nobody else does. */
const HR = ['role:hr', 'app'] as const

/** HR of the whole workspace, and the members of the HR teams that cover a person (`teamHr`, kept by HR Core). */
const TEAM_HR = [...HR, 'field:teamHr'] as const

/** Private details: the person, HR of the workspace and HR teams with the personal-details right (`privateHr`, kept by HR Core). */
const PRIVATE = ['field:person', ...HR, 'field:privateHr'] as const

/** Terms of a contract the person and their HR read, managers not: they lead the work, not the contract. */
const CONTRACT_TERMS = { read: [...TEAM_HR, 'field:account' as const] }

/** A fact about the person's past that sets their leave (PQ3): the person, their HR and the apps HR lets read employments, such as Leave; managers not. */
const LEAVE_FACTS = { read: [...TEAM_HR, 'field:account' as const, 'field:readerApps' as const], write: [...TEAM_HR] }

/**
 * Pay: the person, HR of the workspace, HR teams with the pay right (`payHr`),
 * where the legal entity lets them, managers (`payManagers`), and the apps HR
 * lets read pay as themselves (`payApps`); all kept by HR Core.
 */
const PAY = ['field:account', ...HR, 'field:payHr', 'field:payManagers', 'field:payApps'] as const

const teamHr = () => f.people({ label: 'HR of this person', description: 'Members of the HR teams that cover this person; kept by HR Core.' })
const privateHr = () => f.people({ label: 'HR with personal details', description: 'Members of the HR teams covering this person that have the personal-details right; kept by HR Core.' })

/**
 * Other apps of the workspace that read people, employments, teams, legal
 * entities and locations as themselves, e.g. Approvals finding a person's
 * manager, or Leave the country of a legal entity. HR of the workspace
 * names them once (`readerGrants`); HR Core copies the list onto every record.
 * Such an app reads only what the contracts share: never sensitive fields,
 * never fields narrowed by field access such as the contract terms.
 */
const readerApps = () => f.apps({ label: 'Apps that read', description: 'Apps HR lets read this record as themselves; kept by HR Core from readerGrants.' })

/** What HR Core last followed up on (`shared/synced.ts`), so its own upkeep of reader lists starts no new round. */
const syncedOf = () => f.string({ maxLength: 16, label: 'Followed up', description: 'Kept by HR Core.' })

const hours = (label: string) => f.number({ min: 0, max: 24, label, description: 'Target hours on this weekday, e.g. 8 or 4.5.' })

/**
 * A person HR Core knows: the legal name and how they are called, their
 * Openbase account once they have one, and the work address. States follow
 * their employments; the daily schedule and the record triggers move them.
 * `managers` is everyone above the person in the reporting lines, kept
 * current by HR Core, so managers read their reports' records.
 */
export const employees = defineCollection({
  label: 'People', titles: { de: 'Personen', pl: 'Osoby', nb: 'Personer' },
  classification: 'personal',
  opens: '/people/:id',
  access: { read: [...TEAM_HR, 'field:account', 'field:managers', 'field:readerApps'], write: [...TEAM_HR] },
  // Fields the company keeps on a person beyond these (a forklift licence, a first-aid course); the person page shows them under Person or Qualifications.
  custom: { places: { qualifications: 'Qualifications' } },
  // A work email names one person, so imports and other apps can find them by it; kept in lower case.
  unique: [['account'], ['workEmail']],
  fields: {
    title: f.string({ maxLength: 40, label: 'Title', description: 'Academic title before the name, e.g. Dr.' }),
    firstName: f.string({ required: true, maxLength: 100, search: true, label: 'First name' }),
    lastName: f.string({ required: true, maxLength: 100, search: true, label: 'Last name' }),
    displayName: f.string({ maxLength: 200, search: true, label: 'Called', description: 'How the person is called at work, when it differs from first and last name.' }),
    account: f.person({ label: 'Openbase account', description: 'The person’s own account in the workspace; one person record per account.' }),
    accountInvite: f.string({ maxLength: 36, label: 'Invited to Openbase', description: 'The open invitation of the person’s account (inviteAccounts); cleared when they sign in and their account is linked.' }),
    accountGuest: f.person({ label: 'Guest before the start', description: 'The guest the person is before the start: named by the app that invited them (guestInvited), or by Turn into employee (O3) while the person confirms the work email; cleared once the account is linked. Kept by HR Core.' }),
    accessEndsAt: f.datetime({ label: 'Access ends', description: 'When the person’s Openbase access ends, as handed to the workspace: the start of the day after their last employment, plus HR’s delay (ADR 0063).' }),
    accessEndStatus: f.enum(['ending', 'held', 'ended'], { label: 'End of access', description: 'ending: the workspace ends it at accessEndsAt; held: it waits for a second HR person (confirmAccessEnds); ended: the access has ended.' }),
    workEmail: f.string({ maxLength: 320, search: true, label: 'Work email', description: 'Unique, in lower case.' }),
    workPhone: f.string({ maxLength: 40, label: 'Work phone', description: 'In international format, e.g. +49 30 1234567.' }),
    state: f.enum(EMPLOYEE_STATES, { required: true, label: 'State', description: 'joining, active, departing or former, derived from the person’s employments; reduced once HR reduces a former person to the small record; erased until the record is deleted.' }),
    managers: f.people({ label: 'Managers', description: 'Accounts of everyone above the person in the reporting lines of their running employments; kept by HR Core.' }),
    reducedOn: f.date({ label: 'Reduced on', description: 'When the record of a former person was reduced to name, employment periods and personnel number.' }),
    erasedOn: f.date({ label: 'Erased on', description: 'The day HR deleted the person for good; the record keeps only the name until the next daily run deletes it, so apps that keep copies hear employee@1 erased.' }),
    retentionStep: f.enum(['reduce', 'delete'], { label: 'Next retention step', description: 'Kept by HR Core: the step of a former person HR was told of (reduce to the small record, or delete); HR takes it, or the daily run 30 days later when the retention settings say so.' }),
    retentionNoticeOn: f.date({ label: 'Retention step told on', description: 'Kept by HR Core: when HR was told of the next retention step.' }),
    hiddenInOrgChart: f.boolean({ label: 'Hidden in the org chart', description: 'e.g. a supervisory board member or an external adviser; their reports show under their manager.' }),
    teamHr: teamHr(),
    readerApps: readerApps(),
    syncedOf: syncedOf(),
  },
  lifecycle: {
    field: 'state',
    initial: 'joining',
    transitions: {
      activate: { from: ['joining', 'departing'], to: 'active', label: 'Starts working', by: ['app'] },
      depart: { from: ['joining', 'active'], to: 'departing', label: 'Is leaving', by: ['app'] },
      release: { from: ['joining', 'active', 'departing'], to: 'former', label: 'Has left', by: ['app'] },
      rehire: { from: ['former', 'reduced'], to: 'joining', label: 'Rehired', by: ['app'] },
      // HR runs these in the action that reduces or deletes the person; they exist so apps holding copies hear of it.
      reduce: { from: ['former'], to: 'reduced', label: 'Reduced to the small record', by: [...TEAM_HR] },
      erase: { from: ['joining', 'active', 'departing', 'former', 'reduced'], to: 'erased', label: 'Erased', by: [...TEAM_HR] },
    },
  },
})

/** Companies of the group people are employed by; every workspace has at least one. */
export const legalEntities = defineCollection({
  label: 'Legal entities', titles: { de: 'Gesellschaften', pl: 'Podmioty prawne', nb: 'Juridiske enheter' },
  classification: 'internal',
  access: { read: ['members', 'app', 'field:readerApps'], write: [...HR] },
  fields: {
    name: f.string({ required: true, maxLength: 200, search: true, label: 'Name' }),
    country: f.string({ maxLength: 2, label: 'Country', description: 'ISO code, e.g. DE.' }),
    legalForm: f.string({ maxLength: 40, label: 'Legal form', description: 'e.g. GmbH, AG, UG.' }),
    registerNumber: f.string({ maxLength: 60, label: 'Commercial register', description: 'Court and number, e.g. Amtsgericht München HRB 123456.' }),
    street: f.string({ maxLength: 200, label: 'Street', description: 'Street and number of the registered office, as the written statement of terms names the employer.' }),
    postalCode: f.string({ maxLength: 20, label: 'Postal code' }),
    city: f.string({ maxLength: 100, label: 'City' }),
    fullTimeHours: f.number({ min: 1, max: 80, label: 'Full time', description: 'Hours a week of a full-time job, the base of FTE; default 40.' }),
    nextPersonnelNumber: f.number({ min: 1, max: 999999999, label: 'Next personnel number', description: 'When set, a hire without a personnel number gets the next free one from here; numbers are never given twice.' }),
    retentionYears: f.number({ min: 1, max: 50, integer: true, label: 'Keep after exit (years)', description: 'Years after the end of the exit year before HR Core offers to reduce a person to the small record; default 3.' }),
    currency: f.string({ maxLength: 3, label: 'Currency', description: 'ISO 4217, e.g. EUR; the default of its locations.' }),
    dissolvedOn: f.date({ label: 'Dissolved on', description: 'From this day nobody is hired into it; its people and their history stay.' }),
    payForManagers: f.enum(PAY_FOR_MANAGERS, { label: 'Managers see pay', description: 'none (default), line: the line manager, chain: everyone above in the reporting line; read only, while the employment runs.' }),
    selfContact: f.enum(SELF_MODES, { label: 'People change their contact', description: 'How its people change how they are called and their work phone: direct (default), approval (a proposal through the Approvals app) or hr (only HR).' }),
    selfDetails: f.enum(SELF_MODES, { label: 'People change their personal details', description: 'direct (default), approval or hr.' }),
    selfWorkingTime: f.enum(SELF_MODES, { label: 'People change their working time', description: 'approval (default; the manager decides unless the workspace set other steps), direct or hr.' }),
    approveOrgChanges: f.boolean({ label: 'Org changes need approval', description: 'When on, a change of team, manager, location, job title or cost centre HR plans goes through the Approvals app before it takes effect; off by default.' }),
    undeclaredWorkSector: f.boolean({ label: 'Sector of § 2a SchwarzArbG', description: 'Germany: construction, hospitality, transport, cleaning and the other sectors of § 2a SchwarzArbG, where the statement of terms is on paper and people carry their ID at work.' }),
    worksCouncil: f.boolean({ label: 'Has a works council', description: 'A works council (or a Polish employee representation) is heard before dismissals and some changes. Kept by HR Core from the works councils in effect once HR enters one; until then HR sets it.' }),
    collectiveBinding: f.enum(COLLECTIVE_BINDINGS, { label: 'Collective agreement', description: 'none; bound by a collective agreement (member of the employers’ association or a company agreement); or applying one without being bound.' }),
    collectiveAgreement: f.string({ maxLength: 200, label: 'Collective agreement (name)', description: 'The agreement that binds or is applied, e.g. TV-L or ERA Metall Bayern.' }),
    statementTerms: f.text({
      maxLength: 10000,
      label: 'Further terms of the written statement',
      description:
        'What the statement of terms adds for everyone here. DE (§ 2 NachwG): pay date, breaks, shifts, overtime, training, pension, notice procedure. PL (art. 29 § 3 KP): breaks, rest, overtime, shifts, training, ZUS, settlement period, night time, pay place and date, attendance, absences.',
    }),
    monitoring: f.boolean({ label: 'Monitoring or sobriety checks', description: 'Poland: it uses video, e-mail or other monitoring or sobriety checks (art. 22² ff. KP), which new hires are told about before they start.' }),
    monitoringTerms: f.text({ maxLength: 10000, label: 'Information on monitoring', description: 'What new hires are told about the monitoring or sobriety checks: purpose, scope, how and when.' }),
    postings: f.json<string[]>({ label: 'Statutory postings', description: `Germany: the laws it makes available where people work, of ${POSTINGS.join(', ')} (AGG, ArbZG, MuSchG, JArbSchG). Empty: HR decides.` }),
    postingsUrl: f.string({ maxLength: 500, format: 'url', label: 'Where the postings are', description: 'A link where its people find the statutory postings, e.g. on the intranet.' }),
    // Kept by HR Core from its locations (shared/zones.ts), never entered: other apps read the day of the company from it (legal-entity@1).
    timeZone: f.string({ maxLength: 60, label: 'Time zone', description: 'Derived: the time zone of its main location (the oldest of its locations with one), else that of the default legal entity.' }),
    isDefault: f.boolean({ label: 'Default legal entity', description: 'Derived: the oldest legal entity, which hires without a legal entity go to.' }),
    readerApps: readerApps(),
  },
})

/** Cost centres people and teams are booked to; once there are any, a cost centre must be one of them. */
export const costCenters = defineCollection({
  label: 'Cost centres', titles: { de: 'Kostenstellen', pl: 'Centra kosztów', nb: 'Kostnadssteder' },
  classification: 'internal',
  access: { read: ['members', 'app'], write: [...HR] },
  unique: [['code']],
  fields: {
    code: f.string({ required: true, maxLength: 40, search: true, label: 'Code', description: 'As payroll and accounting know it, e.g. 4100.' }),
    name: f.string({ maxLength: 200, search: true, label: 'Name' }),
    legalEntity: f.ref('legalEntities', { label: 'Legal entity', description: 'Empty: every legal entity.' }),
  },
})

/** The key another app wrote a record with through a contract (compensation@1 adjust, pay-component@1 add, org-assignment@1 changeJob): the same key writes once. */
function writeKey() {
  return f.string({ maxLength: 200, label: 'Written by key', description: 'The key the calling app gave; a call with the same key for the same employment answers this record again.' })
}

/** Job families of the job catalog, e.g. Engineering or Sales (Compensation C2, 2026-12-10). */
export const jobFamilies = defineCollection({
  label: 'Job families', titles: { de: 'Jobfamilien', pl: 'Rodziny stanowisk', nb: 'Stillingsfamilier' },
  classification: 'internal',
  access: { read: ['members', 'app'], write: [...HR] },
  unique: [['name']],
  fields: {
    name: f.string({ required: true, maxLength: 100, search: true, label: 'Job family' }),
    description: f.text({ maxLength: 1000, label: 'Description' }),
  },
})

/**
 * Levels of the job catalog: a career track (e.g. Specialist or Management;
 * the tracks are the names the levels use) with its levels in order and the
 * grade each level has. Bands are Compensation's, keyed by job.
 */
export const jobLevels = defineCollection({
  label: 'Job levels', titles: { de: 'Stufen', pl: 'Poziomy stanowisk', nb: 'Stillingsnivåer' },
  classification: 'internal',
  access: { read: ['members', 'app'], write: [...HR] },
  unique: [['track', 'name']],
  fields: {
    track: f.string({ required: true, maxLength: 100, search: true, label: 'Career track', description: 'e.g. Specialist or Management.' }),
    name: f.string({ required: true, maxLength: 100, search: true, label: 'Level', description: 'e.g. Senior or L3.' }),
    rank: f.number({ required: true, min: 1, max: 99, integer: true, label: 'Order', description: '1 is the first level of its track.' }),
    grade: f.string({ maxLength: 40, label: 'Grade', description: 'The grade of this level, e.g. G7 or a pay group of the collective agreement.' }),
  },
})

/**
 * Job titles HR offers when hiring or planning a change; free text stays
 * possible. A title of the list is a job of the catalog, shared as job@1,
 * which names its family and level (job-family@1, job-level@1).
 */
export const jobTitles = defineCollection({
  label: 'Job titles', titles: { de: 'Stellenbezeichnungen', pl: 'Stanowiska', nb: 'Stillingstitler' },
  classification: 'internal',
  access: { read: ['members', 'app'], write: [...HR] },
  unique: [['name']],
  fields: {
    name: f.string({ required: true, maxLength: 200, search: true, label: 'Job title' }),
    family: f.ref('jobFamilies', { onDelete: 'restrict', label: 'Job family' }),
    level: f.ref('jobLevels', { onDelete: 'restrict', label: 'Level', description: 'A level of a career track, which carries the grade.' }),
    foodWork: f.boolean({ label: 'Works with food', description: 'Germany: food work under § 42 IfSG (instruction and certificate); Poland: the sanitary-epidemiological certificate. Empty: HR decides at each hire.' }),
    checkups: f.json<string[]>({ label: 'Occupational check-ups', description: `The occasions of occupational check-ups this job has (ArbMedVV), at most ${MAX_CHECKUPS} short texts, e.g. screen work; never anything about a person. Empty list: none; not set: HR decides at each hire.` }),
  },
})

export const teams = defineCollection({
  label: 'Teams', titles: { de: 'Teams', pl: 'Zespoły', nb: 'Team' },
  classification: 'internal',
  access: { read: ['members', 'app', 'field:readerApps'], write: [...HR] },
  fields: {
    name: f.string({ required: true, maxLength: 200, search: true, label: 'Name' }),
    kind: f.enum(TEAM_KINDS, { label: 'Kind', description: 'department or team; reports group by department.' }),
    parent: f.ref('teams', { label: 'Part of', description: 'The team this one belongs to.' }),
    lead: f.ref('employees', { onDelete: 'nullify', label: 'Lead' }),
    coLead: f.ref('employees', { onDelete: 'nullify', label: 'Co-lead', description: 'Leads the team together with the lead.' }),
    deputyLead: f.ref('employees', { onDelete: 'nullify', label: 'Deputy lead', description: 'Stands in for the lead, e.g. while they are away.' }),
    code: f.string({ maxLength: 20, search: true, label: 'Code', description: 'Short code, e.g. FIN or OPS-2.' }),
    description: f.text({ maxLength: 1000, label: 'Description' }),
    costCenter: f.string({ maxLength: 40, label: 'Cost centre' }),
    readerApps: readerApps(),
  },
})

/** Places people work at, with their address, public holiday calendar and the legal entity running them (none for a shared office). */
export const locations = defineCollection({
  label: 'Locations', titles: { de: 'Standorte', pl: 'Lokalizacje', nb: 'Lokasjoner' },
  classification: 'internal',
  access: { read: ['members', 'app', 'field:readerApps'], write: [...HR] },
  fields: {
    name: f.string({ required: true, maxLength: 200, search: true, label: 'Name' }),
    street: f.string({ maxLength: 200, label: 'Street', description: 'Street and number.' }),
    postalCode: f.string({ maxLength: 20, label: 'Postal code' }),
    city: f.string({ maxLength: 100, search: true, label: 'City' }),
    country: f.string({ maxLength: 2, label: 'Country', description: 'ISO code, e.g. DE.' }),
    legalEntity: f.ref('legalEntities', { label: 'Legal entity', description: 'The company of the group that runs the location; empty for a shared office.' }),
    holidayCalendar: f.string({ maxLength: 40, label: 'Public holidays', description: 'A country of the OS calendar for its nationwide holidays (DE), or a country and region (DE-BY for Bavaria).' }),
    timeZone: f.string({ maxLength: 60, label: 'Time zone', description: 'IANA name, e.g. Europe/Berlin.' }),
    fullTimeHours: f.number({ min: 1, max: 80, label: 'Full time', description: 'Hours a week of a full-time job here, when it differs from the legal entity’s.' }),
    currency: f.string({ maxLength: 3, label: 'Currency', description: 'ISO 4217, e.g. CHF, when it differs from the legal entity’s.' }),
    latitude: f.number({ min: -90, max: 90, label: 'Latitude', description: 'Of the entrance, e.g. 48.1374; for apps that check where people clock in.' }),
    longitude: f.number({ min: -180, max: 180, label: 'Longitude', description: 'e.g. 11.5755.' }),
    holidayExceptions: f.json<string[]>({ label: 'Not a holiday here', description: 'Holidays of the calendar (by English name) that do not apply at this location, e.g. Corpus Christi in a Saxon municipality that does not keep it.' }),
    establishment: f.ref('establishments', { onDelete: 'nullify', label: 'Establishment', description: 'The establishment of its legal entity the location belongs to; none: it counts with the legal entity’s other locations.' }),
    readerApps: readerApps(),
  },
})

/**
 * An establishment (in Germany a Betrieb) of a legal entity: a group of its
 * locations under one management, which labour law counts by (thresholds,
 * works councils). Dated: regrouping ends one and starts another. A legal
 * entity without establishments counts as one.
 */
export const establishments = defineCollection({
  label: 'Establishments', titles: { de: 'Betriebsstätten', pl: 'Zakłady', nb: 'Driftssteder' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app', 'field:readerApps'], write: [...HR] },
  fields: {
    name: f.string({ required: true, maxLength: 200, search: true, label: 'Name', description: 'e.g. Werk Berlin.' }),
    legalEntity: f.ref('legalEntities', { required: true, label: 'Legal entity' }),
    validFrom: f.date({ label: 'From', description: 'Empty: since always.' }),
    validTo: f.date({ label: 'Until', description: 'The last day; empty: open.' }),
    readerApps: readerApps(),
  },
})

/**
 * A works council (in Poland a rada pracowników) of an establishment, or of
 * the legal entity as one establishment, for its term, with its members in
 * the workspace. Every member reads who sits on it and nothing else about
 * them. A member whose employment with the legal entity ends drops out on
 * that day.
 */
export const worksCouncils = defineCollection({
  label: 'Works councils', titles: { de: 'Betriebsräte', pl: 'Rady pracowników', nb: 'Arbeidstakerråd' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app', 'field:readerApps'], write: [...HR] },
  fields: {
    legalEntity: f.ref('legalEntities', { required: true, label: 'Legal entity' }),
    establishment: f.ref('establishments', { onDelete: 'nullify', label: 'Establishment', description: 'Empty: the legal entity as one establishment.' }),
    validFrom: f.date({ required: true, label: 'Term from' }),
    validTo: f.date({ label: 'Term until', description: 'The last day; empty: open.' }),
    members: f.people({ label: 'Members', description: 'Accounts of the members in the workspace.' }),
    readerApps: readerApps(),
  },
})

/**
 * One working relationship of a person with one legal entity. A rehire, a
 * move to another legal entity or a change of relationship is a new
 * employment linked to the one before. Team, manager, location, job title
 * and cost centre are the values of the org assignment valid today. Why
 * someone left, when notice came and whether it is regretted are for HR only:
 * managers and the person see the last working day, never the reason.
 */
export const employments = defineCollection({
  label: 'Employments', titles: { de: 'Beschäftigungen', pl: 'Zatrudnienia', nb: 'Ansettelser' },
  classification: 'personal',
  // Not inherited from the person: managers read only the employments that run, never past ones (data minimisation).
  // Why and how someone leaves (the sensitive fields) is for HR with the exits right only.
  access: { read: [...TEAM_HR, 'field:viewers', 'field:readerApps'], write: [...TEAM_HR], sensitive: [...HR, 'field:exitHr'] },
  unique: [['legalEntity', 'personnelNumber']],
  // Terms of one employment the company keeps beyond these (a pay scale group, a company car).
  custom: true,
  fields: {
    employee: f.ref('employees', { required: true, label: 'Person' }),
    legalEntity: f.ref('legalEntities', { required: true, label: 'Legal entity' }),
    personnelNumber: f.string({ maxLength: 40, search: true, label: 'Personnel number', description: 'Unique within the legal entity.' }),
    relationship: f.enum(RELATIONSHIPS, { required: true, label: 'Relationship' }),
    startDate: f.date({ required: true, label: 'Start' }),
    seniorityDate: f.date({ label: 'Counts from', description: 'Seniority date, when it differs from the start.', access: CONTRACT_TERMS }),
    leaveSeniorityFrom: f.date({
      label: 'Leave seniority counts from',
      description: 'The day from which the person’s leave seniority counts as one unbroken stretch: the start, moved back by the periods HR credits from proofs (earlier jobs, school, periods proved through ZUS in Poland). N years are reached N years after it; HR Leave reads it, never the proofs (PQ3).',
      access: LEAVE_FACTS,
    }),
    probationEndDate: f.date({ label: 'Probation ends' }),
    probationOutcome: f.enum(PROBATION_OUTCOMES, { label: 'Probation', description: 'passed, or ended by an exit within it; set by HR Core when probation is over, HR may correct it.' }),
    contractEndDate: f.date({ label: 'Contract ends', description: 'For fixed-term contracts. Without an extension the employment ends then; HR Core records that exit two weeks before.' }),
    fixedTermWithReason: f.boolean({ label: 'Objective reason', description: 'The fixed term has an objective reason (§ 14 (1) TzBfG); without one HR Core warns about the limits of § 14 (2).', access: CONTRACT_TERMS }),
    contractExtensions: f.number({ min: 0, max: 100, label: 'Extensions', description: 'How often the contract end moved later while the employment ran.', access: CONTRACT_TERMS }),
    zusReported: f.boolean({ label: 'ZUS OSW and RIA filed', description: 'Poland: for an employment that began 1999–2018, the employer filed the ZUS OSW statement and RIA reports, so its file is kept 10 years instead of 50.', access: CONTRACT_TERMS }),
    zusReportedOn: f.date({ label: 'ZUS RIA filed on', description: 'Poland, employments that began 1999–2018: the day the RIA report was filed; the file is kept 10 years from the end of that year (PL32). Empty: from the end of the exit year.', access: CONTRACT_TERMS }),
    contractKind: f.enum(CONTRACT_KINDS, { label: 'Kind of contract', description: 'indefinite, fixed-term or trial (Poland’s separate trial contract); empty: fixed-term with a contract end, else indefinite.', access: CONTRACT_TERMS }),
    exitDate: f.date({ label: 'Ends', description: 'The last day of the employment, set when someone leaves; the employment is leaving until then and left the day after.' }),
    lastWorkingDay: f.date({ label: 'Last working day', description: 'When it is before the end, e.g. while released from work until the contract ends; empty means the end.' }),
    exitType: f.enum(EXIT_TYPES, { label: 'Exit type', sensitive: 'personal' }),
    noticeReceivedOn: f.date({ label: 'Notice received', sensitive: 'personal' }),
    exitReason: f.string({ maxLength: 200, label: 'Exit reason', sensitive: 'personal' }),
    exitMode: f.enum(PL_EXIT_MODES, { label: 'Polish exit mode', sensitive: 'personal', description: 'Poland: how the employment ends as the work certificate states it (agreement, notice by either side, without notice, expiry of the term, expiry in law, transfer).' }),
    exitLegalBasis: f.string({ maxLength: 100, label: 'Legal basis of the exit', sensitive: 'personal', description: 'Poland: the provision the work certificate names, e.g. art. 30 § 1 pkt 2 KP; proposed from the mode, HR checks it.' }),
    regretted: f.boolean({ label: 'Regretted', description: 'The company would have liked the person to stay.', sensitive: 'personal' }),
    previous: f.ref('employments', { onDelete: 'nullify', label: 'Follows', description: 'The employment of the same person this one follows.' }),
    team: f.ref('teams', { label: 'Team' }),
    manager: f.ref('employees', { label: 'Manager' }),
    location: f.ref('locations', { label: 'Location' }),
    workMode: f.enum(WORK_MODES, { label: 'Works', description: 'office, hybrid or remote; from the org assignment valid today.' }),
    jobTitle: f.string({ maxLength: 200, search: true, label: 'Job title' }),
    job: f.ref('jobTitles', { onDelete: 'nullify', label: 'Job', description: 'The job of the catalog the job title names, from the org entry valid today.' }),
    costCenter: f.string({ maxLength: 40, label: 'Cost centre', description: 'With costs split across cost centres (costShares of the org entry), the one with the largest share.' }),
    dottedLineManager: f.ref('employees', { onDelete: 'nullify', label: 'Dotted-line manager', description: 'A second manager who sees the person like the line manager and approves nothing by default.' }),
    jobDescription: f.text({ maxLength: 4000, label: 'Job description', description: 'What the person does, as the written statement of terms (NachwG) names it.' }),
    collectiveAgreement: f.string({ maxLength: 200, label: 'Collective agreement', description: 'The collective or works agreement that applies, if any.', access: CONTRACT_TERMS }),
    executive: f.boolean({ label: 'Executive (§ 5(3) BetrVG)', description: 'Germany: the person is an executive (leitende/r Angestellte/r) under § 5(3) BetrVG, so the works council does not represent them; e.g. they ask the employer for pay information, not the works council (§ 13(4) EntgTranspG). HR decides; empty means no.', access: CONTRACT_TERMS }),
    state: f.enum(EMPLOYMENT_STATES, { required: true, label: 'State', description: 'hired, active, leaving or left; follows the start and exit dates.' }),
    viewers: f.people({ label: 'Visible to', description: 'The person, and while the employment runs their managers; kept by HR Core.' }),
    account: f.person({ label: 'Account of the person', description: 'The Openbase account of the person employed; kept by HR Core.' }),
    teamHr: f.people({ label: 'HR of this employment', description: 'Members of the HR teams that cover this employment; kept by HR Core.' }),
    exitHr: f.people({ label: 'HR for exits', description: 'Members of the HR teams covering this employment that have the exits right; kept by HR Core.' }),
    readerApps: readerApps(),
    syncedOf: syncedOf(),
  },
  lifecycle: {
    field: 'state',
    initial: 'hired',
    transitions: {
      start: { from: ['hired'], to: 'active', label: 'Started', by: ['app'] },
      leave: { from: ['hired', 'active'], to: 'leaving', label: 'Exit recorded', by: ['app'] },
      end: { from: ['leaving'], to: 'left', label: 'Left', by: ['app'] },
      stay: { from: ['leaving'], to: 'active', label: 'Exit taken back', by: ['app'] },
    },
    // No final state: nothing moves an employment out of left, and HR Core's actions refuse to change one, but erasure after the retention period must still reach it.
  },
})

/**
 * Dated org assignments: the team, manager, location, job title and cost
 * centre of an employment from `validFrom`. The one valid today is copied
 * onto the employment, on the day it takes effect.
 */
export const orgAssignments = defineCollection({
  label: 'Org assignments', titles: { de: 'Organisationszuordnungen', pl: 'Przypisania organizacyjne', nb: 'Organisasjonstilknytninger' },
  classification: 'personal',
  access: { read: [...HR], write: [...HR], inherit: ['employment'] },
  unique: [['employment', 'validFrom']],
  fields: {
    employment: f.ref('employments', { required: true, label: 'Employment' }),
    validFrom: f.date({ required: true, label: 'From' }),
    validTo: f.date({ label: 'Until' }),
    team: f.ref('teams', { label: 'Team' }),
    manager: f.ref('employees', { label: 'Manager' }),
    location: f.ref('locations', { label: 'Location' }),
    workMode: f.enum(WORK_MODES, { label: 'Works', description: 'office, hybrid or remote.' }),
    jobTitle: f.string({ maxLength: 200, label: 'Job title' }),
    job: f.ref('jobTitles', { onDelete: 'nullify', label: 'Job', description: 'The job of the catalog: set when the job title is one of the list.' }),
    costCenter: f.string({ maxLength: 40, label: 'Cost centre', description: 'With costs split across cost centres (costShares), the one with the largest share.' }),
    dottedLineManager: f.ref('employees', { onDelete: 'nullify', label: 'Dotted-line manager' }),
    writeKey: writeKey(),
    costShares: f.json<string[]>({ label: 'Cost centre split', description: 'A copy of the split in the costShares collection, as org-assignment@1 shares it: "code=share" per cost centre, largest first, e.g. ["4100=60", "4200=40"]; empty without a split. Written only with the split.' }),
  },
})

export const workingTimeTemplates = defineCollection({
  label: 'Working-time templates', titles: { de: 'Arbeitszeitvorlagen', pl: 'Szablony czasu pracy', nb: 'Arbeidstidsmaler' },
  classification: 'internal',
  access: { read: ['members', 'app'], write: [...HR] },
  fields: {
    name: f.string({ required: true, maxLength: 100, label: 'Name', description: 'e.g. Full time 40 h or Part time 20 h.' }),
    kind: f.enum(WORKING_TIME_KINDS, { required: true, label: 'Kind' }),
    hoursMon: hours('Monday'),
    hoursTue: hours('Tuesday'),
    hoursWed: hours('Wednesday'),
    hoursThu: hours('Thursday'),
    hoursFri: hours('Friday'),
    hoursSat: hours('Saturday'),
    hoursSun: hours('Sunday'),
    weeks: f.number({ min: 1, max: 8, integer: true, label: 'Weeks', description: 'How many weeks the model repeats over, e.g. 2 for an early and a late week; week 1 is the weekday fields, the others are templateWeeks.' }),
    leaveEntitlement: f.number({ min: 0, max: 366, label: 'Leave days a year' }),
    legalEntity: f.ref('legalEntities', { onDelete: 'nullify', label: 'Legal entity', description: 'Empty: offered for every legal entity; set: only for people of this one, e.g. a Polish full-time week for the sp. z o.o.' }),
    isDefault: f.boolean({ label: 'Default', description: 'Proposed when hiring; a hire without a template gets this one. At most one default per legal entity, and one for every legal entity; a legal entity’s own comes first.' }),
  },
})

/** Dated working time of an employment: hours per weekday from `validFrom`, repeating over several weeks when `weeks` says so, and the contractual leave days. */
export const workingTimes = defineCollection({
  label: 'Working time', titles: { de: 'Arbeitszeit', pl: 'Czas pracy', nb: 'Arbeidstid' },
  classification: 'personal',
  access: { read: [...HR], write: [...HR], inherit: ['employment'] },
  unique: [['employment', 'validFrom']],
  fields: {
    employment: f.ref('employments', { required: true, label: 'Employment' }),
    validFrom: f.date({ required: true, label: 'From' }),
    validTo: f.date({ label: 'Until' }),
    template: f.ref('workingTimeTemplates', { onDelete: 'nullify', label: 'From template' }),
    model: f.string({ maxLength: 100, label: 'Model', description: 'Name of the working-time model, e.g. Full time 40 h.' }),
    kind: f.enum(WORKING_TIME_KINDS, { required: true, label: 'Kind' }),
    hoursMon: hours('Monday'),
    hoursTue: hours('Tuesday'),
    hoursWed: hours('Wednesday'),
    hoursThu: hours('Thursday'),
    hoursFri: hours('Friday'),
    hoursSat: hours('Saturday'),
    hoursSun: hours('Sunday'),
    weeks: f.number({ min: 1, max: 8, integer: true, label: 'Weeks', description: 'How many weeks the model repeats over; week 1 is the weekday fields, the others are workingTimeWeeks.' }),
    rotationFrom: f.date({ label: 'Week 1 from', description: 'The week (Monday to Sunday) of this day is week 1 of the pattern; default: the start of this entry.' }),
    weeklyHours: f.number({ min: 0, max: 168, label: 'Hours a week', description: 'Averaged over the weeks of a repeating model.' }),
    daysPerWeek: f.number({ min: 0, max: 7, label: 'Days a week', description: 'Days with hours, averaged over the weeks of a repeating model; the base for prorating leave.' }),
    fullTimeHours: f.number({ min: 1, max: 80, label: 'Full time', description: 'The full-time week this entry was set against: the location’s, else the legal entity’s, else 40.' }),
    fte: f.number({ min: 0, max: 5, label: 'FTE', description: 'Hours a week ÷ full time, to two decimals.' }),
    statutoryLeave: f.number({ min: 0, max: 30, label: 'German statutory leave days', description: 'Germany’s minimum under § 3 BUrlG for the days worked a week: 24 working days for six days, 20 for five. Only a hint for legal entities in Germany: the person page hides it elsewhere, and HR Leave computes each country’s statutory part itself (PQ2).' }),
    leaveEntitlement: f.number({ min: 0, max: 366, label: 'Leave days a year' }),
  },
})

const payHr = () => f.people({ label: 'HR with pay', description: 'Members of the HR teams covering this person that have the pay right; kept by HR Core.' })
const payManagers = () => f.people({ label: 'Managers who see pay', description: 'The line manager, or everyone above, while the employment runs and its legal entity lets them; kept by HR Core.' })
const payAccount = () => f.person({ label: 'Account of the person', description: 'The person’s Openbase account, so they read their own pay; kept by HR Core.' })
const payApps = () => f.apps({ label: 'Apps that read pay', description: 'Apps HR lets read this pay as themselves; kept by HR Core from readerGrants.payApps.' })

/**
 * Dated base pay of an employment (ADR 0007 §3): a monthly or yearly salary
 * or an hourly wage from `validFrom`, until the next entry. Shared as
 * `compensation@1`. The person and HR with the pay right read it, managers
 * only as their legal entity says (`payForManagers`), and an app as itself
 * only once HR names it among the apps that read pay (`readerGrants.payApps`).
 */
export const payEntries = defineCollection({
  label: 'Base pay', titles: { de: 'Grundvergütung', pl: 'Wynagrodzenie zasadnicze', nb: 'Grunnlønn' },
  classification: 'personal',
  access: { read: [...PAY], write: [...HR, 'field:payHr'] },
  unique: [['employment', 'validFrom']],
  fields: {
    // Not required: deleting a person takes the link with them, also for HR who may not read pay, and HR Core drops the entry right after.
    employment: f.ref('employments', { onDelete: 'nullify', label: 'Employment' }),
    validFrom: f.date({ required: true, label: 'From' }),
    validTo: f.date({ label: 'Until' }),
    amount: f.money({ required: true, label: 'Amount', description: 'Gross, per interval.' }),
    interval: f.enum(PAY_INTERVALS, { required: true, label: 'Per', description: 'month or year for a salary, hour for an hourly wage.' }),
    paymentsPerYear: f.number({ min: MIN_PAYMENTS, max: MAX_PAYMENTS, integer: true, label: 'Salaries a year', description: `For a monthly salary: ${MIN_PAYMENTS}, or more with a 13th or 14th month salary.` }),
    reason: f.enum(PAY_REASONS, { label: 'Reason' }),
    note: f.text({ maxLength: 1000, label: 'Note' }),
    writeKey: writeKey(),
    account: payAccount(),
    payHr: payHr(),
    payManagers: payManagers(),
    payApps: payApps(),
  },
})

/**
 * Pay beyond the base: an allowance, a benefit in kind or a company car paid
 * every month, quarter, half year or year from `validFrom` (until `validTo`),
 * or a bonus, a commission or a special payment paid once on `validFrom`.
 * Read like the base pay; shared as `pay-component@1`.
 */
export const payComponents = defineCollection({
  label: 'Pay components', titles: { de: 'Vergütungsbestandteile', pl: 'Składniki wynagrodzenia', nb: 'Lønnskomponenter' },
  classification: 'personal',
  access: { read: [...PAY], write: [...HR, 'field:payHr'] },
  fields: {
    // Not required, like the base pay's: HR Core drops a component whose employment is gone.
    employment: f.ref('employments', { onDelete: 'nullify', label: 'Employment' }),
    kind: f.enum(COMPONENT_KINDS, { required: true, label: 'Kind' }),
    name: f.string({ maxLength: 100, label: 'Name', description: 'e.g. Job ticket or Christmas bonus 2026.' }),
    amount: f.money({ required: true, label: 'Amount', description: 'Gross; for a benefit in kind or a company car its taxable value. For a component given as a percent, kept by HR Core.' }),
    percent: f.number({ min: MIN_PERCENT, max: MAX_PERCENT, label: 'Percent of base pay', description: 'When set, the amount is this percent of a month of base pay on the day it is due (a yearly salary / 12, an hourly wage × weekly hours × 52 / 12), kept current by HR Core.' }),
    recurrence: f.enum(RECURRENCES, { required: true, label: 'Paid', description: 'monthly, quarterly, half-yearly, yearly or once; a quarterly, half-yearly or yearly one is paid in the month of validFrom and every 3, 6 or 12 months after.' }),
    validFrom: f.date({ required: true, label: 'From', description: 'For a one-time payment the day it is paid.' }),
    validTo: f.date({ label: 'Until', description: 'The day a recurring component ends; payments due after it are not made. Empty: until further notice.' }),
    note: f.text({ maxLength: 1000, label: 'Note' }),
    writeKey: writeKey(),
    account: payAccount(),
    payHr: payHr(),
    payManagers: payManagers(),
    payApps: payApps(),
  },
})

/** Week 2 and on of a working-time template that repeats over several weeks. */
export const templateWeeks = defineCollection({
  label: 'Template weeks', titles: { de: 'Vorlagewochen', pl: 'Tygodnie wzorcowe', nb: 'Malsuker' },
  classification: 'internal',
  access: { read: ['members', 'app'], write: [...HR] },
  unique: [['template', 'week']],
  fields: {
    template: f.ref('workingTimeTemplates', { required: true, label: 'Template' }),
    week: f.number({ required: true, min: 2, max: 8, integer: true, label: 'Week' }),
    hoursMon: hours('Monday'),
    hoursTue: hours('Tuesday'),
    hoursWed: hours('Wednesday'),
    hoursThu: hours('Thursday'),
    hoursFri: hours('Friday'),
    hoursSat: hours('Saturday'),
    hoursSun: hours('Sunday'),
  },
})

/** Week 2 and on of a working-time entry that repeats over several weeks; read and written like the entry. */
export const workingTimeWeeks = defineCollection({
  label: 'Working-time weeks', titles: { de: 'Arbeitszeitwochen', pl: 'Tygodnie czasu pracy', nb: 'Arbeidstidsuker' },
  classification: 'personal',
  access: { read: [...HR], write: [...HR], inherit: ['workingTime'] },
  unique: [['workingTime', 'week']],
  fields: {
    workingTime: f.ref('workingTimes', { required: true, label: 'Working time' }),
    week: f.number({ required: true, min: 2, max: 8, integer: true, label: 'Week' }),
    hoursMon: hours('Monday'),
    hoursTue: hours('Tuesday'),
    hoursWed: hours('Wednesday'),
    hoursThu: hours('Thursday'),
    hoursFri: hours('Friday'),
    hoursSat: hours('Saturday'),
    hoursSun: hours('Sunday'),
  },
})

/**
 * Costs of an org entry split across several cost centres: one share in
 * percent each, together 100. The entry's cost centre is the one with the
 * largest share. Read and written like the entry.
 */
export const costShares = defineCollection({
  label: 'Cost centre shares', titles: { de: 'Kostenstellenanteile', pl: 'Udziały centrów kosztów', nb: 'Kostnadsstedsandeler' },
  classification: 'personal',
  access: { read: [...HR], write: [...HR], inherit: ['assignment'] },
  unique: [['assignment', 'code']],
  fields: {
    assignment: f.ref('orgAssignments', { required: true, label: 'Org entry' }),
    code: f.string({ required: true, maxLength: 40, label: 'Cost centre' }),
    share: f.number({ required: true, min: 0.01, max: 100, label: 'Share', description: 'Percent of the costs, up to two decimals.' }),
  },
})

/**
 * The company's own days: closed, a half day such as 24 December, or a
 * working day on a public holiday that does not apply at a location. For one
 * location, or for all when `location` is empty; once, or every year on the
 * same date from the year of `date` on.
 */
export const companyDays = defineCollection({
  label: 'Company days', titles: { de: 'Betriebliche Tage', pl: 'Dni firmowe', nb: 'Firmadager' },
  classification: 'internal',
  access: { read: ['members', 'app'], write: [...HR] },
  fields: {
    date: f.date({ required: true, label: 'Date' }),
    name: f.string({ required: true, maxLength: 200, label: 'Name' }),
    workShare: f.number({ required: true, min: 0, max: 1, label: 'Share worked', description: '0: closed, 0.5: a half day, 1: a normal working day (also on a public holiday).' }),
    location: f.ref('locations', { label: 'Location', description: 'Empty: every location.' }),
    yearly: f.boolean({ label: 'Every year', description: 'Repeats every year from the year of its date on: on the same date, e.g. 24 December, or by `rule`.' }),
    rule: f.enum(DAY_RULES, { label: 'Repeats as', description: 'weekday: the nth weekday of a month (e.g. the first Friday of December); easter: days from Easter Sunday (e.g. -2 for Good Friday). Empty: the same date.' }),
    month: f.number({ min: 1, max: 12, integer: true, label: 'Month', description: 'For rule weekday.' }),
    weekday: f.number({ min: 0, max: 6, integer: true, label: 'Weekday', description: 'For rule weekday: 0 Sunday to 6 Saturday.' }),
    nth: f.number({ min: -1, max: 5, integer: true, label: 'Which', description: 'For rule weekday: 1 to 5, or -1 for the last.' }),
    easterOffset: f.number({ min: -70, max: 70, integer: true, label: 'Days from Easter', description: 'For rule easter.' }),
    lastYear: f.number({ min: 1990, max: 2200, integer: true, label: 'Last year', description: 'A repeating day ends after this year.' }),
  },
})

/**
 * Private details of a person: only the person and HR read them. Never part
 * of employee@1 (ADR 0007); what payroll needs is shared as
 * `personal-details@1` with the same readers, and every read is logged.
 */
export const personalDetails = defineCollection({
  label: 'Personal details', titles: { de: 'Persönliche Daten', pl: 'Dane osobowe', nb: 'Personopplysninger' },
  classification: 'personal',
  // No owner: an owner would default to whoever creates the record, and HR creates it for people without an account yet.
  // The app reads them too: its daily run applies planned address changes and reminds HR of expiring work permits.
  // Who reads them is this access, not the contract: a reader added here later (an app HR names) needs no new version of personal-details@1.
  access: { read: [...PRIVATE], write: [...PRIVATE], sensitive: [...PRIVATE] },
  // Every read is logged (who, through what, which records), never a value; payroll reads them through personal-details@1.
  guarantees: { reads: 'logged' },
  unique: [['employee']],
  // Private details the company asks for beyond these (a T-shirt size, dietary needs); the person fills them in like the others.
  custom: true,
  fields: {
    employee: f.ref('employees', { required: true, label: 'Person' }),
    person: f.person({ label: 'Account', description: 'The person’s account, so they read and change their own details.' }),
    dateOfBirth: f.date({ sensitive: 'personal', label: 'Date of birth' }),
    birthName: f.string({ maxLength: 100, sensitive: 'personal', label: 'Birth name' }),
    namePrefix: f.string({ maxLength: 20, sensitive: 'personal', label: 'Name prefix', description: 'Part of the last name written before it and sorted apart, e.g. von or van der (DATEV Namensvorsatz).' }),
    nameSuffix: f.string({ maxLength: 20, sensitive: 'personal', label: 'Name suffix', description: 'A title of nobility or similar added to the name, e.g. Freiherr or Gräfin (DATEV Namenszusatz).' }),
    birthPlace: f.string({ maxLength: 100, sensitive: 'personal', label: 'Place of birth' }),
    birthCountry: f.string({ maxLength: 2, sensitive: 'personal', label: 'Country of birth', description: 'ISO country code, e.g. DE.' }),
    gender: f.enum(GENDERS, { sensitive: 'personal', label: 'Gender', description: 'female, male, diverse or not stated.' }),
    nationality: f.string({ maxLength: 2, sensitive: 'personal', label: 'Nationality', description: 'ISO country code, e.g. DE.' }),
    nationalIdType: f.enum(NATIONAL_ID_TYPES, { sensitive: 'personal', label: 'National identifier type', description: 'Which identifier nationalId holds; follows the country of the person’s legal entities, e.g. pesel for Poland.' }),
    nationalId: f.string({ maxLength: 40, sensitive: 'personal', label: 'National identifier', description: 'The person’s national identification number of the type in nationalIdType, checked as that type requires. Shared only through personal-details@1; never in a log, a count or an approval request.' }),
    privateAddress: f.text({ maxLength: 500, sensitive: 'personal', label: 'Street', description: 'Street and number of the private address.' }),
    privatePostalCode: f.string({ maxLength: 20, sensitive: 'personal', label: 'Postal code' }),
    privateCity: f.string({ maxLength: 100, sensitive: 'personal', label: 'City' }),
    privateCountry: f.string({ maxLength: 2, sensitive: 'personal', label: 'Country', description: 'ISO country code, e.g. DE.' }),
    privateEmail: f.string({ maxLength: 320, sensitive: 'personal', label: 'Private email' }),
    privatePhone: f.string({ maxLength: 40, sensitive: 'personal', label: 'Private phone' }),
    emergencyContact: f.text({ maxLength: 500, sensitive: 'personal', label: 'Emergency contact', description: 'Name, relation and phone number.' }),
    workPermit: f.string({ maxLength: 200, sensitive: 'personal', label: 'Work permit', description: 'Kind of residence or work permit, for people who need one.' }),
    workPermitValidUntil: f.date({ sensitive: 'personal', label: 'Work permit valid until', description: 'HR is reminded three months before.' }),
    disabilityDegree: f.number({ min: 20, max: 100, sensitive: 'health', label: 'Degree of disability', description: 'GdB, 20 to 100; 50 or more is a severe disability.' }),
    disabilityEqualStatus: f.boolean({ sensitive: 'health', label: 'Equal status', description: 'Treated as severely disabled by decision of the employment agency (§ 2 (3) SGB IX).' }),
    disabilityValidUntil: f.date({ sensitive: 'health', label: 'Disability valid until' }),
    disabilitySince: f.date({ sensitive: 'health', label: 'Disability recognised on', description: 'The day the degree of disability was recognised, as the decision states it.' }),
    disabilityClassPl: f.enum(PL_DISABILITY_CLASSES, { sensitive: 'health', label: 'Degree of disability (Poland)', description: 'mild, moderate or severe (lekki, umiarkowany, znaczny), for someone employed in Poland.' }),
    shareBirthday: f.boolean({ label: 'Share birthday', description: 'The person agrees that colleagues see day and month of their birthday; only the person turns it on.' }),
    privateHr: privateHr(),
  },
})

/**
 * The company directory everyone in the workspace reads, for the org chart:
 * name, job title, team, location and manager of each person who works here,
 * nothing else. HR Core writes it from people and employments. The name is copied
 * because people without an Openbase account have no name in the OS; HR Core
 * rewrites it whenever the person changes.
 */
export const directory = defineCollection({
  label: 'Directory', titles: { de: 'Verzeichnis', pl: 'Katalog', nb: 'Katalog' },
  classification: 'personal',
  access: { read: ['members', 'app'], write: ['app'] },
  unique: [['employee']],
  fields: {
    // Not required: a person HR deletes takes the entry's link with them, and HR Core drops the entry right after.
    employee: f.ref('employees', { onDelete: 'nullify', label: 'Person' }),
    account: f.person({ label: 'Openbase account' }),
    name: f.string({ required: true, maxLength: 200, search: true, label: 'Name' }),
    jobTitle: f.string({ maxLength: 200, label: 'Job title' }),
    team: f.ref('teams', { label: 'Team' }),
    manager: f.ref('employees', { label: 'Manager' }),
    relationship: f.enum(RELATIONSHIPS, { label: 'Relationship', description: 'Shown in the org chart when it is not employee, e.g. managing director.' }),
    location: f.ref('locations', { label: 'Location', description: 'Where the person works, for the org chart’s filter.' }),
    hidden: f.boolean({ label: 'Hidden in the org chart', description: 'HR took the card out of the org chart; their reports show under their manager.' }),
  },
})

/**
 * HR's notes about a person: a conversation, an agreement, something to keep
 * in mind. HR only, never the person or their managers; deleted with the
 * person or when HR reduces a former person to the small record.
 */
export const notes = defineCollection({
  label: 'HR notes', titles: { de: 'HR-Notizen', pl: 'Notatki HR', nb: 'HR-notater' },
  classification: 'personal',
  access: { read: [...TEAM_HR], write: [...TEAM_HR] },
  fields: {
    employee: f.ref('employees', { required: true, label: 'Person' }),
    text: f.text({ required: true, maxLength: 4000, label: 'Note' }),
    teamHr: teamHr(),
  },
})

/**
 * Kinds of documents in the personnel file. A category decides who besides
 * HR sees its documents: the person (and whether they add their own), their
 * managers, and for health data only HR with the personal-details right. It
 * may keep its documents shorter or longer than the person's record.
 * Everyone reads the categories, so the person sees what their file holds.
 */
export const documentCategories = defineCollection({
  label: 'Document categories', titles: { de: 'Dokumentkategorien', pl: 'Kategorie dokumentów', nb: 'Dokumentkategorier' },
  classification: 'internal',
  access: { read: ['members', 'app'], write: [...HR] },
  unique: [['system']],
  fields: {
    system: f.enum(SYSTEM_CATEGORIES, { label: 'System category', description: 'One of the categories every workspace starts with; empty for categories HR added.' }),
    name: f.string({ maxLength: 100, label: 'Name', description: 'Empty for a system category shows its name in each person’s language.' }),
    person: f.enum(PERSON_ACCESS, { required: true, label: 'The person', description: 'none: only HR (and managers when allowed); read: the person sees these documents in their file; upload: they also add their own.' }),
    managers: f.boolean({ label: 'Managers see them' }),
    health: f.boolean({ label: 'Health data', description: 'Only HR with the personal-details right, never managers.' }),
    retentionYears: f.number({ integer: true, min: 0, max: MAX_DOCUMENT_RETENTION_YEARS, label: 'Keep for (years)', description: 'Empty: the documents go when the person is reduced to the small record.' }),
    retentionFrom: f.enum(RETENTION_FROM, { label: 'Counted from', description: 'exit: the end of the year the person left; document: the end of the document’s year.' }),
    archived: f.boolean({ label: 'Archived', description: 'Takes no new documents; the ones filed stay.' }),
    position: f.number({ integer: true, min: 0, max: 1000, label: 'Order' }),
    expiryNoticeDays: f.number({ integer: true, min: 0, max: 365, label: 'Remind before expiry (days)', description: 'How many days before a document’s valid-until date its readers are reminded; empty: 60.' }),
    part: f.enum(FILE_PARTS, { label: 'Part in a Polish file', description: 'a to e: the part of a Polish personnel file its documents go to by default; empty: a system category’s own default, else outside the parts.' }),
  },
})

/**
 * The personnel file: one document of a person, in a category, with the
 * SHA-256 of its bytes. Revision-safe, so every change and deletion stays
 * provable. HR Core names who reads it on the record from the category, the
 * person's account, their managers and the HR teams covering them (`readers`,
 * `hr`), so the platform enforces it.
 */
export const personnelDocuments = defineCollection({
  label: 'Personnel file', titles: { de: 'Personalakte', pl: 'Akta osobowe', nb: 'Personalmappe' },
  classification: 'personal',
  writes: 'actions',
  // Readers write only through HR Core's actions, which let the person confirm reading and nothing else.
  access: { read: [...HR, 'field:hr', 'field:readers'], write: [...HR, 'field:hr', 'field:addedBy', 'field:readers'] },
  guarantees: { revision: true },
  fields: {
    // Deleting a person deletes their documents first; a person with documents marked keep is not deleted.
    employee: f.ref('employees', { required: true, onDelete: 'restrict', label: 'Person' }),
    category: f.ref('documentCategories', { required: true, onDelete: 'restrict', label: 'Category' }),
    title: f.string({ required: true, maxLength: 200, search: true, label: 'Title' }),
    date: f.date({ required: true, label: 'Date', description: 'The document’s own date, e.g. when a contract was signed; retention by document counts from its year.' }),
    comment: f.text({ maxLength: 2000, label: 'Comment' }),
    file: f.file({ required: true, maxSizeMb: 25, label: 'File' }),
    sha256: f.string({ required: true, maxLength: 64, label: 'SHA-256 of the file', description: 'Proves the bytes, not only the reference, in the revision-safe history.' }),
    addedBy: f.person({ label: 'Added by' }),
    source: f.enum(DOCUMENT_SOURCES, { required: true, label: 'From', description: 'hr, person (the person added it to their own file) or app.' }),
    acknowledge: f.boolean({ label: 'Confirm reading', description: 'The person is asked to confirm they read it.' }),
    acknowledgedAt: f.datetime({ label: 'Read on', description: 'When the person confirmed they read it.' }),
    keep: f.boolean({ label: 'Keep', description: 'Kept beyond its retention period, e.g. for a legal dispute; the person is not deleted while one is kept.' }),
    keepReason: f.string({ maxLength: 300, label: 'Why it is kept' }),
    validUntil: f.date({ label: 'Valid until', description: 'When the document expires, e.g. a work permit or a first-aid certificate; its readers are reminded before and after.' }),
    reviewedAt: f.datetime({ label: 'Reviewed on', description: 'When HR accepted a document the person added themself.' }),
    reviewedBy: f.person({ label: 'Reviewed by' }),
    part: f.enum(FILE_PARTS, { label: 'Part of the file', description: 'Poland: a recruitment and medical checks, b start and course of the employment, c its end, d disciplinary penalties, e sobriety checks (art. 94 pkt 9a KP); empty outside the parts.' }),
    kind: f.string({ maxLength: 8, label: 'Kind in a Polish file', description: 'The code of the regulation on employee documentation: the part, a sub-part number and for B, C and E the letter of § 3 (Bb the employment contract), or a § 6 code outside the parts (6pkt3 the pay card); empty: the part’s or the category’s default.' }),
    readers: f.people({ label: 'Who reads it besides HR', description: 'The person and their managers, as the category allows; kept by HR Core.' }),
    hr: f.people({ label: 'HR who see it', description: 'Members of the HR teams covering the person, only those with the personal-details right for health data; kept by HR Core.' }),
  },
})

/**
 * Statements of the essential terms HR still owes (§ 3 and § 5 NachwG, art.
 * 29 § 3² KP): a change HR Core noticed in pay, working time, leave, job,
 * place, fixed term or probation, due on the day it takes effect, or a
 * person's request, due within seven days. Open until HR gives the
 * statement; the daily run reminds them. Only HR reads them (`hr`).
 */
export const termChanges = defineCollection({
  label: 'Statements owed', titles: { de: 'Ausstehende Erklärungen', pl: 'Należne oświadczenia', nb: 'Skyldige erklæringer' },
  classification: 'personal',
  writes: 'actions',
  access: { read: [...HR, 'field:hr'], write: [...HR, 'field:hr'] },
  fields: {
    // Deleting an employment or reducing the person removes them first.
    employment: f.ref('employments', { required: true, onDelete: 'restrict', label: 'Employment' }),
    employee: f.ref('employees', { required: true, onDelete: 'restrict', label: 'Person' }),
    kind: f.enum(TERM_CHANGE_KINDS, { required: true, label: 'Kind', description: 'change: a term changed; request: the person asked for the statement (§ 5 NachwG).' }),
    items: f.json<string[]>({ label: 'Terms changed', description: 'The items of the statement that changed.' }),
    effectiveOn: f.date({ label: 'Takes effect', description: 'For a change: the first day of the changed terms.' }),
    receivedOn: f.date({ label: 'Asked on', description: 'For a request.' }),
    dueOn: f.date({ required: true, label: 'Due on' }),
    dueRestOn: f.date({ label: 'Rest due on', description: 'For a request: the items beyond § 2 (1) 1–10, a month after it.' }),
    statedOn: f.date({ label: 'Given on', description: 'When the statement was given; empty while it is owed, or when it was given outside Openbase on a day HR does not know.' }),
    // Only HR says so, per change or for employments up to a date: nothing owed is closed by itself.
    givenOutside: f.boolean({ label: 'Given outside Openbase', description: 'HR recorded that the statement was given outside Openbase, e.g. before the company used it.' }),
    closedBy: f.person({ label: 'Recorded by', description: 'Who marked the statement given, in Openbase or outside it.' }),
    closedAt: f.datetime({ label: 'Recorded at', description: 'When it was marked given.' }),
    hr: f.people({ label: 'HR who see it', description: 'Members of the HR teams covering the person; kept by HR Core.' }),
  },
})

/**
 * Proceedings a Polish file is or may be evidence in (art. 94⁵ § 2 KP, as
 * read here): from when HR learned of them, when they ended with a final
 * decision, and when HR told the former employee they may collect the file.
 * While one is open, or its person was not told yet, nothing of the file
 * goes. Only HR of the person reads them (`hr`).
 */
export const fileHolds = defineCollection({
  label: 'Proceedings holding a file', titles: { de: 'Verfahren mit einer Datei', pl: 'Postępowania z plikiem', nb: 'Saker som holder en fil' },
  classification: 'personal',
  writes: 'actions',
  access: { read: [...HR, 'field:hr'], write: [...HR, 'field:hr'] },
  fields: {
    // Deleting the person removes them first, which a hold refuses while it holds.
    employee: f.ref('employees', { required: true, onDelete: 'restrict', label: 'Person' }),
    noticedOn: f.date({ required: true, label: 'Learned of it on' }),
    endedOn: f.date({ label: 'Ended on', description: 'The day the proceedings ended with a final decision; empty while they run.' }),
    toldOn: f.date({ label: 'Told about collecting on', description: 'When HR told the former employee they may collect the file within 30 days.' }),
    note: f.text({ maxLength: 1000, label: 'Note', description: 'Which proceedings, e.g. the court and the case number.' }),
    hr: f.people({ label: 'HR who see it', description: 'Members of the HR teams covering the person; kept by HR Core.' }),
  },
})

/**
 * Reminders HR sets up about one person, or for everyone who works here: on a
 * date, or days before or after a date HR Core keeps (birthday, work
 * anniversary, start, end of a fixed term, last day, end of probation, work
 * permit, a date field the workspace added). The daily run sends each one
 * once to HR, the manager, the person or the people named. Only HR of the
 * person reads them; for the birthday and the work permit only HR with the
 * personal-details right (`hr`, kept by HR Core).
 */
export const reminders = defineCollection({
  label: 'Reminders', titles: { de: 'Erinnerungen', pl: 'Przypomnienia', nb: 'Påminnelser' },
  classification: 'personal',
  access: { read: [...HR, 'field:hr'], write: [...HR, 'field:hr'] },
  fields: {
    employee: f.ref('employees', { label: 'Person', description: 'Empty: everyone who works here; only HR of the whole company sets those up.' }),
    title: f.string({ required: true, maxLength: 200, label: 'Reminder', description: 'What to do, e.g. Prepare the contract extension.' }),
    note: f.text({ maxLength: 2000, label: 'Note' }),
    about: f.enum(REMINDER_DATES, { required: true, label: 'Date', description: 'date: a fixed date; else a date of the person: birthday, anniversary, start, contractEnd, lastDay, probationEnd, workPermit or field (an added date field).' }),
    date: f.date({ label: 'On', description: 'For about date.' }),
    field: f.string({ maxLength: 80, label: 'Date field', description: 'For about field: the key of a date field the workspace added to people or employments.' }),
    daysBefore: f.number({ min: -365, max: 365, integer: true, label: 'Days before', description: 'Sent this many days before the date; negative after it, 0 on the day.' }),
    yearly: f.boolean({ label: 'Every year', description: 'Birthdays and anniversaries always come every year; a fixed date or a date field may too.' }),
    toHr: f.boolean({ label: 'HR', description: 'HR of the person.' }),
    toManager: f.boolean({ label: 'Manager' }),
    toPerson: f.boolean({ label: 'The person' }),
    people: f.people({ label: 'Also to' }),
    doneOn: f.date({ label: 'Done', description: 'A reminder marked done is not sent again.' }),
    hr: f.people({ label: 'HR who see it', description: 'Members of the HR teams covering the person, only those with the personal-details right for private dates; kept by HR Core.' }),
  },
})

/**
 * A request for a copy of a Polish personnel file, in full or of some parts,
 * from the person, a former employee or, after their death, their family
 * (§ 18 ust. 3 of the regulation on employee documentation, OP34): due 30
 * days after it came in. HR of the person records it and
 * marks it given; the daily run reminds them before it is due and while it
 * is late. Only HR reads them (`hr`, kept by HR Core).
 */
export const copyRequests = defineCollection({
  label: 'Copy requests', titles: { de: 'Kopieranfragen', pl: 'Prośby o kopię', nb: 'Kopiforespørsler' },
  classification: 'personal',
  writes: 'actions',
  access: { read: [...HR, 'field:hr'], write: [...HR, 'field:hr'] },
  fields: {
    // Reducing or deleting the person removes their requests first.
    employee: f.ref('employees', { required: true, onDelete: 'restrict', label: 'Person' }),
    receivedOn: f.date({ required: true, label: 'Received on' }),
    dueOn: f.date({ required: true, label: 'Due on', description: '30 days after it came in.' }),
    requester: f.string({ maxLength: 200, label: 'Asked by', description: 'Empty: the person themself; else the family member who asked after their death.' }),
    parts: f.json<string[]>({ label: 'Parts', description: 'The parts a to e asked for; empty: the whole file.' }),
    form: f.enum(COPY_FORMS, { label: 'Given as', description: 'electronic: the files; printout: a printed copy; originals: the documentation itself.' }),
    givenOn: f.date({ label: 'Given on' }),
    note: f.text({ maxLength: 2000, label: 'Note' }),
    hr: f.people({ label: 'HR who see it', description: 'Members of the HR teams covering the person; kept by HR Core.' }),
  },
})

/**
 * Cards in the org chart that are no person of HR Core: an open position HR
 * is hiring for, or a placeholder such as an external board. Under a manager
 * or in a team; everyone sees them, HR keeps them.
 */
export const chartPlaceholders = defineCollection({
  label: 'Org chart placeholders', titles: { de: 'Platzhalter im Organigramm', pl: 'Miejsca w schemacie organizacyjnym', nb: 'Plassholdere i organisasjonskartet' },
  classification: 'internal',
  access: { read: ['members', 'app'], write: [...HR] },
  fields: {
    title: f.string({ required: true, maxLength: 200, label: 'Title', description: 'e.g. Senior Developer or Supervisory board.' }),
    open: f.boolean({ label: 'Open position', description: 'Someone is wanted for it; otherwise a placeholder.' }),
    manager: f.ref('employees', { onDelete: 'nullify', label: 'Reports to' }),
    team: f.ref('teams', { onDelete: 'nullify', label: 'Team' }),
    note: f.text({ maxLength: 500, label: 'Note' }),
  },
})

/**
 * A restructuring planned from a date: what a team is called, which team it
 * belongs to and who leads it from `validFrom`. The daily run applies it on
 * that day; until then the org chart shows it to HR for that date.
 */
export const teamChanges = defineCollection({
  label: 'Planned team changes', titles: { de: 'Geplante Teamänderungen', pl: 'Planowane zmiany zespołów', nb: 'Planlagte teamendringer' },
  classification: 'internal',
  access: { read: [...HR], write: [...HR] },
  unique: [['team', 'validFrom']],
  fields: {
    team: f.ref('teams', { required: true, label: 'Team' }),
    validFrom: f.date({ required: true, label: 'From' }),
    name: f.string({ required: true, maxLength: 200, label: 'Name' }),
    parent: f.ref('teams', { onDelete: 'nullify', label: 'Part of' }),
    lead: f.ref('employees', { onDelete: 'nullify', label: 'Lead' }),
    applied: f.boolean({ label: 'Applied', description: 'Set when the daily run applied it on its day.' }),
  },
})

/**
 * Which other apps may read people, employments and teams as themselves, and
 * which may read pay: one record, kept by HR of the workspace. Every change is
 * in its history.
 */
export const readerGrants = defineCollection({
  label: 'Apps that read people', titles: { de: 'Apps, die Personen lesen', pl: 'Aplikacje, które odczytują osoby', nb: 'Apper som leser personer' },
  classification: 'internal',
  access: { read: [...HR], write: [...HR] },
  fields: {
    apps: f.apps({ label: 'Apps', description: 'Up to 20 apps of the workspace.' }),
    // Never on by default: pay is read by an app as itself only once HR names it here.
    payApps: f.apps({ label: 'Apps that read pay', description: 'Up to 20 apps that read base pay and pay components as themselves, e.g. HR Payroll data for its nightly checks.' }),
    // Never on by default: what follows from health data reaches an app only once HR names it here.
    healthApps: f.apps({ label: 'Apps that ask facts from health data', description: 'Up to 20 apps that ask yes-or-no facts drawn from health data as themselves, e.g. HR Leave for the extra leave of a disability; never the data itself.' }),
  },
})

/**
 * Groups HR Core keeps in the workspace (ADR 0062, decision 7): HR names a
 * group and narrows who is in it by legal entity, location, team (with the
 * teams inside it), job title and relationship; an empty choice means any.
 * Everyone working here today whose employment matches every choice, and who
 * has an account, is in it. Workspace admins decide which app roles a group
 * holds, under Admin → Groups.
 */
export const workspaceGroups = defineCollection({
  label: 'Workspace groups', titles: { de: 'Workspace-Gruppen', pl: 'Grupy przestrzeni roboczej', nb: 'Grupper i arbeidsområdet' },
  classification: 'internal',
  access: { read: [...HR], write: [...HR] },
  writes: 'actions',
  fields: {
    name: f.string({ required: true, maxLength: 80, label: 'Name', description: 'The group’s name in the workspace, e.g. Everyone at Acme GmbH.' }),
    description: f.string({ maxLength: 400, label: 'Description' }),
    legalEntities: f.refs('legalEntities', { onDelete: 'remove', label: 'Legal entities', description: 'Only people employed by these; empty: any.' }),
    locations: f.refs('locations', { onDelete: 'remove', label: 'Locations', description: 'Only people working at these; empty: any.' }),
    teams: f.refs('teams', { onDelete: 'remove', label: 'Teams', description: 'Only people in these teams or the teams inside them; empty: any.' }),
    jobTitles: f.json<string[]>({ label: 'Job titles', description: 'Only people with one of these job titles; empty: any.' }),
    relationships: f.json<string[]>({ label: 'Relationships', description: 'Only these relationships, e.g. employee; empty: any.' }),
  },
})

/**
 * How HR Core last sent its groups to the workspace: one record the app
 * keeps, so HR sees whether the groups are applied or HR Core may not keep
 * groups yet.
 */
export const groupKeeping = defineCollection({
  label: 'Workspace groups sent', titles: { de: 'Gesendete Workspace-Gruppen', pl: 'Wysłane grupy przestrzeni roboczej', nb: 'Sendte grupper i arbeidsområdet' },
  classification: 'internal',
  access: { read: [...HR], write: [...HR] },
  writes: 'actions',
  fields: {
    status: f.enum(GROUP_KEEPING_STATUSES, { required: true, label: 'Status', description: 'applied, notChosen (no admin lets HR Core keep groups yet) or failed.' }),
    sentAt: f.datetime({ required: true, label: 'Sent' }),
    fingerprint: f.string({ maxLength: 80, label: 'Fingerprint', description: 'Of the groups sent, so unchanged ones are not sent again.' }),
    groups: f.number({ min: 0, integer: true, label: 'Groups' }),
    people: f.number({ min: 0, integer: true, label: 'People' }),
    message: f.string({ maxLength: 500, label: 'Why it failed' }),
  },
})

/**
 * How HR Core last sent the teams to the workspace (ADR 0045): one record the
 * app keeps, so HR sees whether the workspace's departments follow HR Core,
 * wait for an admin, or HR Core is not chosen to keep them yet.
 */
export const teamKeeping = defineCollection({
  label: 'Workspace departments', titles: { de: 'Workspace-Abteilungen', pl: 'Działy przestrzeni roboczej', nb: 'Avdelinger i arbeidsområdet' },
  classification: 'internal',
  access: { read: [...HR], write: [...HR] },
  fields: {
    status: f.enum(KEEPING_STATUSES, { required: true, label: 'Status', description: 'applied, held (waits for an admin), proposed (an admin reviews the handover), notChosen or failed.' }),
    sentAt: f.datetime({ required: true, label: 'Sent' }),
    fingerprint: f.string({ maxLength: 80, label: 'Fingerprint', description: 'Of the set sent, so an unchanged one is not sent again.' }),
    teams: f.number({ min: 0, integer: true, label: 'Teams' }),
    people: f.number({ min: 0, integer: true, label: 'People' }),
    managers: f.number({ min: 0, integer: true, label: 'Reporting lines' }),
    message: f.string({ maxLength: 500, label: 'Why it failed' }),
  },
})

/**
 * Birthdays colleagues may see: day and month only, for people who agreed
 * and still work here. HR Core writes them from the personal details; every
 * member reads them.
 */
export const birthdays = defineCollection({
  label: 'Birthdays', titles: { de: 'Geburtstage', pl: 'Urodziny', nb: 'Bursdager' },
  classification: 'personal',
  access: { read: ['members', 'app'], write: ['app'] },
  unique: [['person']],
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    monthDay: f.string({ required: true, maxLength: 5, label: 'Day', description: 'MM-DD, without the year.' }),
  },
})

/**
 * A change of name or private address from a date on, e.g. a new last name
 * after a marriage or a move next month. On its day HR Core applies it to the
 * person or their personal details; the entries stay as the history.
 */
export const personalChanges = defineCollection({
  label: 'Personal changes', titles: { de: 'Persönliche Änderungen', pl: 'Zmiany osobowe', nb: 'Personlige endringer' },
  classification: 'personal',
  access: { read: ['field:person', ...HR, 'field:teamHr'], write: ['field:person', ...HR, 'field:teamHr'], sensitive: ['field:person', ...HR, 'field:teamHr'] },
  fields: {
    employee: f.ref('employees', { required: true, label: 'Person' }),
    person: f.person({ label: 'Account' }),
    kind: f.enum(PERSONAL_CHANGE_KINDS, { required: true, label: 'Kind', description: 'name or address.' }),
    teamHr: f.people({ label: 'HR who see it', description: 'For a name all HR teams of the person, for an address only those with the personal-details right; kept by HR Core.' }),
    validFrom: f.date({ required: true, label: 'From' }),
    applied: f.boolean({ label: 'Applied', description: 'Set when HR Core applied it on its day.' }),
    firstName: f.string({ maxLength: 100, label: 'First name' }),
    lastName: f.string({ maxLength: 100, label: 'Last name' }),
    street: f.text({ maxLength: 500, sensitive: 'personal', label: 'Street' }),
    postalCode: f.string({ maxLength: 20, sensitive: 'personal', label: 'Postal code' }),
    city: f.string({ maxLength: 100, sensitive: 'personal', label: 'City' }),
    country: f.string({ maxLength: 2, sensitive: 'personal', label: 'Country' }),
  },
})

/**
 * A change someone proposed instead of making it: a person about their own
 * contact, personal details or working time, or HR about an employment's org
 * values where the legal entity asks for approval. HR Core asks the Approvals
 * app (`approval@1`) and applies the change once it is approved. Read by the
 * person, the HR who would make the change (`readers`, kept by HR Core) and HR
 * of the workspace.
 */
export const proposals = defineCollection({
  label: 'Proposed changes', titles: { de: 'Vorgeschlagene Änderungen', pl: 'Proponowane zmiany', nb: 'Foreslåtte endringer' },
  classification: 'personal',
  writes: 'actions',
  access: { read: ['field:person', ...HR, 'field:readers', 'field:requestedBy'], write: [...HR, 'field:requestedBy'], sensitive: ['field:person', ...HR, 'field:readers', 'field:requestedBy'] },
  lifecycle: {
    field: 'state',
    initial: 'inApproval',
    transitions: {
      apply: { from: ['inApproval'], to: 'applied', label: 'Apply', by: ['app'], sets: ['decidedBy', 'decidedAt', 'note', 'reason'] },
      decline: { from: ['inApproval'], to: 'declined', label: 'Decline', by: ['app'], sets: ['decidedBy', 'decidedAt', 'note', 'reason'] },
      withdraw: { from: ['inApproval'], to: 'withdrawn', label: 'Withdraw', by: ['field:requestedBy', ...HR, 'field:readers'], sets: ['decidedBy', 'decidedAt', 'note'] },
      fail: { from: ['inApproval'], to: 'failed', label: 'Could not apply', by: ['app'], sets: ['decidedAt', 'note'] },
    },
    // No final states: a person reduced or deleted after their retention takes their proposals along, which final records would refuse. Only HR Core's actions write, and every transition leaves inApproval, so a decided proposal stays as decided.
  },
  fields: {
    employee: f.ref('employees', { required: true, label: 'Person' }),
    employment: f.ref('employments', { onDelete: 'nullify', label: 'Employment', description: 'For working time and org changes.' }),
    person: f.person({ label: 'Account', description: 'The account of the person it is about.' }),
    requestedBy: f.person({ label: 'Proposed by' }),
    area: f.enum(PROPOSAL_AREAS, { required: true, label: 'Area', description: 'contact, personalDetails, workingTime or org.' }),
    validFrom: f.date({ label: 'From' }),
    until: f.date({ label: 'Until', description: 'Last day of a temporary org change.' }),
    changes: f.json<Record<string, unknown>>({ sensitive: 'personal', label: 'Changes', description: 'The fields and their new values, as the action that applies them takes them.' }),
    before: f.json<Record<string, unknown>>({ sensitive: 'personal', label: 'Before', description: 'The values the changed fields had when it was proposed.' }),
    language: f.string({ maxLength: 5, label: 'Language', description: 'The proposer’s language, in which approvers read the request.' }),
    approval: f.string({ maxLength: 200, label: 'Approval', description: 'The request in the Approvals app (approval@1).' }),
    readers: f.people({ label: 'HR who see it', description: 'For personal details the HR with that right, else all HR teams of the person; kept by HR Core.' }),
    needsApproval: f.boolean({ label: 'Needs approval', description: 'false: the person may make it at once, and HR Core applies it as the app.' }),
    reason: f.enum(PROPOSAL_REASONS, { label: 'Why so', description: 'direct: applied at once; noApprovals: no Approvals app to ask; noAccount: the person has no account to ask about.' }),
    state: f.enum(PROPOSAL_STATES, { required: true, label: 'State' }),
    decidedBy: f.person({ label: 'Decided by' }),
    decidedAt: f.datetime({ label: 'Decided at' }),
    note: f.text({ maxLength: 2000, label: 'Note' }),
  },
})

/**
 * A document HR sent to sign from a person's page through the signing app
 * (`signature-request@1`, ADR 0015). HR Core keeps which person, which
 * category of the personnel file and which request, and files the signed PDF
 * there once everyone signed. Read by HR of the person and whoever sent it.
 */
export const signings = defineCollection({
  label: 'Sent to sign', titles: { de: 'Zum Unterschreiben gesendet', pl: 'Wysłane do podpisu', nb: 'Sendt til signering' },
  classification: 'personal',
  writes: 'actions',
  access: { read: [...HR, 'field:hr', 'field:sentBy'], write: [...HR, 'field:hr', 'field:sentBy'] },
  fields: {
    employee: f.ref('employees', { required: true, label: 'Person' }),
    employment: f.ref('employments', { onDelete: 'nullify', label: 'Employment' }),
    title: f.string({ required: true, maxLength: 200, label: 'Title' }),
    template: f.string({ maxLength: 200, label: 'Template', description: 'The template in the signing app.' }),
    category: f.ref('documentCategories', { required: true, label: 'Files into', description: 'The category of the personnel file the signed PDF goes to.' }),
    request: f.string({ maxLength: 300, label: 'Request', description: 'The request in the signing app (signature-request@1).' }),
    sentBy: f.person({ label: 'Sent by' }),
    state: f.enum(SIGNING_STATES, { required: true, label: 'State', description: 'sent, completed, filed, declined, cancelled, expired or failed.' }),
    document: f.ref('personnelDocuments', { onDelete: 'nullify', label: 'Filed as' }),
    note: f.text({ maxLength: 2000, label: 'Note', description: 'Why it was declined or could not be filed.' }),
    hr: f.people({ label: 'HR who see it', description: 'All HR teams of the person; kept by HR Core.' }),
  },
})

/**
 * A document to sign as it would go out to one person, made by the signing
 * app (`signature-request@1` `preview`) with the values the sender may read.
 * Only the sender reads it. It is replaced by the next preview of the same
 * person and template, deleted once that is sent, after an hour, and with the
 * person.
 */
export const signingPreviews = defineCollection({
  label: 'Previews to sign', titles: { de: 'Vorschauen zum Unterschreiben', pl: 'Podglądy do podpisu', nb: 'Forhåndsvisninger til signering' },
  classification: 'personal',
  writes: 'actions',
  access: { read: ['field:sentBy', 'app'], write: ['field:sentBy', 'app'] },
  fields: {
    // The person's id, not a ref: deleting a person never waits for a preview someone else made; the app deletes those with them.
    employee: f.string({ required: true, maxLength: 40, label: 'Person' }),
    employment: f.ref('employments', { onDelete: 'nullify', label: 'Employment' }),
    template: f.string({ required: true, maxLength: 200, label: 'Template' }),
    sentBy: f.person({ required: true, label: 'Asked by' }),
    holder: f.string({ maxLength: 100, label: 'Preview in the signing app' }),
    state: f.enum(['converting', 'ready', 'failed'], { required: true, label: 'State' }),
    file: f.file({ accept: ['application/pdf'], maxSizeMb: 30, label: 'PDF' }),
  },
})

/**
 * Headcount or base pay by gender of one group on a day: the company, a
 * team, a location, a legal entity or a relationship; pay once per currency.
 * HR Core counts them as the app, since only the person and HR read a
 * gender, and writes no person's gender here: a count below the
 * workspace's minimum, and every count it could be worked out from, stays
 * empty (shared/gender-figures.ts). Read by HR of the workspace and whoever
 * may read every person counted, pay rows by whoever may also read every
 * pay counted. Shared as `gender-figures@1`.
 */
export const genderFigures = defineCollection({
  label: 'Figures by gender', titles: { de: 'Kennzahlen nach Geschlecht', pl: 'Wskaźniki według płci', nb: 'Nøkkeltall etter kjønn' },
  classification: 'personal',
  access: { read: [...HR, 'field:readers'], write: [...HR] },
  fields: {
    measure: f.enum(GENDER_MEASURES, { required: true, label: 'Measure', description: 'headcount, or pay in one currency.' }),
    dimension: f.enum(GENDER_DIMENSIONS, { required: true, label: 'Grouping', description: 'company, team, location, legalEntity or relationship.' }),
    group: f.string({ required: true, maxLength: 60, label: 'Group', description: 'The id of the team, location or legal entity, the relationship, `none` for people without one, or `all` for the company.' }),
    // Removed with the team, location or legal entity, the row waits for the next count; readers skip a row whose group no longer names one.
    team: f.ref('teams', { onDelete: 'nullify', label: 'Team' }),
    location: f.ref('locations', { onDelete: 'nullify', label: 'Location' }),
    legalEntity: f.ref('legalEntities', { onDelete: 'nullify', label: 'Legal entity' }),
    relationship: f.enum(RELATIONSHIPS, { label: 'Relationship' }),
    day: f.date({ required: true, label: 'As of' }),
    minimum: f.number({ required: true, min: MIN_GROUP_FLOOR, max: MIN_GROUP_CEILING, integer: true, label: 'Minimum group size' }),
    headcount: f.number({ min: 0, integer: true, label: 'Headcount', description: 'People in the group; headcount rows only.' }),
    female: f.number({ min: 0, integer: true, label: 'Women', description: 'Empty when hidden.' }),
    male: f.number({ min: 0, integer: true, label: 'Men', description: 'Empty when hidden.' }),
    diverse: f.number({ min: 0, integer: true, label: 'Diverse', description: 'Empty when hidden.' }),
    notStated: f.number({ min: 0, integer: true, label: 'Not stated', description: 'No gender recorded or not stated. Empty when hidden.' }),
    currency: f.string({ maxLength: 3, label: 'Currency', description: 'Pay rows: the currency of the figures.' }),
    paidFemale: f.number({ min: 0, integer: true, label: 'Women paid', description: 'Pay rows: women with a full-time base pay counted; empty when hidden.' }),
    paidMale: f.number({ min: 0, integer: true, label: 'Men paid', description: 'Pay rows: men with a full-time base pay counted; empty when hidden.' }),
    meanFemale: f.money({ label: 'Mean, women', description: 'Full-time yearly base pay.' }),
    medianFemale: f.money({ label: 'Median, women', description: 'Full-time yearly base pay.' }),
    meanMale: f.money({ label: 'Mean, men', description: 'Full-time yearly base pay.' }),
    medianMale: f.money({ label: 'Median, men', description: 'Full-time yearly base pay.' }),
    meanGap: f.number({ label: 'Gap of the mean', description: 'Men’s mean minus women’s, in percent of men’s.' }),
    medianGap: f.number({ label: 'Gap of the median', description: 'Men’s median minus women’s, in percent of men’s.' }),
    readers: f.people({ label: 'Readers', description: 'Who may read every person counted (HR covering them all, managers above them all), for pay rows every pay counted too; kept by HR Core.' }),
  },
})

/** Settings of the workspace for figures HR Core shares with other apps; one record, kept by HR of the workspace. */
/** When people's Openbase access ends after their last employment (ADR 0063, Q19). One record. */
export const accessSettings = defineCollection({
  label: 'Access settings', titles: { de: 'Zugriffseinstellungen', pl: 'Ustawienia dostępu', nb: 'Tilgangsinnstillinger' },
  classification: 'internal',
  access: { read: [...HR], write: [...HR] },
  fields: {
    endDelayDays: f.number({ min: 0, max: 30, integer: true, label: 'Days after the last working day', description: 'How many days after the last day of the last employment the person’s Openbase access ends; 0 (default) is the day after.' }),
  },
})

/** Whether HR Core takes the retention steps itself (OPEN-234): off by default, HR confirms each step; one record, every change in its history. */
export const retentionSettings = defineCollection({
  label: 'Retention settings', titles: { de: 'Aufbewahrungseinstellungen', pl: 'Ustawienia przechowywania', nb: 'Oppbevaringsinnstillinger' },
  classification: 'internal',
  access: { read: [...HR], write: [...HR] },
  fields: {
    takeSteps: f.boolean({ label: 'Take retention steps automatically', description: 'Off (default): HR reduces and deletes former people, reminded every week while a step waits. On: the daily run takes a step 30 days after HR first heard of it, unless proceedings hold the file.' }),
  },
})

/** Whether HR marked the setup of HR Core done (R43): until then Settings shows the setup checklist; one record. */
export const setup = defineCollection({
  label: 'Setup', titles: { de: 'Einrichtung', pl: 'Konfiguracja', nb: 'Oppsett' },
  classification: 'internal',
  writes: 'actions',
  access: { read: [...HR], write: [...HR] },
  fields: {
    doneAt: f.datetime({ label: 'Done at', description: 'When HR marked the setup done; empty while Settings shows the setup checklist.' }),
  },
})

export const figureSettings = defineCollection({
  label: 'Figure settings', titles: { de: 'Einstellungen der Kennzahlen', pl: 'Ustawienia wskaźników', nb: 'Innstillinger for nøkkeltall' },
  classification: 'internal',
  access: { read: [...HR], write: [...HR] },
  fields: {
    minGroupSize: f.number({
      min: MIN_GROUP_FLOOR,
      max: MIN_GROUP_CEILING,
      integer: true,
      label: 'Minimum group size',
      description: `The fewest people of one gender a count by gender may show; smaller counts stay hidden. Default ${DEFAULT_MIN_GROUP}.`,
    }),
  },
})

/**
 * A group of HR people and where and what they are HR for: the whole company,
 * some legal entities, locations and/or teams, if wanted only for some
 * relationships (e.g. apprentices), each with the rights for exits, personal
 * details, deletion, notes and export on top of people, employments,
 * organisation and working time. HR Core names the members on every record they cover, so
 * the platform enforces it. Workspace admins and the HR role are HR for
 * everything.
 */
export const hrTeams = defineCollection({
  label: 'HR teams', titles: { de: 'HR-Teams', pl: 'Zespoły HR', nb: 'HR-team' },
  classification: 'internal',
  access: { read: [...HR, 'field:people'], write: [...HR] },
  fields: {
    name: f.string({ required: true, maxLength: 100, label: 'Name', description: 'e.g. HR Munich or Payroll Austria.' }),
    people: f.people({ label: 'People', description: 'The HR people of this team.' }),
    everywhere: f.boolean({ label: 'Whole company', description: 'Covers every person, whatever their legal entity or location.' }),
    legalEntities: f.refs('legalEntities', { onDelete: 'remove', label: 'Legal entities', description: 'Covers the people employed by these.' }),
    locations: f.refs('locations', { onDelete: 'remove', label: 'Locations', description: 'Covers the people working at these.' }),
    teams: f.refs('teams', { onDelete: 'remove', label: 'Teams', description: 'Covers the people in these teams and the teams inside them.' }),
    teamsCovered: f.refs('teams', { onDelete: 'remove', label: 'Teams covered', description: 'The teams named and every team inside them; kept by HR Core.' }),
    own: f.json<string[]>({ label: 'Each member’s own', description: 'legalEntity, location and/or team: each member also covers the people of their own legal entity, location or team, e.g. HR at every office for its own office.' }),
    relationships: f.json<string[]>({ label: 'Only for', description: 'Of the people covered, only these relationships, e.g. apprentice and intern; empty: all.' }),
    exits: f.boolean({ label: 'Exits', description: 'Record and take back exits, and read why and how someone left.' }),
    personalDetails: f.boolean({ label: 'Personal details', description: 'Read and change private details, health data and address changes.' }),
    deletion: f.boolean({ label: 'Deletion', description: 'Delete hires entered by mistake and reduce or delete former people; needs the personal-details right.' }),
    notes: f.boolean({ label: 'Notes', description: 'Read and write HR’s notes about the people covered.' }),
    pay: f.boolean({ label: 'Pay', description: 'Read and change base pay, pay components and one-time payments of the people covered.' }),
    export: f.boolean({ label: 'Export', description: 'Export the people list and reports as files.' }),
    imports: f.boolean({ label: 'Import', description: 'Import people, their employments and dated entries from files for the people covered (ADR 0014); pay rows also need pay, health documents personal details.' }),
  },
})

/**
 * A saved way of looking at the people list (filters, sort, list or table
 * and the columns shown) or at the documents across people (which documents,
 * category, title, timeframe). Each person keeps their own; HR may share one
 * with everyone and make one the default of its list.
 */
export const peopleViews = defineCollection({
  label: 'Saved views', titles: { de: 'Gespeicherte Ansichten', pl: 'Zapisane widoki', nb: 'Lagrede visninger' },
  classification: 'internal',
  access: { read: ['members', 'app'], write: [...HR, 'field:owner'] },
  fields: {
    name: f.string({ required: true, maxLength: 100, label: 'Name' }),
    list: f.enum(VIEW_LISTS, { label: 'List', description: 'people (also when empty) or documents.' }),
    owner: f.person({ required: true, label: 'Made by' }),
    shared: f.boolean({ label: 'For everyone', description: 'Everyone sees it under views; only HR shares one.' }),
    isDefault: f.boolean({ label: 'Default', description: 'Opens first for everyone who has not chosen another view; one at most per list.' }),
    state: f.json<Record<string, unknown>>({ label: 'View', description: 'Filters, sort, layout and columns, as the list keeps them.' }),
  },
})

export default defineApp({
  name: 'HR Core',
  description: 'The people of the company: persons, their employments with start, exit and dated changes, teams, locations, working time and personal details, shared with the HR apps that build on them.',
  subtitle: 'People, employments and working time',
  icon: 'users',
  color: 'teal',
  category: 'hr',
  keepsTeams: true,
  keepsGroups: true,
  // ADR 0063: once an admin lets it, HR invites accounts; a second HR person confirms a held end of many memberships.
  keepsMembers: { confirmsHeldEnds: 'hr' },
  roles: {
    hr: { label: 'HR', titles: { de: 'HR', pl: 'HR', nb: 'HR' }, description: 'HR of the whole company with every right, and sets up HR Core. HR for only some legal entities or locations, or without some rights, belongs to an HR team instead.', descriptions: { de: 'HR des ganzen Unternehmens mit allen Rechten, richtet HR Core ein. HR nur für einige Gesellschaften oder Standorte, oder ohne einige Rechte, gehört stattdessen in ein HR-Team.', pl: 'HR całej firmy ze wszystkimi uprawnieniami, konfiguruje HR Core. HR tylko dla niektórych podmiotów prawnych lub lokalizacji albo bez części uprawnień należy zamiast tego do zespołu HR.', nb: 'HR for hele selskapet med alle rettigheter, setter opp HR Core. HR bare for noen juridiske enheter eller lokasjoner, eller uten noen rettigheter, hører i stedet til et HR-team.' }, default: 'admin' },
  },
  collections: withFieldTitles({ employees, legalEntities, hrTeams, peopleViews, costCenters, jobFamilies, jobLevels, jobTitles, teams, locations, establishments, worksCouncils, employments, orgAssignments, workingTimeTemplates, workingTimes, payEntries, payComponents, companyDays, personalDetails, personalChanges, birthdays, directory, notes, documentCategories, personnelDocuments, copyRequests, fileHolds, termChanges, reminders, chartPlaceholders, teamChanges, templateWeeks, workingTimeWeeks, costShares, readerGrants, teamKeeping, workspaceGroups, groupKeeping, proposals, signings, signingPreviews, genderFigures, figureSettings, accessSettings, retentionSettings, setup, ...importCollections() }, fieldNames),
  contracts: {
    defines: CONTRACTS,
    asks: ['approval@1', 'signature-request@1', 'pay-range@1'],
    callsAsApp: ['approval@1'],
    holds: {
      'employee@1': {
        collection: 'employees',
        fields: { firstName: 'firstName', lastName: 'lastName', displayName: 'displayName', title: 'title', account: 'account', accountGuest: 'accountGuest', workEmail: 'workEmail' },
        actions: { file: 'fileFromApp', invite: 'inviteFromApp', privateEmail: 'privateEmailOf', guestInvited: 'guestInvitedFor' },
        states: { joining: ['joining'], active: ['active'], departing: ['departing'], former: ['former'], reduced: ['reduced'], erased: ['erased'] },
      },
      'employment@1': {
        collection: 'employments',
        fields: {
          employee: 'employee',
          legalEntity: 'legalEntity',
          personnelNumber: 'personnelNumber',
          relationship: 'relationship',
          startDate: 'startDate',
          seniorityDate: 'seniorityDate',
          leaveSeniorityFrom: 'leaveSeniorityFrom',
          probationEndDate: 'probationEndDate',
          contractEndDate: 'contractEndDate',
          exitDate: 'exitDate',
          lastWorkingDay: 'lastWorkingDay',
          exitType: 'exitType',
          exitMode: 'exitMode',
          contractKind: 'contractKind',
          exitLegalBasis: 'exitLegalBasis',
          noticeReceivedOn: 'noticeReceivedOn',
          probationOutcome: 'probationOutcome',
          previous: 'previous',
          team: 'team',
          manager: 'manager',
          location: 'location',
          jobTitle: 'jobTitle',
          job: 'job',
          costCenter: 'costCenter',
          dottedLineManager: 'dottedLineManager',
          workMode: 'workMode',
          jobDescription: 'jobDescription',
          collectiveAgreement: 'collectiveAgreement',
          executive: 'executive',
        },
        actions: { names: 'employmentNames', hire: 'hire', identify: 'identifyEmployments', ageBands: 'ageBands', missingPersonalDetails: 'missingPersonalDetails', reachesAge: 'reachesAge', workPermit: 'workPermitOn', severeDisability: 'severeDisabilityOn', fixedTerms: 'fixedTermsFor', jobFacts: 'jobFactsFor', payManagers: 'payManagersFor', polishRetention: 'polishRetentionFor', extraLeave: 'extraLeaveFor' },
        // An app acting as itself (Time's and Leave's schedules) reads age bands once HR lets it read people.
        callers: 'readerGrants.apps',
        states: { hired: ['hired'], active: ['active'], leaving: ['leaving'], left: ['left'] },
      },
      'legal-entity@1': { collection: 'legalEntities', fields: { name: 'name', country: 'country', fullTimeHours: 'fullTimeHours', currency: 'currency', dissolvedOn: 'dissolvedOn', undeclaredWorkSector: 'undeclaredWorkSector', worksCouncil: 'worksCouncil', collectiveBinding: 'collectiveBinding', collectiveAgreement: 'collectiveAgreement', monitoring: 'monitoring', monitoringTerms: 'monitoringTerms', postings: 'postings', postingsUrl: 'postingsUrl', timeZone: 'timeZone', isDefault: 'isDefault' }, actions: { names: 'legalEntityNames' } },
      'team@1': { collection: 'teams', fields: { name: 'name', kind: 'kind', parent: 'parent', lead: 'lead', coLead: 'coLead', deputyLead: 'deputyLead', code: 'code', costCenter: 'costCenter' }, actions: { names: 'teamNames' } },
      'location@1': {
        collection: 'locations',
        fields: { name: 'name', street: 'street', postalCode: 'postalCode', city: 'city', country: 'country', legalEntity: 'legalEntity', holidayCalendar: 'holidayCalendar', timeZone: 'timeZone', fullTimeHours: 'fullTimeHours', currency: 'currency', latitude: 'latitude', longitude: 'longitude', establishment: 'establishment' },
        actions: {},
      },
      'establishment@1': { collection: 'establishments', fields: { name: 'name', legalEntity: 'legalEntity', validFrom: 'validFrom', validTo: 'validTo' }, actions: {} },
      'works-council@1': { collection: 'worksCouncils', fields: { legalEntity: 'legalEntity', establishment: 'establishment', validFrom: 'validFrom', validTo: 'validTo', members: 'members' }, actions: {} },
      'org-assignment@1': {
        collection: 'orgAssignments',
        fields: {
          employment: 'employment',
          validFrom: 'validFrom',
          validTo: 'validTo',
          team: 'team',
          manager: 'manager',
          location: 'location',
          workMode: 'workMode',
          jobTitle: 'jobTitle',
          job: 'job',
          costCenter: 'costCenter',
          dottedLineManager: 'dottedLineManager',
          costShares: 'costShares',
        },
        actions: { names: 'orgAssignmentNames', changeJob: 'changeJob' },
      },
      'job@1': { collection: 'jobTitles', fields: { name: 'name', family: 'family', level: 'level' }, actions: {} },
      'job-family@1': { collection: 'jobFamilies', fields: { name: 'name', description: 'description' }, actions: {} },
      'job-level@1': { collection: 'jobLevels', fields: { track: 'track', name: 'name', rank: 'rank', grade: 'grade' }, actions: {} },
      'working-time@1': {
        collection: 'workingTimes',
        fields: {
          employment: 'employment',
          validFrom: 'validFrom',
          validTo: 'validTo',
          model: 'model',
          kind: 'kind',
          hoursMon: 'hoursMon',
          hoursTue: 'hoursTue',
          hoursWed: 'hoursWed',
          hoursThu: 'hoursThu',
          hoursFri: 'hoursFri',
          hoursSat: 'hoursSat',
          hoursSun: 'hoursSun',
          weeklyHours: 'weeklyHours',
          daysPerWeek: 'daysPerWeek',
          fullTimeHours: 'fullTimeHours',
          fte: 'fte',
          statutoryLeave: 'statutoryLeave',
          leaveEntitlement: 'leaveEntitlement',
        },
        actions: { names: 'workingTimeNames', plannedHours: 'plannedHours', personDays: 'personDays' },
        // An app acting as itself (Leave's and Time's schedules) calls personDays once HR lets it read people.
        callers: 'readerGrants.apps',
      },
      'compensation@1': {
        collection: 'payEntries',
        fields: { employment: 'employment', validFrom: 'validFrom', validTo: 'validTo', amount: 'amount', interval: 'interval', paymentsPerYear: 'paymentsPerYear', reason: 'reason' },
        actions: { names: 'compensationNames', adjust: 'adjustPay' },
      },
      'pay-component@1': {
        collection: 'payComponents',
        fields: { employment: 'employment', kind: 'kind', name: 'name', amount: 'amount', percent: 'percent', recurrence: 'recurrence', validFrom: 'validFrom', validTo: 'validTo' },
        actions: { names: 'payComponentNames', add: 'addPayComponent' },
      },
      'personal-details@1': {
        collection: 'personalDetails',
        fields: {
          employee: 'employee',
          birthName: 'birthName',
          namePrefix: 'namePrefix',
          nameSuffix: 'nameSuffix',
          dateOfBirth: 'dateOfBirth',
          birthPlace: 'birthPlace',
          birthCountry: 'birthCountry',
          gender: 'gender',
          nationality: 'nationality',
          nationalIdType: 'nationalIdType',
          nationalId: 'nationalId',
          street: 'privateAddress',
          postalCode: 'privatePostalCode',
          city: 'privateCity',
          country: 'privateCountry',
          disabilityDegree: 'disabilityDegree',
          disabilityEqualStatus: 'disabilityEqualStatus',
          disabilityValidUntil: 'disabilityValidUntil',
          disabilitySince: 'disabilitySince',
          disabilityClassPl: 'disabilityClassPl',
        },
        actions: { names: 'personalDetailsNames' },
      },
      'birthday@1': { collection: 'birthdays', fields: { person: 'person', monthDay: 'monthDay' }, actions: {} },
      'gender-figures@1': {
        collection: 'genderFigures',
        fields: {
          measure: 'measure',
          dimension: 'dimension',
          group: 'group',
          team: 'team',
          location: 'location',
          legalEntity: 'legalEntity',
          relationship: 'relationship',
          day: 'day',
          minimum: 'minimum',
          headcount: 'headcount',
          female: 'female',
          male: 'male',
          diverse: 'diverse',
          notStated: 'notStated',
          currency: 'currency',
          paidFemale: 'paidFemale',
          paidMale: 'paidMale',
          meanFemale: 'meanFemale',
          medianFemale: 'medianFemale',
          meanMale: 'meanMale',
          medianMale: 'medianMale',
          meanGap: 'meanGap',
          medianGap: 'medianGap',
        },
        actions: { names: 'genderFiguresNames' },
      },
    },
  },
  // In one test environment a platform run took about 16 of its 20 minutes, and upkeep over the
  // whole workspace (reader apps, the daily count) ran over the records of all 30 test files.
  tests: { shards: 4 },
})
