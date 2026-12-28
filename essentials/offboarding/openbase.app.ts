import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { strings } from './shared/strings'
import { engineCollections } from './engine/collections'
import { DOCUMENT_DELIVERY, DOCUMENT_STATES, KINDS, LOCALES } from './shared/offboarding'
import { withFieldTitles } from './shared/field-titles'

/** HR for offboarding (O19): templates, every run, legal steps. Workspace admins by default; a role can go to a group HR Core keeps per legal entity (ADR 0062). */
const HR = ['role:hr', 'app'] as const

const engine = engineCollections({
  kinds: KINDS,
  // O20: when HR Core reduces or erases the person, the app purges their runs; a closed one expires first.
  expire: true,
  access: {
    setup: { read: [...HR], write: [...HR] },
    // Exits are confidential (O1, O19): members see no run by default. The leaver reads their own run through
    // `readers` only once HR released it; managers and others see only the steps that name them. No `owner`:
    // a run HR starts would otherwise belong to HR.
    // The consents and the dismissal record are sensitive: HR (offboarding) reads them, not only workspace admins (OPEN-233).
    runs: { read: [...HR, 'field:readers'], write: [...HR], sensitive: [...HR] },
    // Responsible people read and complete their steps (O5); the people a mail step goes to read it (`readers`).
    // Writes go through actions, which let only responsible people and HR complete a step (mayWork).
    steps: { read: [...HR, 'field:people', 'field:teams', 'field:readers'], write: [...HR, 'field:people', 'field:teams'] },
    close: [...HR],
  },
  runFields: {
    supervisor: f.person({ label: 'Manager', description: 'The manager’s account, from employment@1.manager; sees only the steps that name the manager.' }),
    released: f.boolean({ label: 'Released to the person', description: 'HR showed the run to the leaver after the exit was told to them (O19); until then the person sees nothing and gets no step.' }),
    releasedAt: f.datetime({ label: 'Released at' }),
    noticeOn: f.date({ label: 'Notice given on', description: 'The day the notice or agreement was handed over, as HR records it: deadlines counting from the notice start here.' }),
    withdrawn: f.boolean({ label: 'Exit withdrawn', description: 'HR Core no longer records the exit; HR confirms before the run is cancelled (O8).' }),
    hearing: f.json({ label: 'Works council heard', description: '{ heardOn, kind (ordinary, extraordinary), answer (none, agreed, concerns, objection), answerOn }: the hearing before a dismissal (OD19).' }),
    // Which consents an authority gave says what protection the person has: health data, HR only (O18, OD20).
    consents: f.json({ label: 'Consents', sensitive: 'health', access: { read: [...HR], write: [...HR] }, description: '{ severeDisability, maternity, parentalLeave }: the day the authority consented to the dismissal (OD20).' }),
    dismissal: f.json({ label: 'Dismissal sent', sensitive: 'health', access: { read: [...HR], write: [...HR] }, description: '{ sentOn, deliveredOn, how, by, claimEnd, reasons }: the written notice on paper, how and when it was handed over (OD18), and why HR let it go where a fact was not known.' }),
  },
})

/**
 * The exit documents Offboarding draws (O12): the German leave certificate, the Polish work certificate and the
 * retention notice. HR only: they carry leave and, for HR with Leave's sick details, sickness figures.
 */
