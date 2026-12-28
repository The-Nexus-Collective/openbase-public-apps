import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { strings } from './shared/strings'
import { engineCollections } from './engine/collections'
import { CONTRACTS } from './contract'
import { KINDS } from './shared/onboarding'
import { withFieldTitles } from './shared/field-titles'

/** HR for onboarding (O19): templates, every run, legal steps. Workspace admins by default; a role can go to a group HR Core keeps per legal entity (ADR 0062). */
const HR = ['role:hr', 'app'] as const

/** The apps HR lets read the steps of onboardings as themselves (`onboarding-step@1`, O21); none by default. */
const connections = defineCollection({
  label: 'Connected apps', titles: strings.byLanguage('collection_connections'),
  classification: 'internal',
  writes: 'actions',
  access: { read: [...HR], write: [...HR] },
  fields: {
    stepReaders: f.apps({ label: 'Apps reading steps', description: 'Apps that read the steps of onboardings as themselves (onboarding-step@1), e.g. an Equipment app; none by default.' }),
  },
})

/**
 * Each step of a run as other apps see it (O21): held for `onboarding-step@1` on a collection of its own, so only
 * HR and the apps HR names read it, never the step's people through it. Kept in step with the run's steps by the
 * app; no answers and nothing the step shows of the person (O5). Goes with the step (O20).
 */
const stepEvents = defineCollection({
  label: 'Steps for other apps', titles: strings.byLanguage('collection_stepEvents'),
  classification: 'personal',
  writes: 'actions',
  // HR's grant reaches the records in HR's own action; the states move only by the app.
  access: { read: [...HR, 'field:readers'], write: [...HR] },
  unique: [['source']],
  fields: {
    source: f.string({ required: true, maxLength: 80, label: 'Step', description: 'The run step it follows.' }),
    readers: f.apps({ label: 'Apps reading it', description: 'The apps HR lets read the steps; kept by Onboarding.' }),
    employee: f.string({ required: true, maxLength: 300, label: 'Employee', description: 'The employee@1 ref.' }),
    employment: f.string({ required: true, maxLength: 300, label: 'Employment', description: 'The employment@1 ref.' }),
    key: f.string({ required: true, maxLength: 80, label: 'Key', description: 'The template step it was copied from.' }),
    step: f.string({ maxLength: 80, label: 'Library step' }),
    kind: f.enum(KINDS, { required: true, label: 'Kind' }),
    legal: f.string({ maxLength: 40, label: 'Legal step' }),
    due: f.date({ label: 'Due' }),
    people: f.people({ label: 'Responsible people' }),
    state: f.enum(['assigned', 'overdue', 'done', 'skipped'] as const, { required: true, label: 'State' }),
  },
  lifecycle: {
    field: 'state',
    initial: 'assigned',
    transitions: {
      overdue: { from: ['assigned'], to: 'overdue', label: 'Overdue', by: ['app'] },
      ontime: { from: ['overdue'], to: 'assigned', label: 'Due later', by: ['app'] },
      complete: { from: ['assigned', 'overdue'], to: 'done', label: 'Complete', by: ['app'] },
      skip: { from: ['assigned', 'overdue'], to: 'skipped', label: 'Skip', by: ['app'] },
      reopen: { from: ['done', 'skipped'], to: 'assigned', label: 'Reopen', by: ['app'] },
    },
  },
})

/** A CSV export of the onboardings the caller may see: only they read it, and it goes after a day (§8). */
const exports = defineCollection({
  label: 'Exports', titles: strings.byLanguage('collection_exports'),
  classification: 'personal',
  writes: 'actions',
  access: { owner: 'requestedBy', read: ['owner'], write: ['owner', 'app'] },
  fields: {
    file: f.file({ accept: ['text/csv'], maxSizeMb: 50, label: 'File' }),
    rows: f.number({ label: 'Rows' }),
    requestedBy: f.person({ label: 'Requested by' }),
  },
})

