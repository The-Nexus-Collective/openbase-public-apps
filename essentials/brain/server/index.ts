import { createWorker, defineAction, defineTrigger, OpenBaseError } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app, { CONTRIBUTION_STATUSES, SOURCE_KINDS } from '../openbase.app'
import {
  archivePage,
  backlinks,
  capture,
  consolidatePage,
  correct as correctPage,
  digestFile,
  findPage,
  ingest,
  linkedPages,
  notFound,
  pageById,
  pageMarkdown,
  provenanceOf,
  regenerateSummary,
  restorePage,
  retract as retractContribution,
  revertPage,
  sourcesOf,
  updates as pageUpdates,
  type CaptureResult,
  type Ctx,
  type PageState,
  type SourceKind,
} from './engine'
import { searchTopics } from './search'

const invalid = (message: string, issues: string[] = []) => new OpenBaseError(422, 'invalid', message, issues)

function declined(res: CaptureResult): { id: string; created: boolean } {
  if (res.id === null) throw invalid(`The contribution was not kept: ${res.declined}`, [res.declined])
  return res
}

const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)

function sourceOf(raw: unknown): { kind: SourceKind; ref: string | null; conversation: string | null; message: string | null } {
  const s = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const kind = SOURCE_KINDS.find((k) => k === s.kind)
  if (!kind) throw invalid('Unknown source kind', [`source.kind: one of ${SOURCE_KINDS.join(', ')}`])
  return { kind, ref: str(s.ref, 500), conversation: str(s.conversation, 200), message: str(s.message, 200) }
}

/** A document handed in by its drive file id is attached to the pages it lands on. */
const FILE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function recordOf(raw: unknown): Record<string, unknown> | null {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null
}

async function requirePage(ctx: Ctx, id: unknown): Promise<PageState> {
  const page = typeof id === 'string' ? await pageById(ctx, id) : null
  if (!page) throw notFound('Page')
  return page
}

// ---------------------------------------------------------------------------
// knowledge@1 and the assistant
// ---------------------------------------------------------------------------

const contribute = defineAction(
  app,
  {
    description:
      'Hands in knowledge to be sorted onto the pages of the workspace, or with `private` onto the person\'s own. Without `explicit`, content that is empty, too short or carries secrets is declined; `explicit` says a person asked for it to be kept. The same content from the same source and person is kept once. A document whose ref is a drive file id stays attached to the pages it lands on. Answers the contribution.',
    effect: 'write',
    input: {
      source: f.json<{ kind: string; ref?: string; conversation?: string; message?: string }>({
        required: true,
        description: `{ kind, ref?, conversation?, message? }; kind is one of ${SOURCE_KINDS.join(', ')}`,
      }),
      title: f.string({ maxLength: 300 }),
      content: f.text({ required: true, maxLength: 50_000 }),
      provenance: f.json<Record<string, unknown>>({ description: 'Where the knowledge came from, kept with it' }),
      explicit: f.boolean({ description: 'A person asked for this to be kept' }),
      private: f.boolean({ description: 'Keep it in the person\'s own memory instead of the workspace\'s' }),
    },
  },
  async (input, ctx) => {
    const source = sourceOf(input.source)
    const readable = source.kind === 'document' && source.ref && FILE_ID.test(source.ref) && (await ctx.drive.read(source.ref).catch(() => null)) !== null
    const file = readable && source.ref ? { file: source.ref, fileName: (input.title ?? source.ref).slice(0, 300) } : null
    return declined(
      await capture(ctx, {
        sourceKind: source.kind,
        sourceRef: source.ref,
        conversation: source.conversation,
        message: source.message,
        title: input.title ?? null,
        content: input.content,
        provenance: recordOf(input.provenance),
        metadata: file || input.private ? { ...file, ...(input.private ? { private: true } : {}) } : null,
        explicit: input.explicit === true,
      }),
    )
  },
)

