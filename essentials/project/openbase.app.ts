import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { CATEGORIES, ESTIMATE_KINDS } from './shared/project'

export const spaces = defineCollection({
  label: 'Spaces',
  classification: 'internal',
  access: { read: ['field:owners', 'members:open', 'rel:members.person', 'app'], write: ['field:owners', 'members:open', 'rel:members.person', 'app'] },
  unique: [['key']],
  opens: '/spaces/:id',
  fields: {
    name: f.string({ required: true, maxLength: 80, search: true, label: 'Name, e.g. Desktop app' }),
    key: f.string({ required: true, maxLength: 6, label: 'Key, 2 to 6 capital letters; task keys start with it, e.g. DESK-12' }),
    description: f.text({ maxLength: 2000, label: 'What the space is for' }),
    open: f.boolean({ label: 'Everyone in the workspace sees and edits its tasks; otherwise only its members' }),
    archived: f.boolean({ label: 'Archived: kept to read, no changes' }),
    owners: f.people({ required: true, label: 'The owner: one admin of the space who cannot be removed' }),
    project: f.string({ maxLength: 64, label: 'The Openbase project the space is attached to; its tasks show there' }),
    estimates: f.enum(ESTIMATE_KINDS, { label: 'How tasks are sized: points or categories; empty: no estimates' }),
    cycles: f.boolean({ label: 'The space plans its work in cycles' }),
  },
})

export const cycles = defineCollection({
  label: 'Cycles',
  classification: 'internal',
  access: { read: ['app'], write: ['app'], inherit: ['space'] },
  imports: true,
  opens: '/cycles/:id',
  fields: {
    space: f.ref('spaces', { required: true, label: 'Space' }),
    name: f.string({ required: true, maxLength: 80, search: true, label: 'Name, e.g. Sprint 12' }),
    description: f.text({ maxLength: 2000, label: 'What the cycle is for' }),
    start: f.date({ label: 'First day; without dates the cycle is a draft' }),
    end: f.date({ label: 'Last day' }),
    completedAt: f.datetime({ label: 'When it was completed before its last day' }),
    archived: f.boolean({ label: 'Archived: a completed cycle off the list' }),
    transferred: f.boolean({ label: 'Its unfinished tasks went to another cycle' }),
  },
})

export const members = defineCollection({
  label: 'Members of spaces',
  classification: 'personal',
  access: { owner: 'person', read: ['owner', 'admin', 'app'], write: ['admin', 'app'], inherit: ['space'] },
  unique: [['space', 'person']],
  fields: {
    space: f.ref('spaces', { required: true, label: 'Space' }),
    person: f.person({ required: true, label: 'Member' }),
    role: f.enum(['admin', 'member'] as const, { required: true, label: 'Admins manage stages and members; members edit tasks' }),
  },
})

export const stages = defineCollection({
  label: 'Stages',
  classification: 'internal',
  access: { read: ['app'], write: ['app'], inherit: ['space'] },
  unique: [['space', 'name']],
  fields: {
    space: f.ref('spaces', { required: true, label: 'Space' }),
    name: f.string({ required: true, maxLength: 40, label: 'Name of the column, e.g. In review' }),
    category: f.enum(CATEGORIES, { required: true, label: 'What the stage means: backlog, to do, in progress, done or cancelled' }),
    position: f.number({ required: true, label: 'Order of the stages in the space, lowest first' }),
  },
})

export const estimates = defineCollection({
  label: 'Estimate values',
  classification: 'internal',
  access: { read: ['app'], write: ['app'], inherit: ['space'] },
  unique: [['space', 'name']],
  fields: {
    space: f.ref('spaces', { required: true, label: 'Space' }),
    name: f.string({ required: true, maxLength: 20, label: 'The value as shown, e.g. 5 or XL' }),
    points: f.number({ min: 0, max: 1000, label: 'The points it counts for; only in a space sized by points' }),
    position: f.number({ required: true, label: 'Order of the values, smallest first' }),
  },
})

export const labels = defineCollection({
  label: 'Labels',
  classification: 'internal',
  writes: 'direct',
  access: { read: ['members', 'app'], write: ['members', 'app'] },
  unique: [['name']],
  fields: {
    name: f.string({ required: true, maxLength: 40, label: 'Name, e.g. bug' }),
  },
})

export const tasks = defineCollection({
  label: 'Tasks',
  classification: 'personal',
  access: { read: ['app'], write: ['app'], inherit: ['space'] },
  opens: '/tasks/:id',
  unique: [['stage', 'rank']],
  imports: true,
  fields: {
    space: f.ref('spaces', { required: true, label: 'Space' }),
    number: f.sequence({ per: 'space', pad: 1, label: 'Number in the space; with the space key it is the task key, e.g. DESK-12' }),
    title: f.string({ required: true, maxLength: 300, search: true, label: 'Title' }),
    description: f.text({ maxLength: 50000, search: true, label: 'Description in Markdown' }),
    stage: f.ref('stages', { required: true, label: 'Stage' }),
    state: f.enum(CATEGORIES, { required: true, label: 'Where the work stands: backlog, to do, in progress, done or cancelled' }),
    assignee: f.person({ label: 'Who does it' }),
    priority: f.number({ required: true, integer: true, min: 0, max: 4, label: 'Priority: 0 none, 1 low, 2 medium, 3 high, 4 urgent' }),
    labels: f.refs('labels', { onDelete: 'remove', label: 'Labels' }),
    estimate: f.ref('estimates', { onDelete: 'nullify', label: 'Size of the work, one of the estimate values of the space' }),
    cycle: f.ref('cycles', { onDelete: 'nullify', label: 'The cycle of its space the task is planned in' }),
    due: f.date({ label: 'Due date' }),
    parent: f.ref('tasks', { label: 'The task this one is a subtask of' }),
    rank: f.string({ required: true, maxLength: 120, label: 'Order within the stage, lowest first' }),
    closedAt: f.datetime({ label: 'When it became done or cancelled' }),
    archived: f.boolean({ label: 'Archived: off the board and the lists, still found by search' }),
    subscribers: f.people({ label: 'Who is told about changes' }),
    viaAgent: f.boolean({ label: 'Created through an agent acting for the person' }),
  },
})

