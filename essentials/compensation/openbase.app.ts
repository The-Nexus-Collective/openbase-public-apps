import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { strings } from './shared/strings'
import { CONTRACTS } from './contract'
import { CHANNELS, REQUEST_KINDS, REQUEST_STATES } from './shared/requests'
import { CATEGORY_BASES } from './shared/categories'
import { BUDGET_BASES, CHANGE_STATES, CYCLE_KINDS, CYCLE_STATES, INELIGIBLE, ROW_STATES } from './shared/cycles'
import { withFieldTitles } from './shared/field-titles'

/** Compensation admins: HR with the pay right in HR Core sees pay through it (C7); workspace admins by default. */
const HR = ['role:hr', 'app'] as const

/**
 * A salary band of a job of HR Core's catalog (`job@1`, C2): minimum, midpoint and maximum of a year's base pay at
 * full time, in one currency, from a day, for one location, one legal entity or everywhere. A later band of the same
 * job and place takes over from its day; the earlier one stays as history.
 */
const bands = defineCollection({
  label: 'Salary bands', titles: strings.byLanguage('bands'),
  classification: 'internal',
  writes: 'actions',
  access: { read: [...HR, 'field:readerApps', 'members:shown'], write: [...HR] },
  unique: [['job', 'legalEntity', 'location', 'validFrom']],
  fields: {
    job: f.string({ required: true, maxLength: 300, label: 'Job', description: 'The job@1 ref.' }),
    jobName: f.string({ maxLength: 200, search: true, label: 'Job (name)', description: 'A copy of the job’s name when the band was saved.' }),
    legalEntity: f.string({ maxLength: 300, label: 'Legal entity', description: 'The legal-entity@1 ref; empty with a location or for everywhere.' }),
    location: f.string({ maxLength: 300, label: 'Location', description: 'The location@1 ref; empty for a legal entity or everywhere.' }),
    min: f.money({ required: true, label: 'Minimum', description: 'A year’s base pay at full time, gross.' }),
    mid: f.money({ label: 'Midpoint', description: 'Empty: halfway between minimum and maximum.' }),
    max: f.money({ required: true, label: 'Maximum' }),
    validFrom: f.date({ required: true, label: 'From' }),
    note: f.text({ maxLength: 1000, label: 'Note' }),
    readerApps: f.apps({ label: 'Apps that read', description: 'Apps HR lets read pay ranges as themselves (pay-range@1), e.g. Recruiting; kept from Settings.' }),
    shown: f.boolean({ label: 'Shown to employees', description: 'Its legal entity shows all ranges to members (C12); kept from the pay criteria. A band for everywhere is shown once any legal entity shows them.' }),
  },
  guarantees: { revision: true },
})

/**
 * The evaluation of a job on the four criteria of Art. 4(4) of Directive 2023/970 (C3): points per criterion, the
 * weighted total and the pay category the job belongs to. One record per job.
 */
const evaluations = defineCollection({
  label: 'Job evaluations', titles: strings.byLanguage('collection_evaluations'),
  classification: 'internal',
  writes: 'actions',
  access: { read: [...HR], write: [...HR] },
  unique: [['job']],
  fields: {
    job: f.string({ required: true, maxLength: 300, label: 'Job', description: 'The job@1 ref.' }),
    jobName: f.string({ maxLength: 200, search: true, label: 'Job (name)' }),
    scores: f.json<Record<string, number>>({ label: 'Points', description: '{ skills, effort, responsibility, conditions }: 1 to 10 each; empty until HR evaluates the job.' }),
    total: f.number({ label: 'Total', description: 'The weighted total, 10 to 100, from the weights in force.' }),
    category: f.ref('categories', { onDelete: 'nullify', label: 'Pay category' }),
    evaluatedOn: f.date({ label: 'Evaluated on' }),
    evaluatedBy: f.person({ label: 'Evaluated by' }),
    note: f.text({ maxLength: 2000, label: 'Note', description: 'Why the job got these points, for whoever checks the evaluation later.' }),
  },
  guarantees: { revision: true },
})

/**
 * A pay category: workers doing the same work or work of equal value (Art. 3(1)(h) Directive 2023/970), the group
 * pay is compared in. HR confirms it, says on what it rests and who agreed to it (works council, unions) and when.
 */
const categories = defineCollection({
  label: 'Pay categories', titles: strings.byLanguage('categoriesTitle'),
  classification: 'internal',
  writes: 'actions',
  access: { read: [...HR], write: [...HR] },
  fields: {
    name: f.string({ required: true, maxLength: 120, search: true, label: 'Name' }),
    legalEntity: f.string({ maxLength: 300, label: 'Legal entity', description: 'The legal-entity@1 ref; empty for every legal entity.' }),
    basis: f.enum(CATEGORY_BASES, { required: true, label: 'Rests on', description: 'evaluation: the job evaluation; grade: the jobs’ grade; agreement: a pay group of a collective agreement.' }),
    description: f.text({ maxLength: 2000, label: 'Description' }),
    agreedWith: f.string({ maxLength: 300, label: 'Agreed with', description: 'e.g. the works council or the unions; empty when no one was asked.' }),
    agreedOn: f.date({ label: 'Agreed on' }),
    confirmedBy: f.person({ label: 'Confirmed by' }),
    confirmedOn: f.date({ label: 'Confirmed on' }),
  },
  guarantees: { revision: true },
})

/** How jobs are evaluated in this workspace: the weights of the four criteria and how wide a suggested group is. One record. */
const settings = defineCollection({
  label: 'Settings', titles: strings.byLanguage('settings'),
  classification: 'internal',
  writes: 'actions',
  access: { read: [...HR], write: [...HR] },
  fields: {
    weights: f.json<Record<string, number>>({ label: 'Weights', description: '{ skills, effort, responsibility, conditions } in percent, adding up to 100.' }),
    categoryWidth: f.number({ min: 2, max: 50, integer: true, label: 'Points per suggested group' }),
    rangeApps: f.apps({ label: 'Apps that read pay ranges', description: 'Apps HR lets read pay-range@1 as themselves, e.g. Recruiting for job postings.' }),
  },
})

