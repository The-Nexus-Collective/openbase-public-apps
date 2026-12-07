import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { CONTRACTS } from './contract'
import { CATEGORIES, DELIVERY, REFERENCE_KINDS, REFERENCE_STATES, REFERENCE_TYPES, TEMPLATES, TEXT_LANGUAGES } from './shared/references'

/** HR for references (O19): HR by legal entity through groups HR Core keeps (ADR 0062); workspace admins by default. */
const HR = ['role:hr', 'app'] as const
/** Who works on a reference before it is issued: HR and the manager drafting it (O19). */
const DRAFTERS = [...HR, 'field:manager'] as const

/**
 * Text modules per category, grade and language (O23): the DE pack's, with a dated version so an issued reference
 * can be traced to the modules it used, and HR's own per legal entity. No coded wording (§ 109 (2) GewO).
 */
const modules = defineCollection({
  label: 'Text modules',
  classification: 'internal',
  writes: 'actions',
  access: { read: [...HR], write: [...HR] },
  fields: {
    category: f.enum(CATEGORIES, { required: true, label: 'Category' }),
    grade: f.number({ required: true, integer: true, min: 1, max: 5, label: 'Grade', description: '1 very good to 5 poor; 3 is satisfactory.' }),
    language: f.enum(TEXT_LANGUAGES, { required: true, label: 'Language' }),
    text: f.text({ required: true, maxLength: 2000, label: 'Text', description: 'May use {{name}}, {{firstName}}, {{lastName}}, {{start}}, {{end}}, {{jobTitle}}, {{legalEntity}}.' }),
    country: f.string({ maxLength: 2, label: 'Country' }),
    legalEntity: f.string({ maxLength: 300, label: 'Legal entity', description: 'Empty for every legal entity; HR’s own module for one legal entity wins over the pack’s.' }),
    pack: f.string({ maxLength: 80, label: 'Pack module', description: 'The pack’s key and version, e.g. de.expertise.2@2026-12-05; empty for HR’s own.' }),
    archived: f.boolean({ label: 'Archived' }),
  },
  guarantees: { revision: true },
})

/**
 * A job reference (§18): final at an exit or interim (O26), simple or qualified. The manager's assessment and the
 * draft are readable by HR and the manager only, never the person (O24); the person reads the final text once the
 * reference is issued (`readers`). Drafts and the assessment are deleted when it is issued (O20).
 */
