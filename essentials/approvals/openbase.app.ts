import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { CONTRACTS } from './contract'
import { ASKED_CONTRACTS } from './shared/sources'
import { REQUEST_STATES, TRAIL_EVENTS } from './shared/states'
import { strings } from './shared/strings'
import { withFieldTitles } from './shared/field-titles'

/** Workspace admins and the people with the app role run the policies, roles and grants. */
const ADMIN = ['role:approvalAdmin', 'app'] as const

/**
 * A request for an approval about one record of a calling app (ADR 0009).
 * The calling app asks as itself; the requester owns the request, so they
 * never decide it. Readers are the requester, the subject, everyone asked at
 * any step, the policy's observers, approval admins and the calling app.
 */
const requests = defineCollection({
  label: 'Requests', titles: strings.byLanguage('collection_requests'),
  classification: 'personal',
  opens: '/requests/:id',
  writes: 'actions',
  access: {
    owner: 'requestedBy',
    read: ['owner', 'field:subject', 'field:asked', 'field:observers', ...ADMIN, 'field:callerApp'],
    // Everyone asked at any step, and the requester, write through the app's actions, which check the current step; `asked` only grows, so an approval that moves the step on stays allowed.
    write: ['owner', 'field:asked', ...ADMIN],
  },
  fields: {
    subject: f.person({ required: true, label: 'About', description: 'The person the request is about; never approves it.' }),
    requestedBy: f.person({ required: true, label: 'Requested by', description: 'Who asks; never approves it.' }),
    kind: f.string({ required: true, maxLength: 60, label: 'Kind', description: 'The calling app’s word for what is approved, e.g. absence; picks the policy.' }),
    target: f.string({ maxLength: 500, label: 'Record', description: 'The calling app’s ref or path of its record.' }),
    title: f.string({ required: true, maxLength: 200, search: true, label: 'Title' }),
    titles: f.json({ label: 'Title in other languages', description: 'The calling app’s title by language tag; the title is the fallback.' }),
    period: f.json({ label: 'Period', description: 'The days the request is about, { from, to }: each reader sees them as they write dates.' }),
    summary: f.json({ label: 'Summary', description: 'Label and value lines the approvers decide on, as the calling app sent them: [{ label, value, labels, format }].' }),
    confidential: f.json({
      label: 'Confidential lines',
      description: 'Summary lines only the requester, the subject and those asked read: [{ label, value, labels, format }].',
      access: { read: ['owner', 'field:subject', 'field:asked', 'app'], write: ['app'] },
    }),
    attributes: f.json({ label: 'Attributes', description: 'Numbers and words the calling app passed for policy conditions, e.g. { "days": 3 }.' }),
    records: f.json({ label: 'Records', description: 'Refs of contract records whose person fields named approvers, e.g. an employment.' }),
    callerApp: f.apps({ label: 'Calling app', description: 'The app that asked; it reads the request and hears its events.' }),
    callerName: f.string({ maxLength: 200, label: 'Calling app name' }),
    policy: f.ref('policies', { onDelete: 'nullify', label: 'Policy', description: 'The policy whose steps the request follows; empty: the calling app’s fallback or the subject’s manager.' }),
    plan: f.json({ label: 'Steps', description: 'Each step as resolved when asked: mode, approvers, escalation, substitutes, who approved, deadlines.' }),
    step: f.number({ min: 0, max: 6, integer: true, label: 'Step', description: 'The step asked now, from 1; 0 once no step is open.' }),
    steps: f.number({ min: 0, max: 6, integer: true, label: 'Steps' }),
    approvers: f.people({ label: 'Asked now', description: 'The people who may decide now: open approvers, their substitutes and the escalation.' }),
    asked: f.people({ label: 'Asked', description: 'Everyone asked at any step, substitutes included; they keep reading the request.' }),
    observers: f.people({ label: 'Observers', description: 'People who read the request without deciding: those the policy names (e.g. HR for leave) and those the calling app passed (e.g. the HR team covering the subject).' }),
    remindedOn: f.date({ label: 'Last reminded' }),
    reminders: f.json({ label: 'Last reminders', description: 'Per person, the key of the last reminder they got about this request: withdrawn when the next one goes out or the request ends, so only one is unread.' }),
    askedAt: f.datetime({ label: 'Asked at', description: 'When the calling app asked, on the workspace’s clock; the record’s own creation time is real time.' }),
    state: f.enum(REQUEST_STATES, { required: true, label: 'State' }),
    decidedBy: f.person({ label: 'Decided by' }),
    decidedAt: f.datetime({ label: 'Decided at' }),
    note: f.text({ maxLength: 2000, label: 'Note', description: 'The reason given with the decision or the withdrawal.' }),
  },
  lifecycle: {
    field: 'state',
    initial: 'pending',
    transitions: {
      approve: { from: ['pending'], to: 'approved', label: 'Approve', by: ['field:approvers', 'app'], sets: ['decidedBy', 'decidedAt', 'note', 'plan', 'step', 'approvers', 'asked'] },
      reject: { from: ['pending'], to: 'rejected', label: 'Reject', by: ['field:approvers'], sets: ['decidedBy', 'decidedAt', 'note', 'step', 'approvers'] },
      withdraw: { from: ['pending'], to: 'withdrawn', label: 'Withdraw', by: ['owner', ...ADMIN], sets: ['decidedBy', 'decidedAt', 'note', 'step', 'approvers'] },
    },
    final: ['approved', 'rejected', 'withdrawn'],
  },
  guarantees: { revision: true, retention: { years: 10, from: 'final' } },
})