/** Whether HR finished setting HR Compensation up: while `doneAt` is empty, Settings shows HR the setup checklist. One record. */
const setup = defineCollection({
  label: 'Setup', titles: strings.byLanguage('collection_setup'),
  classification: 'internal',
  writes: 'actions',
  access: { read: [...HR], write: [...HR] },
  fields: { doneAt: f.datetime({ label: 'Done at', description: 'When HR marked the setup done; empty while the checklist shows.' }) },
})

/**
 * A compensation review cycle (C6): a draft HR prepares, open while supervisors propose, closed for HR's check,
 * waiting for a sign-off in the Approvals app where it needs one, completed once locked, archived when done with.
 * Its currency and the rates HR typed convert the budget (C9).
 */
const cycles = defineCollection({
  label: 'Review cycles', titles: strings.byLanguage('cycles'),
  classification: 'internal',
  writes: 'actions',
  access: { read: [...HR, 'field:managers', 'field:supervisors', 'field:viewers', 'field:letterReaders'], write: [...HR, 'field:managers'] },
  unique: [['name']],
  fields: {
    name: f.string({ required: true, maxLength: 120, search: true, label: 'Name' }),
    state: f.enum(CYCLE_STATES, { required: true, label: 'State' }),
    legalEntities: f.json<string[]>({ label: 'Legal entities', description: 'legal-entity@1 refs; empty: every legal entity.' }),
    currency: f.string({ required: true, maxLength: 3, label: 'Currency' }),
    rates: f.json<Record<string, string>>({ label: 'Rates', description: '{ "PLN": "0.23" }: one unit of that currency in the cycle’s currency, as HR typed it.' }),
    kind: f.enum(CYCLE_KINDS, { label: 'Kind', description: 'review (empty): raises, promotions, target bonuses and one-time payments; bonus: a bonus round of one-time payments only, written to HR Core as bonus components.' }),
    budgetPercent: f.number({ min: 0, max: 50, label: 'Budget in percent' }),
    budgetAmount: f.string({ maxLength: 20, label: 'Budget as an amount', description: 'A total in the cycle’s currency, e.g. "120000.00"; set, it is the budget and the percent is not used. Shared out to each worksheet by base pay.' }),
    hiddenColumns: f.json<string[]>({ label: 'Worksheet columns left out', description: 'The worksheet columns HR or a cycle manager hid for everyone in this cycle.' }),
    budgetBase: f.number({ min: 0, label: 'Base pay of the cycle', description: 'In cents of the cycle’s currency: the base pay of everyone taking part, so each worksheet’s share of an amount budget is the same whoever reads it.' }),
    filters: f.json<Record<string, unknown>>({ label: 'Who takes part', description: '{ relationships, teams, locations, startedBy, unchangedSince }: besides the legal entities, only these employments take part.' }),
    budgetBasis: f.enum(BUDGET_BASES, { label: 'Budget counted on', description: 'fullTime: base pay as a year at full time; effective: as a year as paid.' }),
    effectiveDate: f.date({ label: 'Effective from' }),
    signOff: f.boolean({ label: 'Sign-off in the Approvals app' }),
    managers: f.people({ label: 'Cycle managers', description: 'Edit every proposal and close the cycle, besides HR.' }),
    viewers: f.people({ label: 'Cycle viewers', description: 'Read every row of the cycle, pay included, and change nothing, e.g. the management.' }),
    supervisors: f.people({ label: 'Supervisors', description: 'Everyone in a participant’s manager chain at launch; they read the cycle.' }),
    letterReaders: f.people({ label: 'Managers who read letters', description: 'Everyone who reads a reward letter of the cycle (participants.letterReaders); they read the cycle; kept by Compensation.' }),
    snapshotOn: f.date({ label: 'Snapshot of', description: 'The day pay was read from HR Core at launch.' }),
    launchedBy: f.person({ label: 'Launched by' }),
    completedBy: f.person({ label: 'Completed by', description: 'Who asked for the sign-off.' }),
    approval: f.string({ maxLength: 300, label: 'Sign-off', description: 'The approval@1 ref of the sign-off request.' }),
    letterHint: f.enum(['templateGone', 'noTemplateApp'] as const, { label: 'Letter hint', description: 'Why the last letters fell back to the base letter although a template was chosen.' }),
    letterPreview: f.file({ accept: ['application/pdf'], maxSizeMb: 10, label: 'Letter preview', description: 'The last preview of a letter from the chosen template.' }),
    secondNeeded: f.boolean({ label: 'Needs a second person', description: 'Set when a cycle without the Approvals app was to be completed by the only person who proposed in it.' }),
    completedAt: f.datetime({ label: 'Completed at' }),
    writtenAt: f.datetime({ label: 'Written to HR Core at' }),
  },
  guarantees: { revision: true },
})

/** A guideline of a cycle: a raise in percent for everyone meeting its conditions; a person's suggestion adds up the ones they meet. */
const guidelines = defineCollection({
  label: 'Guidelines', titles: strings.byLanguage('guidelinesTitle'),
  classification: 'internal',
  writes: 'actions',
  access: { read: [...HR, 'field:managers'], write: [...HR] },
  fields: {
    cycle: f.ref('cycles', { required: true, label: 'Cycle' }),
    legalEntity: f.string({ maxLength: 300, label: 'Legal entity' }),
    location: f.string({ maxLength: 300, label: 'Location' }),
    team: f.string({ maxLength: 300, label: 'Team' }),
    standing: f.enum(['below', 'within', 'above'] as const, { label: 'Where pay sits in the band' }),
    rating: f.string({ maxLength: 60, label: 'Rating', description: 'A performance rating as HR imported it, e.g. Exceeds.' }),
    percent: f.number({ required: true, min: -50, max: 50, label: 'Raise in percent' }),
    managers: f.people({ label: 'Cycle managers', description: 'A copy of the cycle’s, so they read its guidelines.' }),
  },
})