const engine = engineCollections({
  kinds: KINDS,
  // A person's runs go when HR Core reduces or erases them (O20).
  expire: true,
  access: {
    setup: { read: [...HR], write: [...HR] },
    // The new hire, the manager, buddy and mentor see the run through `readers` (O6, O19). No `owner`: a run HR
    // starts for someone without an account yet would otherwise belong to HR.
    // The manager names the buddy and mentor (setRunPeople), which writes the run.
    runs: { read: [...HR, 'field:readers'], write: [...HR, 'field:supervisor'] },
    // Responsible people read and complete their steps (O5); the run's readers see them. Writes go through
    // actions only, which let only responsible people and HR complete a step (mayWork); a reader's write is
    // the people of a step following a new buddy or mentor.
    steps: { read: [...HR, 'field:people', 'field:teams', 'field:readers'], write: [...HR, 'field:people', 'field:teams', 'field:readers'] },
    close: [...HR],
  },
  runFields: {
    buddy: f.person({ label: 'Buddy', description: 'Shown to the new hire and in the welcome; may be responsible for steps; no HR Core rights, never an approver (O6).' }),
    mentor: f.person({ label: 'Mentor', description: 'As the buddy (O6).' }),
    supervisor: f.person({ label: 'Manager', description: 'The manager’s account, from employment@1.manager.' }),
    guest: f.boolean({ label: 'Guest', description: 'The person is a guest of the workspace before the start (O3): HR invited them at their private email; HR Core’s Turn into employee makes them a member.' }),
    invitedAt: f.datetime({ label: 'Invited as a guest', description: 'When HR last invited the person as a guest (O3).' }),
    holidays: f.json({ label: 'Holidays', description: 'The location’s public holidays and whole company days around the start, as HR Core gave them, so deadlines in working days skip them.' }),
    repeat: f.boolean({ label: 'Repeat', description: 'A run the app started for a legal step that falls due again after the onboarding closed (OD8, OD11).' }),
  },
})

/**
 * The private email of a new hire who is a guest before the start (O3, O22; Till, 2026-12-05): a copy only while they
 * are a guest, so step mails and reminders reach them. Only HR (onboarding) reads it, every read is logged, and it is
 * erased when HR Core turns the guest into an employee or the run closes or is cancelled, whichever comes first.
 */
const guestAddresses = defineCollection({
  label: 'Guest addresses', titles: strings.byLanguage('collection_guestAddresses'),
  classification: 'personal',
  writes: 'actions',
  access: { read: [...HR], write: [...HR], sensitive: [...HR] },
  fields: {
    run: f.ref('runs', { required: true, label: 'Onboarding' }),
    email: f.string({ sensitive: 'personal', maxLength: 320, label: 'Private email', description: 'From HR Core’s employee@1 privateEmail, while the person is a guest.' }),
  },
  guarantees: { reads: 'logged' },
})

/**
 * A hire whose onboarding did not start on its own (OPEN-224): HR Core did not give the employment or its legal
 * entity, or no template's rules fit. HR is told and sees why on Start onboardings; it goes once a run starts for
 * the employment, the employment ends or HR Core removes the person.
 */
const starts = defineCollection({
  label: 'Missed starts', titles: strings.byLanguage('collection_starts'),
  classification: 'personal',
  writes: 'actions',
  access: { read: [...HR], write: [...HR] },
  fields: {
    employment: f.string({ required: true, maxLength: 300, label: 'Employment', description: 'The employment@1 ref HR Core named in its hired event.' }),
    employee: f.string({ maxLength: 300, label: 'Person', description: 'The employee@1 ref, when HR Core gave it.' }),
    problem: f.enum(['unread', 'noTemplate'], { required: true, label: 'Why', description: 'unread: HR Core did not answer for the employment or its legal entity, after the retries; noTemplate: no template’s rules fit.' }),
  },
})

/**
 * HR for onboarding per legal entity (OPEN-242): a holder of the role HR limits to some legal entities gets the
 * notices and HR steps of those entities' runs only, and sees only those runs in the list. Empty: every legal entity.
 */
const hrScopes = defineCollection({
  label: 'HR per legal entity', titles: strings.byLanguage('hrScopes'),
  classification: 'personal',
  writes: 'actions',
  access: { read: [...HR], write: [...HR] },
  unique: [['person']],
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    legalEntities: f.json({ required: true, label: 'Legal entities', description: 'The legal-entity@1 refs they are HR (onboarding) for; empty: every legal entity.' }),
  },
})