/** One entry per thing that happened to a request: asked, substitute, reminder, escalation, decision. Only added: no action changes or deletes one, and the hash chain shows if anything did. */
const trail = defineCollection({
  label: 'Trail', titles: strings.byLanguage('trail'),
  classification: 'personal',
  writes: 'actions',
  access: { read: [...ADMIN], write: [...ADMIN], inherit: ['request'] },
  fields: {
    request: f.ref('requests', { required: true, onDelete: 'restrict', label: 'Request' }),
    stamp: f.number({ min: 0, integer: true, label: 'Stamp', description: 'When it happened, in milliseconds, rising within one action; entries of one action share their creation time.' }),
    what: f.enum(TRAIL_EVENTS, { required: true, label: 'What' }),
    by: f.person({ label: 'By', description: 'Who did it; empty for the calling app or the schedule.' }),
    step: f.number({ min: 0, max: 6, integer: true, label: 'Step' }),
    people: f.people({ label: 'People', description: 'Who was asked, reminded or added.' }),
    forPerson: f.person({ label: 'For', description: 'The approver a substitute was added for.' }),
    note: f.text({ maxLength: 2000, label: 'Note' }),
  },
  guarantees: { revision: true, retention: { years: 10 } },
})

/** The steps for one calling app and one kind (or every kind of it), kept by approval admins. */
const policies = defineCollection({
  label: 'Policies', titles: strings.byLanguage('policies'),
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: [...ADMIN] },
  unique: [['callerApp', 'kind']],
  fields: {
    callerApp: f.string({ required: true, maxLength: 60, label: 'App', description: 'The id of the calling app.' }),
    callerName: f.string({ maxLength: 200, label: 'App name' }),
    kind: f.string({ required: true, maxLength: 60, label: 'Kind', description: 'The calling app’s kind, or * for every kind of that app without a policy of its own.' }),
    name: f.string({ required: true, maxLength: 200, search: true, label: 'Name' }),
    steps: f.json({ label: 'Steps', description: 'Up to six steps in order: [{ mode: all | any, sources, escalation, remindAfter, escalateAfter, when }].' }),
    observers: f.json({ label: 'Observers', description: 'People and roles who read every request of this policy without deciding: [{ type: person | role, ... }].' }),
    noneNeeded: f.boolean({ label: 'No approval needed when no step applies', description: 'When every step’s condition fails, the request is approved at once; without it, the subject’s manager is asked.' }),
  },
})

/** A named group of people a policy step can ask, kept as data so admins add roles without a new version. */
const roles = defineCollection({
  label: 'Roles', titles: strings.byLanguage('roles'),
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: [...ADMIN] },
  unique: [['name']],
  fields: {
    name: f.string({ required: true, maxLength: 100, search: true, label: 'Name' }),
    description: f.text({ maxLength: 1000, label: 'Description' }),
    people: f.people({ label: 'People' }),
  },
})