/**
 * One person in a cycle, a row of a worksheet: what HR Core held for them on the snapshot day, read as HR at launch
 * (pay, working time, target bonus, job, band), their manager chain, who holds the row now and the proposal. The chain
 * reads the row while the cycle is open; closing the cycle takes that away (C7).
 */
const participants = defineCollection({
  label: 'People in cycles', titles: strings.byLanguage('collection_participants'),
  classification: 'personal',
  writes: 'actions',
  // A reward letter's readers see its row read only, and every read of a row is logged, as letters carry pay (Till, 2026-12-11).
  access: { read: [...HR, 'field:readers', 'field:cycleTeam', 'field:letterReaders'], write: [...HR, 'field:reviewers', 'field:cycleTeam'] },
  fields: {
    cycle: f.ref('cycles', { required: true, label: 'Cycle' }),
    employment: f.string({ required: true, maxLength: 300, label: 'Employment', description: 'The employment@1 ref.' }),
    employee: f.string({ maxLength: 300, label: 'Person', description: 'The employee@1 ref.' }),
    name: f.string({ maxLength: 300, search: true, label: 'Name' }),
    jobTitle: f.string({ maxLength: 200, label: 'Job title' }),
    job: f.string({ maxLength: 300, label: 'Job', description: 'The job@1 ref on the snapshot day.' }),
    legalEntity: f.string({ maxLength: 300, label: 'Legal entity' }),
    location: f.string({ maxLength: 300, label: 'Location' }),
    team: f.string({ maxLength: 300, label: 'Team' }),
    chain: f.json<string[]>({ label: 'Manager chain', description: 'Accounts above the person, nearest first, at launch.' }),
    reviewers: f.people({ label: 'Reviewers', description: 'The manager chain while the cycle is open, who change the row as it comes to them; empty once it is closed.' }),
    cycleTeam: f.people({ label: 'Cycle managers' }),
    readers: f.people({ label: 'Readers', description: 'Everyone who reads the row besides HR and the cycle managers: the manager chain while the cycle is open, and the cycle’s viewers.' }),
    letterReaders: f.people({ label: 'Managers who read the letter', description: 'Once the cycle is completed and the letter made: exactly the managers who read the person’s pay in HR Core (its legal entity’s payForManagers: none, the line manager or everyone above), while the employment runs; read only; kept by Compensation.' }),
    personnelNumber: f.string({ maxLength: 40, search: true, label: 'Personnel number', description: 'As HR Core had it at launch; ratings are matched by it.' }),
    rating: f.string({ maxLength: 60, label: 'Rating', description: 'A performance rating HR imported for this cycle.' }),
    holder: f.person({ label: 'Held by', description: 'The manager whose worksheet the row is on; empty once it went to HR.' }),
    state: f.enum(ROW_STATES, { required: true, label: 'State' }),
    reason: f.enum(INELIGIBLE, { label: 'Not taking part because' }),
    base: f.money({ label: 'Base pay', description: 'Per interval, as HR Core held it on the snapshot day.' }),
    interval: f.enum(['month', 'year', 'hour'] as const, { label: 'Per' }),
    paymentsPerYear: f.number({ label: 'Salaries a year' }),
    weeklyHours: f.number({ label: 'Weekly hours' }),
    fullTimeHours: f.number({ label: 'Full-time week' }),
    fullTime: f.money({ label: 'A year at full time' }),
    effective: f.money({ label: 'A year as paid' }),
    payFrom: f.date({ label: 'Base pay from', description: 'The day the base pay read at launch started; a later entry in HR Core is a change since.' }),
    targetBonus: f.money({ label: 'Target bonus' }),
    targetBonusRef: f.string({ maxLength: 300, label: 'Target bonus record', description: 'The pay-component@1 ref a new target bonus replaces.' }),
    targetRecurrence: f.string({ maxLength: 20, label: 'Target bonus paid' }),
    bandMin: f.money({ label: 'Band minimum' }),
    bandMax: f.money({ label: 'Band maximum' }),
    bandMid: f.money({ label: 'Band midpoint', description: 'The midpoint HR set; empty: halfway between minimum and maximum.' }),
    position: f.number({ label: 'Position in band' }),
    standing: f.enum(['below', 'within', 'above'] as const, { label: 'Where pay sits in the band' }),
    suggestion: f.number({ label: 'Suggested raise in percent' }),
    newBase: f.money({ label: 'New base pay' }),
    noChange: f.boolean({ label: 'No change', description: 'The manager decided on no change for this person; every row needs a proposal or this before a worksheet is submitted.' }),
    proposedBy: f.person({ label: 'Last proposed by', description: 'Who last changed the proposal; for the four-eyes check when a cycle completes without a sign-off.' }),
    newJob: f.string({ maxLength: 300, label: 'New job', description: 'The job@1 ref of a promotion.' }),
    newJobName: f.string({ maxLength: 200, label: 'New job (name)' }),
    newTargetBonus: f.money({ label: 'New target bonus' }),
    oneTime: f.money({ label: 'One-time payment' }),
    effectiveDate: f.date({ label: 'Effective from' }),
    note: f.text({ maxLength: 2000, label: 'Note' }),
    written: f.json<Record<string, string>>({ label: 'Written to HR Core', description: '{ job, base, target, oneTime }: the HR Core records written back.' }),
    problem: f.string({ maxLength: 40, label: 'Not written because', description: 'payChanged, noHrCore or refused.' }),
    letter: f.file({ accept: ['application/pdf'], maxSizeMb: 10, label: 'Reward letter', description: 'The letter of the person’s change, in their language, made once the cycle is completed.' }),
    letterFiled: f.string({ maxLength: 100, label: 'Letter filed as', description: 'The document in HR Core’s personnel file.' }),
    letterFrom: f.enum(['base', 'template'] as const, { label: 'Letter made from', description: 'base: Compensation’s own letter; template: the template HR chose.' }),
    letterPending: f.string({ maxLength: 300, label: 'Letter being prepared', description: 'The template app’s preview while it turns a Word template into a PDF.' }),
    letterRequest: f.string({ maxLength: 300, label: 'Receipt request', description: 'The signature-request@1 ref of the request to sign for receipt.' }),
    signState: f.enum(['sent', 'signed', 'declined', 'cancelled'] as const, { label: 'Receipt' }),
    signedLetter: f.file({ accept: ['application/pdf'], maxSizeMb: 10, label: 'Signed letter', description: 'The letter the person signed for receipt; filed instead of the unsigned one.' }),
  },
  guarantees: { revision: true, reads: 'logged' },
})