const correct = defineAction(
  app,
  {
    description:
      'Corrects what a page says: the correction is handed in like any knowledge and rewrites the page where it contradicts it. Name the page by `page` or by `title`; by title the person\'s private page comes before a shared one of that name, and `private` keeps it to one side. `supersedes` quotes the claim it replaces, `sources` are http(s) addresses backing it. Answers the contribution.',
    effect: 'write',
    input: {
      page: f.ref('topics'),
      title: f.string({ maxLength: 300, description: 'Title, slug or another name of the page' }),
      private: f.boolean({ description: 'Only the person\'s private page (true) or only a shared one (false)' }),
      correction: f.text({ required: true, maxLength: 12_000 }),
      supersedes: f.text({ maxLength: 2_000 }),
      reason: f.text({ maxLength: 2_000 }),
      sources: f.json<string[]>({ description: 'Up to six http(s) addresses' }),
    },
  },
  async (input, ctx) => {
    if (Boolean(input.page) === Boolean(input.title)) throw invalid('Name the page by page or by title, not both', ['page', 'title'])
    const sources = Array.isArray(input.sources) ? input.sources.filter((s): s is string => typeof s === 'string') : null
    return declined(
      await correctPage(ctx, {
        page: input.page ?? null,
        title: input.title ?? null,
        private: input.private ?? null,
        correction: input.correction,
        supersedes: input.supersedes ?? null,
        reason: input.reason ?? null,
        sources,
      }),
    )
  },
)

const retract = defineAction(
  app,
  {
    description: 'Takes back a contribution: it no longer counts as a source, and every page it changed records the retraction in its history.',
    effect: 'write',
    input: { contribution: f.ref('contributions', { required: true }) },
  },
  async (input, ctx) => retractContribution(ctx, input.contribution),
)

const readPage = defineAction(
  app,
  {
    description:
      'Reads one knowledge page in full, as markdown: title, summary and body, with [[slug]] links to other pages. Name it by `page` or by `title` (its title, slug or another name). Says whether it is shared with the workspace or private to the person.',
    effect: 'read',
    input: {
      page: f.ref('topics'),
      title: f.string({ maxLength: 300 }),
    },
  },
  async (input, ctx) => {
    const found = await findPage(ctx, { page: input.page ?? null, title: input.title ?? null })
    if (!found) throw notFound('Page')
    const page = found
    return {
      id: page.id,
      slug: page.slug,
      title: page.title,
      status: page.status,
      shared: page.shared,
      aliases: page.aliases,
      markdown: pageMarkdown(page),
      backlinks: page.status === 'active' ? await backlinks(ctx, page.slug, page.id) : [],
    }
  },
)

const search = defineAction(
  app,
  {
    description:
      'Finds pages by what they say, as far as the person may read them, best first; deleted pages are left out. `within` keeps the search to one page. Each hit names the page with its title and the passage that matched.',
    effect: 'read',
    input: {
      query: f.string({ required: true, maxLength: 500 }),
      limit: f.number({ integer: true, min: 1, max: 20 }),
      within: f.ref('topics'),
    },
  },
  async (input, ctx) => {
    const query = str(input.query, 500)
    if (!query) throw invalid('Say what to look for', ['query'])
    return searchTopics(ctx, { query, limit: input.limit ?? null, within: input.within ?? null })
  },
)

const listBacklinks = defineAction(
  app,
  {
    description: 'Lists the active pages that link to a page with [[slug]]. Name the page by `page` or by `title`.',
    effect: 'read',
    input: {
      page: f.ref('topics'),
      title: f.string({ maxLength: 300 }),
    },
  },
  async (input, ctx) => {
    const page = await findPage(ctx, { page: input.page ?? null, title: input.title ?? null })
    if (!page) throw notFound('Page')
    return { page: { id: page.id, slug: page.slug, title: page.title }, backlinks: await backlinks(ctx, page.slug, page.id) }
  },
)

const updates = defineAction(
  app,
  {
    description:
      'The page changes knowledge led to, newest first: of given contributions, of the contributions handed in from a message or a conversation, or the latest of the workspace. Each change says whether it can still be reverted. For given contributions or a message, also how far each contribution is.',
    effect: 'read',
    input: {
      contributions: f.json<string[]>({ description: 'Up to 32 contribution ids' }),
      message: f.string({ maxLength: 200 }),
      conversation: f.string({ maxLength: 200 }),
      limit: f.number({ integer: true, min: 1, max: 100 }),
    },
  },
  async (input, ctx) =>
    pageUpdates(ctx, {
      contributions: Array.isArray(input.contributions) ? input.contributions.filter((s): s is string => typeof s === 'string') : undefined,
      message: input.message ?? null,
      conversation: input.conversation ?? null,
      limit: input.limit ?? null,
    }),
)

// ---------------------------------------------------------------------------
// Pages, history and the ingest, as the screens use them
// ---------------------------------------------------------------------------

