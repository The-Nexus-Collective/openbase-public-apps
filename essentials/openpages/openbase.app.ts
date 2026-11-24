import { defineApp, defineCollection, f } from '@openbase/app-sdk'

export const REVISION_KINDS = ['create', 'manual_edit', 'retract'] as const
export const REVISION_ACTORS = ['user', 'system'] as const
export const PAGE_KINDS = ['page', 'space'] as const
export const SPACE_ACCESS = ['none', 'view', 'edit'] as const

/** One page per subject. The slug is the canonical topic key: two titles with the same slug are the same page. */
export const pages = defineCollection({
  label: 'Pages',
  classification: 'internal',
  writes: 'actions',
  opens: '/pages/:id',
  links: { where: { status: 'active' } },
  access: {
    read: ['field:viewers', 'field:viewerTeams', 'field:editors', 'field:editorTeams', 'field:privateOf', 'members:membersView', 'members:membersEdit', 'admin:adminManaged', 'app'],
    write: ['field:editors', 'field:editorTeams', 'field:privateOf', 'members:membersEdit', 'admin:adminManaged', 'app'],
    inherit: ['parent'],
  },
  unique: [['slug'], ['defaultSpace']],
  fields: {
    title: f.string({ required: true, maxLength: 300, search: 'semantic', label: 'Title' }),
    slug: f.string({ required: true, maxLength: 80, label: 'Slug', description: 'Lowercase letters, digits and hyphens; how other pages link here as [[slug]].' }),
    summary: f.text({ maxLength: 2_000, search: 'semantic', label: 'Summary', description: 'A short identity card: what the page is about and which facts belong on it.' }),
    body: f.text({ maxLength: 50_100, search: 'semantic', label: 'Body', description: 'What the page says, as markdown.' }),
    aliases: f.json<string[]>({ label: 'Other names' }),
    status: f.enum(['active', 'archived'], { required: true, label: 'Status' }),
    summaryBodyLength: f.number({ integer: true, min: 0, label: 'Body length when the summary was written', description: '0 when the summary is a snippet and should be rewritten on the next change.' }),
    parent: f.ref('pages', { label: 'Inside', description: 'The page or space this page sits in; whoever may read or change that one may read or change this one.' }),
    kind: f.enum(PAGE_KINDS, { label: 'Kind', description: 'A space is a top-level page that holds others.' }),
    position: f.number({ label: 'Position', description: 'Order among the pages of the same parent, lowest first.' }),
    viewers: f.people({ label: 'People who can view' }),
    viewerTeams: f.teams({ label: 'Teams that can view' }),
    editors: f.people({ label: 'People who can edit' }),
    editorTeams: f.teams({ label: 'Teams that can edit' }),
    privateOf: f.people({ label: 'Private space of', description: 'Set on the one space that belongs to a single person.' }),
    membersView: f.boolean({ label: 'Everyone can view' }),
    membersEdit: f.boolean({ label: 'Everyone can edit', backfill: true }),
    adminManaged: f.boolean({ label: 'Admins manage it', backfill: true }),
    defaultSpace: f.boolean({ label: 'Workspace space', description: 'True on the one space everyone in the workspace starts with; empty everywhere else.' }),
    trashRoot: f.string({ maxLength: 40, label: 'Deleted with', description: 'The page whose deletion took this one along; its own id on that page.' }),
    trashedAt: f.datetime({ label: 'Deleted at' }),
    content: f.file({ accept: ['application/json'], maxSizeMb: 5, label: 'Content', description: 'What the page says, as blocks. The body is its text as markdown.' }),
    extractedFrom: f.string({ maxLength: 64, label: 'Body written from', description: 'The content file the body was last written from.' }),
    bodyTruncated: f.boolean({ label: 'Body is the start only', description: 'True when the content is longer than a body can hold.' }),
    icon: f.string({ maxLength: 16, label: 'Icon', description: 'An emoji shown before the title.' }),
    iconImage: f.ref('assets', { onDelete: 'nullify', label: 'Icon picture', description: 'A picture of the page shown before the title, in place of the emoji.' }),
    cover: f.ref('assets', { onDelete: 'nullify', label: 'Cover', description: 'A picture across the top of the page.' }),
    fullWidth: f.boolean({ label: 'Full width', description: 'The page uses the whole width of the window.' }),
    smallText: f.boolean({ label: 'Small text' }),
    locked: f.boolean({ label: 'Locked', description: 'The page opens for reading; whoever may change it unlocks it to write.' }),
  },
})