/**
 * A pay change of one person outside a review cycle (C8): the pay as it was when asked (read as whoever asked), the
 * change, and its way through the Approvals app until HR writes it to HR Core. Read by HR and whoever asked.
 */
const changes = defineCollection({
  label: 'Pay changes', titles: strings.byLanguage('changes'),
  classification: 'personal',
  writes: 'actions',
  access: { read: [...HR, 'field:readers'], write: [...HR, 'field:readers'] },
  fields: {
    employment: f.string({ required: true, maxLength: 300, label: 'Employment', description: 'The employment@1 ref.' }),
    employee: f.string({ maxLength: 300, label: 'Person', description: 'The employee@1 ref.' }),
    name: f.string({ maxLength: 300, search: true, label: 'Name' }),
    subject: f.person({ label: 'Account of the person', description: 'Never approves the change.' }),
    jobTitle: f.string({ maxLength: 200, label: 'Job title' }),
    job: f.string({ maxLength: 300, label: 'Job', description: 'The job@1 ref when asked.' }),
    legalEntity: f.string({ maxLength: 300, label: 'Legal entity' }),
    requestedBy: f.person({ label: 'Asked by' }),
    readers: f.people({ label: 'Readers', description: 'Whoever asked; HR reads every change.' }),
    state: f.enum(CHANGE_STATES, { required: true, label: 'State' }),
    base: f.money({ label: 'Base pay', description: 'Per interval, as HR Core showed it to whoever asked.' }),
    interval: f.enum(['month', 'year', 'hour'] as const, { label: 'Per' }),
    paymentsPerYear: f.number({ label: 'Salaries a year' }),
    fullTime: f.money({ label: 'A year at full time' }),
    payFrom: f.date({ label: 'Base pay from' }),
    position: f.number({ label: 'Position in band' }),
    outsideBand: f.boolean({ label: 'Outside the band' }),
    targetBonus: f.money({ label: 'Target bonus' }),
    targetBonusRef: f.string({ maxLength: 300, label: 'Target bonus record' }),
    targetRecurrence: f.string({ maxLength: 20, label: 'Target bonus paid' }),
    newBase: f.money({ label: 'New base pay' }),
    newJob: f.string({ maxLength: 300, label: 'New job' }),
    newJobName: f.string({ maxLength: 200, label: 'New job (name)' }),
    newTargetBonus: f.money({ label: 'New target bonus' }),
    oneTime: f.money({ label: 'One-time payment' }),
    effectiveDate: f.date({ required: true, label: 'Effective from' }),
    note: f.text({ maxLength: 2000, label: 'Why' }),
    approval: f.string({ maxLength: 300, label: 'Approval', description: 'The approval@1 ref.' }),
    written: f.json<Record<string, string>>({ label: 'Written to HR Core' }),
    problem: f.string({ maxLength: 40, label: 'Not written because' }),
  },
  guarantees: { revision: true },
})

/**
 * The pay criteria of a legal entity (Art. 6 Directive 2023/970, Poland's pay regulation): how pay, pay levels and
 * progression are set, as HR writes them. Once published every member of the workspace reads them (C12).
 */
const policies = defineCollection({
  label: 'Pay criteria', titles: strings.byLanguage('criteriaTitle'),
  classification: 'internal',
  writes: 'actions',
  // Kept in HR Core since 2026-12-11 (legal-entity@1.collectiveBinding, works-council@1): one source of truth.
  removed: ['tariff', 'worksCouncil', 'councilMembers'],
  access: { read: [...HR, 'members:published'], write: [...HR] },
  unique: [['legalEntity']],
  fields: {
    legalEntity: f.string({ required: true, maxLength: 300, label: 'Legal entity', description: 'The legal-entity@1 ref.' }),
    legalEntityName: f.string({ maxLength: 300, label: 'Legal entity (name)', description: 'The name when the criteria were saved, for readers without HR Core.' }),
    criteria: f.text({ maxLength: 20000, label: 'Pay criteria', description: 'How pay, pay levels and progression are set: the criteria, the bands, how raises are decided; or the pay regulation.' }),
    published: f.boolean({ label: 'Published', description: 'Every member reads it.' }),
    showOwnBand: f.boolean({ label: 'People see their own band', description: 'Off by default (C12): on, each person of this legal entity sees the band of their own job and where their pay sits in it; no one else’s.' }),
    showRanges: f.boolean({ label: 'People see all ranges', description: 'Off by default (C12): on, every member reads the bands of this legal entity.' }),
    publishedOn: f.date({ label: 'Published on' }),
    publishedBy: f.person({ label: 'Published by' }),
  },
  guarantees: { revision: true },
})

