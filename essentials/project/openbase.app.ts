import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { CATEGORIES, CLOSED_WINDOWS, ESTIMATE_KINDS, FIELD_KINDS, INTAKE_STATUSES, MODULE_STATUSES, RELATION_KINDS, SPACE_COLORS, SPACE_ICONS } from './shared/project'
import { SURFACE_TITLES } from './shared/surfaces'

export const spaces = defineCollection({
  label: 'Spaces', titles: { de: 'Bereiche', pl: 'Przestrzenie', nb: 'Områder' },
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
    project: f.string({ maxLength: 64, label: 'The OpenBase.one project the space is attached to; its tasks show there' }),
    estimates: f.enum(ESTIMATE_KINDS, { label: 'How tasks are sized: points or categories; empty: no estimates' }),
    cycles: f.boolean({ label: 'The space plans its work in cycles' }),
    modules: f.boolean({ label: 'The space groups its work in modules' }),
    intake: f.boolean({ label: 'People send requests to the space, which its members accept or decline' }),
    autoArchive: f.number({ integer: true, min: 1, max: 12, label: 'Months after which closed tasks are archived; empty: never' }),
    autoClose: f.number({ integer: true, min: 1, max: 12, label: 'Months without changes after which open tasks are cancelled; empty: never' }),
    icon: f.enum(SPACE_ICONS, { label: 'Icon shown for the space; empty: a folder' }),
    color: f.enum(SPACE_COLORS, { label: 'Colour behind the icon' }),
    favorites: f.people({ label: 'Who keeps it among their favourites in the navigation' }),
    lead: f.person({ label: 'Who leads the space' }),
    defaultAssignee: f.person({ label: 'Who a new task is assigned to when it names nobody' }),
    defaultStage: f.string({ maxLength: 64, label: 'Stage new tasks start in; empty: the first to-do stage' }),
    closeStage: f.string({ maxLength: 64, label: 'Cancelled stage untouched open tasks move to; empty: the first one' }),
    views: f.boolean({ label: 'false: the space keeps no saved views; empty or true: it does' }),
    closedWindow: f.enum(CLOSED_WINDOWS, { label: 'How long closed tasks stay visible by default' }),
    timezone: f.string({ maxLength: 64, label: 'Time zone of the space, e.g. Europe/Berlin; empty: none set' }),
  },
})

export const cycles = defineCollection({
  label: 'Cycles', titles: { de: 'Zyklen', pl: 'Cykle', nb: 'Sykluser' },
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
    favorites: f.people({ label: 'Who keeps it among their favourites' }),
  },
})

export const modules = defineCollection({
  label: 'Modules', titles: { de: 'Module', pl: 'Moduły', nb: 'Moduler' },
  classification: 'internal',
  access: { read: ['app'], write: ['app'], inherit: ['space'] },
  opens: '/modules/:id',
  fields: {
    space: f.ref('spaces', { required: true, label: 'Space' }),
    name: f.string({ required: true, maxLength: 80, search: true, label: 'Name, e.g. Checkout redesign' }),
    description: f.text({ maxLength: 2000, label: 'What the module delivers' }),
    status: f.enum(MODULE_STATUSES, { required: true, label: 'Where it stands: backlog, planned, in progress, paused, completed or cancelled' }),
    lead: f.person({ label: 'Who leads it' }),
    members: f.people({ label: 'Who works on it' }),
    start: f.date({ label: 'Start date' }),
    target: f.date({ label: 'Target date' }),
    archived: f.boolean({ label: 'Archived: off the list of modules' }),
    favorites: f.people({ label: 'Who keeps it among their favourites' }),
  },
})

export const moduleLinks = defineCollection({
  label: 'Links of modules', titles: { de: 'Links von Modulen', pl: 'Linki modułów', nb: 'Lenker til moduler' },
  classification: 'internal',
  access: { read: ['app'], write: ['app'], inherit: ['module'] },
  fields: {
    module: f.ref('modules', { required: true, label: 'Module' }),
    url: f.string({ required: true, maxLength: 2000, label: 'Web address, e.g. https://example.com/spec' }),
    title: f.string({ maxLength: 200, label: 'What it is, e.g. Specification' }),
  },
})