const pageView = defineAction(
  app,
  {
    description:
      'Everything known about one page: its record, the pages it links to and that link to it, the contributions it was built from, the files it was written from and its history.',
    effect: 'read',
    input: { id: f.ref('topics', { required: true }) },
  },
  async (input, ctx) => {
    const page = await requirePage(ctx, input.id)
    const [revs, access, linking, links, provenance, sources] = await Promise.all([
      ctx.db.collection('history').list({ where: { topic: page.id }, orderBy: { field: 'number', direction: 'desc' }, limit: 200 }),
      ctx.db.collection('topics').can(page.id),
      backlinks(ctx, page.slug, page.id),
      linkedPages(ctx, page.body),
      provenanceOf(ctx, page),
      sourcesOf(ctx, page.id),
    ])
    return {
      page,
      access,
      backlinks: linking,
      links,
      provenance,
      attachments: sources.map((a) => ({ id: a.id, file: a.file, name: a.name, contribution: a.contribution ?? null, at: a.createdAt })),
      revisions: revs.map((r) => ({
        id: r.id,
        number: r.number,
        kind: r.kind,
        actorKind: r.actorKind,
        actor: r.actor ?? null,
        contribution: r.contribution ?? null,
        source: r.source ?? null,
        changeSummary: r.changeSummary ?? null,
        title: r.title,
        at: r.createdAt,
      })),
    }
  },
)

const revision = defineAction(
  app,
  {
    description: 'One earlier state of a page: its title, summary and body as revision `number` left them.',
    effect: 'read',
    input: { page: f.ref('topics', { required: true }), number: f.number({ required: true, integer: true, min: 0 }) },
  },
  async (input, ctx) => {
    const page = await requirePage(ctx, input.page)
    const [r] = await ctx.db.collection('history').list({ where: { topic: page.id, number: input.number }, limit: 1 })
    if (!r) throw notFound('Revision')
    return { number: r.number, kind: r.kind, title: r.title, summary: r.summary ?? '', body: r.body ?? '', changeSummary: r.changeSummary ?? null, at: r.createdAt }
  },
)

const archivePageAction = defineAction(
  app,
  {
    description: 'Deletes a page: it leaves the knowledge and stops counting as a link target. Restoring it brings it back.',
    effect: 'write',
    input: { id: f.ref('topics', { required: true }) },
  },
  async (input, ctx) => archivePage(ctx, await requirePage(ctx, input.id)),
)

const restorePageAction = defineAction(
  app,
  {
    description: 'Brings a deleted page back.',
    effect: 'write',
    input: { id: f.ref('topics', { required: true }) },
  },
  async (input, ctx) =>
    restorePage(ctx, await requirePage(ctx, input.id), { kind: 'manual_edit', actorKind: 'user', actor: ctx.user.id, contribution: null, changeSummary: 'Restored' }),
)

const revertPageAction = defineAction(
  app,
  {
    description:
      'Restores a page to how revision `number` left it, as a new revision; restoring revision 0 of a page knowledge created takes the page back out.',
    effect: 'write',
    input: { page: f.ref('topics', { required: true }), number: f.number({ required: true, integer: true, min: 0 }) },
  },
  async (input, ctx) => revertPage(ctx, await requirePage(ctx, input.page), input.number),
)

const consolidatePageAction = defineAction(
  app,
  {
    description:
      'Rewrites a page that grew section by section into one coherent text, keeping every fact and source marker. Refuses when the rewrite would lose content.',
    effect: 'write',
    input: { id: f.ref('topics', { required: true }) },
  },
  async (input, ctx) => {
    const page = await requirePage(ctx, input.id)
    if (page.status !== 'active') return { ok: false, reason: 'page_archived' } as const
    const result = await consolidatePage(ctx, page, ctx.user.id)
    return result.ok ? { ok: true, changed: result.changed, revisionNumber: result.revisionNumber, bytesBefore: result.bytesBefore, bytesAfter: result.bytesAfter } : result
  },
)

const regenerateSummaryAction = defineAction(
  app,
  {
    description: 'Writes the short summary at the top of a page anew from its current body.',
    effect: 'write',
    input: { id: f.ref('topics', { required: true }) },
  },
  async (input, ctx) => ({ summary: await regenerateSummary(ctx, await requirePage(ctx, input.id)) }),
)

const digest = defineAction(
  app,
  {
    description:
      'Reads a document from Files and hands in what it teaches as knowledge, with `private` onto the person\'s own pages; the pages it changes keep the document as an attachment.',
    effect: 'write',
    input: {
      file: f.string({ required: true, maxLength: 200, description: 'Id of the file in Files' }),
      private: f.boolean({ description: 'Keep it in the person\'s own memory instead of the workspace\'s' }),
    },
  },
  async (input, ctx) => {
    if (!input.file.trim()) throw invalid('Pick a file', ['file'])
    return digestFile(ctx, input.file, input.private === true)
  },
)