/**
 * Each person's own salary band (C12, Till 2026-12-10: a per-person copy): one record per running employment in a
 * legal entity that lets people see their own band, read by that person only, never by HR or colleagues. It holds the
 * band of their job and place on the company's day, nothing else. Compensation keeps it as itself from HR Core's events,
 * band and setting changes, and rebuilds every copy each night so a missed event cannot leave a wrong band showing.
 */
const ownBands = defineCollection({
  label: 'Own salary bands', titles: strings.byLanguage('collection_ownBands'),
  classification: 'personal',
  writes: 'actions',
  // The app keeps the copies as itself; among people only the person reads theirs.
  access: { read: ['field:person', 'app'], write: ['app'] },
  unique: [['employment']],
  fields: {
    person: f.person({ required: true, label: 'Person', description: 'The only reader.' }),
    employee: f.string({ required: true, maxLength: 300, label: 'Employee', description: 'The employee@1 ref.' }),
    employment: f.string({ required: true, maxLength: 300, label: 'Employment', description: 'The employment@1 ref.' }),
    legalEntity: f.string({ maxLength: 300, label: 'Legal entity' }),
    band: f.string({ required: true, maxLength: 100, label: 'Band', description: 'The id of the band in force.' }),
    jobName: f.string({ maxLength: 200, label: 'Job' }),
    min: f.money({ required: true, label: 'Minimum' }),
    mid: f.money({ required: true, label: 'Midpoint' }),
    max: f.money({ required: true, label: 'Maximum' }),
    validFrom: f.date({ required: true, label: 'Valid from' }),
  },
})

/**
 * A request for pay information (C14, Art. 7 Directive 2023/970, § 10 EntgTranspG): who asks, when it is due by the
 * country's pack and, once HR sends it, the answer with the person's own pay level and the comparison figures by sex for
 * their group. Only results are kept, never anyone else's pay or gender (C4). The person who asked and HR read it.
 */
const requests = defineCollection({
  label: 'Pay information requests', titles: strings.byLanguage('collection_requests'),
  classification: 'personal',
  writes: 'actions',
  // The person asking writes only through askPayInfo and withdrawRequest; the answer is HR's (writes: 'actions').
  access: { read: [...HR, 'field:requester'], write: [...HR, 'field:requester'] },
  fields: {
    requester: f.person({ required: true, label: 'Asked by', description: 'The person the request is about; they read it and the answer.' }),
    employee: f.string({ maxLength: 300, label: 'Person', description: 'The employee@1 ref; empty when the works council passed the request on without the name (§ 14 EntgTranspG).' }),
    employeeName: f.string({ maxLength: 200, search: true, label: 'Person (name)' }),
    askerSex: f.enum(['female', 'male', 'diverse'] as const, { label: 'Sex of the person asking', description: 'Given by the works council for a request without a name, so the answer compares with the other sex.' }),
    legalEntity: f.string({ maxLength: 300, label: 'Legal entity', description: 'The legal-entity@1 ref of the running employment.' }),
    kind: f.enum(REQUEST_KINDS, { required: true, label: 'Under', description: 'directive: Art. 7 of the Directive; entgtranspg: § 10 EntgTranspG.' }),
    channel: f.enum(CHANNELS, { required: true, label: 'Through', description: 'self, or a representative, the equality body or the works council with the person’s consent.' }),
    comparisonJob: f.string({ maxLength: 300, label: 'Comparison job', description: 'The job@1 ref the person named; empty: their own.' }),
    components: f.json<string[]>({ label: 'Pay components', description: 'Up to two pay component kinds the person named (§ 10(1) EntgTranspG), answered on their own.' }),
    followUpOf: f.string({ maxLength: 100, label: 'Follow-up of', description: 'The id of the answered request this one asks to clarify (Art. 7(2) Directive).' }),
    substituteJob: f.string({ maxLength: 300, label: 'Compared instead', description: 'The job@1 ref HR answered for when the named job is not comparable (§ 15(4) EntgTranspG).' }),
    substituteReason: f.text({ maxLength: 2000, label: 'Why the named job is not comparable' }),
    delayToldOn: f.date({ label: 'Told of a delay on', description: 'The day HR told the person the due day is at risk (§ 15(3) EntgTranspG).' }),
    delayReason: f.text({ maxLength: 2000, label: 'Why the answer is late' }),
    remindedOn: f.date({ label: 'HR reminded on', description: 'The day HR was reminded the request is due soon, as kept until OPEN-315; since then `reminders` keeps it.' }),
    councilInformed: f.people({ label: 'Works council to tell', description: 'Where the employer took answering over (§ 14(2) EntgTranspG): the works council members to tell of the request and its answer.' }),
    councilNotice: f.string({ maxLength: 100, label: 'Works council told', description: 'Where the employer took answering over (§ 14(2) EntgTranspG): the id of the notice the works council reads of this request and its answer, without the name.' }),
    question: f.text({ maxLength: 2000, label: 'Question' }),
    receivedOn: f.date({ required: true, label: 'Received on' }),
    dueOn: f.date({ required: true, label: 'Due on' }),
    lockLiftedBecause: f.text({ maxLength: 1000, label: 'Why it is answered within two years', description: 'EntgTranspG § 10(2): conditions changed substantially.' }),
    state: f.enum(REQUEST_STATES, { required: true, label: 'State' }),
    answer: f.json<Record<string, unknown>>({ label: 'Answer', description: 'Own pay level, the group and the comparison figures by sex, in cents; groups too small are empty.' }),
    answerText: f.text({ maxLength: 20000, label: 'Answer text', description: 'What HR sends, in the person’s language.' }),
    draftedBy: f.person({ label: 'Drafted by' }),
    answeredOn: f.date({ label: 'Answered on' }),
    answeredBy: f.person({ label: 'Answered by' }),
  },
  guarantees: { revision: true },
})