const documents = defineCollection({
  label: 'Exit documents', titles: strings.byLanguage('exitDocumentsHeading'),
  classification: 'personal',
  writes: 'actions',
  // The content holds Leave's figures (sickness ones only with its sick details): HR (offboarding) reads it, not only
  // workspace admins, or HR's draft shows empty (OPEN-233, 10.1).
  access: { read: [...HR], write: [...HR], sensitive: [...HR] },
  fields: {
    run: f.ref('runs', { required: true, label: 'Run' }),
    step: f.string({ maxLength: 80, label: 'Step', description: 'The document step of the run it belongs to.' }),
    kind: f.string({ required: true, maxLength: 80, label: 'Document', description: 'de.leaveCertificate, pl.workCertificate or pl.retentionNotice.' }),
    language: f.enum(LOCALES, { required: true, label: 'Language', description: 'The language the document is drawn in; by default the country’s.' }),
    fields: f.json({ label: 'Content', sensitive: 'health', description: '{ auto, edits, unit, sickDetails }: what the apps gave, what HR filled or corrected, the leave unit, whether sickness figures were shared.' }),
    state: f.enum(DOCUMENT_STATES, { required: true, label: 'State' }),
    pdf: f.file({ accept: ['application/pdf'], maxSizeMb: 20, label: 'PDF' }),
    job: f.string({ maxLength: 200, label: 'Drawing job' }),
    error: f.string({ maxLength: 500, label: 'Why drawing failed' }),
    issuedOn: f.date({ label: 'Issued on' }),
    issuedBy: f.person({ label: 'Issued by' }),
    filed: f.string({ maxLength: 200, label: 'Filed as', description: 'The personnel file’s document id, once filed in HR Core.' }),
    deliveredOn: f.date({ label: 'Handed over on' }),
    delivery: f.enum(DOCUMENT_DELIVERY, { label: 'Handed over', description: 'In person, by post, to a person the leaver authorised, or electronically with proof of delivery (OP23, OP26).' }),
  },
})

/** A CSV of the offboardings the person could see when they asked; only they read it, and it goes after a day. */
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

/**
 * An exit whose offboarding did not start on its own (OPEN-224): HR Core did not give the employment or its legal
 * entity, or no template's rules fit. HR is told; it goes once a run starts for the employment or HR Core removes
 * the person.
 */
const starts = defineCollection({
  label: 'Missed starts', titles: strings.byLanguage('collection_starts'),
  classification: 'personal',
  writes: 'actions',
  access: { read: [...HR], write: [...HR] },
  fields: {
    employment: f.string({ required: true, maxLength: 300, label: 'Employment', description: 'The employment@1 ref HR Core named in its leaving event.' }),
    employee: f.string({ maxLength: 300, label: 'Person', description: 'The employee@1 ref, when HR Core gave it.' }),
    problem: f.enum(['unread', 'noTemplate'], { required: true, label: 'Why', description: 'unread: HR Core did not answer for the employment or its legal entity, after the retries; noTemplate: no template’s rules fit.' }),
  },
})

/**
 * HR for offboarding per legal entity (OPEN-242): a holder of the role HR limits to some legal entities gets the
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
    legalEntities: f.json({ required: true, label: 'Legal entities', description: 'The legal-entity@1 refs they are HR (offboarding) for; empty: every legal entity.' }),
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
  name: 'HR Offboarding',
  description:
    'Offboarding for the people HR Core records an exit for: templates of steps with responsible people and deadlines counted from the exit, the last working day or the notice, a confidential run per exit that HR shows the leaver when the time is right, and the legal steps at the end for Germany and Poland as country rules.',
  subtitle: 'Every exit handled, on time and in confidence',
  icon: 'briefcase',
  color: 'slate',
  category: 'hr',
  services: ['mail'],
  roles: {
    hr: { label: 'HR (offboarding)', titles: strings.byLanguage('role_hr'), description: 'Keeps the step library, groups and templates, sees and changes every offboarding, releases it to the leaver and closes runs. Nobody else sees an offboarding unless a step names them.', descriptions: strings.byLanguage('role_hr_description'), default: 'admin' },
  },
  collections: withFieldTitles({ ...engine, documents, exports, starts, hrScopes, setup }, strings),
  contracts: {
    asks: ['employee@1', 'employment@1', 'legal-entity@1', 'location@1', 'working-time@1', 'compensation@1', 'pay-component@1', 'absence-payroll@1', 'payroll-exit@1', 'reference@1', 'signature-request@1'],
    callsAsApp: ['employment@1'],
  },
  // A tab on HR Core's person page (ADR 0010) and a section of its navigation (ADR 0040).
  surfaces: { 'record:employee@1': { title: 'Offboarding', titles: strings.byLanguage('surfaceTitle') }, 'nav:employee@1': { title: 'Offboarding', titles: strings.byLanguage('surfaceTitle') } },
})
