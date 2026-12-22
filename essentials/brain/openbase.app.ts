import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { knowledgeContract } from './contract'

export const SOURCE_KINDS = ['meeting', 'assistant_message', 'artifact', 'decision_record', 'manual_summary', 'manual_correction', 'document'] as const
export const REVISION_KINDS = ['create', 'ingest', 'correction', 'manual_edit', 'retract', 'consolidate'] as const
export const REVISION_ACTORS = ['user', 'llm_ingest', 'system'] as const
export const CONTRIBUTION_STATUSES = ['pending', 'processed', 'redundant', 'failed', 'retracted'] as const

/** One page per subject. The slug is the canonical topic key: two titles with the same slug are the same page. */
export const topics = defineCollection({
  label: 'Topics', titles: { de: 'Themen', pl: 'Tematy', nb: 'Emner' },
  classification: 'internal',
  opens: '/topics/:id',
  access: {
    read: ['members:shared', 'field:privateOf', 'app'],
    write: ['members:shared', 'field:privateOf', 'app'],
  },
  unique: [['slug']],
  fields: {
    title: f.string({ required: true, maxLength: 300, search: 'semantic', label: 'Title' }),
    slug: f.string({ required: true, maxLength: 80, label: 'Slug', description: 'Lowercase letters, digits and hyphens; how other topics link here as [[slug]].' }),
    summary: f.text({ maxLength: 2_000, search: 'semantic', label: 'Summary', description: 'A short identity card: what the topic is about and which facts belong on it.' }),
    body: f.text({ maxLength: 50_100, search: 'semantic', label: 'Body', description: 'Markdown with H2 sections; <!-- contrib:<id> --> comments name the contribution a block came from.' }),
    aliases: f.json<string[]>({ label: 'Other names' }),
    status: f.enum(['active', 'archived'], { required: true, label: 'Status' }),
    summaryBodyLength: f.number({ integer: true, min: 0, label: 'Body length when the summary was written', description: '0 when the summary is a snippet and should be rewritten on the next change.' }),
    shared: f.boolean({ label: 'Shared with the workspace', description: 'True when every member reads it; false when it belongs to one person.' }),
    privateOf: f.people({ label: 'Private to', description: 'The one person a private topic belongs to.' }),
    visibility: f.enum(['shared', 'private'], { label: 'Visibility', description: 'Whether the topic is shared with the workspace or private to one person, as knowledge@1 tells other apps.' }),
  },
})

/** Every change of a page keeps the state before it, so any revision can be restored. */
export const history = defineCollection({
  label: 'History', titles: { de: 'Verlauf', pl: 'Historia', nb: 'Historikk' },
  kind: 'journal',
  classification: 'internal',
  access: { read: ['app'], write: ['app'], inherit: ['topic'] },
  fields: {
    topic: f.ref('topics', { required: true, label: 'Topic' }),
    number: f.number({ required: true, integer: true, min: 0, label: 'Number' }),
    kind: f.enum(REVISION_KINDS, { required: true, label: 'Kind' }),
    actorKind: f.enum(REVISION_ACTORS, { required: true, label: 'Made by' }),
    actor: f.person({ label: 'Person' }),
    contribution: f.ref('contributions', { label: 'Contribution' }),
    source: f.enum(SOURCE_KINDS, { label: 'Source of the contribution' }),
    title: f.string({ required: true, maxLength: 300, label: 'Title before' }),
    summary: f.text({ maxLength: 2_000, label: 'Summary before' }),
    body: f.text({ maxLength: 50_100, label: 'Body before' }),
    changeSummary: f.string({ maxLength: 500, label: 'Change' }),
  },
})

/**
 * Knowledge handed in to be sorted onto pages. `contentHash` covers source,
 * person and content, so the same thing from the same source is kept once.
 */
export const contributions = defineCollection({
  label: 'Contributions', titles: { de: 'Beiträge', pl: 'Wkłady', nb: 'Bidrag' },
  classification: 'personal',
  access: { owner: 'capturedBy', read: ['owner', 'admin:adminVisible'], write: ['owner', 'admin:adminVisible'] },
  unique: [['contentHash']],
  fields: {
    sourceKind: f.enum(SOURCE_KINDS, { required: true, label: 'Source' }),
    sourceRef: f.string({ maxLength: 500, label: 'Source id' }),
    conversation: f.string({ maxLength: 200, label: 'Conversation' }),
    message: f.string({ maxLength: 200, label: 'Message' }),
    title: f.string({ required: true, maxLength: 300, search: true, label: 'Title' }),
    content: f.text({ required: true, maxLength: 12_000, search: true, label: 'Content' }),
    contentHash: f.string({ required: true, maxLength: 64, label: 'Content hash' }),
    provenance: f.json<Record<string, unknown>>({ label: 'Provenance' }),
    metadata: f.json<Record<string, unknown>>({ label: 'Metadata' }),
    explicit: f.boolean({ label: 'Asked for by a person' }),
    status: f.enum(CONTRIBUTION_STATUSES, { required: true, label: 'Status' }),
    audit: f.json<Record<string, unknown>>({ label: 'Ingest audit' }),
    capturedBy: f.person({ label: 'Handed in by' }),
    adminVisible: f.boolean({ label: 'Admins may see it', description: 'False when it was sorted into a private topic.', backfill: true }),
  },
})

/** The inline [[slug]] links of active pages, so a page finds who links to it. */
export const topicLinks = defineCollection({
  label: 'Links', titles: { de: 'Links', pl: 'Linki', nb: 'Lenker' },
  classification: 'internal',
  access: { read: ['app'], write: ['app'], inherit: ['topic'] },
  unique: [['topic', 'target']],
  fields: {
    topic: f.ref('topics', { required: true, label: 'From topic' }),
    target: f.string({ required: true, maxLength: 80, label: 'To slug' }),
  },
})

/** Drive files a page was written from. */
export const sources = defineCollection({
  label: 'Sources', titles: { de: 'Quellen', pl: 'Źródła', nb: 'Kilder' },
  classification: 'internal',
  access: { read: ['app'], write: ['app'], inherit: ['topic'] },
  unique: [['topic', 'file']],
  fields: {
    topic: f.ref('topics', { required: true, label: 'Topic' }),
    file: f.string({ required: true, maxLength: 64, label: 'Drive file' }),
    name: f.string({ required: true, maxLength: 300, label: 'File name' }),
    contribution: f.ref('contributions', { onDelete: 'nullify', label: 'Contribution' }),
  },
})

export const MODEL = 'anthropic/claude-sonnet-5.6'

export default defineApp({
  name: 'Brain',
  description: 'The memory of your company and its agents: what people, apps and agents hand in, sorted onto topics with where each statement came from.',
  subtitle: 'The memory of your company and its agents',
  icon: 'layers',
  color: 'purple',
  category: 'knowledge',
  collections: { topics, history, contributions, topicLinks, sources },
  removedCollections: ['pages', 'revisions', 'links', 'attachments', 'assets', 'comments'],
  services: ['ai'],
  models: [MODEL],
  contracts: {
    defines: { 'knowledge@1': knowledgeContract },
    holds: {
      'knowledge@1': {
        collection: 'topics',
        fields: { title: 'title', summary: 'summary', body: 'body', aliases: 'aliases', status: 'status', visibility: 'visibility' },
        actions: { contribute: 'contribute', correct: 'correct', retract: 'retract', search: 'search' },
      },
    },
  },
})
