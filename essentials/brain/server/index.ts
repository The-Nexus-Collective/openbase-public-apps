import { createWorker, defineAction, defineTrigger, OpenBaseError } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app, { CONTRIBUTION_STATUSES, SOURCE_KINDS, SPACE_ACCESS } from '../openbase.app'
import {
  archivePage,
  assetsOf,
  attachmentsOf,
  backlinks,
  capture,
  consolidatePage,
  correct as correctPage,
  digestFile,
  editPage,
  ensureContent,
  extract,
  findPage,
  hydrate,
  ingest,
  linkedPages,
  notFound,
  pageById,
  pageMarkdown,
  provenanceOf,
  regenerateSummary,
  renamePage,
  requireChange,
  restorePage,
  retract as retractContribution,
  revertPage,
  updates as pageUpdates,
  type CaptureResult,
  type Ctx,
  type PageState,
  type SourceKind,
} from './engine'
import { addComment, editComment, listComments, removeComment } from './comments'
import { searchPages } from './search'
import { enter, importFile, movePage, newPage, newSpace, setSpaceAccess, sharePage, sharing, sweep, tree } from './tree'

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
      'Hands in knowledge to be sorted onto the pages. Without `explicit`, content that is empty, too short or carries secrets is declined; `explicit` says a person asked for it to be kept. The same content from the same source and person is kept once. A document whose ref is a drive file id stays attached to the pages it lands on. Answers the contribution.',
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
    },
  },
  async (input, ctx) => {
    const source = sourceOf(input.source)
    return declined(
      await capture(ctx, {
        sourceKind: source.kind,
        sourceRef: source.ref,
        conversation: source.conversation,
        message: source.message,
        title: input.title ?? null,
        content: input.content,
        provenance: recordOf(input.provenance),
        metadata: source.kind === 'document' && source.ref && FILE_ID.test(source.ref)
          ? { file: source.ref, fileName: (input.title ?? source.ref).slice(0, 300) }
          : null,
        explicit: input.explicit === true,
      }),
    )
  },
)