/**
 * Which unanswered requests due soon HR was reminded of, so each is reminded once. One record, beside the requests:
 * their revision guarantee takes no atomic write, and marking each request would be one write per request (OPEN-315).
 */
const reminders = defineCollection({
  label: 'Due reminders', titles: strings.byLanguage('collection_reminders'),
  classification: 'internal',
  writes: 'actions',
  access: { read: [...HR], write: [...HR] },
  fields: {
    requests: f.json<string[]>({ label: 'Requests HR was reminded of', description: 'The ids of the unanswered requests due within two weeks HR was reminded of; answered and withdrawn ones drop out.' }),
    on: f.date({ label: 'Last reminded on' }),
  },
})

/** The yearly notice of the right to pay information (Art. 7(3)), per legal entity and year, as proof it was sent. */
const notices = defineCollection({
  label: 'Yearly notices', titles: strings.byLanguage('collection_notices'),
  classification: 'internal',
  writes: 'actions',
  access: { read: [...HR, 'members'], write: [...HR] },
  unique: [['legalEntity', 'year']],
  fields: {
    legalEntity: f.string({ required: true, maxLength: 300, label: 'Legal entity' }),
    year: f.number({ required: true, integer: true, min: 2000, max: 2100, label: 'Year' }),
    sentOn: f.date({ required: true, label: 'Sent on' }),
    sentBy: f.person({ label: 'Sent by' }),
    people: f.number({ integer: true, min: 0, label: 'People told' }),
  },
  guarantees: { revision: true },
})

/** HR Core's personnel-file categories a reward letter may go into; health stays out. */
export const LETTER_CATEGORIES = ['correspondence', 'contract', 'payroll', 'other'] as const

/**
 * The reward letter template of a legal entity, for one language or every one (Till, 2026-12-10): a template of the
 * workspace's template app (signature-request@1), the personnel-file category letters go into and whether the person
 * signs for receipt. Without a record, or without the template app, Compensation's own base letter is used.
 */
const letterTemplates = defineCollection({
  label: 'Letter templates', titles: strings.byLanguage('collection_letterTemplates'),
  classification: 'internal',
  writes: 'actions',
  access: { read: [...HR], write: [...HR] },
  unique: [['legalEntity', 'language']],
  fields: {
    legalEntity: f.string({ required: true, maxLength: 300, label: 'Legal entity', description: 'The legal-entity@1 ref.' }),
    language: f.string({ required: true, maxLength: 10, label: 'Language', description: 'A language code, or "any" for every language without a template of its own.' }),
    template: f.string({ maxLength: 300, label: 'Template', description: 'The template app’s template id; empty: the base letter.' }),
    templateName: f.string({ maxLength: 200, label: 'Template (name)', description: 'The name when chosen, to say which one went missing.' }),
    category: f.enum(LETTER_CATEGORIES, { required: true, label: 'Personnel file category' }),
    signForReceipt: f.boolean({ label: 'Signed for receipt', description: 'The person signs the letter for receipt where the template has a signer role.' }),
  },
  guarantees: { revision: true },
})

/**
 * The gender pay gap report of a legal entity for a year (C15, Art. 9 Directive 2023/970): indicators (a)–(g),
 * computed by HR from pay and gender read in HR Core and kept only as figures (C4); groups too small stay hidden.
 * HR confirms it after consulting the workers' representatives, records when it went to the monitoring body and
 * shares it with every member, who then read it.
 */
const gapReports = defineCollection({
  label: 'Gender pay gap reports', titles: strings.byLanguage('collection_gapReports'),
  classification: 'internal',
  writes: 'actions',
  access: { read: [...HR, 'members:shared'], write: [...HR] },
  unique: [['legalEntity', 'year']],
  fields: {
    legalEntity: f.string({ required: true, maxLength: 300, label: 'Legal entity', description: 'The legal-entity@1 ref.' }),
    legalEntityName: f.string({ maxLength: 300, label: 'Legal entity (name)', description: 'The name when the report was made, for members without HR Core.' }),
    year: f.number({ required: true, integer: true, min: 2020, max: 2100, label: 'Year' }),
    day: f.date({ required: true, label: 'Counted on', description: 'The day pay was counted: the last day of the year, or today while the year runs.' }),
    currency: f.string({ maxLength: 3, label: 'Currency' }),
    min: f.number({ integer: true, min: 1, label: 'Smallest group shown' }),
    threshold: f.number({ min: 0, label: 'Gap that needs a reason', description: 'In percent; 5 under the Directive.' }),
    indicators: f.json<Record<string, unknown>>({ label: 'Indicators (a)–(f)' }),
    categories: f.json<Record<string, unknown>[]>({ label: 'Indicator (g) per category' }),
    people: f.number({ integer: true, min: 0, label: 'People counted' }),
    left: f.number({ integer: true, min: 0, label: 'People not counted', description: 'Without pay HR reads, another currency or neither women nor men.' }),
    state: f.enum(['draft', 'inApproval', 'confirmed'] as const, { required: true, label: 'State', description: 'inApproval: management signs it off in the Approvals app (Art. 9(6)).' }),
    approval: f.string({ maxLength: 200, label: 'Sign-off', description: 'The approval@1 ref of the sign-off in the Approvals app.' }),
    computedOn: f.date({ label: 'Computed on' }),
    computedBy: f.person({ label: 'Computed by' }),
    consultedWith: f.string({ maxLength: 300, label: 'Representatives consulted', description: 'e.g. the works council (Art. 9(6)).' }),
    confirmedOn: f.date({ label: 'Confirmed on' }),
    confirmedBy: f.person({ label: 'Confirmed by' }),
    submittedOn: f.date({ label: 'Sent to the monitoring body on' }),
    shared: f.boolean({ label: 'Shared with every member' }),
    pdf: f.file({ accept: ['application/pdf'], maxSizeMb: 10, label: 'Report as PDF', description: 'The report made as a PDF to hand over or send.' }),
    method: f.file({ accept: ['application/pdf'], maxSizeMb: 10, label: 'Method', description: 'The method of the report as a PDF, for the workers’ representatives (Art. 9(6)).' }),
  },
  guarantees: { revision: true },
})

