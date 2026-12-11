// Shared by Onboarding and Offboarding (O1): this folder is identical in both apps, checked by scripts/essentials/shared-copies.mjs.
import { defineCollection, f, type AccessRules, type AnyField, type Principal } from '@openbase/app-sdk'
import { strings } from '../shared/strings'
import { STEP_STATES } from './types'

/** Run states: open while steps are worked on, closed when HR or the last step closes it, cancelled when its reason went away (a withdrawn hire or exit). */
export const RUN_STATES = ['open', 'closed', 'cancelled'] as const
/** With `expire`: a closed or cancelled run whose person's retention ended (O20); the app deletes and purges it at once. */
export const EXPIRING_RUN_STATES = [...RUN_STATES, 'expired'] as const

/**
 * Who reads and writes the engine's collections. Each app decides (O19):
 * Onboarding lets the person, managers and responsible people in; Offboarding
 * keeps every run closed to members by default.
 */
export type EngineAccess = {
  /** The library, templates and groups. */
  setup: AccessRules
  /** Runs, one per person and employment. */
  runs: AccessRules
  /** The steps of runs: readable by the people they name through `field:people` (O5). */
  steps: AccessRules
  /** Who may close or cancel a run, also through the data API: HR, never every writer of the run. */
  close: Principal[]
}

/**
 * The engine's collections (checklist Part A): the step library, templates,
 * groups, runs and their copied steps, and uploads into steps. The app adds
 * fields of its own to runs (Onboarding's buddy and mentor, O6) and its own
 * step kinds.
 */