const note = defineAction(
  app,
  {
    description: 'Keeps a note a person wrote themselves as knowledge, without the checks applied to captured content; with `private` on the person\'s own pages.',
    effect: 'write',
    input: {
      title: f.string({ maxLength: 300 }),
      content: f.text({ required: true, maxLength: 50_000 }),
      private: f.boolean({ description: 'Keep it in the person\'s own memory instead of the workspace\'s' }),
    },
  },
  async (input, ctx) => {
    const content = str(input.content, 50_000)
    if (!content) throw invalid('Write something to keep', ['content'])
    return declined(
      await capture(ctx, {
        sourceKind: 'manual_summary',
        sourceRef: crypto.randomUUID(),
        title: str(input.title, 300),
        content,
        explicit: true,
        ...(input.private ? { metadata: { private: true } } : {}),
      }),
    )
  },
)

const reprocess = defineAction(
  app,
  {
    description: 'Sorts a contribution onto the pages again, after it failed or was stopped. Retracted contributions stay retracted.',
    effect: 'write',
    input: { id: f.ref('contributions', { required: true }) },
  },
  async (input, ctx) => {
    const contribution = await ctx.db.collection('contributions').get(input.id)
    if (!contribution) throw notFound('Contribution')
    if (contribution.status === 'retracted') throw new OpenBaseError(409, 'conflict', 'A retracted contribution is not processed again', ['retracted'])
    await ctx.db.collection('contributions').update(contribution.id, { status: 'pending' })
    return ingest(ctx, contribution.id)
  },
)

const jobs = defineAction(
  app,
  {
    description: 'How far sorting knowledge onto the pages is: contributions per status, pages per status, and the latest that wait or failed with why.',
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => {
    const col = ctx.db.collection('contributions')
    const [tallies, failed, pending, active, archived] = await Promise.all([
      Promise.all(CONTRIBUTION_STATUSES.map(async (s) => [s, await col.count({ status: s })] as const)),
      col.list({ where: { status: 'failed' }, orderBy: { field: 'updatedAt', direction: 'desc' }, limit: 20 }),
      col.list({ where: { status: 'pending' }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: 20 }),
      ctx.db.collection('topics').count({ status: 'active' }),
      ctx.db.collection('topics').count({ status: 'archived' }),
    ])
    const counts = Object.fromEntries(tallies)
    const errorOf = (audit: Record<string, unknown> | null | undefined) => str(audit?.error, 300) ?? str(recordOf(audit?.fallback)?.reason, 300)
    const brief = (c: (typeof failed)[number]) => ({ id: c.id, title: c.title, sourceKind: c.sourceKind, at: c.updatedAt, error: errorOf(c.audit) })
    return {
      counts,
      pages: { active, archived },
      failed: failed.map(brief),
      pending: pending.map(brief),
    }
  },
)

// ---------------------------------------------------------------------------
// Ingest
// ---------------------------------------------------------------------------

const ingestContribution = defineTrigger(
  app,
  { on: { collection: 'contributions', event: 'created' }, as: 'actor', description: 'Sorts new knowledge onto the pages' },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    await ingest(ctx, event.recordId).catch((err: unknown) => {
      if (!(err instanceof OpenBaseError && err.issues?.includes('page_gone'))) throw err
    })
  },
)

export type PageViewResult = Awaited<ReturnType<typeof pageView>>
export type RevisionResult = Awaited<ReturnType<typeof revision>>
export type ConsolidateActionResult = Awaited<ReturnType<typeof consolidatePageAction>>
export type DigestActionResult = Awaited<ReturnType<typeof digest>>
export type JobsResult = Awaited<ReturnType<typeof jobs>>
export type UpdatesResult = Awaited<ReturnType<typeof updates>>

export default createWorker(app, {
  actions: {
    contribute,
    correct,
    retract,
    readPage,
    search,
    listBacklinks,
    updates,
    pageView,
    revision,
    archivePage: archivePageAction,
    restorePage: restorePageAction,
    revertPage: revertPageAction,
    consolidatePage: consolidatePageAction,
    regenerateSummary: regenerateSummaryAction,
    digest,
    note,
    reprocess,
    jobs,
  },
  triggers: { ingest: ingestContribution },
})
