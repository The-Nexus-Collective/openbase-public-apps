import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { strings } from './shared/strings'
import { CONTRACTS } from './contract'
import { CATEGORIES, DELIVERY, REFERENCE_KINDS, REFERENCE_STATES, REFERENCE_TYPES, SECTIONS, TEMPLATES, TEXT_LANGUAGES } from './shared/references'
import { withFieldTitles } from './shared/field-titles'

/** HR for references (O19): HR by legal entity through groups HR Core keeps (ADR 0062); workspace admins by default. */
const HR = ['role:hr', 'app'] as const
/** Who works on a reference before it is issued: HR and the manager drafting it (O19). */
const DRAFTERS = [...HR, 'field:manager'] as const

/**
 * Text modules per section and language (O23, OPEN-268): the DE pack's, with a dated version so an issued reference
 * can be traced to the modules it used, and HR's own per legal entity. In an assessment section a module is for one
 * grade and HR's own wins over the pack's; in every other section it is one more choice HR picks. No coded wording
 * (§ 109 (2) GewO). A module from before OPEN-268 has a category instead of a section, and its closing a grade.
 */
const modules = defineCollection({
  label: 'Text modules', titles: strings.byLanguage('modules'),
  classification: 'internal',
  writes: 'actions',
  access: { read: [...HR], write: [...HR] },
  fields: {
    section: f.string({ maxLength: 80, label: 'Section', description: `One of ${SECTIONS.join(', ')}, or the id of HR’s own section; empty on a module from before OPEN-268, which has its category.` }),
    category: f.enum(CATEGORIES, { label: 'Category', description: 'The section of a module from before OPEN-268.' }),
    grade: f.number({ integer: true, min: 1, max: 5, label: 'Grade', description: 'In an assessment section: 1 very good to 5 poor; 3 is satisfactory. Empty in the other sections.' }),
    language: f.enum(TEXT_LANGUAGES, { required: true, label: 'Language' }),
    text: f.text({ required: true, maxLength: 2000, label: 'Text', description: 'May use {{name}}, {{firstName}}, {{lastName}}, {{start}}, {{end}}, {{jobTitle}}, {{legalEntity}}.' }),
    country: f.string({ maxLength: 2, label: 'Country' }),
    legalEntity: f.string({ maxLength: 300, label: 'Legal entity', description: 'Empty for every legal entity; HR’s own module for one legal entity wins over one for every legal entity.' }),
    pack: f.string({ maxLength: 80, label: 'Pack module', description: 'The pack’s key and version, e.g. de.expertise.2@2026-12-05; empty for HR’s own.' }),
    archived: f.boolean({ label: 'Archived' }),
  },
  guarantees: { revision: true },
})

/**
 * HR's own sections of a reference (OPEN-268), e.g. a paragraph on further training: a place after one of the
 * reference's sections, filled with HR's own modules by choice, never by grade. For every legal entity or one.
 */
const sections = defineCollection({
  label: 'Own sections', titles: strings.byLanguage('setup_sections'),
  classification: 'internal',
  writes: 'actions',
  access: { read: [...HR], write: [...HR] },
  fields: {
    name: f.string({ required: true, maxLength: 120, label: 'Name', description: 'What HR calls the section; never printed.' }),
    after: f.enum(SECTIONS, { required: true, label: 'After', description: 'The section of the reference it follows.' }),
    legalEntity: f.string({ maxLength: 300, label: 'Legal entity', description: 'Empty for every legal entity.' }),
    archived: f.boolean({ label: 'Archived' }),
  },
  guarantees: { revision: true },
})

/** Whether HR finished setting HR References up: while `doneAt` is empty, Settings shows HR the setup checklist. One record for the workspace. */
const setup = defineCollection({
  label: 'Setup', titles: strings.byLanguage('collection_setup'),
  classification: 'internal',
  writes: 'actions',
  access: { read: [...HR], write: [...HR] },
  fields: {
    doneAt: f.datetime({ label: 'Done at', description: 'When HR marked the setup done; empty while the checklist shows.' }),
  },
})