export function engineCollections<R extends Record<string, AnyField>>(o: {
  kinds: readonly [string, ...string[]]
  access: EngineAccess
  runFields: R
  /**
   * A final run can be neither deleted nor purged. With `expire`, runs get the state `expired` and a transition into
   * it from closed or cancelled that only the app may run, so the app can purge a run when the person's retention
   * ends (O20).
   */
  expire?: boolean
}) {
  const library = defineCollection({
    label: 'Step library', titles: strings.byLanguage('library'),
    classification: 'internal',
    writes: 'actions',
    access: o.access.setup,
    fields: {
      kind: f.enum(o.kinds, { required: true, label: 'Kind' }),
      name: f.json({ required: true, label: 'Name', description: 'The step’s name in every platform language: { en, de, pl, nb }.' }),
      items: f.json({ label: 'Items', description: 'What the step asks for: text, document, checkbox, text field, URL, upload, date, choice or an HR Core detail (O4).' }),
      mail: f.json({ label: 'Mail', description: 'For a mail step: mode (manual, onDue, afterSteps), subject and body per language, recipients.' }),
      legal: f.string({ maxLength: 40, label: 'Legal step', description: 'The country pack’s code, e.g. OD8; set only by the app when it seeds a pack (O10).' }),
      country: f.string({ maxLength: 2, label: 'Country', description: 'The pack a legal step comes from.' }),
      seed: f.string({ maxLength: 80, label: 'Seeded as', description: 'The key of a step the app adds itself (a hand-over step of a pack), so adding it again updates it.' }),
      archived: f.boolean({ label: 'Archived', description: 'Archived instead of deleted once a run used it; runs keep their copy.' }),
    },
    guarantees: { revision: true },
  })

  const templates = defineCollection({
    label: 'Templates', titles: strings.byLanguage('templates'),
    classification: 'internal',
    writes: 'actions',
    access: o.access.setup,
    fields: {
      name: f.json({ required: true, label: 'Name', description: 'In every platform language.' }),
      position: f.number({ required: true, integer: true, min: 0, max: 100_000, label: 'Order', description: 'Lower first; the first template whose rule matches a new run is chosen (O7).' }),
      rules: f.json({ label: 'Rules', description: '[{ legalEntity, country, relationship, location, team }]: a rule matches when every fact it names matches.' }),
      steps: f.json({ label: 'Steps', description: '[{ key, step, responsible, deadline, after, blocks }].' }),
      reminders: f.json({ label: 'Reminders', description: '{ lead, every }: days before the deadline, then every n days while overdue (O14).' }),
      dropped: f.json({ label: 'Legal steps left out', description: '{ [libraryStep]: reason }: legal steps of a pack HR left out on purpose, with the reason (O10).' }),
      archived: f.boolean({ label: 'Archived' }),
    },
    guarantees: { revision: true },
  })

  const groups = defineCollection({
    label: 'Groups', titles: strings.byLanguage('groups'),
    classification: 'personal',
    writes: 'actions',
    access: o.access.setup,
    fields: {
      name: f.json({ required: true, label: 'Name', description: 'In every platform language.' }),
      members: f.people({ label: 'Members', description: 'Members only; a person who left drops out when their membership ends.' }),
    },
  })

  const runs = defineCollection({
    label: 'Runs', titles: strings.byLanguage('collection_runs'),
    classification: 'personal',
    writes: 'actions',
    access: o.access.runs,
    lifecycle: {
      field: 'state',
      initial: 'open',
      transitions: {
        close: { from: ['open'], to: 'closed', label: 'Close', by: [...o.access.close], sets: ['closedAt', 'closedBy', 'reason'] },
        cancel: { from: ['open'], to: 'cancelled', label: 'Cancel', by: [...o.access.close], sets: ['closedAt', 'closedBy', 'reason'] },
        ...(o.expire ? { expire: { from: ['closed', 'cancelled'], to: 'expired', label: 'Expire', by: ['app' as const] } } : {}),
      },
      final: ['closed', 'cancelled'],
    },
    fields: {
      person: f.person({ label: 'Person', description: 'The person’s account, or their guest account before it (O3).' }),
      employee: f.string({ required: true, maxLength: 300, label: 'Employee', description: 'The employee@1 ref.' }),
      employment: f.string({ required: true, maxLength: 300, label: 'Employment', description: 'The employment@1 ref; one open run per employment.' }),
      legalEntity: f.string({ maxLength: 300, label: 'Legal entity' }),
      country: f.string({ maxLength: 2, label: 'Country', description: 'Of the legal entity; picks the country pack.' }),
      name: f.string({ maxLength: 300, search: true, label: 'Name', description: 'The person’s name as HR Core gave it, copied for the people the run names (O5).' }),
      template: f.ref('templates', { onDelete: 'restrict', label: 'Template' }),
      templateRevision: f.number({ integer: true, min: 1, label: 'Template revision', description: 'The template’s record version the steps were copied from (O9).' }),
      anchors: f.json({ label: 'Anchors', description: 'The days deadlines count from, by name.' }),
      reminders: f.json({ label: 'Reminders', description: 'The template’s { lead, every } when the run started (O14).' }),
      facts: f.json({ label: 'Facts', description: 'The facts templates match on (legal entity, country, relationship, location, team).' }),
      values: f.json({ label: 'Copied values', description: 'What steps show of the person: name, start, job title, location, work email (O5). Gone with the run.' }),
      readers: f.people({ label: 'Can see', description: 'People who see the whole run besides HR: the manager, in Onboarding the person and buddy.' }),
      hr: f.people({ label: 'HR', description: 'HR for this run’s legal entity (O19).' }),
      total: f.number({ integer: true, min: 0, label: 'Steps' }),
      finished: f.number({ integer: true, min: 0, label: 'Steps done or skipped' }),
      late: f.number({ integer: true, min: 0, label: 'Steps late', description: 'As of the last change or the night.' }),
      state: f.enum(o.expire ? EXPIRING_RUN_STATES : RUN_STATES, { required: true, label: 'State' }),
      closedAt: f.datetime({ label: 'Closed at' }),
      closedBy: f.person({ label: 'Closed by' }),
      reason: f.text({ maxLength: 2000, label: 'Reason', description: 'Why it was cancelled, or closed with legal steps open (O10).' }),
      history: f.json({ label: 'History', access: { read: [...o.access.close], write: [...o.access.close] }, description: '[{ at, by, step, key, what, reason }]: what HR changed on the run that the law cares about, oldest first; a legal step that stops holding the run up names why (O10). HR only.' }),
      ...o.runFields,
    },
  })

  const steps = defineCollection({
    label: 'Steps of runs', titles: strings.byLanguage('collection_steps'),
    classification: 'personal',
    writes: 'actions',
    access: o.access.steps,
    fields: {
      run: f.ref('runs', { required: true, label: 'Run' }),
      key: f.string({ required: true, maxLength: 80, label: 'Key', description: 'The template step it was copied from (O9).' }),
      step: f.string({ maxLength: 80, label: 'Library step' }),
      position: f.number({ integer: true, min: 0, label: 'Order' }),
      kind: f.enum(o.kinds, { required: true, label: 'Kind' }),
      name: f.json({ required: true, label: 'Name' }),
      items: f.json({ label: 'Items' }),
      mail: f.json({ label: 'Mail' }),
      legal: f.string({ maxLength: 40, label: 'Legal step' }),
      responsible: f.json({ label: 'Responsible', description: 'As the template named them: roles, teams, groups, people.' }),
      people: f.people({ label: 'Responsible people', description: 'Who the roles stand for now; they read and complete the step (O5).' }),
      teams: f.teams({ label: 'Responsible teams', description: 'Workspace teams named as responsible; their members read and complete the step.' }),
      readers: f.people({ label: 'Can see', description: 'People who see the step without being responsible: the run’s readers, as the app decides (O19).' }),
      deadline: f.json({ label: 'Deadline', description: '{ anchor, offset, unit } or { fixed }.' }),
      due: f.date({ label: 'Due' }),
      after: f.json({ label: 'After', description: 'Keys of steps this one waits for.' }),
      blocks: f.boolean({ label: 'Blocks', description: '"Ready to start" or "Dismissal sent" waits for it.' }),
      state: f.enum(STEP_STATES, { required: true, label: 'State' }),
      answers: f.json({ label: 'Answers', description: 'By item key.' }),
      values: f.json({ label: 'Copied values', description: 'What the responsible people need to know of the person (O5).' }),
      own: f.boolean({ label: 'Changed for this run', description: 'HR changed it for this person alone; template changes pass it by (O9).' }),
      doneBy: f.person({ label: 'Done by' }),
      doneAt: f.datetime({ label: 'Done at' }),
      reason: f.text({ maxLength: 2000, label: 'Reason', description: 'Why it was skipped.' }),
      remindedOn: f.date({ label: 'Last reminder' }),
      sentAt: f.datetime({ label: 'Mail sent at' }),
    },
  })

  const uploads = defineCollection({
    label: 'Uploads', titles: strings.byLanguage('collection_uploads'),
    classification: 'personal',
    writes: 'actions',
    access: { read: ['app'], write: ['app'], inherit: ['step'] },
    fields: {
      step: f.ref('steps', { required: true, label: 'Step' }),
      item: f.string({ required: true, maxLength: 80, label: 'Item' }),
      file: f.file({ accept: ['application/pdf', 'image/png', 'image/jpeg'], maxSizeMb: 20, label: 'File' }),
      by: f.person({ label: 'Uploaded by' }),
      filed: f.string({ maxLength: 200, label: 'Filed as', description: 'The document id the app holding the personnel file answered, once filed.' }),
    },
  })

  // A library step's document for download: HR's file, copied into a run step's uploads when the run starts, so the
  // step's people read it through the step.
  const libraryFiles = defineCollection({
    label: 'Library documents', titles: strings.byLanguage('collection_libraryFiles'),
    classification: 'internal',
    writes: 'actions',
    access: o.access.setup,
    fields: {
      step: f.ref('library', { required: true, label: 'Library step' }),
      item: f.string({ required: true, maxLength: 80, label: 'Item' }),
      file: f.file({ accept: ['application/pdf', 'image/png', 'image/jpeg'], maxSizeMb: 20, label: 'File' }),
    },
  })

  // The reminder messages the night sent, one per person or team and day, with the steps each named, so a message
  // is taken back once its steps no longer need anyone (OPEN-237). Only the app and those who close runs touch them.
  const reminders = defineCollection({
    label: 'Reminders sent', titles: strings.byLanguage('collection_reminders'),
    classification: 'personal',
    writes: 'actions',
    access: { read: [...new Set<Principal>(['app', ...o.access.close])], write: [...new Set<Principal>(['app', ...o.access.close])] },
    unique: [['key']],
    fields: {
      key: f.string({ required: true, maxLength: 200, label: 'Notification key' }),
      day: f.date({ required: true, label: 'Sent on' }),
      person: f.person({ label: 'To', description: 'The person it went to, or none for a team.' }),
      team: f.string({ maxLength: 80, label: 'To team', description: 'The workspace team it went to.' }),
      steps: f.json({ required: true, label: 'Steps', description: 'The ids of the run steps it named.' }),
    },
  })

  return { library, templates, groups, runs, steps, uploads, libraryFiles, reminders }
}