/**
 * A category of a confirmed gap report whose gap reaches the threshold (C15, Art. 9(10), Art. 10): HR justifies it by
 * objective, gender-neutral criteria or remedies it by a day. Not justified and not remedied six months after the
 * report went to the monitoring body, HR and the representatives make a joint pay assessment, recorded here.
 */
const gapFindings = defineCollection({
  label: 'Gaps to justify or remedy', titles: strings.byLanguage('collection_gapFindings'),
  classification: 'internal',
  writes: 'actions',
  access: { read: [...HR], write: [...HR] },
  unique: [['report', 'category']],
  fields: {
    report: f.ref('gapReports', { required: true, onDelete: 'restrict', label: 'Report' }),
    category: f.string({ required: true, maxLength: 200, label: 'Category' }),
    gapBase: f.number({ label: 'Gap in base pay (%)' }),
    gapExtra: f.number({ label: 'Gap in other pay (%)' }),
    state: f.enum(['open', 'justified', 'remedied'] as const, { required: true, label: 'State' }),
    justification: f.text({ maxLength: 4000, label: 'Objective, gender-neutral reason' }),
    remedy: f.text({ maxLength: 4000, label: 'Remedy' }),
    remedyBy: f.date({ label: 'Remedied by' }),
    assessmentDue: f.date({ label: 'Joint assessment due', description: 'Six months after the report went to the monitoring body, while neither justified nor remedied.' }),
    assessmentOn: f.date({ label: 'Joint assessment made on' }),
    representatives: f.string({ maxLength: 300, label: 'With the representatives' }),
    reasons: f.text({ maxLength: 4000, label: 'Reasons agreed' }),
    measures: f.text({ maxLength: 4000, label: 'Measures' }),
    leaveReturn: f.text({ maxLength: 1000, label: 'Raises after returning from leave', description: 'Share of women and men with a raise after maternity, paternity, parental or carers’ leave (Art. 10(2)(e)): counted from HR Leave’s returns (leave-return@1) or as HR finds it; only the counts.' }),
    evaluation: f.text({ maxLength: 4000, label: 'Evaluation of earlier measures' }),
    assessmentSentOn: f.date({ label: 'Assessment sent to the monitoring body on', description: 'Art. 10(3): the joint assessment goes to the workers, their representatives and the monitoring body.' }),
  },
  guarantees: { revision: true },
})

/**
 * A question a worker or representative asks about a shared gender pay gap report, including the reasons for a
 * difference (Art. 9(10) Directive 2023/970), and HR's answer. Only the person asking and HR read it.
 */
const gapQuestions = defineCollection({
  label: 'Questions on gap reports', titles: strings.byLanguage('collection_gapQuestions'),
  classification: 'personal',
  writes: 'actions',
  access: { read: [...HR, 'field:asker'], write: [...HR, 'field:asker'] },
  fields: {
    report: f.ref('gapReports', { required: true, onDelete: 'restrict', label: 'Report' }),
    asker: f.person({ required: true, label: 'Asked by' }),
    asRepresentative: f.boolean({ label: 'As a workers’ representative' }),
    question: f.text({ required: true, maxLength: 2000, label: 'Question' }),
    askedOn: f.date({ required: true, label: 'Asked on' }),
    answer: f.text({ maxLength: 10000, label: 'Answer' }),
    answeredOn: f.date({ label: 'Answered on' }),
    answeredBy: f.person({ label: 'Answered by' }),
  },
  guarantees: { revision: true },
})

/** One thing the employer adds on top of pay in a legal entity's yearly statements (C11), as HR enters it: never computed as payroll would. */
const contributions = defineCollection({
  label: 'Employer contributions', titles: strings.byLanguage('collection_contributions'),
  classification: 'internal',
  writes: 'actions',
  access: { read: [...HR], write: [...HR] },
  fields: {
    legalEntity: f.string({ required: true, maxLength: 300, label: 'Legal entity' }),
    label: f.string({ required: true, maxLength: 100, label: 'What', description: 'In HR’s words, e.g. company pension.' }),
    kind: f.enum(['percent', 'amount'] as const, { required: true, label: 'As', description: 'percent: of the pay in the statement; amount: a year, in the legal entity’s currency.' }),
    value: f.number({ required: true, min: 0, label: 'Value' }),
    position: f.number({ integer: true, min: 0, label: 'Order' }),
  },
  guarantees: { revision: true },
})

/**
 * A person's yearly total compensation statement (C11): a PDF in their language with base pay, components, one-time
 * payments, the target bonus and the employer contributions, and the notice of their right to pay information (CE13).
 * The person and HR read it.
 */
const statements = defineCollection({
  label: 'Total compensation statements', titles: strings.byLanguage('collection_statements'),
  classification: 'personal',
  writes: 'actions',
  access: { read: [...HR, 'field:person'], write: [...HR] },
  unique: [['employment', 'year']],
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    employee: f.string({ required: true, maxLength: 300, label: 'Employee' }),
    employment: f.string({ required: true, maxLength: 300, label: 'Employment' }),
    legalEntity: f.string({ maxLength: 300, label: 'Legal entity' }),
    legalEntityName: f.string({ maxLength: 300, label: 'Legal entity (name)' }),
    year: f.number({ required: true, integer: true, min: 2020, max: 2100, label: 'Year' }),
    file: f.file({ accept: ['application/pdf'], maxSizeMb: 10, label: 'Statement' }),
    madeOn: f.date({ label: 'Made on' }),
  },
})