const references = defineCollection({
  label: 'References',
  classification: 'personal',
  writes: 'actions',
  // The person writes only through the actions that let them ask for their interim reference or a correction.
  access: { read: [...DRAFTERS, 'field:readers'], write: [...DRAFTERS, 'field:person'] },
  lifecycle: {
    field: 'state',
    initial: 'requested',
    transitions: {
      start: { from: ['requested'], to: 'drafting', label: 'Start drafting', by: [...DRAFTERS] },
      finalize: { from: ['drafting'], to: 'final', label: 'Final text', by: [...HR], sets: ['finalText', 'reviewed'] },
      reopen: { from: ['final'], to: 'drafting', label: 'Back to drafting', by: [...HR] },
      issue: { from: ['final'], to: 'issued', label: 'Issued', by: [...HR], sets: ['issuedOn', 'deliveredOn', 'delivery', 'filed', 'readers', 'assessment', 'draft'] },
      cancel: { from: ['requested', 'drafting', 'final'], to: 'cancelled', label: 'Cancel', by: [...HR], sets: ['reason'] },
      // A final record can be neither deleted nor purged: when HR Core reduces or erases the person, the app expires it first (O20).
      expire: { from: ['issued', 'cancelled'], to: 'expired', label: 'Expire', by: ['app'] },
    },
    // `expired` is not final: the app deletes and purges the record right after.
    final: ['issued', 'cancelled'],
  },
  fields: {
    employee: f.string({ required: true, maxLength: 300, label: 'Employee', description: 'The employee@1 ref.' }),
    employment: f.string({ required: true, maxLength: 300, label: 'Employment', description: 'The employment@1 ref.' }),
    person: f.person({ label: 'Person', description: 'The person’s account; reads the final text once issued.' }),
    name: f.string({ maxLength: 300, search: true, label: 'Name' }),
    legalEntity: f.string({ maxLength: 300, label: 'Legal entity' }),
    kind: f.enum(REFERENCE_KINDS, { required: true, label: 'Kind' }),
    type: f.enum(REFERENCE_TYPES, { label: 'Type', description: 'Qualified unless the person asks for a simple one.' }),
    template: f.enum(TEMPLATES, { label: 'Template' }),
    language: f.enum(TEXT_LANGUAGES, { label: 'Language of the text' }),
    due: f.date({ label: 'Due' }),
    why: f.text({ maxLength: 500, label: 'Reason for an interim reference', description: 'A new manager, a transfer, a long leave, a restructuring, or the person’s own wish (Z5).' }),
    requestedBy: f.string({ maxLength: 200, label: 'Requested by', description: 'The app or the person that asked; for the events.' }),
    callerReference: f.string({ maxLength: 200, label: 'Caller’s reference' }),
    manager: f.person({ label: 'Manager', description: 'The manager who assesses and drafts with HR (O19).' }),
    signer: f.person({ label: 'Signs', description: 'A person senior to the employee, or HR (Z4).' }),
    signerTitle: f.string({ maxLength: 200, label: 'Signer’s position' }),
    values: f.json({ label: 'Copied values', description: 'Name, start, end, job title, job description and legal entity, as HR Core gave them.' }),
    leads: f.boolean({ label: 'Leads others', description: 'Whether leadership is assessed.' }),
    duties: f.text({ maxLength: 4000, label: 'Tasks', description: 'The tasks and, for a trainee, the aim and the skills learned (Z6).' }),
    assessment: f.json({ label: 'Assessment', access: { read: [...DRAFTERS], write: [...DRAFTERS] }, description: '{ grades: { category: 1–5 }, notes: { category: text } }: the manager’s; never shown to the person (O24); deleted at issue.' }),
    draft: f.text({ maxLength: 20000, label: 'Draft', access: { read: [...DRAFTERS], write: [...DRAFTERS] }, description: 'The text while HR and the manager work on it; deleted at issue.' }),
    draftBy: f.person({ label: 'Last changed by' }),
    reviewed: f.boolean({ label: 'Checked by HR', description: 'HR checked the latest change of the draft (Z1).' }),
    used: f.json({ label: 'Modules used', description: 'The pack modules and versions the text was drafted from, so it can be traced.' }),
    basedOn: f.string({ maxLength: 80, label: 'Based on', description: 'The last interim reference a final one starts from (Z5).' }),
    finalText: f.text({ maxLength: 20000, label: 'Text' }),
    pdf: f.file({ accept: ['application/pdf'], maxSizeMb: 20, label: 'To print' }),
    scan: f.file({ accept: ['application/pdf', 'image/png', 'image/jpeg'], maxSizeMb: 20, label: 'Signed scan' }),
    issuedOn: f.date({ label: 'Dated', description: 'The day of issue printed on it; a correction keeps the original day (Z7).' }),
    deliveredOn: f.date({ label: 'Handed over on' }),
    delivery: f.enum(DELIVERY, { label: 'Handed over' }),
    filed: f.string({ maxLength: 200, label: 'Filed as' }),
    correctionOf: f.string({ maxLength: 80, label: 'Corrects', description: 'The reference a corrected one replaces (Z7).' }),
    readers: f.people({ label: 'Reads the text', description: 'The person once it is issued.' }),
    reason: f.text({ maxLength: 2000, label: 'Why cancelled' }),
    state: f.enum(REFERENCE_STATES, { required: true, label: 'State' }),
  },
})

/** The manager each employment had when References last heard of it, to suggest an interim reference on a change (O26). The app only. */
const managers = defineCollection({
  label: 'Managers seen',
  classification: 'internal',
  writes: 'actions',
  access: { read: ['app'], write: ['app'] },
  fields: {
    employment: f.string({ required: true, maxLength: 300, label: 'Employment' }),
    manager: f.string({ maxLength: 300, label: 'Manager', description: 'The employee@1 ref of the manager.' }),
  },
})

export default defineApp({
  name: 'HR References',
  description:
    'German job references for the people HR Core employs: final and interim, simple and qualified, drafted from text modules by the manager’s assessment, checked by HR, printed on the legal entity’s paper for a handwritten signature and filed in the personnel file. HR Offboarding opens one at an exit.',
  subtitle: 'Job references drafted, signed and filed',
  icon: 'file-text',
  color: 'purple',
  category: 'hr',
  roles: {
    hr: { label: 'HR (references)', description: 'Keeps the text modules, sees and finishes every reference, prints, issues and files it. Assignable to a group HR Core keeps per legal entity.', default: 'admin' },
  },
  collections: { modules, references, managers },
  contracts: {
    defines: CONTRACTS,
    asks: ['employee@1', 'employment@1', 'legal-entity@1', 'location@1'],
    holds: {
      'reference@1': {
        collection: 'references',
        fields: { employee: 'employee', employment: 'employment', kind: 'kind', due: 'due', issuedOn: 'issuedOn' },
        actions: { request: 'requestReference' },
        states: { open: ['requested', 'drafting', 'final'], issued: ['issued'], cancelled: ['cancelled'] },
      },
    },
  },
  surfaces: { 'record:employee@1': { title: 'References' }, 'nav:employee@1': { title: 'References' } },
})