export const members = defineCollection({
  label: 'Members of spaces', titles: { de: 'Mitglieder von Bereichen', pl: 'Członkowie przestrzeni', nb: 'Medlemmer av områder' },
  classification: 'personal',
  access: { owner: 'person', read: ['owner', 'admin', 'app'], write: ['admin', 'app'], inherit: ['space'] },
  unique: [['space', 'person']],
  fields: {
    space: f.ref('spaces', { required: true, label: 'Space' }),
    person: f.person({ required: true, label: 'Member' }),
    role: f.enum(['admin', 'member'] as const, { required: true, label: 'Admins manage stages and members; members edit tasks' }),
    rank: f.string({ maxLength: 120, label: 'Where the person keeps the space in their navigation, lowest first' }),
  },
})

export const stages = defineCollection({
  label: 'Stages', titles: { de: 'Phasen', pl: 'Etapy', nb: 'Stadier' },
  classification: 'internal',
  access: { read: ['app'], write: ['app'], inherit: ['space'] },
  unique: [['space', 'name']],
  fields: {
    space: f.ref('spaces', { required: true, label: 'Space' }),
    name: f.string({ required: true, maxLength: 40, label: 'Name of the column, e.g. In review' }),
    category: f.enum(CATEGORIES, { required: true, label: 'What the stage means: backlog, to do, in progress, done or cancelled' }),
    position: f.number({ required: true, label: 'Order of the stages in the space, lowest first' }),
    color: f.string({ maxLength: 7, label: 'Colour as a hex value, e.g. #16a34a' }),
    description: f.text({ maxLength: 500, label: 'What the stage means for the members' }),
  },
})

export const taskTypes = defineCollection({
  label: 'Work item types', titles: { de: 'Arbeitselementtypen', pl: 'Typy elementów pracy', nb: 'Typer arbeidselementer' },
  classification: 'internal',
  access: { read: ['app'], write: ['app'], inherit: ['space'] },
  unique: [['space', 'name']],
  fields: {
    space: f.ref('spaces', { required: true, label: 'Space' }),
    name: f.string({ required: true, maxLength: 40, label: 'Name, e.g. Bug' }),
    icon: f.enum(SPACE_ICONS, { label: 'Icon shown with tasks of the type' }),
    description: f.text({ maxLength: 500, label: 'What the type is for' }),
    position: f.number({ required: true, label: 'Order of the types in the space, lowest first' }),
  },
})

export const taskFields = defineCollection({
  label: 'Custom properties', titles: { de: 'Eigene Eigenschaften', pl: 'Własne właściwości', nb: 'Egne egenskaper' },
  classification: 'internal',
  access: { read: ['app'], write: ['app'], inherit: ['space'] },
  unique: [['taskType', 'name']],
  fields: {
    space: f.ref('spaces', { required: true, label: 'Space' }),
    taskType: f.ref('taskTypes', { required: true, label: 'The work item type that has the property' }),
    name: f.string({ required: true, maxLength: 40, label: 'Name, e.g. Severity' }),
    kind: f.enum(FIELD_KINDS, { required: true, label: 'Text, number, select, multi-select, date, person, checkbox or url' }),
    options: f.json({ label: 'The choices of a select or multi-select: [{ id, label }]' }),
    position: f.number({ required: true, label: 'Order of the properties of the type, lowest first' }),
  },
})

export const taskTemplates = defineCollection({
  label: 'Task templates', titles: { de: 'Aufgabenvorlagen', pl: 'Szablony zadań', nb: 'Oppgavemaler' },
  classification: 'internal',
  access: { read: ['app'], write: ['app'], inherit: ['space'] },
  unique: [['space', 'name']],
  fields: {
    space: f.ref('spaces', { required: true, label: 'Space' }),
    name: f.string({ required: true, maxLength: 60, label: 'Name of the template, e.g. Bug report' }),
    title: f.string({ maxLength: 300, label: 'Title the new task starts with' }),
    description: f.text({ maxLength: 50000, label: 'Description the new task starts with, Markdown' }),
    type: f.ref('taskTypes', { onDelete: 'nullify', label: 'Work item type of the new task' }),
    priority: f.number({ integer: true, min: 0, max: 4, label: 'Priority of the new task' }),
    labels: f.json({ label: 'Label ids of the new task' }),
    assignees: f.people({ label: 'Who the new task is assigned to' }),
    values: f.json({ label: 'Custom property values of the new task, by property id' }),
  },
})

