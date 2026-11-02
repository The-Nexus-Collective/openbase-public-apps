import { defineApp, defineCollection, f } from '@openbase/app-sdk'

export const SOURCE_KINDS = ['meeting', 'assistant_message', 'artifact', 'decision_record', 'manual_summary', 'manual_correction', 'document'] as const
export const REVISION_KINDS = ['create', 'ingest', 'correction', 'manual_edit', 'retract', 'consolidate'] as const
export const REVISION_ACTORS = ['user', 'llm_ingest', 'system'] as const
export const CONTRIBUTION_STATUSES = ['pending', 'processed', 'redundant', 'failed', 'retracted'] as const

/** One page per subject. The slug is the canonical topic key: two titles with the same slug are the same page. */
export const pages = defineCollection({
  label: 'Pages',
  classification: 'internal',
  opens: '/pages/:id',
  unique: [['slug']],
  fields: {
    title: f.string({ required: true, maxLength: 300, search: 'semantic', label: 'Title' }),
    slug: f.string({ required: true, maxLength: 80, label: 'Slug', description: 'Lowercase letters, digits and hyphens; how other pages link here as [[slug]].' }),
    summary: f.text({ maxLength: 2_000, search: 'semantic', label: 'Summary', description: 'A short identity card: what the page is about and which facts belong on it.' }),
    body: f.text({ maxLength: 100_000, search: 'semantic', label: 'Body', description: 'Markdown with H2 sections; <!-- contrib:<id> --> comments name the contribution a block came from.' }),
    aliases: f.json<string[]>({ label: 'Other names' }),
    status: f.enum(['active', 'archived'], { required: true, label: 'Status' }),
    summaryBodyLength: f.number({ integer: true, min: 0, label: 'Body length when the summary was written', description: '0 when the summary is a snippet and should be rewritten on the next change.' }),
  },
})

/** Every change of a page keeps the state before it, so any revision can be restored. */
export const revisions = defineCollection({
  label: 'Revisions',
  kind: 'journal',
  classification: 'internal',
  fields: {
    page: f.ref('pages', { required: true, label: 'Page' }),
    number: f.number({ required: true, integer: true, min: 0, label: 'Number' }),
    kind: f.enum(REVISION_KINDS, { required: true, label: 'Kind' }),
    actorKind: f.enum(REVISION_ACTORS, { required: true, label: 'Made by' }),
    actor: f.person({ label: 'Person' }),
    contribution: f.ref('contributions', { label: 'Contribution' }),
    source: f.enum(SOURCE_KINDS, { label: 'Source of the contribution' }),
    title: f.string({ required: true, maxLength: 300, label: 'Title before' }),
    summary: f.text({ maxLength: 2_000, label: 'Summary before' }),
    body: f.text({ maxLength: 100_000, label: 'Body before' }),
    changeSummary: f.string({ maxLength: 500, label: 'Change' }),
  },
})

/**
 * Knowledge handed in to be sorted onto pages. `contentHash` covers source,
 * person and content, so the same thing from the same source is kept once.
 */
export const contributions = defineCollection({
  label: 'Contributions',
  classification: 'internal',
  access: { owner: 'capturedBy', read: ['owner', 'admin'], write: ['owner', 'admin'] },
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
  },
})

/** The inline [[slug]] links of active pages, so a page finds who links to it. */
export const links = defineCollection({
  label: 'Links',
  classification: 'internal',
  unique: [['page', 'target']],
  fields: {
    page: f.ref('pages', { required: true, label: 'From page' }),
    target: f.string({ required: true, maxLength: 80, label: 'To slug' }),
  },
})

/** Drive files a page was written from. */
export const attachments = defineCollection({
  label: 'Attachments',
  classification: 'internal',
  unique: [['page', 'file']],
  fields: {
    page: f.ref('pages', { required: true, label: 'Page' }),
    file: f.string({ required: true, maxLength: 64, label: 'Drive file' }),
    name: f.string({ required: true, maxLength: 300, label: 'File name' }),
    contribution: f.ref('contributions', { onDelete: 'nullify', label: 'Contribution' }),
  },
})

export const MODEL = 'anthropic/claude-sonnet-5'

export default defineApp({
  name: 'Brain',
  description: 'What your workspace knows, as pages written from what people and the assistant hand in.',
  subtitle: 'The knowledge of your workspace',
  icon: 'layers',
  color: 'purple',
  category: 'knowledge',
  collections: { pages, revisions, contributions, links, attachments },
  services: ['ai'],
  models: [MODEL],
  formats: {
    holds: {
      'knowledge@1': {
        collection: 'pages',
        fields: { title: 'title', summary: 'summary', body: 'body', aliases: 'aliases', status: 'status' },
        actions: { contribute: 'contribute', correct: 'correct', retract: 'retract' },
      },
    },
  },
})