/**
 * A pay information request made through the works council (§ 14(1) EntgTranspG): the person asks the works council,
 * which passes it on to HR without the name and passes HR's answer back. Only the person and the works council's
 * members read it, never HR.
 */
const councilRequests = defineCollection({
  label: 'Requests to the works council', titles: strings.byLanguage('collection_councilRequests'),
  classification: 'personal',
  writes: 'actions',
  // The app itself too, never HR: it removes the request once HR Core erases the person (OPEN-295).
  access: { read: ['field:requester', 'field:council', 'app'], write: ['field:requester', 'field:council', 'app'] },
  fields: {
    requester: f.person({ required: true, label: 'Asked by' }),
    employee: f.string({ required: true, maxLength: 300, label: 'Person', description: 'The employee@1 ref.' }),
    legalEntity: f.string({ required: true, maxLength: 300, label: 'Legal entity' }),
    council: f.people({ label: 'Works council members' }),
    question: f.text({ maxLength: 2000, label: 'Question' }),
    comparisonJob: f.string({ maxLength: 300, label: 'Comparison job' }),
    components: f.json<string[]>({ label: 'Pay components', description: 'Up to two pay component kinds the person named.' }),
    kind: f.enum(REQUEST_KINDS, { required: true, label: 'Under', description: 'entgtranspg where the person’s establishment has more than 200 people, else directive.' }),
    receivedOn: f.date({ required: true, label: 'Received on' }),
    state: f.enum(['atCouncil', 'forwarded', 'answered'] as const, { required: true, label: 'State' }),
    request: f.string({ maxLength: 100, label: 'Request to HR', description: 'The id of the request the works council passed on.' }),
    answerText: f.text({ maxLength: 20000, label: 'Answer' }),
    answeredOn: f.date({ label: 'Answered on' }),
  },
  guarantees: { revision: true },
})

/**
 * Who answers pay information requests of a legal entity: in Germany, an employer bound by or applying a collective
 * agreement may take answering over from the works council (§ 14(2) EntgTranspG). Every member reads it, so the request
 * goes the right way; only HR sets it.
 */
const answering = defineCollection({
  label: 'Who answers pay information requests', titles: strings.byLanguage('collection_answering'),
  classification: 'internal',
  writes: 'actions',
  access: { read: [...HR, 'members'], write: [...HR] },
  unique: [['legalEntity']],
  fields: {
    legalEntity: f.string({ required: true, maxLength: 300, label: 'Legal entity', description: 'The legal-entity@1 ref.' }),
    employerAnswers: f.boolean({ label: 'The employer answers requests itself', description: 'On: requests go to HR instead of the works council, which is told of each request and answer, without the name.' }),
    changedOn: f.date({ label: 'Changed on' }),
  },
  guarantees: { revision: true },
})

/**
 * What the works council is told where the employer took answering over (§ 14(2) EntgTranspG): a request came in, for
 * which comparison job, and when it was answered. Never the name or the pay. Only the works council's members and HR.
 */
const councilNotices = defineCollection({
  label: 'Requests the works council is told of', titles: strings.byLanguage('collection_councilNotices'),
  classification: 'internal',
  writes: 'actions',
  access: { read: [...HR, 'field:council'], write: [...HR] },
  fields: {
    legalEntity: f.string({ required: true, maxLength: 300, label: 'Legal entity' }),
    council: f.people({ label: 'Works council members' }),
    kind: f.enum(REQUEST_KINDS, { required: true, label: 'Under' }),
    comparisonJob: f.string({ maxLength: 300, label: 'Comparison job', description: 'The job@1 ref asked about; empty: the person’s own.' }),
    receivedOn: f.date({ required: true, label: 'Received on' }),
    answeredOn: f.date({ label: 'Answered on' }),
  },
  guarantees: { revision: true },
})

export default defineApp({
  name: 'HR Compensation',
  description:
    'Salary bands per job of HR Core’s job catalog, where each person’s pay sits in the band and the compa-ratio, compared at full time, and the gender-neutral evaluation of jobs into pay categories of equal value that the EU pay transparency rules ask for. Reads pay from HR Core as the HR person using it.',
  subtitle: 'Salary bands, job evaluation and review cycles',
  icon: 'scale',
  color: 'teal',
  category: 'hr',
  roles: {
    hr: {
      label: 'HR (compensation)',
      titles: strings.byLanguage('role_hr'),
      description: 'Sets salary bands, evaluates jobs and confirms pay categories, and sees where pay sits in the bands; the pay itself only as far as HR Core lets them read it. Assignable to a group HR Core keeps per legal entity.',
      descriptions: strings.byLanguage('role_hr_description'),
      default: 'admin',
    },
  },
  // Establishments are HR Core's (establishment@1) since 2026-12-11.
  removedCollections: ['establishments'],
  collections: withFieldTitles({ bands, evaluations, categories, settings, setup, cycles, guidelines, participants, changes, policies, requests, reminders, notices, ownBands, letterTemplates, gapReports, gapFindings, gapQuestions, contributions, statements, councilRequests, councilNotices, answering }, strings),
  contracts: {
    defines: CONTRACTS,
    holds: {
      'pay-range@1': { collection: 'bands', fields: { job: 'job', legalEntity: 'legalEntity', location: 'location', min: 'min', max: 'max', validFrom: 'validFrom' }, actions: {} },
    },
    asks: ['job@1', 'job-family@1', 'job-level@1', 'employee@1', 'employment@1', 'compensation@1', 'pay-component@1', 'org-assignment@1', 'working-time@1', 'legal-entity@1', 'location@1', 'team@1', 'establishment@1', 'works-council@1', 'approval@1', 'personal-details@1', 'signature-request@1', 'leave-return@1'],
    callsAsApp: ['employment@1', 'approval@1'],
  },
  surfaces: { 'record:employee@1': { title: 'Salary band', titles: strings.byLanguage('surfaceTitle') } },
})