export const aliases = defineCollection({
  label: 'Earlier task keys',
  classification: 'internal',
  access: { read: ['app'], write: ['app'], inherit: ['task'] },
  fields: {
    task: f.ref('tasks', { required: true, label: 'Task' }),
    key: f.string({ required: true, maxLength: 20, label: 'The key the task had in another space, e.g. WEB-7' }),
  },
})

export const comments = defineCollection({
  label: 'Comments',
  classification: 'personal',
  access: { read: ['app'], write: ['app'], inherit: ['task'] },
  imports: true,
  fields: {
    task: f.ref('tasks', { required: true, label: 'Task' }),
    author: f.person({ label: 'Written by' }),
    externalAuthor: f.string({ maxLength: 200, label: 'Name of the author in Jira when they have no account here' }),
    text: f.text({ required: true, maxLength: 20000, search: true, label: 'Text in Markdown; mentions as @[Name](person:id)' }),
    mentions: f.people({ label: 'People mentioned' }),
    edited: f.boolean({ label: 'Changed after posting' }),
    viaAgent: f.boolean({ label: 'Written through an agent acting for the person' }),
  },
})

export const attachments = defineCollection({
  label: 'Attachments',
  classification: 'personal',
  access: { read: ['app'], write: ['app'], inherit: ['task'] },
  unique: [['source']],
  fields: {
    task: f.ref('tasks', { required: true, label: 'Task' }),
    file: f.file({ maxSizeMb: 1024, label: 'File' }),
    source: f.string({ maxLength: 80, label: 'Where it came from, e.g. the Jira attachment it was copied from' }),
  },
})

export const views = defineCollection({
  label: 'Last filters',
  classification: 'personal',
  writes: 'direct',
  access: { owner: 'person', read: ['owner'], write: ['owner'] },
  unique: [['person', 'view']],
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    view: f.string({ required: true, maxLength: 80, label: 'Which view, e.g. space:<id>' }),
    filters: f.json({ label: 'Tab, filters and sort last used in the view' }),
  },
})

export const jiraSites = defineCollection({
  label: 'Jira connection',
  classification: 'personal',
  access: { read: ['admin', 'app'], write: ['admin', 'app'] },
  fields: {
    site: f.string({ required: true, maxLength: 120, label: 'Jira site, e.g. https://example.atlassian.net' }),
    email: f.string({ required: true, maxLength: 200, label: 'E-mail address of the Jira account the import reads as' }),
    token: f.string({ required: true, maxLength: 400, sensitive: 'personal', label: 'API token of that Jira account' }),
  },
})

export const jiraImports = defineCollection({
  label: 'Jira imports',
  classification: 'internal',
  access: { read: ['admin', 'app'], write: ['admin', 'app'] },
  fields: {
    project: f.string({ required: true, maxLength: 20, label: 'Key of the Jira project, e.g. MR' }),
    name: f.string({ required: true, maxLength: 200, label: 'Name of the Jira project' }),
    space: f.ref('spaces', { onDelete: 'nullify', label: 'The space it is imported into' }),
    cursor: f.string({ maxLength: 2000, label: 'Where the next batch starts in Jira' }),
    done: f.boolean({ label: 'Every issue has been read' }),
    customFields: f.json({ label: 'Ids of the Jira fields for sprint and story points' }),
  },
})

export const jiraFiles = defineCollection({
  label: 'Jira attachments to copy',
  classification: 'personal',
  access: { read: ['admin', 'app'], write: ['admin', 'app'] },
  unique: [['source']],
  fields: {
    import: f.ref('jiraImports', { required: true, onDelete: 'restrict', label: 'The import that found it' }),
    task: f.ref('tasks', { onDelete: 'nullify', label: 'The task it belongs to' }),
    source: f.string({ required: true, maxLength: 80, label: 'Jira site and attachment id' }),
    url: f.string({ required: true, maxLength: 500, label: 'Where Jira serves it' }),
    name: f.string({ required: true, maxLength: 255, label: 'File name' }),
  },
})

export const jiraPeople = defineCollection({
  label: 'Jira people',
  classification: 'personal',
  access: { read: ['admin', 'app'], write: ['admin', 'app'] },
  unique: [['accountId']],
  fields: {
    accountId: f.string({ required: true, maxLength: 128, label: 'Jira account id' }),
    name: f.string({ maxLength: 200, label: 'Name in Jira' }),
    person: f.person({ label: 'The person here; empty until matched' }),
  },
})

export default defineApp({
  name: 'OpenProject',
  description: 'Tasks and issues in spaces with their own stages: boards, lists, keys such as DESK-12, labels, subtasks and comments',
  subtitle: 'Tasks and issues for your teams',
  icon: 'list',
  color: 'blue',
  category: 'projects',
  desktop: { name: 'OpenProject' },
  surfaces: { 'project.panel': { title: 'Tasks' } },
  services: ['http'],
  roles: {},
  collections: { spaces, members, stages, cycles, estimates, labels, tasks, aliases, comments, attachments, views, jiraSites, jiraImports, jiraPeople, jiraFiles },
})