/**
 * A new hire's payroll data on its way to HR Payroll data (OPEN-245): the form Payroll data gives for the step's
 * employment, and what the person entered only until the app handed it in as their proposal; then the values go and
 * the proposals stay named. Only the person and the app read the values; HR sees the state.
 */
const payrollEntries = defineCollection({
  label: 'Payroll data handed in', titles: strings.byLanguage('collection_payrollEntries'),
  classification: 'personal',
  writes: 'actions',
  access: { read: [...HR, 'field:person'], write: [...HR, 'field:person'], sensitive: ['field:person', 'app'] },
  unique: [['step']],
  fields: {
    step: f.string({ required: true, maxLength: 80, label: 'Step' }),
    run: f.ref('runs', { required: true, label: 'Onboarding' }),
    employment: f.string({ required: true, maxLength: 300, label: 'Employment', description: 'The employment@1 ref.' }),
    person: f.person({ label: 'New hire', description: 'The run’s person (a guest before the start), who enters the data.' }),
    form: f.json({ label: 'Form', description: 'The fields HR Payroll data (payroll-proposal@1 fields) lets the person hand in; never a value.' }),
    state: f.enum(['form', 'sending', 'sent', 'refused', 'unavailable'] as const, { required: true, label: 'State' }),
    pending: f.json({ sensitive: 'personal', label: 'Entered', description: 'What the person entered, by area, only until the app handed it in.' }),
    proposals: f.json({ label: 'Proposals', description: '[{ area, id, state }] as HR Payroll data answered.' }),
    problem: f.string({ maxLength: 1000, label: 'Why refused', description: 'HR Payroll data’s refusal, in its words.' }),
  },
})

/**
 * Whether HR finished setting the app up: while `doneAt` is empty, Settings shows HR the setup checklist (Till,
 * 2026-12-09). One record for the workspace.
 */
const setup = defineCollection({
  label: 'Setup', titles: strings.byLanguage('collection_setup'),
  classification: 'internal',
  writes: 'actions',
  access: { read: [...HR], write: [...HR] },
  fields: {
    doneAt: f.datetime({ label: 'Done at', description: 'When HR marked the setup done; empty while the checklist shows.' }),
  },
})

export default defineApp({
  name: 'HR Onboarding',
  description:
    'Onboarding for the people HR Core hires: templates of steps with responsible people and deadlines, a run per new employment, the welcome, the time before the start as a guest, and the legal steps at the start for Germany and Poland as country rules.',
  subtitle: 'Every new hire ready on day one',
  icon: 'clipboard-check',
  color: 'teal',
  category: 'hr',
  services: ['mail'],
  roles: {
    hr: { label: 'HR (onboarding)', titles: strings.byLanguage('role_hr'), description: 'Keeps the step library, groups and templates, sees and changes every onboarding, and closes runs.', descriptions: strings.byLanguage('role_hr_description'), default: 'admin' },
  },
  collections: withFieldTitles({ ...engine, guestAddresses, connections, stepEvents, exports, starts, hrScopes, setup, payrollEntries }, strings),
  contracts: {
    defines: CONTRACTS,
    asks: ['employee@1', 'employment@1', 'legal-entity@1', 'location@1', 'team@1', 'absence-payroll@1', 'time-settings@1', 'working-time@1', 'signature-request@1', 'payroll-proposal@1'],
    callsAsApp: ['employment@1', 'time-settings@1', 'working-time@1', 'payroll-proposal@1'],
    holds: {
      'onboarding-step@1': {
        collection: 'stepEvents',
        fields: { employee: 'employee', employment: 'employment', key: 'key', step: 'step', kind: 'kind', legal: 'legal', due: 'due', people: 'people' },
        actions: {},
        states: { assigned: ['assigned'], overdue: ['overdue'], done: ['done'], skipped: ['skipped'] },
      },
    },
  },
  // A tab on HR Core's person page (ADR 0010) and a section of its navigation (ADR 0040).
  surfaces: { 'record:employee@1': { title: 'Onboarding', titles: strings.byLanguage('surfaceTitle') }, 'nav:employee@1': { title: 'Onboarding', titles: strings.byLanguage('surfaceTitle') } },
})