/** Every change of a page keeps the state before it, so any revision can be restored. */
export const revisions = defineCollection({
  label: 'Revisions',
  kind: 'journal',
  classification: 'internal',
  access: { read: ['app'], write: ['app'], inherit: ['page'] },
  fields: {
    page: f.ref('pages', { required: true, label: 'Page' }),
    number: f.number({ required: true, integer: true, min: 0, label: 'Number' }),
    kind: f.enum(REVISION_KINDS, { required: true, label: 'Kind' }),
    actorKind: f.enum(REVISION_ACTORS, { required: true, label: 'Made by' }),
    actor: f.person({ label: 'Person' }),
    title: f.string({ required: true, maxLength: 300, label: 'Title before' }),
    summary: f.text({ maxLength: 2_000, label: 'Summary before' }),
    body: f.text({ maxLength: 50_100, label: 'Body before' }),
    contentBefore: f.string({ maxLength: 64, label: 'Content before', description: 'The content file the page held before the change.' }),
    changeSummary: f.string({ maxLength: 500, label: 'Change' }),
  },
})

/** The inline [[slug]] links of active pages, so a page finds who links to it. */
export const links = defineCollection({
  label: 'Links',
  classification: 'internal',
  access: { read: ['app'], write: ['app'], inherit: ['page'] },
  unique: [['page', 'target']],
  fields: {
    page: f.ref('pages', { required: true, label: 'From page' }),
    target: f.string({ required: true, maxLength: 80, label: 'To slug' }),
  },
})

/** Files a page was brought in from. */
export const attachments = defineCollection({
  label: 'Attachments',
  classification: 'internal',
  access: { read: ['app'], write: ['app'], inherit: ['page'] },
  unique: [['page', 'file']],
  fields: {
    page: f.ref('pages', { required: true, label: 'Page' }),
    file: f.string({ required: true, maxLength: 64, label: 'Drive file' }),
    name: f.string({ required: true, maxLength: 300, label: 'File name' }),
  },
})

/** Pictures and files people placed on a page; whoever reads the page reads them. */
export const assets = defineCollection({
  label: 'Page files',
  classification: 'internal',
  access: { read: ['app'], write: ['app'], inherit: ['page'] },
  fields: {
    page: f.ref('pages', { required: true, label: 'Page' }),
    file: f.file({ required: true, maxSizeMb: 20, label: 'File', description: 'A picture or file placed on the page.' }),
  },
})

/** What people say about a page; whoever reads the page reads them, and only the author changes one. */
export const comments = defineCollection({
  label: 'Comments',
  classification: 'internal',
  access: { owner: 'author', read: ['owner'], write: ['owner'], inherit: ['page'] },
  fields: {
    page: f.ref('pages', { required: true, label: 'Page' }),
    author: f.person({ label: 'Written by' }),
    text: f.text({ required: true, maxLength: 4_000, label: 'Text', description: 'Markdown; mentions are written as @[Name](person:id).' }),
    mentions: f.people({ label: 'Mentioned' }),
    edited: f.boolean({ label: 'Edited' }),
  },
})

/** The pages a person keeps at hand; only that person sees them. */
export const favorites = defineCollection({
  label: 'Favourites',
  classification: 'internal',
  access: { owner: 'person', read: ['owner'], write: ['owner'] },
  unique: [['person', 'page']],
  fields: {
    page: f.ref('pages', { required: true, label: 'Page' }),
    person: f.person({ required: true, label: 'Person' }),
    position: f.number({ label: 'Position', description: 'Order among the favourites, lowest first.' }),
  },
})

/** When a person last opened a page, for their recent pages; only that person sees them. */
export const visits = defineCollection({
  label: 'Recent pages',
  classification: 'internal',
  access: { owner: 'person', read: ['owner'], write: ['owner'] },
  unique: [['person', 'page']],
  fields: {
    page: f.ref('pages', { required: true, label: 'Page' }),
    person: f.person({ required: true, label: 'Person' }),
    at: f.datetime({ required: true, label: 'Opened at' }),
  },
})

export default defineApp({
  name: 'OpenPages',
  description: 'Pages in spaces, written together in a block editor, shared with people, teams or a link.',
  subtitle: 'Pages and spaces for your workspace',
  icon: 'document',
  color: 'blue',
  category: 'knowledge',
  collections: { pages, revisions, links, attachments, assets, comments, favorites, visits },
})