/**
 * A job reference (§18): final at an exit or interim (O26), simple or qualified. The manager's assessment and the
 * draft are readable by HR and the manager only, never the person (O24); the person reads the final text once the
 * reference is issued (`readers`). Drafts and the assessment are deleted when it is issued (O20).
 */
const references = defineCollection({
  label: 'References', titles: strings.byLanguage('surfaceTitle'),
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
    achievements: f.text({ maxLength: 4000, label: 'Special achievements', description: 'Achievements and projects HR names, often from the manager’s input.' }),
    leavingWished: f.boolean({ label: 'Reason for leaving wished', description: 'The person wishes the reason for leaving stated; without it the reference names none.' }),
    choices: f.json({ label: 'Modules picked', description: '{ section: ["pack:<id>" | "own:<id>"] }: the modules HR picked per section; a section HR did not touch takes the pack’s default.' }),
    assessment: f.json({
      label: 'Assessment',
      access: { read: [...DRAFTERS], write: [...DRAFTERS] },
      description: '{ grades: { category: 1–5 }, notes: { category: text }, tasks, achievements, comment }: the manager’s input; never shown to the person (O24); deleted at issue.',
    }),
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

/**
 * The manager each employment had when References last heard of it, to suggest an interim reference on a change (O26).
 * The app only. A row only serves that suggestion while the employment runs, so it is no tombstone: it goes for good
 * when HR Core reduces or erases the person (OPEN-295). HR Core deletes the employments first, so the row names the
 * employee to be found then.
 */
const managers = defineCollection({
  label: 'Managers seen', titles: strings.byLanguage('collection_managers'),
  classification: 'internal',
  writes: 'actions',
  access: { read: ['app'], write: ['app'] },
  fields: {
    employment: f.string({ required: true, maxLength: 300, label: 'Employment' }),
    employee: f.string({ maxLength: 300, label: 'Employee', description: 'The employee@1 ref of the person; empty on a row from before OPEN-295.' }),
    manager: f.string({ maxLength: 300, label: 'Manager', description: 'The employee@1 ref of the manager.' }),
  },
})

/**
 * HR for references per legal entity (OPEN-293): a holder of the role HR limits to some legal entities hears of the
 * references of those legal entities' people only. A legal entity nobody is named for stays with the holders named
 * for none, else every holder.
 */
const hrScopes = defineCollection({
  label: 'HR per legal entity', titles: strings.byLanguage('hrScopes'),
  classification: 'personal',
  writes: 'actions',
  access: { read: [...HR], write: [...HR] },
  unique: [['person']],
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    legalEntities: f.json({ required: true, label: 'Legal entities', description: 'The legal-entity@1 refs they are HR (references) for; empty: every legal entity.' }),
  },
})

export default defineApp({
  name: 'HR References',
  description:
    'German job references for the people HR Core employs: final and interim, simple and qualified, built section by section from text modules with the manager’s grades and input, checked by HR, printed on the legal entity’s paper for a handwritten signature and filed in the personnel file. HR Offboarding opens one at an exit.',
  subtitle: 'Job references drafted, signed and filed',
  icon: 'file-text',
  color: 'purple',
  category: 'hr',
  roles: {
    hr: { label: 'HR (references)', titles: strings.byLanguage('role_hr'), description: 'Keeps the text modules and sections in Settings, sees and finishes every reference, prints, issues and files it. Assignable to a group HR Core keeps per legal entity.', descriptions: strings.byLanguage('role_hr_description'), default: 'admin' },
  },
  collections: withFieldTitles({ modules, sections, setup, references, managers, hrScopes }, strings),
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
  surfaces: { 'record:employee@1': { title: 'References', titles: strings.byLanguage('surfaceTitle') }, 'nav:employee@1': { title: 'References', titles: strings.byLanguage('surfaceTitle') } },
})