const correct = defineAction(
  app,
  {
    description:
      'Corrects what a page says: the correction is handed in like any knowledge and rewrites the page where it contradicts it. Name the page by `page` or by `title`; `supersedes` quotes the claim it replaces, `sources` are http(s) addresses backing it. Answers the contribution.',
    effect: 'write',
    input: {
      page: f.ref('pages'),
      title: f.string({ maxLength: 300, description: 'Title, slug or another name of the page' }),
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
      'Reads one knowledge page in full, as markdown: title, summary and body, with [[slug]] links to other pages. Name it by `page` or by `title` (its title, slug or another name). Also says where it sits: the pages above it, outermost first, and the pages inside it.',
    effect: 'read',
    input: {
      page: f.ref('pages'),
      title: f.string({ maxLength: 300 }),
    },
  },
  async (input, ctx) => {
    const found = await findPage(ctx, { page: input.page ?? null, title: input.title ?? null })
    if (!found) throw notFound('Page')
    const page = await hydrate(ctx, found)
    const col = ctx.db.collection('pages')
    return {
      id: page.id,
      slug: page.slug,
      title: page.title,
      status: page.status,
      kind: page.kind ?? 'page',
      parent: page.parent,
      aliases: page.aliases,
      markdown: pageMarkdown(page),
      backlinks: page.status === 'active' ? await backlinks(ctx, page.slug, page.id) : [],
      path: (await col.path(page.id)).filter((p) => p.id !== page.id).map((p) => ({ id: p.id, title: p.title })),
      children: page.status === 'active'
        ? (await col.list({ where: { parent: page.id, status: 'active' }, orderBy: { field: 'position', direction: 'asc' }, limit: 200 })).map((p) => ({ id: p.id, title: p.title }))
        : [],
    }
  },
)

const search = defineAction(
  app,
  {
    description:
      'Finds pages by what they say, as far as the person may read them, best first; deleted pages are left out. `within` keeps the search to one page and the pages inside it. Each hit names the page with its title, the passage that matched and the titles of the pages it sits in, outermost first.',
    effect: 'read',
    input: {
      query: f.string({ required: true, maxLength: 500 }),
      limit: f.number({ integer: true, min: 1, max: 20 }),
      within: f.ref('pages'),
    },
  },
  async (input, ctx) => {
    const query = str(input.query, 500)
    if (!query) throw invalid('Say what to look for', ['query'])
    return searchPages(ctx, { query, limit: input.limit ?? null, within: input.within ?? null })
  },
)

const listBacklinks = defineAction(
  app,
  {
    description: 'Lists the active pages that link to a page with [[slug]]. Name the page by `page` or by `title`.',
    effect: 'read',
    input: {
      page: f.ref('pages'),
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
      'Everything known about one page: its record, the pages it links to and that link to it, the contributions it was built from, its attachments and its revision history.',
    effect: 'read',
    input: { id: f.ref('pages', { required: true }) },
  },
  async (input, ctx) => {
    const page = await hydrate(ctx, await requirePage(ctx, input.id))
    const revs = await ctx.db.collection('revisions').list({ where: { page: page.id }, orderBy: { field: 'number', direction: 'desc' }, limit: 200 })
    const col = ctx.db.collection('pages')
    return {
      page,
      access: await col.can(page.id),
      admin: (await ctx.access.me()).isAdmin,
      sharing: await sharing(ctx, page.id),
      path: (await col.path(page.id)).map((p) => ({ id: p.id, title: p.title })),
      children: (await col.list({ where: { parent: page.id, status: 'active' }, orderBy: { field: 'position', direction: 'asc' }, limit: 200 })).map((p) => ({ id: p.id, title: p.title, summary: p.summary ?? '' })),
      backlinks: await backlinks(ctx, page.slug, page.id),
      links: await linkedPages(ctx, page.body),
      provenance: await provenanceOf(ctx, page),
      attachments: (await attachmentsOf(ctx, page.id)).map((a) => ({ id: a.id, file: a.file, name: a.name, contribution: a.contribution ?? null, at: a.createdAt })),
      assets: await assetsOf(ctx, page.id),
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
    input: { page: f.ref('pages', { required: true }), number: f.number({ required: true, integer: true, min: 0 }) },
  },
  async (input, ctx) => {
    const page = await requirePage(ctx, input.page)
    const [r] = await ctx.db.collection('revisions').list({ where: { page: page.id, number: input.number }, limit: 1 })
    if (!r) throw notFound('Revision')
    return { number: r.number, kind: r.kind, title: r.title, summary: r.summary ?? '', body: r.body ?? '', changeSummary: r.changeSummary ?? null, at: r.createdAt }
  },
)

const editPageAction = defineAction(
  app,
  {
    description:
      'Replaces what a page says with text a person wrote: the new body in markdown, and optionally a new title or summary. The previous state stays in the history and can be restored.',
    effect: 'write',
    input: {
      id: f.ref('pages', { required: true }),
      title: f.string({ maxLength: 300 }),
      summary: f.text({ maxLength: 2_000 }),
      body: f.text({ required: true, maxLength: 50_000 }),
    },
  },
  async (input, ctx) => {
    const page = await requirePage(ctx, input.id)
    if (page.status !== 'active') throw new OpenBaseError(409, 'conflict', 'An archived page cannot be edited', ['page_archived'])
    if (!input.body.trim()) throw invalid('The page needs a body', ['body'])
    return editPage(ctx, page, { title: str(input.title, 300), summary: str(input.summary, 2_000), body: input.body })
  },
)

const openPageAction = defineAction(
  app,
  {
    description: 'Gets a page ready for the editor: a page that has only its text gets its content written from it. The text stays as it is.',
    effect: 'write',
    input: { id: f.ref('pages', { required: true }) },
  },
  async (input, ctx) => {
    const page = await requirePage(ctx, input.id)
    if (page.status !== 'active') throw new OpenBaseError(409, 'conflict', 'An archived page cannot be edited', ['page_archived'])
    await requireChange(ctx, page)
    return { content: (await ensureContent(ctx, page)).content }
  },
)

const attachAssetAction = defineAction(
  app,
  {
    description: 'Keeps a picture or file someone placed on a page with that page, so everyone who may read the page sees it.',
    effect: 'write',
    input: {
      page: f.ref('pages', { required: true }),
      file: f.file({ required: true, maxSizeMb: 20, description: 'The picture or file, uploaded for assets.file' }),
    },
  },
  async (input, ctx) => {
    const page = await requirePage(ctx, input.page)
    await requireChange(ctx, page)
    const made = await ctx.db.collection('assets').insert({ page: page.id, file: input.file })
    return { id: made.id }
  },
)

const archivePageAction = defineAction(
  app,
  {
    description: 'Deletes a page together with every page inside it: they leave the knowledge and stop counting as link targets. Restoring the page brings all of them back.',
    effect: 'write',
    input: { id: f.ref('pages', { required: true }) },
  },
  async (input, ctx) => archivePage(ctx, await requirePage(ctx, input.id)),
)

const restorePageAction = defineAction(
  app,
  {
    description: 'Brings a deleted page back, with the pages that were deleted with it. The page it sits in has to be there; restore that one first otherwise.',
    effect: 'write',
    input: { id: f.ref('pages', { required: true }) },
  },
  async (input, ctx) =>
    restorePage(ctx, await requirePage(ctx, input.id), { kind: 'manual_edit', actorKind: 'user', actor: ctx.user.id, contribution: null, changeSummary: 'Restored' }),
)

const renamePageAction = defineAction(
  app,
  {
    description: 'Gives a page or a space another title. Its address and the [[slug]] other pages link it by stay the same.',
    effect: 'write',
    input: { id: f.ref('pages', { required: true }), title: f.string({ required: true, maxLength: 300 }) },
  },
  async (input, ctx) => {
    const title = str(input.title, 300)
    if (!title) throw invalid('The page needs a title', ['title'])
    return renamePage(ctx, await requirePage(ctx, input.id), title)
  },
)

const enterAction = defineAction(
  app,
  {
    description:
      'Prepares the knowledge for the person opening it: makes their private space on first use and names the space new knowledge goes to. Pages from before spaces existed are moved into that space in the background.',
    effect: 'write',
    input: {},
  },
  async (_input, ctx) => enter(ctx),
)

const treeAction = defineAction(
  app,
  {
    description:
      'The pages the person may read as a tree: every space and page with the page it sits in. Pages shared from a place the person may not read have a parent that is not in the list.',
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => tree(ctx),
)

const createPageAction = defineAction(
  app,
  {
    description: 'Creates an empty page inside a space or another page. Whoever may read or change that one may read or change the new page; the person needs to be allowed to change it.',
    effect: 'write',
    input: { parent: f.ref('pages', { required: true }), title: f.string({ required: true, maxLength: 300 }) },
  },
  async (input, ctx) => {
    const title = str(input.title, 300)
    if (!title) throw invalid('The page needs a title', ['title'])
    return newPage(ctx, { parent: input.parent, title })
  },
)

const importPageAction = defineAction(
  app,
  {
    description:
      'Brings a file from Files in as a new page inside a space or another page: the file\'s text, read as markdown, becomes what the page says, the file name its title, and the file stays attached. The person needs to be allowed to change the place.',
    effect: 'write',
    input: {
      parent: f.ref('pages', { required: true }),
      file: f.string({ required: true, maxLength: 200, description: 'Id of the file in Files' }),
    },
  },
  async (input, ctx) => {
    if (!input.file.trim()) throw invalid('Pick a file', ['file'])
    const page = await importFile(ctx, { parent: input.parent, file: input.file.trim() })
    return { id: page.id, slug: page.slug, title: page.title }
  },
)

const shareLinksAction = defineAction(
  app,
  {
    description: 'The share links of a page, newest first, revoked ones included; only someone who may change the page sees them.',
    effect: 'read',
    input: { page: f.ref('pages', { required: true }) },
  },
  async (input, ctx) => {
    const page = await requirePage(ctx, input.page)
    return { links: await ctx.links.list({ collection: 'pages', id: page.id }) }
  },
)

const createShareLinkAction = defineAction(
  app,
  {
    description:
      'Shares a page and every page inside it with anyone holding the link, without signing in, to read only; who the people are, comments and the history stay hidden. Only someone who may change the page makes one. `expiresAt` ends it at that time. Answers the address once.',
    effect: 'write',
    input: { page: f.ref('pages', { required: true }), expiresAt: f.datetime() },
  },
  async (input, ctx) => {
    const page = await requirePage(ctx, input.page)
    if (page.status !== 'active') throw new OpenBaseError(409, 'conflict', 'A deleted page is not shared', ['page_archived'])
    return ctx.links.create({ collection: 'pages', id: page.id, ...(input.expiresAt ? { expiresAt: input.expiresAt } : {}) })
  },
)

const revokeShareLinkAction = defineAction(
  app,
  {
    description: 'Ends a share link at once; only someone who may change the page it opens does.',
    effect: 'write',
    input: { id: f.string({ required: true, maxLength: 40 }) },
  },
  async (input, ctx) => ctx.links.revoke(input.id),
)

const commentsAction = defineAction(
  app,
  {
    description: 'The comments on a page, oldest first, with who wrote each and whether the person may remove it.',
    effect: 'read',
    input: { page: f.ref('pages', { required: true }) },
  },
  async (input, ctx) => listComments(ctx, input.page),
)

const addCommentAction = defineAction(
  app,
  {
    description:
      'Comments on a page the person may read. Mention someone as @[Name](person:<id>) and they are told, if they may read the page. A deleted page takes no comments.',
    effect: 'write',
    input: { page: f.ref('pages', { required: true }), text: f.text({ required: true, maxLength: 4_000 }) },
  },
  async (input, ctx) => addComment(ctx, { page: input.page, text: input.text }),
)

const editCommentAction = defineAction(
  app,
  {
    description: 'Changes the text of a comment; only the person who wrote it does. Someone newly mentioned is told.',
    effect: 'write',
    input: { id: f.ref('comments', { required: true }), text: f.text({ required: true, maxLength: 4_000 }) },
  },
  async (input, ctx) => editComment(ctx, { id: input.id, text: input.text }),
)

const removeCommentAction = defineAction(
  app,
  {
    description: 'Removes a comment: the person who wrote it, or someone who may change the page, does.',
    effect: 'write',
    input: { id: f.ref('comments', { required: true }) },
  },
  async (input, ctx) => removeComment(ctx, input.id),
)

const createSpaceAction = defineAction(
  app,
  {
    description:
      'Creates a space, a top-level place for pages. `access` says what everyone in the workspace may do in it: `none`, `view` or `edit`; share it with people and teams for the rest. Only workspace admins create spaces.',
    effect: 'write',
    input: { title: f.string({ required: true, maxLength: 300 }), access: f.enum(SPACE_ACCESS, { required: true }) },
  },
  async (input, ctx) => {
    const title = str(input.title, 300)
    if (!title) throw invalid('The space needs a title', ['title'])
    return newSpace(ctx, { title, access: input.access })
  },
)

const setSpaceAccessAction = defineAction(
  app,
  {
    description: 'Sets what everyone in the workspace may do in a shared space and everything inside it: `none`, `view` or `edit`. Only workspace admins change it.',
    effect: 'write',
    input: { id: f.ref('pages', { required: true }), access: f.enum(SPACE_ACCESS, { required: true }) },
  },
  async (input, ctx) => setSpaceAccess(ctx, await requirePage(ctx, input.id), input.access),
)

const movePageAction = defineAction(
  app,
  {
    description: 'Moves a page, with everything inside it, into another page or space. From then on it follows who may read and change that place. The person needs to be allowed to change both the page and the new place.',
    effect: 'write',
    input: { id: f.ref('pages', { required: true }), parent: f.ref('pages', { required: true }) },
  },
  async (input, ctx) => movePage(ctx, await requirePage(ctx, input.id), input.parent),
)

const sharePageAction = defineAction(
  app,
  {
    description:
      'Shares a page and everything inside it: sets the people and teams that may view it and those that may edit it. Each list given replaces the earlier one; a list left out stays. Sharing only adds to who may already read the place the page sits in.',
    effect: 'write',
    input: { id: f.ref('pages', { required: true }), viewers: f.people(), viewerTeams: f.teams(), editors: f.people(), editorTeams: f.teams() },
  },
  async (input, ctx) =>
    sharePage(ctx, await requirePage(ctx, input.id), { viewers: input.viewers, viewerTeams: input.viewerTeams, editors: input.editors, editorTeams: input.editorTeams }),
)

const revertPageAction = defineAction(
  app,
  {
    description:
      'Restores a page to how revision `number` left it, as a new revision; restoring revision 0 of a page knowledge created takes the page back out.',
    effect: 'write',
    input: { page: f.ref('pages', { required: true }), number: f.number({ required: true, integer: true, min: 0 }) },
  },
  async (input, ctx) => revertPage(ctx, await requirePage(ctx, input.page), input.number),
)

const consolidatePageAction = defineAction(
  app,
  {
    description:
      'Rewrites a page that grew section by section into one coherent text, keeping every fact and source marker. Refuses when the rewrite would lose content.',
    effect: 'write',
    input: { id: f.ref('pages', { required: true }) },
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
    input: { id: f.ref('pages', { required: true }) },
  },
  async (input, ctx) => ({ summary: await regenerateSummary(ctx, await requirePage(ctx, input.id)) }),
)

const digest = defineAction(
  app,
  {
    description:
      'Reads a document from Files and hands in what it teaches as knowledge; the pages it changes keep the document as an attachment.',
    effect: 'write',
    input: { file: f.string({ required: true, maxLength: 200, description: 'Id of the file in Files' }) },
  },
  async (input, ctx) => {
    if (!input.file.trim()) throw invalid('Pick a file', ['file'])
    return digestFile(ctx, input.file)
  },
)

const note = defineAction(
  app,
  {
    description: 'Keeps a note a person wrote themselves as knowledge, without the checks applied to captured content.',
    effect: 'write',
    input: { title: f.string({ maxLength: 300 }), content: f.text({ required: true, maxLength: 50_000 }) },
  },
  async (input, ctx) => {
    const content = str(input.content, 50_000)
    if (!content) throw invalid('Write something to keep', ['content'])
    return declined(await capture(ctx, { sourceKind: 'manual_summary', sourceRef: crypto.randomUUID(), title: str(input.title, 300), content, explicit: true }))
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
    const counts = Object.fromEntries(await Promise.all(CONTRIBUTION_STATUSES.map(async (s) => [s, await col.count({ status: s })] as const)))
    const failed = await col.list({ where: { status: 'failed' }, orderBy: { field: 'updatedAt', direction: 'desc' }, limit: 20 })
    const pending = await col.list({ where: { status: 'pending' }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: 20 })
    const errorOf = (audit: Record<string, unknown> | null | undefined) => str(audit?.error, 300) ?? str(recordOf(audit?.fallback)?.reason, 300)
    const brief = (c: (typeof failed)[number]) => ({ id: c.id, title: c.title, sourceKind: c.sourceKind, at: c.updatedAt, error: errorOf(c.audit) })
    return {
      counts,
      pages: { active: await ctx.db.collection('pages').count({ status: 'active' }), archived: await ctx.db.collection('pages').count({ status: 'archived' }) },
      failed: failed.map(brief),
      pending: pending.map(brief),
    }
  },
)

// ---------------------------------------------------------------------------
// Ingest
// ---------------------------------------------------------------------------

const EXTRACT_DELAY_MS = 30_000

const pageChanged = defineTrigger(
  app,
  { on: { collection: 'pages', event: 'updated' }, as: 'app', description: 'Notices a page whose content was saved without its text' },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    const page = await pageById(ctx, event.recordId)
    if (!page?.content || page.content.id === page.extractedFrom) return
    await ctx.timers.set({ trigger: 'extract', key: `extract:${page.id}`, at: new Date(Date.now() + EXTRACT_DELAY_MS), data: { page: page.id } })
  },
)

const extractContent = defineTrigger(
  app,
  { on: { timer: true }, as: 'app', description: 'Writes the text, summary and links of a page from its saved content' },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const id = (event.data as { page?: unknown } | null)?.page
    if (typeof id === 'string') await extract(ctx, id)
  },
)

const sweepLegacy = defineTrigger(
  app,
  { on: { timer: true }, as: 'app', description: 'Moves pages from before spaces existed into the space for new knowledge' },
  async (_event, ctx) => {
    await sweep(ctx)
  },
)

const ingestContribution = defineTrigger(
  app,
  { on: { collection: 'contributions', event: 'created' }, as: 'actor', description: 'Sorts new knowledge onto the pages' },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    await ingest(ctx, event.recordId)
  },
)

export type PageViewResult = Awaited<ReturnType<typeof pageView>>
export type RevisionResult = Awaited<ReturnType<typeof revision>>
export type ConsolidateActionResult = Awaited<ReturnType<typeof consolidatePageAction>>
export type DigestActionResult = Awaited<ReturnType<typeof digest>>
export type JobsResult = Awaited<ReturnType<typeof jobs>>
export type UpdatesResult = Awaited<ReturnType<typeof updates>>
export type TreeResult = Awaited<ReturnType<typeof treeAction>>
export type EnterResult = Awaited<ReturnType<typeof enterAction>>
export type CommentsResult = Awaited<ReturnType<typeof commentsAction>>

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
    editPage: editPageAction,
    openPage: openPageAction,
    attachAsset: attachAssetAction,
    archivePage: archivePageAction,
    restorePage: restorePageAction,
    renamePage: renamePageAction,
    enter: enterAction,
    tree: treeAction,
    createPage: createPageAction,
    importPage: importPageAction,
    comments: commentsAction,
    shareLinks: shareLinksAction,
    createShareLink: createShareLinkAction,
    revokeShareLink: revokeShareLinkAction,
    addComment: addCommentAction,
    editComment: editCommentAction,
    removeComment: removeCommentAction,
    createSpace: createSpaceAction,
    setSpaceAccess: setSpaceAccessAction,
    movePage: movePageAction,
    sharePage: sharePageAction,
    revertPage: revertPageAction,
    consolidatePage: consolidatePageAction,
    regenerateSummary: regenerateSummaryAction,
    digest,
    note,
    reprocess,
    jobs,
  },
  triggers: { ingest: ingestContribution, sweep: sweepLegacy, pageChanged, extract: extractContent },
})