export const estimates = defineCollection({
  label: 'Estimate values', titles: { de: 'Schätzwerte', pl: 'Wartości szacunków', nb: 'Estimatverdier' },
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
  label: 'Labels', titles: { de: 'Labels', pl: 'Etykiety', nb: 'Etiketter' },
  classification: 'internal',
  writes: 'direct',
  access: { read: ['members', 'app'], write: ['members', 'app'] },
  unique: [['name']],
  fields: {
    name: f.string({ required: true, maxLength: 40, label: 'Name, e.g. bug' }),
    color: f.string({ maxLength: 7, label: 'Colour as a hex value, e.g. #1d4ed8' }),
    parent: f.ref('labels', { onDelete: 'nullify', label: 'The label group it belongs to, e.g. Platform for iOS' }),
  },
})

export const tasks = defineCollection({
  label: 'Tasks', titles: { de: 'Aufgaben', pl: 'Zadania', nb: 'Oppgaver' },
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
    assignees: f.people({ label: 'Who does it' }),
    priority: f.number({ required: true, integer: true, min: 0, max: 4, label: 'Priority: 0 none, 1 low, 2 medium, 3 high, 4 urgent' }),
    labels: f.refs('labels', { onDelete: 'remove', label: 'Labels' }),
    estimate: f.ref('estimates', { onDelete: 'nullify', label: 'Size of the work, one of the estimate values of the space' }),
    cycle: f.ref('cycles', { onDelete: 'nullify', label: 'The cycle of its space the task is planned in' }),
    modules: f.refs('modules', { onDelete: 'remove', label: 'The modules of its space the task belongs to' }),
    start: f.date({ label: 'Start date' }),
    due: f.date({ label: 'Due date' }),
    parent: f.ref('tasks', { label: 'The task this one is a subtask of' }),
    rank: f.string({ required: true, maxLength: 120, label: 'Order within the stage, lowest first' }),
    closedAt: f.datetime({ label: 'When it became done or cancelled' }),
    archived: f.boolean({ label: 'Archived: off the board and the lists, still found by search' }),
    subscribers: f.people({ label: 'Who is told about changes' }),
    author: f.person({ label: 'Who created the task' }),
    mentioned: f.people({ label: 'People mentioned in its description or comments' }),
    intake: f.enum(INTAKE_STATUSES, { label: 'A request in intake: pending, snoozed, declined or duplicate; empty: a task' }),
    snoozedUntil: f.date({ label: 'The day a snoozed request comes back' }),
    duplicateOf: f.ref('tasks', { onDelete: 'nullify', label: 'The task a request repeats' }),
    viaAgent: f.boolean({ label: 'Created through an agent acting for the person' }),
    type: f.ref('taskTypes', { onDelete: 'nullify', label: 'Its work item type; empty: a plain task' }),
    values: f.json({ label: 'Values of the custom properties of its type, by property id' }),
  },
})

export const aliases = defineCollection({
  label: 'Earlier task keys', titles: { de: 'Frühere Aufgabenschlüssel', pl: 'Wcześniejsze klucze zadań', nb: 'Tidligere oppgavenøkler' },
  classification: 'internal',
  access: { read: ['app'], write: ['app'], inherit: ['task'] },
  fields: {
    task: f.ref('tasks', { required: true, label: 'Task' }),
    key: f.string({ required: true, maxLength: 20, label: 'The key the task had in another space, e.g. WEB-7' }),
  },
})

export const relations = defineCollection({
  label: 'Relations between tasks', titles: { de: 'Beziehungen zwischen Aufgaben', pl: 'Relacje między zadaniami', nb: 'Relasjoner mellom oppgaver' },
  classification: 'internal',
  access: { read: ['app'], write: ['app'], inherit: ['task'] },
  unique: [['task', 'other']],
  fields: {
    task: f.ref('tasks', { required: true, label: 'The task the relation starts from' }),
    other: f.ref('tasks', { required: true, label: 'The task it points to' }),
    kind: f.enum(RELATION_KINDS, { required: true, label: 'blocks: the other waits for it; relates; duplicates: it repeats the other' }),
  },
})

export const reactions = defineCollection({
  label: 'Reactions', titles: { de: 'Reaktionen', pl: 'Reakcje', nb: 'Reaksjoner' },
  classification: 'personal',
  access: { read: ['app'], write: ['app'], inherit: ['task'] },
  fields: {
    task: f.ref('tasks', { required: true, label: 'Task' }),
    comment: f.ref('comments', { onDelete: 'nullify', label: 'The comment reacted to; empty: the task itself' }),
    person: f.person({ required: true, label: 'Who reacted' }),
    emoji: f.string({ required: true, maxLength: 24, label: 'The emoji, e.g. 👍' }),
  },
})