/**
 * An approver hands their approvals to a substitute for a period; the
 * approver may still decide. Members read who stands in for whom: the
 * approver of one step adds the substitutes of the next. No reason is kept.
 */
const delegations = defineCollection({
  label: 'Delegations', titles: strings.byLanguage('delegations'),
  classification: 'personal',
  writes: 'actions',
  access: { owner: 'from', read: ['members', 'app'], write: ['owner', ...ADMIN] },
  fields: {
    from: f.person({ required: true, label: 'Approver' }),
    to: f.person({ required: true, label: 'Substitute' }),
    startsOn: f.date({ required: true, label: 'From' }),
    endsOn: f.date({ required: true, label: 'Until' }),
    apps: f.json({ label: 'Only for apps', description: 'Ids of calling apps the delegation covers; empty: all.' }),
  },
})

/** The calling apps admins allowed to ask for approvals (`callers` of approval@1). */
const connections = defineCollection({
  label: 'Connected apps', titles: strings.byLanguage('collection_connections'),
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: [...ADMIN] },
  fields: {
    apps: f.apps({ label: 'Apps', description: 'Apps that may ask for approvals.' }),
  },
})

/**
 * The kinds a calling app asks about and the attributes it sends with them, named in its languages (approval@1
 * describe, OPEN-267 #23), so approval admins choose them by name in a policy. A request of a kind the app never named
 * adds it by its word, with the attribute keys it carried.
 */
const kinds = defineCollection({
  label: 'Kinds of request', titles: strings.byLanguage('collection_kinds'),
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: [...ADMIN] },
  unique: [['callerApp', 'kind']],
  fields: {
    callerApp: f.string({ required: true, maxLength: 60, label: 'App', description: 'The id of the calling app.' }),
    kind: f.string({ required: true, maxLength: 60, label: 'Kind', description: 'The calling app’s word for the kind, as it asks.' }),
    names: f.json({ label: 'Names', description: 'The kind’s name by language tag, as the calling app named it; empty while it named none.' }),
    attributes: f.json({ label: 'Attributes', description: 'What a policy condition can compare: [{ key, names, type: number | word, values: [{ value, names }] }].' }),
  },
})

/** Whether an approval admin finished setting Approvals up: while `doneAt` is empty, Settings shows the setup checklist (as HR Time). */
const setup = defineCollection({
  label: 'Setup', titles: strings.byLanguage('collection_setup'),
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: [...ADMIN] },
  fields: {
    doneAt: f.datetime({ label: 'Done at', description: 'When an approval admin marked the setup done; empty while the checklist shows.' }),
  },
})

export default defineApp({
  name: 'Approvals',
  description: 'Approvals for every app of the workspace: steps per app and kind, managers and team leads from HR Core, roles and named people, substitutes, reminders and escalation, one inbox and a revision-safe trail.',
  subtitle: 'One inbox for every approval',
  icon: 'check-circle',
  color: 'purple',
  category: 'operations',
  roles: {
    approvalAdmin: { label: 'Approval admin', titles: strings.byLanguage('role_approvalAdmin'), description: 'Sets up policies, roles and which apps may ask, reads every request and withdraws one that is stuck.', descriptions: strings.byLanguage('role_approvalAdmin_description'), default: 'admin' },
  },
  collections: withFieldTitles({ requests, trail, policies, roles, delegations, connections, kinds, setup }, strings),
  // The setup checklist was hidden per person; it is now shown until an approval admin marks the setup done for everyone.
  removedCollections: ['prefs'],
  contracts: {
    defines: CONTRACTS,
    asks: [...ASKED_CONTRACTS],
    holds: {
      'approval@1': {
        collection: 'requests',
        fields: {
          subject: 'subject',
          requestedBy: 'requestedBy',
          kind: 'kind',
          target: 'target',
          title: 'title',
          approvers: 'approvers',
          step: 'step',
          steps: 'steps',
          decidedBy: 'decidedBy',
          decidedAt: 'decidedAt',
          note: 'note',
        },
        actions: { request: 'request', withdraw: 'withdraw', describe: 'describe' },
        states: { pending: ['pending'], approved: ['approved'], rejected: ['rejected'], withdrawn: ['withdrawn'] },
        callers: 'connections.apps',
      },
    },
  },
})