export const links = defineCollection({
  label: 'Links of tasks', titles: { de: 'Links von Aufgaben', pl: 'Linki zadań', nb: 'Lenker til oppgaver' },
  classification: 'internal',
  access: { read: ['app'], write: ['app'], inherit: ['task'] },
  fields: {
    task: f.ref('tasks', { required: true, label: 'Task' }),
    url: f.string({ required: true, maxLength: 2000, label: 'Web address, e.g. https://github.com/org/repo/pull/12' }),
    title: f.string({ maxLength: 200, label: 'What it is, e.g. Pull request' }),
  },
})

export const comments = defineCollection({
  label: 'Comments', titles: { de: 'Kommentare', pl: 'Komentarze', nb: 'Kommentarer' },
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

export const ATTACHMENT_MAX_MB = 1024

export const attachments = defineCollection({
  label: 'Attachments', titles: { de: 'Anhänge', pl: 'Załączniki', nb: 'Vedlegg' },
  classification: 'personal',
  access: { read: ['app'], write: ['app'], inherit: ['task'] },
  unique: [['source']],
  fields: {
    task: f.ref('tasks', { required: true, label: 'Task' }),
    file: f.file({ maxSizeMb: ATTACHMENT_MAX_MB, label: 'File' }),
    source: f.string({ maxLength: 80, label: 'Where it came from, e.g. the Jira attachment it was copied from' }),
  },
})

export const views = defineCollection({
  label: 'Last filters', titles: { de: 'Letzte Filter', pl: 'Ostatnie filtry', nb: 'Siste filtre' },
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

export const savedViews = defineCollection({
  label: 'Saved views', titles: { de: 'Gespeicherte Ansichten', pl: 'Zapisane widoki', nb: 'Lagrede visninger' },
  classification: 'internal',
  access: { owner: 'owner', read: ['owner', 'members:shared', 'app'], write: ['owner', 'members:shared', 'app'] },
  fields: {
    owner: f.person({ required: true, label: 'Who saved it' }),
    space: f.ref('spaces', { onDelete: 'nullify', label: 'The space it shows; empty: tasks of every space' }),
    name: f.string({ required: true, maxLength: 80, search: true, label: 'Name, e.g. My open bugs' }),
    description: f.text({ maxLength: 500, label: 'What the view is for' }),
    state: f.json({ required: true, label: 'Layout, grouping, order, properties and filters of the view' }),
    shared: f.boolean({ label: 'Everyone who reads the space sees it; otherwise only who saved it' }),
    favorites: f.people({ label: 'Who keeps it in their navigation' }),
    icon: f.string({ maxLength: 20, label: 'Icon shown before its name' }),
  },
})

export const drafts = defineCollection({
  label: 'Task drafts', titles: { de: 'Aufgabenentwürfe', pl: 'Szkice zadań', nb: 'Oppgaveutkast' },
  classification: 'internal',
  writes: 'direct',
  access: { owner: 'person', read: ['owner'], write: ['owner'] },
  fields: {
    person: f.person({ required: true, label: 'Who is writing it' }),
    space: f.ref('spaces', { onDelete: 'nullify', label: 'The space the task will be in; empty: the space was deleted' }),
    title: f.string({ maxLength: 300, search: true, label: 'Title so far' }),
    description: f.text({ maxLength: 50000, label: 'Description so far, Markdown' }),
    stage: f.string({ maxLength: 64, label: 'Id of the stage it will start in' }),
    priority: f.number({ integer: true, min: 0, max: 4, label: '0 none, 1 low, 2 medium, 3 high, 4 urgent' }),
    due: f.string({ maxLength: 10, label: 'Due date, YYYY-MM-DD' }),
    start: f.string({ maxLength: 10, label: 'Start date, YYYY-MM-DD' }),
    assignees: f.people({ label: 'Who will do it' }),
    labels: f.json({ label: 'Label ids' }),
    cycle: f.string({ maxLength: 64, label: 'Id of its cycle' }),
    modules: f.json({ label: 'Module ids' }),
    estimate: f.string({ maxLength: 64, label: 'Id of its estimate value' }),
    parent: f.string({ maxLength: 64, label: 'Id of the task it is a subtask of' }),
    type: f.string({ maxLength: 64, label: 'Id of its work item type' }),
    values: f.json({ label: 'Custom property values by property id' }),
  },
})

export const quickLinks = defineCollection({
  label: 'Quick links', titles: { de: 'Schnelllinks', pl: 'Szybkie linki', nb: 'Hurtiglenker' },
  classification: 'internal',
  writes: 'direct',
  access: { owner: 'person', read: ['owner'], write: ['owner'] },
  fields: {
    person: f.person({ required: true, label: 'Whose link it is' }),
    title: f.string({ required: true, maxLength: 120, label: 'Name shown, e.g. Team handbook' }),
    url: f.string({ required: true, maxLength: 2000, label: 'Web address, http or https' }),
  },
})

export const stickies = defineCollection({
  label: 'Stickies', titles: { de: 'Haftnotizen', pl: 'Karteczki', nb: 'Lapper' },
  classification: 'internal',
  writes: 'direct',
  access: { owner: 'person', read: ['owner'], write: ['owner'] },
  fields: {
    person: f.person({ required: true, label: 'Whose note it is' }),
    text: f.text({ maxLength: 5000, search: true, label: 'The note, Markdown' }),
  },
})

export const favoritePlaces = defineCollection({
  label: 'Order and folders of favourites', titles: { de: 'Reihenfolge und Ordner der Favoriten', pl: 'Kolejność i foldery ulubionych', nb: 'Rekkefølge og mapper for favoritter' },
  classification: 'internal',
  writes: 'direct',
  access: { owner: 'person', read: ['owner', 'app'], write: ['owner', 'app'] },
  fields: {
    person: f.person({ required: true, label: 'Whose favourites they are' }),
    path: f.string({ maxLength: 200, label: 'The favourite it places, by its page, e.g. /spaces/<id>; empty: a folder' }),
    name: f.string({ maxLength: 80, label: 'Name of the folder' }),
    folder: f.string({ maxLength: 64, label: 'Id of the folder it sits in; empty: the top level' }),
    rank: f.string({ required: true, maxLength: 120, label: 'Order among the favourites, lowest first' }),
  },
})

export const recents = defineCollection({
  label: 'Recently opened', titles: { de: 'Zuletzt geöffnet', pl: 'Ostatnio otwarte', nb: 'Nylig åpnet' },
  classification: 'internal',
  writes: 'direct',
  access: { owner: 'person', read: ['owner'], write: ['owner'] },
  unique: [['person', 'kind', 'target']],
  fields: {
    person: f.person({ required: true, label: 'Who opened it' }),
    kind: f.enum(['task', 'space'], { required: true, label: 'What was opened' }),
    target: f.string({ required: true, maxLength: 64, label: 'Id of the task or space' }),
    at: f.string({ required: true, maxLength: 30, label: 'When it was last opened, ISO time' }),
  },
})

export const jiraSites = defineCollection({
  label: 'Jira connection', titles: { de: 'Jira-Verbindung', pl: 'Połączenie z Jira', nb: 'Jira-tilkobling' },
  classification: 'personal',
  access: { read: ['admin', 'app'], write: ['admin', 'app'] },
  fields: {
    site: f.string({ required: true, maxLength: 120, label: 'Jira site, e.g. https://example.atlassian.net' }),
    email: f.string({ required: true, maxLength: 200, label: 'E-mail address of the Jira account the import reads as' }),
    token: f.string({ required: true, maxLength: 400, sensitive: 'personal', label: 'API token of that Jira account' }),
  },
})

export const jiraImports = defineCollection({
  label: 'Jira imports', titles: { de: 'Jira-Importe', pl: 'Importy z Jira', nb: 'Jira-importer' },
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
  label: 'Jira attachments to copy', titles: { de: 'Zu kopierende Jira-Anhänge', pl: 'Załączniki Jira do skopiowania', nb: 'Jira-vedlegg som skal kopieres' },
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
  label: 'Jira people', titles: { de: 'Jira-Personen', pl: 'Osoby z Jira', nb: 'Jira-personer' },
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
  name: 'Project',
  description: 'Tasks and issues in spaces with their own stages: boards, lists, keys such as DESK-12, labels, subtasks and comments',
  subtitle: 'Tasks and issues for your teams',
  icon: 'list',
  color: 'blue',
  category: 'projects',
  desktop: { name: 'Project' },
  surfaces: { 'project.panel': { title: SURFACE_TITLES.panel.en, titles: SURFACE_TITLES.panel } },
  services: ['http'],
  roles: {},
  collections: { spaces, members, stages, taskTypes, taskFields, taskTemplates, cycles, modules, moduleLinks, estimates, labels, tasks, aliases, relations, links, reactions, comments, attachments, views, savedViews, drafts, quickLinks, stickies, favoritePlaces, recents, jiraSites, jiraImports, jiraPeople, jiraFiles },
})
