import { createWorker, defineAction, defineTrigger, OpenBaseError } from '@openbase/app-sdk/server'
import { f, type FileRef } from '@openbase/app-sdk'
import app, { CONVERTIBLE_TYPES, DEPENDENCY_SHIFTS, FILTER_MATCHES, OPEN_IN, PAGE_FONTS, PAGE_SHOWS, PAGE_STRUCTURES, PDF_SIZES, PROPERTY_TYPES, SITE_ICON_TYPES, ROLLUP_AGGREGATES, SPACE_ACCESS, SPACE_TYPES, SUB_ITEM_DISPLAYS, VIEW_TYPES } from '../openbase.app'
import {
  archivePage,
  assetRecords,
  cascade,
  attachmentsOf,
  backlinks,
  editPage,
  emptyEnvelope,
  ensureContent,
  extract,
  findPage,
  hydrate,
  linkedPages,
  lookOf,
  notFound,
  pageById,
  pageMarkdown,
  pageState,
  refused,
  renamePage,
  requireChange,
  requireUnlocked,
  restorePage,
  revertPage,
  rootOf,
  type Cascade,
  type Ctx,
  type PageState,
  pathOf,
  pagesBySlugs,
  inOrder,
  pagesByIds,
  recordsByIds,
} from './engine'
import { addComment, editComment, listComments, reactToComment, reactToWords, removeComment, resolveThread, setThreadState } from './comments'
import { pendingSuggestions, settleSuggestionsAction, suggestBlockChangeAction, suggestEditsAction } from './suggestions'
import { setShortcutsAction, shortcutsAction, sidebarViewsAction } from './sidebar'
import { ANALYTICS_SPANS, myViewHistory, pageAnalytics, recentVisitors, setMyViewHistory, setViewHistory, setWorkspaceViewHistory } from './analytics'
import { updatesOfPage } from './updates'
import { nameVersion, versionDiff, versionHistory } from './versions'
import { setPageOwner, turnIntoWiki, unverifyPage, verifyPage, wikiOf } from './wikis'
import { translatePage } from './translate'
import { addEmoji, emojiOf, removeEmoji, setEmojiSettings } from './emoji'
import { autoFollow, changedBy, followNew, followOf, followState, isPerson, NOTIFY_LEVELS, setFollow, tellCommentFollowers, tellFollowers, tellMentioned, tellSuggested, updatesOf } from './follow'
import { duplicatePage, favoritesOf, pageFromTemplate, lastOpened, recentOf, setFavorite, setLook, setOptions, visit } from './look'
import { fillBlocks, fillPlain, fillTitle, rowTemplatesOf, setTemplate, templateById, templatesOf, variablesFor } from './templates'
import { editSynced, syncedCopies, syncedOf, unsyncAll, unsyncCopy } from './synced'
import { tableToDatabase } from './table'
import { deleteSkill, saveSkill, skillsOf } from './skills'
import { remind, remindersOf, setReminder, syncReminders } from './reminders'
import { exportTree } from './exporting'
import { pdfFiles, pdfRendered, pdfState, startPdf } from './pdf'
import { budgetOf, createStep, discard, failureOf, fillStep, holdLease, MAX_PARTS, partKey, planOf, prepare, requireImportable, type ImportRecord } from './notion'
import { setPropertyAccess } from './property-access'
import { remindCell, remindRows, setPropertySettings, type Reminding } from './property-settings'
import { moveRows } from './move-rows'
import { describeDatabase, relationChoices, setDependencies, setSubItems, shiftDependents, spanBefore, addProperty, addRow, attachCellFile, attachCellLink, continueClearing, continueConversion, continueCopying, continueDropping, duplicateProperty, type Conversion, type Copying, type Dropping, schemaOf, setDefaultTemplate, changeProperty, createDatabase, createView, deleteProperty, deleteView, previewsOf, queryView, removeCellFile, moveCellFile, moveProperty, unverifyRow, verifyRow, expireVerification, rowOf, setCell, setCells, updateView, duplicateView, resetMyView, saveViewForEveryone, setMyView, setPageLayout, type Clearing } from './database'
import { searchPages, SEARCH_SORTS } from './search'
import { rowAtAddress } from './addresses'
import { pressButton } from './buttons'
import { cloudLink, readCloudFile } from './cloud'
import { createWithSetup, importCsv, mergeCsv, proposeDatabase } from './setup'
import { continueDuplicating, copyForm, duplicateDatabase, duplicateRows, type Duplicating } from './duplicate'
import { automate, automationsOf, deleteAutomation, noticeAdded, noticeEdit, noticePressed, retryHook, runDue, saveAutomation, setAutomation, watchRow, type RowEvent } from './automations'
import { dropForm, ensureForm, filledForm, formOfView, rowFromResponse, setForm, submitForm } from './forms'
import { checkCopy, copyLanguage, sendCopy } from './form-copy'
import { stripComments } from './wiki'
import { laidOutMarkdown, readEnvelope, storeContent } from './content'
import { moveBlocks } from './move'
import { dropPublished, extendPublished, keepPublished, mayPublish, rewritePublished, webPlaces, republishSoon, sealPublished, publicationOf, previewOf, publishedListing, publishedView, publishPage, publishSettings, refreshPublished, setPublishSettings, unpublishPage } from './publish'
import { AI_MODES, AI_TONES, writeWithAi } from './ai'
import { checkSiteDomain, searchSite, setSite, setSiteDomain, setSiteIcon, siteOf } from './site'
import { continueExport, startWorkspaceExport, workspaceExportOf, type Exporting } from './workspace-export'
import { fillAuto, fillLater, fillWithAi } from './autofill'
import { pages } from './pages'
import { enter, importFile, movePage, newPage, requireShare, restoreInto, INVITE_LEVELS, inviteToPage, setInherit, sharePage, sharing, sidebar, tree, writableParent, findPages, FIND_KINDS, type FindKind } from './tree'
import { CONFLUENCE_MEDIA, confluenceConnections, confluenceSpace, confluenceSpaces, confluenceSiteOf, type ConfluenceSource } from './confluence'
import { createSpace, mayCreateSpaces, setSpaceAccess, syncCard } from './spaces'
import { spaceActions } from './space-actions'
import { accessActions, requireDesign, tellAccessRequested } from './access'
import { publishOptionActions } from './publish-options'
import { addWelcome, starterActions, welcomePlace } from './starters'
import { formulaAiActions } from './formula-ai'
import { dashboardActions } from './dashboard'
import { dataSourceActions } from './data-sources'
import { rowAccessActions, syncRowAccess, syncRowsAccess, type RowAccessWork } from './row-access'
import { turnIntoWikiDatabase } from './wiki-database'
import { continuePairing, twoWayActions, type Pairing } from './two-way'
import { keepRulesBelow, keepSpaceRules, requireSpaceAllows, type KeepingRules } from './space-rules'
import { describeSpace, noteRevoked, noteShareLink, publicOverview, spacesOf } from './library'
import { BY_ADMIN, BY_APP, takeDownLater, takeDownMembers, type TakingDown } from './publish-off'
import { deleteForever, deletedPages, emptyTrash, erasing, setTrashDays } from './trash'
import { editorActions } from './editor-actions'

const invalid = (message: string, issues: string[] = []) => new OpenBaseError(422, 'invalid', message, issues)

const SLUG_MAX = 200
const LINKS_GIVEN = 100
const IDS_GIVEN = 50
const PAGE_ID = /^[0-9A-Za-z-]{1,64}$/

const pageIds = (raw: unknown): string[] | null => (Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string' && PAGE_ID.test(id)).slice(0, IDS_GIVEN) : null)

const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)

async function republishRow(ctx: Ctx, row: string): Promise<void> {
  const page = await pageById(ctx, row)
  if (page?.parent) await republishSoon(ctx, page.parent)
}

async function requirePage(ctx: Ctx, id: unknown): Promise<PageState> {
  const page = typeof id === 'string' ? await pageById(ctx, id) : null
  if (!page) throw notFound('Page')
  return page
}

const readPage = defineAction(
  app,
  {
    description:
      'Reads one page in full, as markdown: title, summary and body, with [[slug]] links to other pages. Name it by `page` or by `title` (its title, slug or another name). Also says where it sits: the pages above it, outermost first, and the pages inside it.',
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
      path: (await pathOf(ctx, page.id)).filter((p) => p.id !== page.id).map((p) => ({ id: p.id, title: p.title })),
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
      'Finds pages by what they say, as far as the person may read them, best first; deleted pages and pages hidden in search from the person are left out. Words in double quotes must appear exactly so. `within` keeps the search to one page or space and the pages inside it. `titleOnly` matches the words in titles only, last changed first; `by` keeps pages a person made; `since` and `until` keep pages last changed in that time. `sort` is best (best match), edited (last changed first) or created (newest first). Each hit names the page with its title and icon, the passage that matched, the titles of the pages it sits in, outermost first, who made it, when it was made and when it last changed.',
    effect: 'read',
    input: {
      query: f.string({ required: true, maxLength: 500 }),
      limit: f.number({ integer: true, min: 1, max: 20 }),
      within: f.ref('pages'),
      titleOnly: f.boolean(),
      by: f.person(),
      since: f.datetime(),
      until: f.datetime(),
      sort: f.enum(SEARCH_SORTS),
    },
  },
  async (input, ctx) => {
    const query = str(input.query, 500)
    if (!query) throw invalid('Say what to look for', ['query'])
    return searchPages(ctx, { query, limit: input.limit ?? null, within: input.within ?? null, titleOnly: input.titleOnly ?? null, by: input.by ?? null, since: input.since ?? null, until: input.until ?? null, sort: input.sort ?? null })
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

// ---------------------------------------------------------------------------
// Pages and history, as the screens use them
// ---------------------------------------------------------------------------

function lastEdit(edit: { at: string; by?: string | null } | undefined, revision: { createdAt: string; actor?: string | null } | null): { at: string; by: string | null } | null {
  if (edit && (!revision || edit.at >= revision.createdAt)) return { at: edit.at, by: edit.by ?? null }
  return revision ? { at: revision.createdAt, by: revision.actor ?? null } : null
}

const handled = <T,>(p: Promise<T>): Promise<T> => {
  p.catch(() => undefined)
  return p
}

const pageView = defineAction(
  app,
  {
    description:
      'Everything known about one page: its record and the pages it links to and that link to it. The text is the one last read out of its content, which follows a save by up to half a minute. Its attachments and revision history come from pageHistory.',
    effect: 'read',
    input: { id: f.ref('pages', { required: true }), links: f.json<string[]>({ description: 'The [[slug]] links the page holds as the editor has it, up to 100; without it they come from the text last read out of its content.' }) },
  },
  async (input, ctx) => {
    const given = Array.isArray(input.links) ? input.links.filter((l): l is string => typeof l === 'string' && l.length > 0 && l.length <= SLUG_MAX).slice(0, LINKS_GIVEN) : null
    const col = ctx.db.collection('pages')
    const id = input.id
    const record = col.get(id)
    const revisions = handled(ctx.db.collection('revisions').list({ where: { page: id }, orderBy: { field: 'number', direction: 'desc' }, limit: 1 }))
    const edits = handled(ctx.db.collection('edits').list({ where: { page: id }, orderBy: { field: 'at', direction: 'desc' }, limit: 1 }))
    const can = handled(col.can(id))
    const me = handled(ctx.access.me())
    const path = handled(pathOf(ctx, id))
    const children = handled(col.select(['title', 'summary', 'unplaced']).list({ where: { parent: id, status: 'active' }, orderBy: { field: 'position', direction: 'asc' }, limit: 200 }))
    const assets = handled(assetRecords(ctx, id))
    const follow = handled(followOf(ctx, id))
    const r = await record
    if (!r) throw notFound('Page')
    const page = pageState(r)
    const [revs, edit, access, who, shared, steps, kids, back, links, assetRows, look, wiki, followRow] = await Promise.all([
      revisions,
      edits,
      can,
      me,
      Promise.all([can, me, path]).then(([c, m, p]) => sharing(ctx, id, { record: r, can: c, me: m, path: p })),
      path,
      children,
      backlinks(ctx, page.slug, page.id),
      given ? pagesBySlugs(ctx, given) : linkedPages(ctx, page.body),
      assets,
      assets.then((rows) => lookOf(ctx, page, rows)),
      path.then((p) => wikiOf(ctx, page, p)),
      follow,
    ])
    const { following: follows, notify } = followState(followRow)
    return {
      page,
      access,
      admin: who.isAdmin,
      sharing: shared,
      path: steps.map((p) => ({ id: p.id, title: p.title, icon: p.icon ?? null })),
      children: kids.map((p) => ({ id: p.id, title: p.title, summary: p.summary ?? '', unplaced: p.unplaced === true })),
      backlinks: back,
      links,
      assets: assetRows.map((a) => a.file),
      look,
      wiki,
      following: follows,
      notify,
      edited: lastEdit(edit[0], revs[0] ?? null),
    }
  },
)

const HISTORY_SHOWN = 30

const pageHistoryAction = defineAction(
  app,
  {
    description: `The last ${HISTORY_SHOWN} revisions of a page, newest first, and its last ${HISTORY_SHOWN} attachments, for its history and details panels.`,
    effect: 'read',
    input: { page: f.ref('pages', { required: true }) },
  },
  async (input, ctx) => {
    const page = await requirePage(ctx, input.page)
    const [revs, attached] = await Promise.all([ctx.db.collection('revisions').list({ where: { page: page.id }, orderBy: { field: 'number', direction: 'desc' }, limit: HISTORY_SHOWN }), attachmentsOf(ctx, page.id, HISTORY_SHOWN)])
    return {
      revisions: revs.map((r) => ({ id: r.id, number: r.number, kind: r.kind, actorKind: r.actorKind, actor: r.actor ?? null, changeSummary: r.changeSummary ?? null, title: r.title, at: r.createdAt })),
      attachments: attached.map((a) => ({ id: a.id, file: a.file, name: a.name, at: a.createdAt })),
    }
  },
)

const pageBasicsAction = defineAction(
  app,
  {
    description: 'Just enough about one page to start showing it: its content file, kind, status, title, look, layout, whether it is locked and what the person may do with it.',
    effect: 'read',
    input: { id: f.ref('pages', { required: true }) },
  },
  async (input, ctx) => {
    const page = await requirePage(ctx, input.id)
    const [access, look] = await Promise.all([ctx.db.collection('pages').can(page.id), lookOf(ctx, page)])
    return {
      id: page.id,
      kind: page.kind ?? 'page',
      status: page.status,
      content: page.content,
      access,
      locked: page.locked,
      title: page.title,
      look,
      fullWidth: page.fullWidth,
      smallText: page.smallText,
      font: page.font,
      floatingToc: page.floatingToc,
      inlineComments: page.inlineComments,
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
    const body = laidOutMarkdown(await readEnvelope(ctx.files, r.contentBefore), r.body ?? '')
    return { number: r.number, kind: r.kind, title: r.title, summary: r.summary ?? '', body, changeSummary: r.changeSummary ?? null, at: r.createdAt }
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
    const edited = await editPage(ctx, page, { title: str(input.title, 300), summary: str(input.summary, 2_000), body: input.body })
    await quietly(() => changedBy(ctx, edited, ctx.user.id))
    return edited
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
    requireUnlocked(page)
    const made = await ctx.db.collection('assets').insert({ page: page.id, file: input.file })
    return { id: made.id }
  },
)

const previewLinkAction = defineAction(
  app,
  {
    description: 'Loads the title, description, site, icon and picture of a web address someone put on a page, and keeps the icon and picture with the page.',
    effect: 'write',
    input: { page: f.ref('pages', { required: true }), url: f.string({ required: true, maxLength: 2048 }) },
  },
  async (input, ctx) => {
    const page = await requirePage(ctx, input.page)
    await requireChange(ctx, page)
    const found = await ctx.web.preview({ url: input.url, into: { collection: 'assets', field: 'file' } })
    const kept = async (file: FileRef | null) => {
      if (!file) return ''
      await ctx.db.collection('assets').insert({ page: page.id, file })
      return `file:${file.id}`
    }
    return { url: found.url, title: found.title, description: found.description, site: found.siteName, icon: await kept(found.icon), image: await kept(found.image) }
  },
)

const archivePageAction = defineAction(
  app,
  {
    description: 'Deletes a page together with every page inside it: they go to the trash and stop counting as link targets. Restoring the page brings all of them back.',
    effect: 'write',
    input: { id: f.ref('pages', { required: true }) },
  },
  async (input, ctx) => archivePage(ctx, await requirePage(ctx, input.id)),
)

const restorePageAction = defineAction(
  app,
  {
    description:
      'Brings a deleted page back, with the pages that were deleted with it. Without `parent` it goes back where it was, and the page it sat in has to be there; restore that one first otherwise. With `parent` it comes back at the end of that page or space instead, which the person needs to be allowed to change, and from then on follows who may read and change that place.',
    effect: 'write',
    input: { id: f.ref('pages', { required: true }), parent: f.ref('pages') },
  },
  async (input, ctx) => {
    const page = await requirePage(ctx, input.id)
    if (!input.parent) return restorePage(ctx, page, { kind: 'manual_edit', actorKind: 'user', actor: ctx.user.id, changeSummary: 'Restored' })
    const restored = await restoreInto(ctx, page, input.parent)
    if (page.parent !== input.parent) await ctx.timers.set({ trigger: 'extendPublished', key: `extendPublished:${page.id}:${page.version}`, at: new Date(), data: { page: page.id, by: ctx.user.id, from: page.parent } })
    return restored
  },
)

const deletedPagesAction = defineAction(
  app,
  {
    description:
      'The pages in the trash the person may read, newest first: each page deleted on its own or with the pages inside it, with who deleted it, the space and page it sat in, and whether the person may restore it. `query` keeps pages whose title holds those words, `by` the ones a person deleted, `space` the ones from one space, `in` the ones that sat inside a page, at any depth. Also lists everyone who deleted a page there, every space and every page they came from, for choosing.',
    effect: 'read',
    input: { query: f.string({ maxLength: 200 }), by: f.person(), space: f.ref('pages'), in: f.ref('pages') },
  },
  async (input, ctx) => deletedPages(ctx, { query: input.query ?? null, by: input.by ?? null, space: input.space ?? null, in: input.in ?? null }),
)

const deleteForeverAction = defineAction(
  app,
  {
    description:
      'Deletes pages in the trash for good, each with every page inside it, their versions, comments, files and everything kept about them. It cannot be undone. Only people with full access to a page and workspace admins may; `ids` are pages deleted on their own, as the trash lists them.',
    title: 'Delete forever',
    effect: 'write',
    input: { ids: f.json<string[]>({ required: true, description: 'The pages in the trash, at most 200' }) },
  },
  async (input, ctx) => deleteForever(ctx, Array.isArray(input.ids) ? input.ids.filter((id): id is string => typeof id === 'string') : []),
)

const setTrashDaysAction = defineAction(
  app,
  {
    description: 'Sets how many days deleted pages stay in the trash before they are deleted for good, for the whole workspace. Workspace admins only. Pages already in the trash keep the date they had.',
    effect: 'write',
    input: { days: f.number({ required: true, integer: true, min: 1, max: 3650 }) },
  },
  async (input, ctx) => setTrashDays(ctx, input.days),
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
    const page = await requirePage(ctx, input.id)
    const renamed = await renamePage(ctx, page, title, () => (page.kind === 'database' ? requireDesign(ctx, page) : null))
    await quietly(() => changedBy(ctx, renamed, ctx.user.id))
    return renamed
  },
)

const enterAction = defineAction(
  app,
  {
    description:
      'Prepares the pages for the person opening them: makes their private space on first use, names the space of the workspace and the page the person opened last (`first`). A guest from outside the workspace gets neither. With `language` (the person\'s language), the first entry of a new workspace also puts its starter pages (a team home, meeting notes and a project brief) in the space of the workspace, written in that language, with @today as `today` (YYYY-MM-DD).',
    effect: 'write',
    input: { language: f.string({ maxLength: 20 }), today: f.string({ maxLength: 10 }) },
  },
  async (input, ctx) => {
    const [entered, first] = await Promise.all([enter(ctx), lastOpened(ctx)])
    const place = welcomePlace(entered, input.language)
    if (place) await quietly(() => addWelcome(ctx, place, input.language, input.today))
    return { own: entered.own, company: entered.company, first }
  },
)

const treeAction = defineAction(
  app,
  {
    description:
      'The pages the person may read as a tree: every space and page with the page it sits in, and the views of each database in order (`views`). Pages shared from a place the person may not read have a parent that is not in the list. `web` lists the pages on the web with the pages inside them: a page made or moved into one of them goes on the web too.',
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => {
    const [found, web] = await Promise.all([tree(ctx), webPlaces(ctx)])
    return { ...found, web }
  },
)

const sidebarTreeAction = defineAction(
  app,
  {
    description:
      'The pages of the sidebar, without reading the whole workspace: the spaces, the pages shared with the person or their teams by name whose place they may not read, the pages inside every page in `open`, inside `at` and inside each page above it, and one level more so each entry knows whether it holds pages. `views` are the views of the databases among them. `web` lists the pages on the web with the pages inside them.',
    effect: 'read',
    input: {
      open: f.json<string[]>({ description: 'Ids of the pages the person has opened in the sidebar, at most 200' }),
      at: f.string({ maxLength: 64, description: 'The id of the page the person is on' }),
    },
  },
  async (input, ctx) => {
    const open = Array.isArray(input.open) ? input.open : []
    if (open.length > 200 || !open.every((id): id is string => typeof id === 'string' && PAGE_ID.test(id))) throw new OpenBaseError(422, 'invalid', 'Give up to 200 page ids', ['open'])
    const at = input.at && PAGE_ID.test(input.at) ? input.at : null
    const [found, web] = await Promise.all([sidebar(ctx, open, at), webPlaces(ctx)])
    return { ...found, web }
  },
)

const FIND_MOST = 200
const FIND_DEFAULT = 20
const FIND_NAMED = 50

const findPagesAction = defineAction(
  app,
  {
    description:
      'Pages, databases or spaces to pick from, as far as the person may read them, last changed first, without reading the whole workspace: those whose title holds `query`, those `ids` or `slugs` name, or with neither the first `limit` of those kinds. `kinds` is any of page, database and space; pages when left out.',
    effect: 'read',
    input: {
      query: f.string({ maxLength: 200 }),
      kinds: f.json<FindKind[]>({ description: 'Any of page, database and space' }),
      limit: f.number({ integer: true, min: 1, max: FIND_MOST }),
      ids: f.json<string[]>({ description: 'Ids of pages, at most 50' }),
      slugs: f.json<string[]>({ description: 'Slugs of pages, at most 50' }),
    },
  },
  async (input, ctx) => {
    const kinds = input.kinds === undefined || input.kinds === null ? ['page' as const] : input.kinds
    if (!Array.isArray(kinds) || !kinds.length || !kinds.every((k): k is FindKind => FIND_KINDS.includes(k as FindKind))) throw invalid('Kinds are page, database or space', ['kinds'])
    const ids = input.ids ?? []
    if (!Array.isArray(ids) || ids.length > FIND_NAMED || !ids.every((id): id is string => typeof id === 'string' && PAGE_ID.test(id))) throw invalid('Give up to 50 page ids', ['ids'])
    const slugs = input.slugs ?? []
    if (!Array.isArray(slugs) || slugs.length > FIND_NAMED || !slugs.every((slug): slug is string => typeof slug === 'string' && slug.length > 0 && slug.length <= SLUG_MAX)) throw invalid('Give up to 50 page slugs', ['slugs'])
    const query = input.query?.trim() || null
    return { pages: await findPages(ctx, { query, kinds, limit: input.limit ?? FIND_DEFAULT, ids, slugs }) }
  },
)

const BRAIN_LIMIT = 50000

async function readByAllMembers(ctx: Ctx, page: PageState): Promise<boolean> {
  const root = await rootOf(ctx, page)
  if (root.kind !== 'shared') return false
  const space = (await ctx.db.collection('pages').get(root.id)) as { membersView?: boolean; membersComment?: boolean; membersContribute?: boolean; membersEdit?: boolean } | null
  return space?.membersView === true || space?.membersComment === true || space?.membersContribute === true || space?.membersEdit === true
}

const addToBrainAction = defineAction(
  app,
  {
    title: 'Add to Brain',
    description: 'Hands what a page says to the workspace app that keeps knowledge (`knowledge@1`, Brain), as the person. A page only its owner reads stays private there. Answers `none` when no such app is installed.',
    effect: 'write',
    input: { page: f.ref('pages', { required: true }) },
  },
  async (input, ctx) => {
    const page = await hydrate(ctx, await requirePage(ctx, input.page))
    if (page.status !== 'active') throw new OpenBaseError(409, 'conflict', 'A deleted page cannot be added', ['page_archived'])
    const content = [...stripComments(page.body).trim()].slice(0, BRAIN_LIMIT).join('')
    if (!content) throw invalid('The page says nothing yet', ['page'])
    const made = await ctx.formats.call('knowledge@1', 'contribute', {
      source: { kind: 'document', ref: `/pages/${page.id}` },
      title: page.title.slice(0, 300),
      content,
      explicit: true,
      private: !(await readByAllMembers(ctx, page)),
    })
    return { status: made.status === 'none' ? ('none' as const) : ('added' as const) }
  },
)

const createPageAction = defineAction(
  app,
  {
    description: 'Creates an empty page inside a space or another page. Whoever may read or change that one may read or change the new page; the person needs to be allowed to change it. `inBody` asks for a Page block for it in the page it sits in, added the next time that page opens in the editor. `ready` also writes its empty content, so the editor can open it at once.',
    effect: 'write',
    input: { parent: f.ref('pages', { required: true }), title: f.string({ required: true, maxLength: 300 }), inBody: f.boolean(), ready: f.boolean() },
  },
  async (input, ctx) => {
    const title = str(input.title, 300)
    if (!title) throw invalid('The page needs a title', ['title'])
    const content = input.ready === true ? storeContent(ctx.files, title, null, { envelope: emptyEnvelope() }).catch(() => null) : null
    const made = await newPage(ctx, { parent: input.parent, title, inBody: input.inBody === true }, content)
    await quietly(() => followNew(ctx, made.id, ctx.user.id))
    return made
  },
)

const placePagesAction = defineAction(
  app,
  {
    description: 'Says that the editor put a Page block for each of these pages into the page they sit in, so it is not added again.',
    effect: 'write',
    input: { parent: f.ref('pages', { required: true }), pages: f.json<string[]>({ required: true }) },
  },
  async (input, ctx) => {
    const parent = await requirePage(ctx, input.parent)
    const ids = Array.isArray(input.pages) ? input.pages.filter((p): p is string => typeof p === 'string').slice(0, 200) : []
    const [, envelope, children] = await inOrder([requireChange(ctx, parent), readEnvelope(ctx.files, parent.content?.id), recordsByIds(ctx, ids)])
    const linked = new Set<string>()
    const walk = (blocks: { type: string; props?: Record<string, unknown>; children?: unknown[] }[]) => {
      for (const b of blocks) {
        if (b.type === 'subpage' && typeof b.props?.page === 'string') linked.add(b.props.page)
        walk((b.children ?? []) as typeof blocks)
      }
    }
    walk((envelope?.blocks ?? []) as never)
    const col = ctx.db.collection('pages')
    const placing = [...new Set(ids)].filter((id) => {
      const child = children.get(id)
      return linked.has(id) && child && child.parent === parent.id && child.unplaced === true
    })
    await Promise.all(placing.map((id) => col.update(id, { unplaced: false })))
    return { placed: placing.length }
  },
)

const moveBlocksAction = defineAction(
  app,
  {
    description:
      'Moves blocks the editor took out of one page to the end of another page, with the blocks inside them, their pictures and files, and the comment threads about them. The person must be able to change both pages. Blocks holding a page or a database move with movePage instead. Returns new ids for blocks whose id the target page already used.',
    effect: 'write',
    input: { from: f.ref('pages', { required: true }), to: f.ref('pages', { required: true }), blocks: f.json<unknown[]>({ required: true }) },
  },
  async (input, ctx) => {
    const moved = await moveBlocks(ctx, { from: input.from, to: input.to, blocks: input.blocks })
    const page = await pageById(ctx, moved.page)
    if (page) await quietly(() => changedBy(ctx, page, ctx.user.id))
    return moved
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
    await quietly(() => autoFollow(ctx, page.id, ctx.user.id))
    return { id: page.id, slug: page.slug, title: page.title }
  },
)

const shareLinksAction = defineAction(
  app,
  {
    description: 'The share links of a page, newest first, revoked ones included, each with its level (read, comment or write); only someone with full access sees them.',
    effect: 'read',
    input: { page: f.ref('pages', { required: true }) },
  },
  async (input, ctx) => {
    const page = await requirePage(ctx, input.page)
    await requireShare(ctx, page)
    return { links: await ctx.links.list({ collection: 'pages', id: page.id }) }
  },
)

const createShareLinkAction = defineAction(
  app,
  {
    description:
      'Shares a page and every page inside it by link. A `read` link (the default) lets anyone holding it read without signing in; who the people are, comments and the history stay hidden. A `comment` or `write` link is for members of the workspace: they sign in and then comment on or edit the page and what is inside it until the link ends. Only someone with full access makes one, and only admins while an admin turned member publishing off. `expiresAt` ends it at that time. Answers the address once.',
    effect: 'write',
    input: { page: f.ref('pages', { required: true }), expiresAt: f.datetime(), level: f.enum(['read', 'comment', 'write'], { description: 'What holding the link allows: read (anyone), comment or write (members who sign in); read when not given.' }) },
  },
  async (input, ctx) => {
    const page = await requirePage(ctx, input.page)
    if (page.status !== 'active') throw new OpenBaseError(409, 'conflict', 'A deleted page is not shared', ['page_archived'])
    await requireShare(ctx, page)
    if (!(await mayPublish(ctx))) throw new OpenBaseError(403, 'forbidden', 'Only workspace admins make share links here')
    await requireSpaceAllows(ctx, page.id, 'links')
    const made = await ctx.links.create({ collection: 'pages', id: page.id, ...(input.expiresAt ? { expiresAt: input.expiresAt } : {}), ...(input.level ? { level: input.level } : {}) })
    await noteShareLink(ctx, page.id, made.link)
    return made
  },
)

const revokeShareLinkAction = defineAction(
  app,
  {
    description: 'Ends a share link of `page` at once; only someone with full access to the page does.',
    effect: 'write',
    input: { id: f.string({ required: true, maxLength: 40 }), page: f.ref('pages', { required: true }) },
  },
  async (input, ctx) => {
    const page = await requirePage(ctx, input.page)
    await requireShare(ctx, page)
    if (!(await ctx.links.list({ collection: 'pages', id: page.id })).some((l) => l.id === input.id)) throw notFound('Share link')
    const revoked = await ctx.links.revoke(input.id)
    await noteRevoked(ctx, input.id)
    return revoked
  },
)

const commentsAction = defineAction(
  app,
  {
    description: 'The comments on a page, oldest first, with who wrote each and whether the person may remove it, and whether the person may comment on the page (`commenting`).',
    effect: 'read',
    input: { page: f.ref('pages', { required: true }) },
  },
  async (input, ctx) => listComments(ctx, input.page),
)

const addCommentAction = defineAction(
  app,
  {
    description:
      'Comments on a page the person may comment on: shared with them to comment or to edit, with up to 10 `files` attached. Mention someone as @[Name](person:<id>) and they are told, if they may read the page. `block` starts a thread about one block of the page, `quote` keeps the words of it the thread is about and `offset` says where in the text of the block they start, so the same words found twice point at the right ones; words across several blocks end in `endBlock`, with `endQuote` the words of that block up to where they end, and `span` is where the editor placed them while editing together; `thread` answers the thread that starts with that comment. People following the page are told quietly. A deleted page takes no comments.',
    effect: 'write',
    input: {
      page: f.ref('pages', { required: true }),
      text: f.text({ maxLength: 4_000 }),
      files: f.json<FileRef[]>({ description: 'Up to 10 files uploaded for commentFiles.file, attached to the comment; with files the text may be empty.' }),
      block: f.string({ maxLength: 64 }),
      quote: f.string({ maxLength: 1_000 }),
      offset: f.number({ integer: true, min: 0, max: 1_000_000 }),
      endBlock: f.string({ maxLength: 64 }),
      endQuote: f.string({ maxLength: 1_000 }),
      span: f.string({ maxLength: 400 }),
      thread: f.ref('comments'),
      property: f.string({ maxLength: 64, description: 'On a row of a database: starts a thread about the value of this property of the row, by its id.' }),
    },
  },
  async (input, ctx) => addComment(ctx, { page: input.page, text: input.text ?? '', files: input.files ?? null, block: input.block ?? null, quote: input.quote ?? null, offset: input.offset ?? null, endBlock: input.endBlock ?? null, endQuote: input.endQuote ?? null, span: input.span ?? null, thread: input.thread ?? null, property: input.property ?? null }),
)

const setThreadStateAction = defineAction(
  app,
  {
    description: 'The person\'s own state of a thread, as Notion\'s Mark as unread and Mute replies: `unread` marks it unread for them until they open it again, `muted` stops telling them about replies in it. `id` is the first comment of the thread. Nobody else sees it.',
    effect: 'write',
    input: { id: f.ref('comments', { required: true }), unread: f.boolean(), muted: f.boolean() },
  },
  async (input, ctx) => setThreadState(ctx, { id: input.id, unread: input.unread ?? null, muted: input.muted ?? null }),
)

const resolveThreadAction = defineAction(
  app,
  {
    description: 'Resolves a thread, or opens it again: the person who started it or someone who may change the page does. `id` is the first comment of the thread.',
    effect: 'write',
    input: { id: f.ref('comments', { required: true }), resolved: f.boolean({ required: true }) },
  },
  async (input, ctx) => resolveThread(ctx, { id: input.id, resolved: input.resolved }),
)

const followAction = defineAction(
  app,
  {
    description: 'Follows a page, or stops following it, with Notion\'s notify levels in `level`: `updates` (All updates) tells the person quietly when someone else changes the page, comments on it or suggests an edit; `comments` (All comments) tells comments and suggestions; `replies` (Replies and @mentions) only replies in threads the person wrote in. Mentions are told at every level. The older `comments: all` is All comments and `comments: replies` is Replies and @mentions. Writing or commenting on a page follows it at All comments, unless the person stopped following it.',
    effect: 'write',
    input: { page: f.ref('pages', { required: true }), on: f.boolean({ required: true }), level: f.enum(NOTIFY_LEVELS), comments: f.enum(['all', 'replies']) },
  },
  async (input, ctx) => setFollow(ctx, input.page, input.on, input.comments, input.level),
)

const remindersAction = defineAction(
  app,
  {
    description: 'The reminders the person set on dates mentioned on a page.',
    effect: 'read',
    input: { page: f.ref('pages', { required: true }) },
  },
  async (input, ctx) => remindersOf(ctx, input.page),
)

const setReminderAction = defineAction(
  app,
  {
    description:
      'Sets or removes the person\'s own reminder on a date mentioned on a page they may read: `remind` is `on` (at the time, or at 9:00 on the day without one), `before`, `before2` or `before7` (one, two or seven days earlier, at the same time) or empty to remove it; `zone` is the person\'s time zone. Later changes of the date on the page move it.',
    effect: 'write',
    input: {
      page: f.ref('pages', { required: true }),
      mention: f.string({ required: true, maxLength: 40 }),
      date: f.string({ required: true, maxLength: 10 }),
      time: f.string({ maxLength: 5 }),
      remind: f.string({ maxLength: 10 }),
      zone: f.string({ maxLength: 64 }),
    },
  },
  async (input, ctx) => setReminder(ctx, input),
)

const updatesAction = defineAction(
  app,
  {
    description: 'Recent changes and comments on the pages the person follows and may still read, newest first.',
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => updatesOf(ctx),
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

const reactToCommentAction = defineAction(
  app,
  {
    description: 'Puts the person\'s emoji reaction on a comment, or takes it off again when they already reacted with that emoji. Whoever may comment on the page reacts; a deleted page takes no reactions.',
    effect: 'write',
    input: { id: f.ref('comments', { required: true }), emoji: f.string({ required: true, maxLength: 32 }) },
  },
  async (input, ctx) => reactToComment(ctx, { id: input.id, emoji: input.emoji }),
)

const reactToWordsAction = defineAction(
  app,
  {
    description:
      'Puts the person\'s emoji reaction on words of a page, as Notion\'s Add reaction on selected text, or takes it off again when they already reacted to those words with that emoji: `block` is the block the words start in, `quote` the words, `offset` where they start in its text, `endBlock` and `endQuote` where words across blocks end, `span` where the editor placed them. Reactions on the same words gather in one place, listed by `comments` as `onWords`. Whoever may comment on the page reacts.',
    effect: 'write',
    input: {
      page: f.ref('pages', { required: true }),
      block: f.string({ required: true, maxLength: 64 }),
      emoji: f.string({ required: true, maxLength: 32 }),
      quote: f.string({ maxLength: 1_000 }),
      offset: f.number({ integer: true, min: 0, max: 1_000_000 }),
      endBlock: f.string({ maxLength: 64 }),
      endQuote: f.string({ maxLength: 1_000 }),
      span: f.string({ maxLength: 400 }),
    },
  },
  async (input, ctx) => reactToWords(ctx, input),
)

const createSpaceAction = defineAction(
  app,
  {
    description:
      'Creates a space, a top-level place for pages, with the person as its owner. `type` says who sees and joins it: `open` (everyone; the default when `access` is not `none`), `closed` (everyone sees it, members join by invitation) or `private` (only members). `access` says what everyone in the workspace may do in an open space: `none`, `view`, `comment`, `edit` (change, not share) or `full` (change and share). `description` is a line about what it holds. Workspace admins create spaces, and everyone when admins allow it.',
    effect: 'write',
    input: { title: f.string({ required: true, maxLength: 300 }), access: f.enum(SPACE_ACCESS, { required: true }), type: f.enum(SPACE_TYPES), description: f.string({ maxLength: 500 }) },
  },
  async (input, ctx) => {
    const title = str(input.title, 300)
    if (!title) throw invalid('The space needs a title', ['title'])
    const made = await createSpace(ctx, { title, access: input.access, type: input.type ?? null })
    const description = str(input.description, 500)
    if (description) await describeSpace(ctx, made, description)
    return made
  },
)

const spacesAction = defineAction(
  app,
  {
    description: 'The shared spaces the person may read, in their order, as the Library lists them, then the open and closed spaces they may not read yet (`readable: false`): title, icon, description, type (open, closed, private), what everyone in the workspace may do in each (`access`), how many people (members and people shared with) and teams it has, which one is the space of the workspace, the person\'s role and whether they manage it. Also whether the person is a workspace admin, may create spaces, and whether everyone may.',
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => spacesOf(ctx),
)

const describeSpaceAction = defineAction(
  app,
  {
    description: 'Sets the line about what a shared space holds, shown in the Library; empty removes it. Workspace admins and owners of the space.',
    effect: 'write',
    input: { id: f.ref('pages', { required: true }), description: f.string({ maxLength: 500 }) },
  },
  async (input, ctx) => describeSpace(ctx, await requirePage(ctx, input.id), input.description ?? ''),
)

const publicPagesAction = defineAction(
  app,
  {
    description: 'What of the workspace anyone outside it can read, for workspace admins: the pages on the web, the forms anyone with the link may answer, and the pages with open share links (how many, until when, made by whom; the title only where the admin may read the page).',
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => publicOverview(ctx),
)

const setSpaceAccessAction = defineAction(
  app,
  {
    description: 'Sets what everyone in the workspace may do in a shared space and everything inside it: `none`, `view`, `comment`, `edit` (change, not share) or `full` (change and share); anything but `none` makes the space open. Workspace admins and owners of the space change it.',
    effect: 'write',
    input: { id: f.ref('pages', { required: true }), access: f.enum(SPACE_ACCESS, { required: true }) },
  },
  async (input, ctx) => setSpaceAccess(ctx, await requirePage(ctx, input.id), input.access),
)

const movePageAction = defineAction(
  app,
  {
    description:
      'Moves a page, with everything inside it, into another page or space, at the end or `before` one of the pages there; within the same place it only changes the order. From then on it follows who may read and change that place. The person needs to be allowed to change both the page and the new place.',
    effect: 'write',
    input: { id: f.ref('pages', { required: true }), parent: f.ref('pages', { required: true }), before: f.ref('pages') },
  },
  async (input, ctx) => {
    const page = await requirePage(ctx, input.id)
    const moved = await movePage(ctx, page, input.parent, input.before ?? null)
    if (page.parent !== input.parent) await ctx.timers.set({ trigger: 'extendPublished', key: `extendPublished:${input.id}:${page.version}`, at: new Date(), data: { page: input.id, by: ctx.user.id, from: page.parent } })
    return moved
  },
)

const sharePageAction = defineAction(
  app,
  {
    description:
      'Shares a page and everything inside it, as Notion does: sets the people and teams that may view it (`viewers`), view and comment (`commenters`), edit but not share (`contributors`), and edit and share it, full access (`editors`); on a database `rowEditors` edit content: its rows, not its properties, views or automations, and `adders` can create: they add rows. Each list given replaces the earlier one; a list left out stays. Sharing adds to who may already read the place the page sits in, unless the page stops taking access from there (`setInherit`). `everyone` sets what everyone in the workspace may do with the page itself, as Notion\'s general access "Everyone at the workspace": `none`, `view`, `comment`, `edit` or `full`; on a page that takes access from its place it adds to what the place gives. Only someone with full access shares.',
    effect: 'write',
    input: { id: f.ref('pages', { required: true }), viewers: f.people(), viewerTeams: f.teams(), commenters: f.people(), commenterTeams: f.teams(), contributors: f.people(), contributorTeams: f.teams(), editors: f.people(), editorTeams: f.teams(), rowEditors: f.people(), rowEditorTeams: f.teams(), adders: f.people(), adderTeams: f.teams(), everyone: f.enum(SPACE_ACCESS), everyoneCreates: f.boolean({ description: 'On a database: everyone in the workspace opens it and adds rows, besides what `everyone` gives.' }), ownRows: f.boolean({ description: 'On a database: each row reaches only the people who may change the database, the person who added it and the people named on it.' }) },
  },
  async (input, ctx) =>
    sharePage(ctx, await requirePage(ctx, input.id), { viewers: input.viewers, viewerTeams: input.viewerTeams, commenters: input.commenters, commenterTeams: input.commenterTeams, contributors: input.contributors, contributorTeams: input.contributorTeams, editors: input.editors, editorTeams: input.editorTeams, rowEditors: input.rowEditors, rowEditorTeams: input.rowEditorTeams, adders: input.adders, adderTeams: input.adderTeams }, input.everyone ?? undefined, { everyoneCreates: input.everyoneCreates, ownRows: input.ownRows }),
)

const inviteToPageAction = defineAction(
  app,
  {
    description:
      'Shares a page by e-mail, as Notion does: whoever signs in with that address, a member of the workspace or a guest from outside it, gets `level` on the page and what is inside it: `full` (change and share), `edit`, `comment` or `view`. A guest is sent an invitation and sees only what is shared with them. Only someone with full access; the workspace may let only admins invite guests or turn guests off.',
    effect: 'write',
    input: { page: f.ref('pages', { required: true }), email: f.string({ required: true, maxLength: 254 }), level: f.enum(INVITE_LEVELS, { required: true }) },
  },
  async (input, ctx) => inviteToPage(ctx, await requirePage(ctx, input.page), input.email, input.level),
)

const setInheritAction = defineAction(
  app,
  {
    description:
      'Whether a page takes access from the place it sits in (`inherit: true`, the default) or only from its own sharing (`inherit: false`), like Notion\'s "Remove inherited access". Stopping keeps everyone who reaches the page now, at their level, as the page\'s own access, to remove one by one; the pages inside it follow it, and it keeps its own access when it moves. Only someone with full access; not on spaces or database rows.',
    effect: 'write',
    input: { id: f.ref('pages', { required: true }), inherit: f.boolean({ required: true }) },
  },
  async (input, ctx) => setInherit(ctx, await requirePage(ctx, input.id), input.inherit),
)

const revertPageAction = defineAction(
  app,
  {
    description:
      'Restores a page to how revision `number` left it, as a new revision; restoring revision 0 takes the page back out.',
    effect: 'write',
    input: { page: f.ref('pages', { required: true }), number: f.number({ required: true, integer: true, min: 0 }) },
  },
  async (input, ctx) => {
    const page = await requirePage(ctx, input.page)
    const reverted = await revertPage(ctx, page, input.number)
    if (!reverted.archived) await quietly(async () => changedBy(ctx, (await pageById(ctx, page.id)) ?? page, ctx.user.id))
    return reverted
  },
)

const setPageLookAction = defineAction(
  app,
  {
    description:
      'Sets how a page looks at its top: `icon` an emoji before the title (an empty one removes the icon), `iconImage` a picture placed on the page in its place, `cover` a picture placed on the page across the top, `removeCover` takes the cover away, `coverY` shows the cover from its top (0) to its bottom (100). Only someone who may change the page does, and not while it is locked.',
    effect: 'write',
    input: {
      id: f.ref('pages', { required: true }),
      icon: f.string({ maxLength: 16 }),
      iconImage: f.ref('assets'),
      cover: f.ref('assets'),
      removeCover: f.boolean(),
      coverY: f.number({ integer: true, min: 0, max: 100 }),
    },
  },
  async (input, ctx) => {
    const page = await setLook(ctx, await requirePage(ctx, input.id), { icon: input.icon ?? null, iconImage: input.iconImage ?? null, cover: input.cover ?? null, removeCover: input.removeCover ?? null, coverY: input.coverY ?? null })
    return { id: page.id, icon: page.icon, iconImage: page.iconImage, cover: page.cover, coverY: page.coverY }
  },
)

const coverFromLinkAction = defineAction(
  app,
  {
    description: 'Makes the picture of a web page the cover of a page, as Notion\'s cover Link: the page at `url` is loaded and its picture kept with the page. A web page without a picture, or a link straight to a picture file, gives no cover. Only someone who may change the page does, and not while it is locked.',
    effect: 'write',
    input: { page: f.ref('pages', { required: true }), url: f.string({ required: true, maxLength: 2048 }) },
  },
  async (input, ctx) => {
    const page = await requirePage(ctx, input.page)
    await requireChange(ctx, page)
    requireUnlocked(page)
    const found = await ctx.web.preview({ url: input.url, into: { collection: 'assets', field: 'file' } })
    if (!found.image) throw refused('no_picture', 'The page at this address has no picture to use as a cover')
    const asset = await ctx.db.collection('assets').insert({ page: page.id, file: found.image })
    const looked = await setLook(ctx, page, { cover: asset.id })
    return { id: looked.id, cover: looked.cover }
  },
)

const pageUpdatesAction = defineAction(
  app,
  {
    description: 'What changed on a page, newest first, as Notion\'s Updates: each change with who made it and when; a change of what it says with the words added and removed and the text around them, a new title or icon with the one before, and the version it made.',
    effect: 'read',
    input: { page: f.ref('pages', { required: true }) },
  },
  async (input, ctx) => updatesOfPage(ctx, await requirePage(ctx, input.page)),
)

const versionHistoryAction = defineAction(
  app,
  {
    description: 'The versions of what a page says, newest first, with who saved each and when, which one is current and the names people gave versions.',
    effect: 'read',
    input: { page: f.ref('pages', { required: true }) },
  },
  async (input, ctx) => versionHistory(ctx, await requirePage(ctx, input.page)),
)

const versionDiffAction = defineAction(
  app,
  {
    description: 'What a version of a page changed against the version before it, or against `before`: the blocks added or changed (to outline them), how many were removed, how many changes there are, and the words added and removed with the text around them.',
    effect: 'read',
    input: { page: f.ref('pages', { required: true }), file: f.string({ required: true, maxLength: 64 }), before: f.string({ maxLength: 64 }) },
  },
  async (input, ctx) => versionDiff(ctx, await requirePage(ctx, input.page), input.file, input.before ?? null),
)

const nameVersionAction = defineAction(
  app,
  {
    description: 'Bookmarks a version of a page under a name, as Notion\'s Name this version; an empty name takes the bookmark away. Only someone who may change the page does.',
    effect: 'write',
    input: { page: f.ref('pages', { required: true }), file: f.string({ required: true, maxLength: 64 }), name: f.string({ maxLength: 100 }) },
  },
  async (input, ctx) => nameVersion(ctx, await requirePage(ctx, input.page), { file: input.file, name: input.name ?? '' }),
)

const translatePageAction = defineAction(
  app,
  {
    description: 'Translates a page with a model into `language`: as a new page next to it (`copy`) or in place (`replace`, kept in the history so it can be undone). Each part of the page is one request within the person\'s hourly limit; a page of up to 24,000 characters. Replacing needs the right to change the page; a copy, the right to add pages where the page sits.',
    effect: 'write',
    input: { page: f.ref('pages', { required: true }), language: f.string({ required: true, maxLength: 40 }), mode: f.enum(['copy', 'replace'] as const, { required: true }) },
  },
  async (input, ctx) => translatePage(ctx, await requirePage(ctx, input.page), { language: input.language, mode: input.mode }),
)

const turnIntoWikiAction = defineAction(
  app,
  {
    description: 'Turns a page into a wiki (`on`), as Notion\'s Turn into wiki, or back: the pages inside a wiki have an owner and can be verified for a time. With `database` it makes the wiki a database inside the page, as Notion does: Owner, Verification and Last edited time properties, views All pages, My pages and Verified, and the pages inside without pages of their own become its rows with their owner and verification; the others stay wiki pages. Only someone who may change the page does.',
    effect: 'write',
    input: { page: f.ref('pages', { required: true }), on: f.boolean({ required: true }), database: f.boolean(), names: f.json({ description: 'With `database`: the names in the person\'s language, { owner, verification, edited, all, mine, verified }.' }) },
  },
  async (input, ctx) => (input.on && input.database ? turnIntoWikiDatabase(ctx, await requirePage(ctx, input.page), input.names) : turnIntoWiki(ctx, await requirePage(ctx, input.page), input.on)),
)

const setPageOwnerAction = defineAction(
  app,
  {
    description: 'Names the owner of a page inside a wiki, the person who keeps it right; without `owner` the page has none. Only someone who may change the page does.',
    effect: 'write',
    input: { page: f.ref('pages', { required: true }), owner: f.person() },
  },
  async (input, ctx) => setPageOwner(ctx, await requirePage(ctx, input.page), input.owner ?? null),
)

const verifyPageAction = defineAction(
  app,
  {
    description: 'Verifies a page inside a wiki in the person\'s name, until `until` (an ISO time within 400 days) or until someone takes it back. When the time comes the page reads as expired and the person is told. Only someone who may change the page does.',
    effect: 'write',
    input: { page: f.ref('pages', { required: true }), until: f.datetime() },
  },
  async (input, ctx) => verifyPage(ctx, await requirePage(ctx, input.page), input.until ?? null),
)

const unverifyPageAction = defineAction(
  app,
  {
    description: 'Takes the verification of a page inside a wiki back. Only someone who may change the page does.',
    effect: 'write',
    input: { page: f.ref('pages', { required: true }) },
  },
  async (input, ctx) => unverifyPage(ctx, await requirePage(ctx, input.page)),
)

const customEmojiAction = defineAction(
  app,
  {
    description: 'The workspace\'s own emoji for page icons, by name, with whether only admins add them and whether the person may add one.',
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => emojiOf(ctx),
)

const addEmojiAction = defineAction(
  app,
  {
    description: 'Adds an emoji of the workspace under `name` (lowercase letters, numbers, - and _), a picture uploaded for emoji.file; everyone may, unless admins chose that only they do.',
    effect: 'write',
    input: { name: f.string({ required: true, maxLength: 40 }), file: f.file({ required: true, accept: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'], maxSizeMb: 1, description: 'The picture, uploaded for emoji.file' }) },
  },
  async (input, ctx) => addEmoji(ctx, { name: input.name, file: input.file }),
)

const removeEmojiAction = defineAction(
  app,
  {
    description: 'Removes an emoji of the workspace: the person who added it or an admin does. Page icons made from it stay.',
    effect: 'write',
    input: { id: f.ref('emoji', { required: true }) },
  },
  async (input, ctx) => removeEmoji(ctx, input.id),
)

const setEmojiSettingsAction = defineAction(
  app,
  {
    description: 'Chooses whether only workspace admins add and remove emoji (`adminsOnly`). Only admins.',
    effect: 'write',
    input: { adminsOnly: f.boolean({ required: true }) },
  },
  async (input, ctx) => setEmojiSettings(ctx, input.adminsOnly),
)


const setPageOptionsAction = defineAction(
  app,
  {
    description:
      'Sets how a page is shown and kept: `fullWidth` uses the whole window, `smallText` a smaller text, `locked` opens it for reading only until someone who may change it unlocks it, `font` its typeface (default, serif or mono). As Notion\'s Customize page: `showBacklinks` and `showDiscussions` say whether the pages linking here and the comments on the whole page show above what it says, `expanded`, behind a button (`popover`) or `off`. As Notion\'s Appearance: `floatingToc` shows the headings as an outline at the side of the page, and `inlineComments: false` stops highlighting the words comments are about. Only someone who may change the page does.',
    effect: 'write',
    input: { id: f.ref('pages', { required: true }), fullWidth: f.boolean(), smallText: f.boolean(), locked: f.boolean(), font: f.enum(PAGE_FONTS), showBacklinks: f.enum(PAGE_SHOWS), showDiscussions: f.enum(PAGE_SHOWS), floatingToc: f.boolean(), inlineComments: f.boolean() },
  },
  async (input, ctx) => {
    const page = await setOptions(ctx, await requirePage(ctx, input.id), { fullWidth: input.fullWidth ?? null, smallText: input.smallText ?? null, locked: input.locked ?? null, font: input.font ?? null, showBacklinks: input.showBacklinks ?? null, showDiscussions: input.showDiscussions ?? null, floatingToc: input.floatingToc ?? null, inlineComments: input.inlineComments ?? null })
    return { id: page.id, fullWidth: page.fullWidth, smallText: page.smallText, locked: page.locked, font: page.font, showBacklinks: page.showBacklinks, showDiscussions: page.showDiscussions, floatingToc: page.floatingToc, inlineComments: page.inlineComments }
  },
)

const duplicatePageAction = defineAction(
  app,
  {
    description:
      'Copies a page next to it under `title`: what it says, its pictures and files, icon and cover; with `children` also every page inside it, and the databases inside with their views, automations and rows (many rows are copied in steps after the answer). The copy starts its own history and is shared like the place it sits in. The person needs to be allowed to change that place.',
    effect: 'write',
    input: { id: f.ref('pages', { required: true }), title: f.string({ required: true, maxLength: 300 }), children: f.boolean() },
  },
  async (input, ctx) => {
    const title = str(input.title, 300)
    if (!title) throw invalid('The copy needs a title', ['title'])
    const copy = await duplicatePage(ctx, await requirePage(ctx, input.id), {
      title,
      children: input.children === true,
      database: (database, into) => duplicateDatabase(ctx, { id: database.id, title: database.title, rows: true, views: true, automations: true, templates: true, into }),
    })
    await quietly(() => autoFollow(ctx, copy.id, ctx.user.id))
    return { id: copy.id, title: copy.title }
  },
)

const NUMBER_FORMATS = ['number', 'percent', 'euro', 'dollar'] as const

const createDatabaseAction = defineAction(
  app,
  {
    description: 'Creates a database inside a space or a page: a page whose rows are pages with properties, shown through views. It starts with one table view and no properties, or with a multi-select named `tags` when given, as in Notion. `setup` starts it ready made instead, as a suggested template or what proposeDatabase answered: { properties: [{ name, type (text, number, date, select, multi, status, checkbox, url, email, phone, person), options: [label or { label, group }] }] (up to 20), views: [{ name, type (table, board, list, gallery, calendar, timeline), by: the property a board groups by or a calendar or timeline places rows by }] (up to 6, the first replaces the table), template: { title, body as markdown }, the default template of new rows }. The person needs to be allowed to change the place.',
    effect: 'write',
    input: { parent: f.ref('pages', { required: true }), title: f.string({ required: true, maxLength: 300 }), tags: f.string({ maxLength: 100 }), setup: f.json() },
  },
  async (input, ctx) => {
    const title = str(input.title, 300)
    if (!title) throw invalid('The database needs a title', ['title'])
    if (input.setup !== undefined && input.setup !== null) {
      const ready = await createWithSetup(ctx, { parent: input.parent, title, setup: input.setup })
      await quietly(() => followNew(ctx, ready.id, ctx.user.id))
      return ready
    }
    const made = await createDatabase(ctx, { parent: input.parent, title })
    const tags = str(input.tags, 100)
    if (tags) await addProperty(ctx, { database: made.id, name: tags, type: 'multi', options: [] })
    await quietly(() => followNew(ctx, made.id, ctx.user.id))
    return made
  },
)

const addPropertyAction = defineAction(
  app,
  {
    description:
      `Adds a property: \`type\` text, number, date, select, multi, status (options grouped todo, progress, done), checkbox, url, person, relation (rows of database \`relation\`), files, uniqueId (\`prefix\`), formula (\`formula\`, e.g. \`prop("Price") * 2\`) or rollup (\`rollup\`: { relation: a relation here, property: of the linked database or "title", aggregate: ${ROLLUP_AGGREGATES.join(', ')} }; sum to range take numbers, earliest to dateRange dates, checked to percentUnchecked checkboxes). Select and multi take \`options\` [{ label, color }], status [{ label, color, group }], else Not started, In progress, Done. A full stored type or a 21st formula or rollup is refused. Formulas and rollups are worked out on read, from what the reader may read. Only someone who may change the database does.`,
    effect: 'write',
    input: {
      database: f.ref('pages', { required: true }),
      name: f.string({ required: true, maxLength: 100 }),
      type: f.enum(PROPERTY_TYPES, { required: true }),
      options: f.json(),
      format: f.enum(NUMBER_FORMATS),
      relation: f.ref('pages'),
      formula: f.string({ maxLength: 1_000 }),
      rollup: f.json(),
      prefix: f.string({ maxLength: 10, description: 'A unique ID numbers every row once, never reusing a number, one such property a database; up to 10 letters and digits shown before the number, as TASK-12.' }),
      button: f.json({ description: 'For a button: { set?: values as in setCells ("@me", "@today"), steps?: up to 10 of addRow, editRows, icon, notify, mail, automation?: a "pressed" automation of this database, confirm?, variables?: up to 10 written {{name}}, url? or page? }; see pressButton.' }),
      ai: f.json({ description: 'For text, select and multi: { instruction, auto } has the AI fill the property from the row\'s title, other properties and page, following the instruction; with auto true again a minute or two after the row changes. See fillWithAi.' }),
    },
  },
  async (input, ctx) => {
    const name = str(input.name, 100)
    if (!name) throw invalid('The property needs a name', ['name'])
    return addProperty(ctx, { database: input.database, name, type: input.type, options: input.options, format: input.format ?? undefined, relation: input.relation ?? null, formula: input.formula ?? null, rollup: input.rollup ?? null, prefix: input.prefix ?? null, button: input.button ?? null, ai: input.ai ?? null })
  },
)

const changePropertyAction = defineAction(
  app,
  {
    description: 'Renames a property of a database or changes its options (select and multi: [{ id?, label, color }], status also a `group` todo, progress or done; an option left out is taken off every row), its number format (null takes it away), its `formula` or its `rollup`, the `prefix` of a unique ID (empty takes it away), or its `type` among text, number, date, select, multi, checkbox, url, email, phone, status, person and relation (into people, names and, for admins, e-mail addresses match people of the workspace; into a relation, titles match rows of the database `relation`; what matches nobody stays in `unmatched` until `clearUnmatched`): text, email and phone keep their values at once; other changes move every value into the new type, dropping what does not fit, in steps for a large database, and the property refuses edits until done. Renaming a property rewrites the formulas that name it. Only someone who may change the database does.',
    effect: 'write',
    input: {
      database: f.ref('pages', { required: true }),
      property: f.string({ required: true, maxLength: 20 }),
      name: f.string({ maxLength: 100 }),
      options: f.json(),
      format: f.enum(NUMBER_FORMATS),
      formula: f.string({ maxLength: 1_000 }),
      rollup: f.json(),
      type: f.enum(CONVERTIBLE_TYPES),
      relation: f.ref('pages', { description: 'The database a property changing into a relation links to.' }),
      clearUnmatched: f.boolean({ description: 'True to put away the values a type change matched to nobody.' }),
      prefix: f.string({ maxLength: 10 }),
      button: f.json({ description: 'What a button does, as in addProperty.' }),
      ai: f.json({ description: 'Has the AI fill the property, as in addProperty.' }),
      clearAi: f.boolean({ description: 'True to stop the AI filling the property; its values stay.' }),
    },
  },
  async (input, ctx) => changeProperty(ctx, { database: input.database, property: input.property, name: str(input.name, 100), options: input.options, format: input.format, formula: input.formula ?? null, rollup: input.rollup ?? null, type: input.type ?? null, relation: input.relation ?? null, clearUnmatched: input.clearUnmatched === true, prefix: input.prefix, button: input.button ?? null, ai: input.ai ?? null, clearAi: input.clearAi === true }),
)

const moveRowsAction = defineAction(
  app,
  {
    description: 'Moves up to 50 rows out of their database, as Notion\'s Move to: into another database, keeping the values of properties with the same name and type there (options by their label), or into a page or space, where each becomes a page of its own. What each row says stays. The person needs to be allowed to change the rows, their database and the new place.',
    effect: 'write',
    input: { rows: f.json({ required: true, description: 'The row ids to move.' }), to: f.ref('pages', { required: true }) },
  },
  async (input, ctx) => moveRows(ctx, { rows: input.rows, to: input.to }),
)

const describeDatabaseAction = defineAction(
  app,
  {
    description: 'Sets the description of a database, shown under its title in every view; empty takes it away. Only someone who may change the database does.',
    effect: 'write',
    input: { database: f.ref('pages', { required: true }), description: f.string({ maxLength: 2_000 }) },
  },
  async (input, ctx) => describeDatabase(ctx, { database: input.database, description: input.description ?? '' }),
)

const setPropertySettingsAction = defineAction(
  app,
  {
    description:
      'Changes how a property of a database shows and behaves; `settings` names only the settings to change, null takes one away. Number, formula and rollup: decimals (0 to 8), commas (thousands separators), currency (EUR, USD, PLN, NOK and more), show (number, bar or ring), divideBy (the 100 % of a bar or ring), color. Select and multi: optionSort (manual, alphabetical, reverse). Status: checkbox (shown as a checkbox: done or not), defaultOption (the option of every new row). Date: includeTime (values take a time, YYYY-MM-DDTHH:MM), dateFormat (full, short, mdy, dmy, ymd, relative), hour12, timeZone, remind (on, before, before2, before7: tells the people of the row, or who set the date) and remindAt (HH:MM for dates without time). Person: limitOne, notify (tells people when they are added). URL: fullUrl (wraps long addresses). Relation: limitOne, shows (up to 5 property ids of the linked database shown with linked pages). Only someone who may change the database does.',
    effect: 'write',
    input: {
      database: f.ref('pages', { required: true }),
      property: f.string({ required: true, maxLength: 20 }),
      settings: f.json({ required: true, description: 'The settings to change, e.g. { "decimals": 2, "currency": "EUR" }; null takes a setting away.' }),
    },
  },
  async (input, ctx) => setPropertySettings(ctx, { database: input.database, property: input.property, settings: input.settings }),
)

const deletePropertyAction = defineAction(
  app,
  {
    description: 'Deletes a property of a database with its value in every row, and takes it out of every view. Only someone who may change the database does.',
    effect: 'write',
    input: { database: f.ref('pages', { required: true }), property: f.string({ required: true, maxLength: 20 }) },
  },
  async (input, ctx) => deleteProperty(ctx, input),
)

const setPropertyAccessAction = defineAction(
  app,
  {
    description:
      'Sets who may see or edit one property of a database, as Notion\'s property access: `access` is { default, except } with default none (hidden), read or write (as the row, the default), and except a list of { person, level }, { team, level } or { property, level } (a person property: everyone it names on a row), each none, read or write; a person named by several gets the highest level. null gives the property back to the database\'s access. Hidden values are left out of every read, filters and sorts on them work only among what the person reads, and changing them is refused. Not for formulas, rollups, files, unique IDs, buttons or verification. Only people with full access on the database do.',
    effect: 'write',
    input: { database: f.ref('pages', { required: true }), property: f.string({ required: true, maxLength: 20 }), access: f.json({ description: '{ default, except } or null.' }) },
  },
  async (input, ctx) => ({ access: await setPropertyAccess(ctx, { database: input.database, property: input.property, access: input.access ?? null }) }),
)

const duplicatePropertyAction = defineAction(
  app,
  {
    description: 'Copies a property of a database under its name with " (1)" (or the next free number): its type, options, format, relation, formula, rollup, button and AI setting, and its value in every row; a large database gets its values in steps after the answer (`copying`). Files & media copies each file. A database keeps one unique ID and one verification, so they are not copied. Only someone who may change the database does.',
    effect: 'write',
    input: { database: f.ref('pages', { required: true }), property: f.string({ required: true, maxLength: 20 }) },
  },
  async (input, ctx) => {
    const made = await duplicateProperty(ctx, input)
    await republishSoon(ctx, input.database)
    return made
  },
)

const databasePropertiesAction = defineAction(
  app,
  {
    description: 'The title and properties of a database the person may read, with their ids, types, options and the database a relation links to, for building a rollup over a relation to it or an automation that edits its rows.',
    effect: 'read',
    input: { database: f.ref('pages', { required: true }) },
  },
  async (input, ctx) => {
    const db = await ctx.db.collection('pages').get(input.database)
    if (!db || db.kind !== 'database') throw new OpenBaseError(404, 'not_found', 'Database not found')
    return { title: db.title, properties: schemaOf(db).properties.map((p) => ({ id: p.id, name: p.name, type: p.type, options: p.options ?? [], relation: p.relation ?? null })) }
  },
)

const addRowAction = defineAction(
  app,
  {
    description: 'Adds a row to a database: a page titled `title`, with property values in `values` ({ propertyId: value }, a date\'s end under "propertyId:end"), before the row `before` or last. The person needs to be allowed to change the database.',
    effect: 'write',
    input: {
      database: f.ref('pages', { required: true }),
      title: f.string({ maxLength: 300 }),
      values: f.json<Record<string, unknown>>(),
      before: f.ref('pages'),
      template: f.ref('pages', { description: 'A template row of the database the new row starts from; without it the database\'s default template, if it has one.' }),
      blank: f.boolean({ description: 'True to start empty even when the database has a default template.' }),
      today: f.string({ maxLength: 10, description: 'The person\'s date as YYYY-MM-DD, put in for @today in a template.' }),
    },
  },
  async (input, ctx) => {
    const title = str(input.title, 300) ?? ''
    if (!title && !input.template) {
      const db = await ctx.db.collection('pages').get(input.database)
      if (input.blank || !schemaOf(db).defaultTemplate) throw invalid('The row needs a title', ['title'])
    }
    const made = await addRow(ctx, { database: input.database, title, values: input.values ?? null, before: input.before ?? null, template: input.template ?? null, blank: input.blank === true, vars: variablesFor(ctx, input.today) })
    await Promise.all([republishSoon(ctx, input.database), noticeAdded(ctx, input.database, made.id)])
    return made
  },
)

const setTemplateAction = defineAction(
  app,
  {
    description: 'Marks a page as a template people start new pages from, or a row as a template new rows of its database start from (`on` false takes it back). Only someone who may change the page does.',
    effect: 'write',
    input: { page: f.ref('pages', { required: true }), on: f.boolean({ required: true }) },
  },
  async (input, ctx) => {
    const page = await setTemplate(ctx, await requirePage(ctx, input.page), input.on)
    return { id: page.id, template: page.template }
  },
)

const templatesAction = defineAction(
  app,
  {
    description: 'The page templates the person may read, by title, each with the space it sits in.',
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => ({ templates: await templatesOf(ctx) }),
)

const fromTemplateAction = defineAction(
  app,
  {
    description:
      'Makes a new page inside `parent` from a template: what it says, its pictures and files, icon and cover, and with `children` the pages inside it. @today becomes `today` (YYYY-MM-DD) and @me the person. The person needs to be allowed to read the template and change the place.',
    effect: 'write',
    input: { template: f.ref('pages', { required: true }), parent: f.ref('pages', { required: true }), title: f.string({ maxLength: 300 }), children: f.boolean(), today: f.string({ maxLength: 10 }) },
  },
  async (input, ctx) => {
    const template = await templateById(ctx, input.template)
    await writableParent(ctx, input.parent)
    const vars = await variablesFor(ctx, input.today)
    const title = str(input.title, 300) ?? fillTitle(template.title, vars)
    const page = await pageFromTemplate(ctx, template, { parent: input.parent, title, children: input.children === true, filled: { blocks: (blocks) => fillBlocks(blocks, vars), text: (text) => fillPlain(text, vars) }, titled: (t) => fillTitle(t, vars) })
    await quietly(() => autoFollow(ctx, page.id, ctx.user.id))
    return { id: page.id, title: page.title }
  },
)

const rowTemplatesAction = defineAction(
  app,
  {
    description: 'The template rows of a database and which one is its default.',
    effect: 'read',
    input: { database: f.ref('pages', { required: true }) },
  },
  async (input, ctx) => {
    const [r, templates] = await Promise.all([ctx.db.collection('pages').get(input.database), rowTemplatesOf(ctx, input.database)])
    if (!r) throw notFound('Page')
    if (r.kind !== 'database') throw notFound('Database')
    return { templates, defaultTemplate: schemaOf(r).defaultTemplate ?? null }
  },
)

const setDefaultTemplateAction = defineAction(
  app,
  {
    description: 'Sets the template row new rows of a database start from, or none with `template` left out. Only someone who may change the database does.',
    effect: 'write',
    input: { database: f.ref('pages', { required: true }), template: f.ref('pages') },
  },
  async (input, ctx) => setDefaultTemplate(ctx, { database: input.database, template: input.template ?? null }),
)

const syncedExtra = (extra: unknown): { page: string; block: string }[] =>
  Array.isArray(extra) ? extra.filter((r): r is { page: string; block: string } => !!r && typeof r.page === 'string' && typeof r.block === 'string' && /^[0-9A-Za-z-]{1,64}$/.test(r.page) && /^[A-Za-z0-9_-]{1,64}$/.test(r.block)).slice(0, 20) : []

const pageSideAction = defineAction(
  app,
  {
    description:
      'What the editor shows beside a page\'s own content, in one call. `synced`: the blocks it shows from other pages, each as it stands in its page; a block from a page the person may not read, or one that is gone, comes back as missing. `extra` names blocks the editor holds, as [{ page, block }]: the text last read out of the page\'s content follows a save by up to half a minute. `copies`: which of its blocks other pages show as synced blocks, each with how many pages show it; only pages the person may read count. `suggestions`: the suggestions waiting for someone who may edit it, with the block, who suggested, the block as it was and as suggested, and for a whole block its `change`. `visitors`: who else opened it in the last 30 days and when, newest first, at most 8; empty while view history is off, for people who hid theirs, and for someone who may only read the page.',
    effect: 'read',
    input: { page: f.ref('pages', { required: true }), extra: f.json<{ page: string; block: string }[]>() },
  },
  async (input, ctx) => {
    const page = await requirePage(ctx, input.page)
    const [synced, copies, waiting, visitors] = await Promise.all([syncedOf(ctx, page, syncedExtra(input.extra)), syncedCopies(ctx, page), pendingSuggestions(ctx, page.id), recentVisitors(ctx, page.id)])
    return { synced, copies, suggestions: waiting.suggestions, visitors: visitors.people }
  },
)

const unsyncAllAction = defineAction(
  app,
  {
    description: 'Unsync all: every page that shows `block` of `page` as a synced block gets its own copy of the block in its place, with the pictures and files it holds, and stops following the original. Only someone who may change the page does; pages the person may not change, or that are locked, are left as they are and counted in `skipped`.',
    effect: 'write',
    input: { page: f.ref('pages', { required: true }), block: f.string({ required: true, maxLength: 64 }) },
  },
  async (input, ctx) => unsyncAll(ctx, await requirePage(ctx, input.page), input.block),
)

const editSyncedBlockAction = defineAction(
  app,
  {
    description: 'Edits a synced block where a page (`page`) shows it: writes the block `block` of the page it comes from (`source`) as `blocks` gives it, one block with the same id and its children, so every page that shows it reads the change. Only someone who may change the source page does, and not while it is locked; `base`, the digest of the block as the person saw it, refuses the change when someone changed the block meanwhile.',
    effect: 'write',
    input: { page: f.ref('pages', { required: true }), source: f.string({ required: true, maxLength: 64 }), block: f.string({ required: true, maxLength: 64 }), blocks: f.json<unknown[]>({ required: true }), base: f.string({ maxLength: 64 }) },
  },
  async (input, ctx) => editSynced(ctx, await requirePage(ctx, input.page), { source: input.source, block: input.block, blocks: input.blocks, base: input.base ?? null }),
)

const unsyncCopyAction = defineAction(
  app,
  {
    description: 'Unsync on a copy: gives `page` its own copy of `block` of the page `source` that it shows as a synced block, with the pictures and files the block holds copied to `page`, and answers the blocks to put in its place. Only someone who may change `page` does, and not while it is locked.',
    effect: 'write',
    input: { page: f.ref('pages', { required: true }), source: f.ref('pages', { required: true }), block: f.string({ required: true, maxLength: 64 }) },
  },
  async (input, ctx) => unsyncCopy(ctx, await requirePage(ctx, input.page), input.source, input.block),
)

const tableToDatabaseAction = defineAction(
  app,
  {
    description: 'Turns a simple table into a database inside `parent`, as Notion\'s Turn into database: `columns` names its columns (the first becomes the title of each row, the others text properties; up to 20, each named once) and `rows` holds the text of each row in that order (up to 100). The person needs to be allowed to change the place.',
    effect: 'write',
    input: { parent: f.ref('pages', { required: true }), title: f.string({ required: true, maxLength: 300 }), columns: f.json<string[]>(), rows: f.json<string[][]>() },
  },
  async (input, ctx) => tableToDatabase(ctx, input),
)

const aiSkillsAction = defineAction(
  app,
  {
    description: "The person's saved AI skills, Notion's Skills: a name and the prompt the model gets with the text of a block. Only the person sees them.",
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => ({ skills: await skillsOf(ctx) }),
)

const saveAiSkillAction = defineAction(
  app,
  {
    description: 'Saves an AI skill of the person: a new one, or the one `id` names with a new `name` and `prompt`. Up to 50 skills each.',
    effect: 'write',
    input: { id: f.ref('aiSkills'), name: f.string({ required: true, maxLength: 80 }), prompt: f.text({ required: true, maxLength: 1_000 }) },
  },
  async (input, ctx) => saveSkill(ctx, input),
)

const deleteAiSkillAction = defineAction(
  app,
  {
    description: 'Deletes one AI skill of the person.',
    effect: 'write',
    input: { id: f.ref('aiSkills', { required: true }) },
  },
  async (input, ctx) => deleteSkill(ctx, input.id),
)

const exportPagesAction = defineAction(
  app,
  {
    description: 'A page as Markdown to save: with `children` also every page inside it (up to 200), databases as CSV, and the pictures and files they show as files to download. Links between exported pages point at each other. With `fileIds` the pages name pictures and files as file:<id> instead of paths, for a PDF.',
    effect: 'read',
    input: { page: f.ref('pages', { required: true }), children: f.boolean(), fileIds: f.boolean() },
  },
  async (input, ctx) => exportTree(ctx, await requirePage(ctx, input.page), input.children === true, input.fileIds === true),
)

const exportPdfAction = defineAction(
  app,
  {
    description:
      'Starts making a PDF of a page: `source` is the page (with the pages inside it when the person chose so) as one HTML document, uploaded for pdfExports.source, with diagrams drawn as SVG and pictures named file:<id>; `files` are the ids of those pictures. `size` is A4 or Letter, `scale` a percentage. The PDF is ready when `pdfExport` says done.',
    effect: 'write',
    input: {
      page: f.ref('pages', { required: true }),
      source: f.file({ required: true, maxSizeMb: 25, description: 'The HTML document, uploaded for pdfExports.source' }),
      files: f.json<string[]>({ description: 'Ids of the pictures the document shows, at most 100' }),
      size: f.enum(PDF_SIZES, { required: true }),
      scale: f.number({ required: true, integer: true, min: 10, max: 200 }),
    },
  },
  async (input, ctx) => startPdf(ctx, await requirePage(ctx, input.page), { source: input.source, files: pdfFiles(input.files), size: input.size, scale: input.scale }),
)

const pdfExportAction = defineAction(
  app,
  {
    description: 'How a PDF the person started with `exportPdf` stands: rendering, done with the file to download, or failed with the reason.',
    effect: 'read',
    input: { id: f.ref('pdfExports', { required: true }) },
  },
  async (input, ctx) => pdfState(ctx, input.id),
)

const pdfRenderedTrigger = defineTrigger(
  app,
  { on: { files: true }, as: 'actor', description: 'Keeps the finished PDF of an export, or why it failed' },
  async (event, ctx) => {
    if (event.kind !== 'files') return
    await pdfRendered(ctx, event)
  },
)

const importState = (r: ImportRecord) => ({ id: r.id, place: r.parent, phase: r.phase, total: r.total ?? 0, made: r.made ?? 0, filled: r.filled ?? 0, error: r.error ?? null, resumable: r.phase === 'failed' && !!r.failedIn, skipped: r.skipped ?? [] })

const imports = (ctx: Ctx) => ctx.db.collection('imports')

async function importById(ctx: Ctx, id: string): Promise<ImportRecord> {
  const record = (await imports(ctx).get(id)) as unknown as ImportRecord | null
  if (!record) throw notFound('Import')
  return record
}

async function confluenceOrigins(ctx: Ctx, site: string): Promise<{ origin: string; status: string }[]> {
  const purpose = 'Bring Confluence spaces, their pages and files into OpenPages'
  const [siteAsked, mediaAsked] = await Promise.all([ctx.http.origins.request({ origin: site, purpose }), ctx.http.origins.request({ origin: CONFLUENCE_MEDIA, purpose })])
  return [siteAsked, mediaAsked].map((o) => ({ origin: o.origin, status: o.status }))
}

async function confluenceSourceOf(ctx: Ctx, input: { account?: unknown; space?: unknown }): Promise<ConfluenceSource> {
  const account = typeof input.account === 'string' ? input.account : ''
  const key = typeof input.space === 'string' ? input.space.trim() : ''
  if (!account || !key) throw invalid('Name the Confluence connection and the space key', ['confluence'])
  const connection = (await confluenceConnections(ctx)).find((c) => c.id === account)
  if (!connection) throw notFound('Confluence connection')
  if ((await confluenceOrigins(ctx, connection.site)).some((o) => o.status !== 'approved')) throw refused('origins_pending', 'A workspace admin needs to allow OpenPages to reach Confluence first')
  const space = await confluenceSpace(ctx, { account, site: connection.site }, key)
  return { kind: 'confluence', account, site: connection.site, space: key, spaceId: space.id, name: space.name, homepage: space.homepage }
}

const confluenceSpacesAction = defineAction(
  app,
  {
    description: 'The Confluence connections open to the person (workspace HTTP API connections to an atlassian.net site, with an Atlassian account email and API token), whether a workspace admin allowed OpenPages to reach the site and Atlassian\'s file server, and with `account`, the spaces of that connection to import with `startImport`.',
    effect: 'read',
    input: { account: f.string({ maxLength: 100 }), site: f.string({ maxLength: 200, description: 'A Confluence site (https://<name>.atlassian.net) to ask a workspace admin to allow before a connection to it is made' }) },
  },
  async (input, ctx) => {
    const asked = confluenceSiteOf(input.site ?? undefined)
    if (asked) await confluenceOrigins(ctx, asked)
    const connections = await confluenceConnections(ctx)
    const chosen = connections.find((c) => c.id === input.account)
    if (!chosen) return { connections, origins: [], spaces: [] }
    const origins = await confluenceOrigins(ctx, chosen.site)
    const spaces = origins.every((o) => o.status === 'approved') ? await confluenceSpaces(ctx, { account: chosen.id, site: chosen.site }) : []
    return { connections, origins, spaces }
  },
)

const startImportAction = defineAction(
  app,
  {
    description: 'Starts bringing in a Notion export (the .zip of Markdown and CSV, uploaded into `imports.archive`) as pages inside `parent`, or with `asSpace` as a new private space: the only top page of the export becomes the space, or a space named after the archive holds its top pages. The import starts in `planning` and goes on by itself, one step after another on the server; read `imports` for how it stands: it checks the whole archive, works out the pages and brings them in step by step. The person needs to be allowed to change the place, or to create spaces.',
    effect: 'write',
    input: {
      parent: f.ref('pages'),
      asSpace: f.boolean({ description: 'Bring the export in as a new private space instead of into `parent`' }),
      archive: f.string({ maxLength: 64 }),
      confluence: f.json<{ account: string; space: string }>({ description: 'Instead of an archive: a Confluence space to read through a Confluence connection (`account` from `confluenceSpaces`, `space` its key)' }),
      parts: f.json<string[]>({ description: `Further parts of an archive too large for one upload, each uploaded into \`importItems.archive\`, at most ${MAX_PARTS - 1}` }),
      left: f.json<string[]>({ description: 'Paths the browser left out of the parts because they are too large to bring in' }),
    },
  },
  async (input, ctx) => {
    if (input.asSpace) {
      if (input.parent) throw invalid('An import as a new space goes into no other place', ['parent'])
      if (!(await mayCreateSpaces(ctx))) throw new OpenBaseError(403, 'forbidden', 'Only workspace admins create spaces here')
    } else {
      if (!input.parent) throw invalid('Say where the pages go', ['parent'])
      requireImportable(await writableParent(ctx, input.parent))
    }
    const source = input.confluence ? await confluenceSourceOf(ctx, input.confluence) : null
    if (!source && !input.archive) throw invalid('Give an archive or a Confluence space', ['archive'])
    if (source && input.archive) throw invalid('Give an archive or a Confluence space, not both', ['confluence'])
    const parts = input.parts ?? []
    if (!Array.isArray(parts) || parts.length >= MAX_PARTS || parts.some((id) => typeof id !== 'string' || id.length > 64)) throw invalid(`At most ${MAX_PARTS - 1} further parts`, ['parts'])
    const left = Array.isArray(input.left) ? input.left.filter((p): p is string => typeof p === 'string').map((p) => p.slice(0, 300)).slice(0, 20) : []
    const record = (await imports(ctx).insert({ person: ctx.user.id, parent: input.parent ?? null, asSpace: input.asSpace === true, archive: input.archive ?? null, source, phase: 'planning', made: 0, filled: 0, skipped: left } as never)) as unknown as ImportRecord
    await Promise.all(parts.map((archive, i) => ctx.db.collection('importItems').insert({ import: record.id, key: partKey(i + 1), archive } as never)))
    await importLater(ctx, { id: record.id })
    return importState(record)
  },
)

const IMPORT_RETRY_WAITS_MS = [30_000, 120_000, 600_000]
const IMPORT_BUSY_WAIT_MS = 15_000
const IMPORT_RUN_LIMIT_MS = 150_000

type Importing = { id: string; attempt?: number }

const importLater = (ctx: Ctx, work: Importing, wait = 0) => ctx.timers.set({ trigger: 'continueWork', key: `import:${work.id}`, at: new Date(Date.now() + wait), data: { importing: work } })

async function continueImport(ctx: Ctx, work: Importing): Promise<void> {
  const attempt = work.attempt ?? 0
  const retryWait = IMPORT_RETRY_WAITS_MS[attempt]
  if (retryWait !== undefined) await importLater(ctx, { id: work.id, attempt: attempt + 1 }, IMPORT_RUN_LIMIT_MS + retryWait)
  let step: Awaited<ReturnType<typeof importStep>>
  try {
    step = await importStep(ctx, work.id)
  } catch (err) {
    console.error('openpages: an import step could not run', err)
    if (retryWait !== undefined) await importLater(ctx, { id: work.id, attempt: attempt + 1 }, retryWait)
    return
  }
  const { state, ran } = step
  if (state.phase === 'planning' || state.phase === 'creating' || state.phase === 'filling') return void (await importLater(ctx, { id: work.id }, ran ? 0 : IMPORT_BUSY_WAIT_MS))
  if (state.phase !== 'failed' || !state.resumable) return
  const record = await importById(ctx, work.id)
  if (retryWait === undefined || !record.failedIn) return
  await imports(ctx).update(work.id, { phase: record.failedIn, error: null, failedIn: null }, { expectedVersion: record.version })
  await importLater(ctx, { id: work.id, attempt: attempt + 1 }, retryWait)
}

async function importStep(ctx: Ctx, id: string): Promise<{ state: ReturnType<typeof importState>; ran: boolean }> {
  const record = await importById(ctx, id)
  if (record.phase !== 'planning' && record.phase !== 'creating' && record.phase !== 'filling') return { state: importState(record), ran: false }
  const held = await holdLease(ctx, record)
  if (!held) return { state: importState(record), ran: false }
  const budget = budgetOf(held)
  const save = (patch: Record<string, unknown>) => imports(ctx).update(held.id, { ...patch, running: null, unpacked: budget.bytes, read: budget.input } as never) as unknown as Promise<ImportRecord>
  try {
    if (held.phase === 'planning') {
      const prepared = await prepare(ctx, held, budget)
      if (!('plan' in prepared)) return { state: importState(await save({})), ran: true }
      const { total, plan, archive, skipped } = prepared
      return { state: importState(await save({ phase: 'creating', total, plan, archive, skipped })), ran: true }
    }
    const plan = await planOf(ctx, held)
    if (held.phase === 'creating') {
      const { made, done } = await createStep(ctx, held, plan)
      return { state: importState(await save({ made, phase: done ? 'filling' : 'creating' })), ran: true }
    }
    const { filled, done, left } = await fillStep(ctx, held, plan, budget)
    const skipped = left.length ? { skipped: [...new Set([...(held.skipped ?? []), ...left])].slice(0, 20) } : {}
    return { state: importState(await save({ filled, phase: done ? 'done' : 'filling', ...skipped })), ran: true }
  } catch (err) {
    const { error, resumable } = failureOf(err)
    return { state: importState(await save({ phase: 'failed', error, failedIn: resumable ? held.phase : null })), ran: true }
  }
}

const resumeImportAction = defineAction(
  app,
  {
    description: 'Lets an import that stopped part way go on by itself from where it stopped, or one waiting to try again go on now. An archive that was refused does not go on.',
    effect: 'write',
    input: { import: f.ref('imports', { required: true }) },
  },
  async (input, ctx) => {
    const record = await importById(ctx, input.import)
    if (record.phase === 'planning' || record.phase === 'creating' || record.phase === 'filling') {
      await importLater(ctx, { id: record.id })
      return importState(record)
    }
    if (record.phase !== 'failed' || !record.failedIn) throw refused('not_resumable', 'This import cannot go on; bring the archive in again')
    const resumed = (await imports(ctx).update(record.id, { phase: record.failedIn, error: null, failedIn: null }, { expectedVersion: record.version })) as unknown as ImportRecord
    await importLater(ctx, { id: record.id })
    return importState(resumed)
  },
)

const discardImportAction = defineAction(
  app,
  {
    description: 'Deletes the pages an import made, with the pages inside them, and ends the import. They go to the deleted pages, from where they can be brought back.',
    effect: 'write',
    input: { import: f.ref('imports', { required: true }) },
  },
  async (input, ctx) => {
    const record = await importById(ctx, input.import)
    if (record.phase === 'discarded') return { ...importState(record), deleted: 0 }
    if (record.running && Date.parse(record.running) > Date.now() - 120_000) throw refused('busy', 'A step of this import is under way; try again in a moment')
    await ctx.timers.cancel({ trigger: 'continueWork', key: `import:${record.id}` })
    const deleted = await discard(ctx, record)
    return { ...importState((await imports(ctx).update(record.id, { phase: 'discarded', running: null })) as unknown as ImportRecord), deleted }
  },
)

const setCellAction = defineAction(
  app,
  {
    description:
      'Sets one property of a row: text, a number, a date (YYYY-MM-DD, with YYYY-MM-DDTHH:MM when the property includes the time; `end` for a range), an option id for select, option ids for multi, true or false for checkbox, an http(s) address for url, an address for place (text, or `{ address, lat, lng }` with coordinates typed by hand, kept as `Address (lat, lng)`), member ids for person, row ids of the linked database for relation; null clears it. Only someone who may change the row does, and not while the row or its database is locked.',
    effect: 'write',
    input: { row: f.ref('pages', { required: true }), property: f.string({ required: true, maxLength: 20 }), value: f.json(), end: f.string({ maxLength: 16 }) },
  },
  async (input, ctx) => {
    const watched = await watchRow(ctx, input.row)
    const values = await setCell(ctx, { row: input.row, property: input.property, value: input.value ?? null, end: input.end ?? null })
    await Promise.all([noticeEdit(ctx, watched, { [input.property]: input.value }), republishRow(ctx, input.row)])
    return values
  },
)

const attachCellFileAction = defineAction(
  app,
  {
    description: 'Attaches a file to a Files & media property of a row, after the files it already holds (at most 10): upload it for cellFiles.file first. Whoever may read the row may open it. Only someone who may change the row does, and not while it or its database is locked.',
    effect: 'write',
    input: {
      row: f.ref('pages', { required: true }),
      property: f.string({ required: true, maxLength: 20 }),
      file: f.file({ required: true, maxSizeMb: 20, description: 'The file, uploaded for cellFiles.file' }),
    },
  },
  async (input, ctx) => {
    const values = await attachCellFile(ctx, { row: input.row, property: input.property, file: input.file })
    await republishRow(ctx, input.row)
    return values
  },
)

const attachCellLinkAction = defineAction(
  app,
  {
    description: 'Adds a link to a file in Google Drive, OneDrive or SharePoint to a Files & media property of a row, after the files it already holds (at most 10), with the name read through the person\'s connected account when it may see the file. Only someone who may change the row does, and not while it or its database is locked.',
    effect: 'write',
    input: {
      row: f.ref('pages', { required: true }),
      property: f.string({ required: true, maxLength: 20 }),
      url: f.string({ required: true, maxLength: 2048, description: 'The https link of the file' }),
    },
  },
  async (input, ctx) => {
    const values = await attachCellLink(ctx, { row: input.row, property: input.property, link: await cloudLink(ctx, input.url) })
    await republishRow(ctx, input.row)
    return values
  },
)

const remoteFileAction = defineAction(
  app,
  {
    description: 'Reads what is behind a link to a file in Google Drive, OneDrive or SharePoint, for its card on a page: name, kind, owner, last change and size, read through the person\'s connected account. `state` is found, not_connected (the person has not connected that storage), no_access (their account may not see the file) or unsupported (not such a link).',
    effect: 'read',
    input: { url: f.string({ required: true, maxLength: 2048 }) },
  },
  async (input, ctx) => readCloudFile(ctx, input.url),
)

const removeCellFileAction = defineAction(
  app,
  {
    description: 'Takes a file off a Files & media property of a row, by the id the row\'s values give it. Only someone who may change the row does.',
    effect: 'write',
    input: { id: f.string({ required: true, maxLength: 64 }) },
  },
  async (input, ctx) => removeCellFile(ctx, { id: input.id }),
)

const movePropertyAction = defineAction(
  app,
  {
    description: 'Moves a property of a database before another one (`before`), or to the end: the order every row\'s page shows its properties in, and new views their columns. Only someone who may change the database does.',
    effect: 'write',
    input: { database: f.ref('pages', { required: true }), property: f.string({ required: true, maxLength: 20 }), before: f.string({ maxLength: 20 }) },
  },
  async (input, ctx) => moveProperty(ctx, { database: input.database, property: input.property, before: input.before ?? null }),
)

const moveCellFileAction = defineAction(
  app,
  {
    description: 'Moves a file of a Files & media property of a row, by the id the row\'s values give it, before another file of the same property (`before`), or to the end. Only someone who may change the row does.',
    effect: 'write',
    input: { id: f.string({ required: true, maxLength: 64 }), before: f.string({ maxLength: 64 }) },
  },
  async (input, ctx) => moveCellFile(ctx, { id: input.id, before: input.before ?? null }),
)

const pressButtonAction = defineAction(
  app,
  {
    description: 'Presses a button property on a row as the person: sets its values on the row, runs its steps in order, runs its automation (a "button is pressed" one) on the row and says what to open (`url`, `page`). Steps: { kind: "addRow", database, title, values } | { kind: "editRows", database, filters, values } (values as in saveAutomation; rows the person may not change are left out) | { kind: "icon", icon } | { kind: "notify", people, property, message } | { kind: "mail", to, property: an email property, subject, message } (`mailed`, `mailFailed`). Variables { name, kind: ask, today, me, title, property or formula } are written {{name}}; asked ones come in `answers`. Step values may be formulas of the row (mode formula); @[Name](person:id) in a notify message notifies that person too. A button with `confirm` runs only with `confirmed`. `today` is the person\'s date; `press` names the press so a retry notifies once.',
    effect: 'write',
    input: {
      row: f.ref('pages', { required: true }),
      property: f.string({ required: true, maxLength: 20 }),
      today: f.string({ maxLength: 10 }),
      confirmed: f.boolean(),
      answers: f.json<Record<string, unknown>>(),
      press: f.string({ maxLength: 64 }),
    },
  },
  async (input, ctx) => {
    const watched = await watchRow(ctx, input.row)
    const { automation, ...pressed } = await pressButton(ctx, { row: input.row, property: input.property, today: input.today ?? null, confirmed: input.confirmed === true, answers: input.answers ?? null, press: input.press ?? null })
    await noticeEdit(ctx, watched)
    if (automation) await noticePressed(ctx, input.row, automation)
    await republishRow(ctx, input.row)
    for (const database of pressed.touched) await republishSoon(ctx, database)
    return pressed
  },
)

const verifyRowAction = defineAction(
  app,
  {
    description: 'Marks a row verified by the person through the database\'s verification property, until `until` (an ISO time within 400 days) or, without it, until someone takes it back. When the time comes the row reads as expired and the person is told. Verifying again starts over. Only someone who may change the row does.',
    effect: 'write',
    input: { row: f.ref('pages', { required: true }), property: f.string({ required: true, maxLength: 20 }), until: f.datetime() },
  },
  async (input, ctx) => verifyRow(ctx, { row: input.row, property: input.property, until: input.until ?? null }),
)

const unverifyRowAction = defineAction(
  app,
  {
    description: 'Takes the verification of a row back, so it reads as not verified. Only someone who may change the row does.',
    effect: 'write',
    input: { row: f.ref('pages', { required: true }), property: f.string({ required: true, maxLength: 20 }) },
  },
  async (input, ctx) => unverifyRow(ctx, { row: input.row, property: input.property }),
)

const openAddressAction = defineAction(
  app,
  {
    description: 'The row page an address such as TASK-12 names: the prefix of a database\'s unique ID and a row\'s number. Nothing when no database the person may read has that prefix, or no row there has that number.',
    effect: 'read',
    input: { address: f.string({ required: true, maxLength: 24 }) },
  },
  async (input, ctx) => ({ page: await rowAtAddress(ctx, input.address) }),
)

const rowAction = defineAction(
  app,
  {
    description: 'The properties and values of a row of a database, and the database it belongs to; nothing for a page that is not a row.',
    effect: 'read',
    input: { page: f.ref('pages', { required: true }) },
  },
  async (input, ctx) => ({ row: await rowOf(ctx, input.page) }),
)

const CHOICE_RELATIONS = 4

const queryViewAction = defineAction(
  app,
  {
    description:
      'Reads a database through one of its views (the first when `view` is left out): its properties, its views, and the rows the view\'s filters keep, in its sort order, grouped for a board. `search` narrows by the title, the unique ID and the text, number and option values. 2,000 rows at a time from row `from`; filters and sorts cover every row (up to 20,000 when not done in the query, else `truncated`); `matching` counts the rows kept, `more` says more follow. A load limit gives that many, or `shown` (`total`). A chart view adds `chart`: its groups, each with what it measures; a feed view adds `posts`: the start of what the first `posts` rows (30 unless given, up to 300) say, who made each and when; a form view adds `form`. `colors` gives the colour of each row a colour rule of the view matches, the first rule that matches. With `holder`, a linked view block (`<page>:<block>`), the views are that block\'s own, or the database\'s while it has none.',
    effect: 'read',
    input: {
      database: f.ref('pages', { required: true }),
      view: f.string({ maxLength: 64 }),
      holder: f.string({ maxLength: 200 }),
      search: f.string({ maxLength: 200 }),
      timeZone: f.string({ maxLength: 64, description: 'The reader\'s time zone, e.g. Europe/Oslo, for filters by the day a row was made or changed and for a chart by those days; UTC without it.' }),
      posts: f.number({ integer: true, min: 1, max: 300, description: 'How many rows of a feed come with the start of what they say.' }),
      today: f.string({ maxLength: 10, description: 'The reader\'s today as YYYY-MM-DD, for filters relative to today; from the time zone without it.' }),
      shown: f.number({ integer: true, min: 0, max: 2000, description: 'How many rows the reader loaded so far, past a view\'s load limit ("Load more").' }),
      from: f.number({ integer: true, min: 0, max: 1_000_000, description: 'The first row to give, in the view\'s order, to read past the first 2,000.' }),
      choices: f.boolean({ description: `Also give \`relationChoices\`: for up to ${CHOICE_RELATIONS} relations of a database the person may change, the first rows of the related database to pick from, by its id, as relationChoices with \`browse\` gives them.` }),
    },
  },
  async (input, ctx) => {
    const queried = await queryView(ctx, { database: input.database, view: input.view ?? null, search: input.search ?? null, timeZone: input.timeZone ?? null, posts: input.posts ?? null, today: input.today ?? null, mine: true, shown: input.shown ?? null, holder: input.holder ?? null, from: input.from ?? null })
    const related = input.choices && queried.database.writable ? [...new Set(queried.properties.flatMap((p) => (p.type === 'relation' && p.relation ? [p.relation] : [])))].slice(0, CHOICE_RELATIONS) : []
    const [form, choices] = await Promise.all([
      queried.view.type === 'form' && queried.view.id ? formOfView(ctx, queried.view.id) : null,
      Promise.all(related.map((database) => relationChoices(ctx, { database, browse: true }).catch(() => null))),
    ])
    return { ...queried, form, relationChoices: Object.fromEntries(related.flatMap((database, i) => (choices[i] ? [[database, choices[i]]] : []))) }
  },
)

const setMyViewAction = defineAction(
  app,
  {
    description: 'Changes the filters and sorts of a view for the person only, as Notion does until "Save for everyone": `filters`, `match`, `groups` and `sorts` as in createView. Everyone who may read the database may; the view others see stays. queryView then reads the view with them and says `personal`.',
    effect: 'write',
    input: { view: f.string({ required: true, maxLength: 64 }), filters: f.json(), sorts: f.json(), match: f.enum(FILTER_MATCHES), groups: f.json() },
  },
  async (input, ctx) => setMyView(ctx, { view: input.view, filters: input.filters, sorts: input.sorts, match: input.match ?? null, groups: input.groups }),
)

const resetMyViewAction = defineAction(
  app,
  {
    description: 'Drops the filters and sorts the person set on a view for themselves, so they see the view as everyone does.',
    effect: 'write',
    input: { view: f.string({ required: true, maxLength: 64 }) },
  },
  async (input, ctx) => resetMyView(ctx, { view: input.view }),
)

const saveViewForEveryoneAction = defineAction(
  app,
  {
    description: 'Saves the filters and sorts the person set on a view for themselves as the view\'s own, for everyone, and drops their own. Only someone who may change the database does.',
    effect: 'write',
    input: { view: f.string({ required: true, maxLength: 64 }) },
  },
  async (input, ctx) => {
    const saved = await saveViewForEveryone(ctx, { view: input.view })
    const view = await ctx.db.collection('views').get(input.view)
    if (view) await republishSoon(ctx, view.database)
    return saved
  },
)

const relationChoicesAction = defineAction(
  app,
  {
    description: 'Rows of a database to pick from, e.g. when filtering by a relation to it: with `browse` the first 50 in order whose title contains `search` (`more` when there are others), and always the rows `ids` names, all as the person may read them, never through a view\'s filters. With `properties` (up to 5 property ids of that database, as a relation\'s `shows` setting names them) each row `ids` names also gives `cells`, the text of those values in that order.',
    effect: 'read',
    input: { database: f.ref('pages', { required: true }), search: f.string({ maxLength: 200 }), ids: f.json<string[]>(), browse: f.boolean(), properties: f.json<string[]>() },
  },
  async (input, ctx) => relationChoices(ctx, { database: input.database, search: input.search ?? null, ids: input.ids, browse: input.browse === true, properties: input.properties }),
)

const setCellsAction = defineAction(
  app,
  {
    description: 'Sets several property values of one row at once, all or none, e.g. when a row moves in a calendar or timeline: `values` maps property ids to values as in setCell, and `<property id>:end` to the end of a date range. With `view`, a timeline of a database whose dependencies shift when dates overlap, the rows blocked by this one that now start before it ends move later by as many days, and the rows they block in turn; rows the person may not change stay. Only someone who may change the row does, not while it or its database is locked.',
    effect: 'write',
    input: { row: f.ref('pages', { required: true }), values: f.json({ required: true }), view: f.string({ maxLength: 64 }) },
  },
  async (input, ctx) => {
    const values = input.values
    if (!values || typeof values !== 'object' || Array.isArray(values) || Object.keys(values).length > 20) throw invalid('Values map up to 20 property ids to values')
    const watched = await watchRow(ctx, input.row)
    const before = input.view ? await spanBefore(ctx, { row: input.row, view: input.view }) : null
    const written = await setCells(ctx, { row: input.row, values: values as Record<string, unknown> })
    if (input.view) await shiftDependents(ctx, { row: input.row, view: input.view, before })
    await Promise.all([noticeEdit(ctx, watched, values as Record<string, unknown>), republishRow(ctx, input.row)])
    return written
  },
)

const ROWS_AT_ONCE = 100

const rowIds = (raw: unknown): string[] => {
  const ids = Array.isArray(raw) ? [...new Set(raw.filter((x): x is string => typeof x === 'string' && !!x))] : []
  if (!ids.length || ids.length > ROWS_AT_ONCE) throw invalid(`Name 1 to ${ROWS_AT_ONCE} rows`, ['rows'])
  return ids
}

async function changeableRows(ctx: Ctx, ids: string[]): Promise<PageState[]> {
  const rows = (await pagesByIds(ctx, ids)).map((row) => {
    if (!row || row.kind !== 'row' || !row.parent) throw notFound('Row')
    if (row.status !== 'active') throw refused('page_archived', 'A row is deleted')
    return row
  })
  const [changes, databases] = await Promise.all([Promise.allSettled(rows.map((row) => requireChange(ctx, row))), recordsByIds(ctx, rows.map((row) => row.parent!))])
  rows.forEach((row, i) => {
    const change = changes[i]!
    if (change.status === 'rejected') throw change.reason
    requireUnlocked(row)
    const db = databases.get(row.parent!)
    if (db) requireUnlocked(pageState(db))
  })
  return rows
}

const editRowsAction = defineAction(
  app,
  {
    description: 'Sets the same property values on several rows at once, as Notion\'s "Edit property" for selected rows: `rows` up to 100 row ids, `values` as in setCells. Every row is checked first; only someone who may change all of them does, not while one or its database is locked.',
    effect: 'write',
    input: { rows: f.json<string[]>({ required: true }), values: f.json({ required: true }) },
  },
  async (input, ctx) => {
    const values = input.values
    if (!values || typeof values !== 'object' || Array.isArray(values) || Object.keys(values).length > 20) throw invalid('Values map up to 20 property ids to values')
    const rows = await changeableRows(ctx, rowIds(input.rows))
    for (const row of rows) {
      const watched = await watchRow(ctx, row.id)
      await setCells(ctx, { row: row.id, values: values as Record<string, unknown> })
      await noticeEdit(ctx, watched, values as Record<string, unknown>)
    }
    for (const db of new Set(rows.map((r) => r.parent!))) await republishSoon(ctx, db)
    return { edited: rows.length }
  },
)

const archiveRowsAction = defineAction(
  app,
  {
    description: 'Deletes several rows of databases at once, as Notion\'s delete for selected rows: `rows` up to 100 row ids. Every row is checked first; they go to the trash like a deleted page.',
    effect: 'write',
    input: { rows: f.json<string[]>({ required: true }) },
  },
  async (input, ctx) => {
    const rows = await changeableRows(ctx, rowIds(input.rows))
    for (const row of rows) await archivePage(ctx, row)
    return { deleted: rows.length }
  },
)

const duplicateRowsAction = defineAction(
  app,
  {
    description: 'Copies rows of a database, each right after itself, as Notion\'s Duplicate: the same title, values, relations, files and what the row page says; a template row stays a template. `rows` up to 50 row ids. Only someone who may add rows to the database does.',
    effect: 'write',
    input: { rows: f.json<string[]>({ required: true }) },
  },
  async (input, ctx) => {
    const made = await duplicateRows(ctx, { rows: Array.isArray(input.rows) ? input.rows.filter((x): x is string => typeof x === 'string') : [] })
    for (const id of made.ids) {
      const row = await pageById(ctx, id)
      if (row?.parent) await noticeAdded(ctx, row.parent, row.id)
    }
    return made
  },
)

const duplicateDatabaseAction = defineAction(
  app,
  {
    description: 'Copies a database right after it under `title`, as Notion\'s Duplicate: its properties and what its page says always; `views` its views (else one table), `automations` its automations, `rows` its rows with their values, relations, files and pages, `templates` its template rows, each unless false. Relations between its own rows link the copies. Many rows are copied in steps after the answer (`copying`). The person needs to be allowed to change the place.',
    effect: 'write',
    input: { id: f.ref('pages', { required: true }), title: f.string({ required: true, maxLength: 300 }), rows: f.boolean(), views: f.boolean(), automations: f.boolean(), templates: f.boolean() },
  },
  async (input, ctx) => {
    const title = str(input.title, 300)
    if (!title) throw invalid('The copy needs a title', ['title'])
    const made = await duplicateDatabase(ctx, { id: input.id, title, rows: input.rows !== false, views: input.views !== false, automations: input.automations !== false, templates: input.templates !== false })
    await quietly(() => autoFollow(ctx, made.id, ctx.user.id))
    return made
  },
)

const setSubItemsAction = defineAction(
  app,
  {
    description: 'Turns sub-items of a database on or off, as in Notion. On, rows get a parent row through a relation of the database to itself (`name`, "Parent item" when left out, made the first time and kept afterwards) that takes one row and never goes round in a circle, and the rows naming a row as parent are its sub-items. `display` nested shows sub-items under their parent in tables and lists, flat shows every row on its own. Off keeps the relation property and its values. Only someone who may change the database does.',
    effect: 'write',
    input: { database: f.ref('pages', { required: true }), on: f.boolean({ required: true }), display: f.enum(SUB_ITEM_DISPLAYS), name: f.string({ maxLength: 100 }) },
  },
  async (input, ctx) => {
    const set = await setSubItems(ctx, { database: input.database, on: input.on, display: input.display ?? null, name: str(input.name, 100) })
    await republishSoon(ctx, input.database)
    return { subItems: set }
  },
)

const setDependenciesAction = defineAction(
  app,
  {
    description: 'Turns dependencies of a database on or off, as in Notion. On, a row names the rows that block it through a relation of the database to itself (`name`, "Blocked by" when left out, made the first time and kept afterwards) that never goes round in a circle; the rows naming a row are the rows it is blocking, and a timeline draws them as arrows. `shift` overlap moves blocked rows later when a row they wait for is moved on a timeline past their start (setCells with `view`), keep moves them by as many days as it moved, none leaves them. Off keeps the relation property and its values. Only someone who may change the database does.',
    effect: 'write',
    input: { database: f.ref('pages', { required: true }), on: f.boolean({ required: true }), shift: f.enum(DEPENDENCY_SHIFTS), name: f.string({ maxLength: 100 }), weekends: f.boolean({ description: 'Avoid weekends: a shifted row never starts or ends on a Saturday or Sunday.' }) },
  },
  async (input, ctx) => {
    const set = await setDependencies(ctx, { database: input.database, on: input.on, shift: input.shift ?? null, name: str(input.name, 100), weekends: input.weekends ?? null })
    await republishSoon(ctx, input.database)
    return { dependencies: set }
  },
)

const setPageLayoutAction = defineAction(
  app,
  {
    description: 'Sets how the page of every row of a database shows its properties, as Notion\'s Customize page layout: `top` the properties pinned to the heading (up to 15, in order), `hidden` the ones always hidden, `whenEmpty` the ones hidden while empty, `details` the ones in the Details panel beside the page, `sections` named property groups (up to 10) under the Properties panel, the rest in a Properties panel that starts closed with `collapsed`; a property sits in one place. `hideEmpty` hides every empty property; `icons` shows each type\'s icon. `structure` tabbed shows the page in tabs, one per relation property in `tabs` (up to 5) with its linked rows. A list given replaces the earlier one. `reset` goes back to the original layout. Only someone who may change the database does.',
    effect: 'write',
    input: {
      database: f.ref('pages', { required: true }),
      top: f.json(),
      hidden: f.json(),
      whenEmpty: f.json(),
      details: f.json({ description: 'Property ids shown in the Details panel, in order.' }),
      sections: f.json({ description: 'Named property groups, in order: [{ id?, name, properties: property ids }].' }),
      structure: f.enum(PAGE_STRUCTURES),
      tabs: f.json({ description: 'Relation property ids shown as tabs of linked rows when the structure is tabbed.' }),
      hideEmpty: f.boolean(),
      collapsed: f.boolean(),
      icons: f.boolean(),
      reset: f.boolean(),
    },
  },
  async (input, ctx) => ({ layout: await setPageLayout(ctx, { database: input.database, top: input.top, hidden: input.hidden, whenEmpty: input.whenEmpty, details: input.details, sections: input.sections, structure: input.structure ?? null, tabs: input.tabs, hideEmpty: input.hideEmpty ?? null, collapsed: input.collapsed ?? null, icons: input.icons ?? null, reset: input.reset ?? null }) }),
)

const automationsAction = defineAction(
  app,
  {
    description: 'The automations of a database, oldest first: when each runs, which rows it keeps, what it does, whether it is on, when it last ran and whether that failed; and whether the person may change them.',
    effect: 'read',
    input: { database: f.ref('pages', { required: true }) },
  },
  async (input, ctx) => automationsOf(ctx, input.database),
)

const saveAutomationAction = defineAction(
  app,
  {
    description:
      'Makes an automation of a database, or changes one by `id`: `trigger` says when ({ kind: "pressed" }: a button naming it is pressed); `also` and `match` combine more triggers, `conditions` which rows, `steps` what it does in order: { kind: "variables", variables: [{ name, formula }] }; { kind: "edit", values }; { kind: "addRow", database?, title, values? }; { kind: "notify", people?, property?, message? }; { kind: "editRelated", relation, values }; { kind: "webhook", url }; { kind: "slack", url, message? }; { kind: "mail", to, property?, subject, message? }. New webhook origins wait for an admin (`approvals`). `values`: [{ property, mode: set (value), clear, now, me, add, remove, formula (value: a formula of the page) or copy (value: a property of the page) }]. Titles and messages fill in {{a variable or property}}. A row trigger runs as the person who made the change, a timed one as the app; a locked database runs none. Only who may change the database does.',
    effect: 'write',
    input: {
      id: f.ref('automations'),
      database: f.ref('pages'),
      name: f.string({ required: true, maxLength: 100 }),
      trigger: f.json({ required: true, description: 'When it runs: { kind: "added" }, { kind: "edited", property?, value? }, { kind: "daily", at: "09:00" }, "weekly" (weekday 0-6), "monthly" (day 1-31) or "yearly" (month, day); a timed one takes every (N), from and until (YYYY-MM-DD).' }),
      conditions: f.json({ description: 'Filters as a view takes them: [{ property, op, value }].' }),
      also: f.json({ description: 'More triggers, up to 4, as `trigger` takes them; only "added" and "edited" combine.' }),
      match: f.enum(['any', 'all'], { description: 'Whether any of the triggers or all of them together set it off; any when not set.' }),
      steps: f.json({ required: true, description: 'What it does, e.g. [{ kind: "edit", values: [{ property: "p1", mode: "now" }] }, { kind: "notify", people: ["<member id>"], message: "Done" }]; addRow takes template, a template row of its database.' }),
      zone: f.string({ maxLength: 64, description: 'The time zone of its time of day and of today, e.g. Europe/Oslo.' }),
      on: f.boolean(),
    },
  },
  async (input, ctx) => saveAutomation(ctx, { id: input.id ?? null, database: input.database ?? null, name: input.name, trigger: input.trigger, conditions: input.conditions ?? null, steps: input.steps, zone: input.zone ?? null, on: input.on ?? null, also: input.also ?? null, match: input.match ?? null }),
)

const setAutomationAction = defineAction(
  app,
  {
    description: 'Turns an automation of a database on or off. Only someone who may change the database does.',
    effect: 'write',
    input: { id: f.ref('automations', { required: true }), on: f.boolean({ required: true }) },
  },
  async (input, ctx) => setAutomation(ctx, { id: input.id, on: input.on }),
)

const deleteAutomationAction = defineAction(
  app,
  {
    description: 'Deletes an automation of a database. Only someone who may change the database does.',
    effect: 'write',
    input: { id: f.ref('automations', { required: true }) },
  },
  async (input, ctx) => deleteAutomation(ctx, input.id),
)

const databasePreviewsAction = defineAction(
  app,
  {
    description: 'The databases inside a page, as its editor shows them inline: the ones the page names and its newest twenty, each with up to four columns of its first view and its first eight rows as text. Only databases and rows the person may read.',
    effect: 'read',
    input: {
      page: f.ref('pages', { required: true }),
      databases: f.json<string[]>({ description: 'Ids of the databases the editor shows inside the page, up to 50; without it they come from the text last read out of its content.' }),
      linked: f.json<string[]>({ description: 'Ids of the databases the editor shows as linked views in the page, up to 50; without it they come from the text last read out of its content.' }),
    },
  },
  async (input, ctx) => ({ databases: await previewsOf(ctx, await requirePage(ctx, input.page), { databases: pageIds(input.databases), linked: pageIds(input.linked) }) }),
)

const viewInput = {
  name: f.string({ maxLength: 100 }),
  type: f.enum(VIEW_TYPES),
  filters: f.json({ description: '[{ property, op, value }]; op is, isNot, contains, notContains, startsWith, endsWith, empty, filled, gt, gte, lt, lte, before, after, between [from, to], within (past:7:day, next:1:month, this:week…), has, hasNot or group. "@me" is the reader; "@today", "@weekAgo"… are days from today.' }),
  sorts: f.json(),
  match: f.enum(FILTER_MATCHES),
  groups: f.json(),
  groupBy: f.string({ maxLength: 20 }),
  shown: f.json(),
  layout: f.json(),
  dateBy: f.string({ maxLength: 20 }),
  endBy: f.string({ maxLength: 20 }),
  coverBy: f.enum(['page', 'none']),
  chart: f.json(),
  subGroupBy: f.string({ maxLength: 20 }),
  display: f.json({ description: 'Display keys to change: collapsed, hidden, hideEmpty, calculations, wrap, frozen, cardSize, cardPreview, fitImage, zoom, showTable, weekends, calendarView, showTitle, tabs, showIcons, verticalLines, colors: up to 10 rules [{ color, match, filters, groups }], the first a row matches colours it.' }),
  openIn: f.enum(OPEN_IN),
  limit: f.number({ integer: true, min: 0, max: 100, description: 'How many rows a table, list or gallery loads at first: 10, 25, 50 or 100; 0 for all.' }),
  description: f.string({ maxLength: 500, description: 'A line about the view shown under the view tabs; an empty one removes it.' }),
}

const createViewAction = defineAction(
  app,
  {
    description:
      'Adds a view to a database: `type` table, board, list, gallery, calendar, timeline, chart, form, feed or dashboard (charts and numbers of its other views, see setDashboard); `filters` (see the field), `match` and/or with `groups` [{ match, filters }], `sorts` (up to 5); `groupBy` and `subGroupBy` (select, status, checkbox or people; on a board the sub-groups are lanes across its columns); `shown` properties in order; `dateBy`, `endBy` for a calendar or timeline; `coverBy` page or none; `openIn` side, center or page; `limit` the load limit; `chart` { kind (column, bar, line, donut, or number: one figure), groupBy, stackBy, step, measure, of, order, labels, legend, hideEmpty, palette, byValue }; `display` (see the field). Calculations cover every row of the view. A form view gets a form (setForm). `holder` makes it a view of a linked view block (`<page>:<block>`). Only someone who may change the database does.',
    effect: 'write',
    input: { database: f.ref('pages', { required: true }), ...viewInput, name: f.string({ required: true, maxLength: 100 }), type: f.enum(VIEW_TYPES, { required: true }), holder: f.string({ maxLength: 200 }) },
  },
  async (input, ctx) => {
    const made = await createView(ctx, { ...input, groupBy: input.groupBy === undefined ? undefined : (input.groupBy ?? null), subGroupBy: input.subGroupBy ?? undefined, dateBy: input.dateBy ?? undefined, endBy: input.endBy ?? undefined, coverBy: input.coverBy ?? undefined, holder: input.holder ?? null })
    if (made.type === 'form') await ensureForm(ctx, { id: made.id, database: input.database }, (await ctx.db.collection('pages').get(input.database))?.title ?? '')
    await republishSoon(ctx, input.database)
    return made
  },
)

const updateViewAction = defineAction(
  app,
  {
    description: 'Changes a view of a database: its name, description, type, filters, sorts, grouping and sub-grouping, shown properties, dates, card picture, chart or display, as in createView, or `layout` { order, sizes }: the order of the columns of a table (`title` and property ids) and their widths in pixels, or `position`, where the view stands among the views of its database (they are listed by it, lowest first). `clearEnd` takes a timeline\'s `endBy` away, `clearGroup` the grouping and `clearSubGroup` the sub-grouping. Only someone who may change the database does.',
    effect: 'write',
    input: { view: f.string({ required: true, maxLength: 64 }), ...viewInput, position: f.number({ description: 'Where the view stands among the views of its database, lowest first; to move it between two views, the middle of their positions.' }), clearGroup: f.boolean(), clearSubGroup: f.boolean(), clearEnd: f.boolean() },
  },
  async (input, ctx) => {
    const view = await ctx.db.collection('views').get(input.view)
    const changed = await updateView(ctx, { ...input, groupBy: input.clearGroup ? null : (input.groupBy ?? undefined), subGroupBy: input.clearSubGroup ? null : (input.subGroupBy ?? undefined), dateBy: input.dateBy ?? undefined, endBy: input.clearEnd ? null : (input.endBy ?? undefined), coverBy: input.coverBy ?? undefined })
    if (view && changed.type === 'form') await ensureForm(ctx, { id: changed.id, database: view.database }, (await ctx.db.collection('pages').get(view.database))?.title ?? '')
    else if (view?.type === 'form') await dropForm(ctx, changed.id)
    if (view) await republishSoon(ctx, view.database)
    return changed
  },
)

const duplicateViewAction = defineAction(
  app,
  {
    description: 'Copies a view of a database right after it under `name`: its type, filters, sorts, grouping, shown properties, columns, chart and the rest, and a form view\'s form (for people who may read the database when it was for anyone). Only someone who may change the database does.',
    effect: 'write',
    input: { view: f.string({ required: true, maxLength: 64 }), name: f.string({ required: true, maxLength: 100 }) },
  },
  async (input, ctx) => {
    const name = str(input.name, 100)
    if (!name) throw invalid('The view needs a name', ['name'])
    const made = await duplicateView(ctx, { view: input.view, name })
    const view = await ctx.db.collection('views').get(made.id)
    if (view) await copyForm(ctx, input.view, { id: view.id, database: view.database })
    if (view) await republishSoon(ctx, view.database)
    return made
  },
)

const deleteViewAction = defineAction(
  app,
  {
    description: 'Deletes a view of a database; the last view stays. Only someone who may change the database does.',
    effect: 'write',
    input: { view: f.string({ required: true, maxLength: 64 }) },
  },
  async (input, ctx) => {
    const view = await ctx.db.collection('views').get(input.view)
    const deleted = await deleteView(ctx, input, (id) => dropForm(ctx, id))
    if (view) await republishSoon(ctx, view.database)
    return deleted
  },
)

const setFormAction = defineAction(
  app,
  {
    description:
      'Changes the form of a form view: its `title` and `description`, `questions` in order as [{ property, required, description, display?: list or dropdown, long?: a long text answer, max?: options a multi-select takes, when?: { property, value } shows it only after an earlier option or checkbox answer }] (property "title" asks for the row\'s title; text, number, date, select, multi-select, status, checkbox, URL, email, phone, person and relation properties; people outside see no person or relation questions), `audience` who may answer (`database`: people who may read the database, `workspace`: every member, `anyone`: also people outside the workspace with the link, which only admins choose while member publishing is off), `open` whether it takes answers, `look` { icon, submitLabel, doneText, anonymous, access: none, view or edit, copy: mail answers a copy } and `cover` (upload for forms.cover; `clearCover` takes it away). Only who may change the database does.',
    effect: 'write',
    input: {
      form: f.ref('forms', { required: true }),
      title: f.string({ maxLength: 200 }),
      description: f.text({ maxLength: 2_000 }),
      questions: f.json(),
      audience: f.enum(['database', 'workspace', 'anyone']),
      open: f.boolean(),
      look: f.json({ description: 'The whole look, replacing the earlier one.' }),
      cover: f.file({ maxSizeMb: 5, description: 'A picture uploaded for forms.cover' }),
      clearCover: f.boolean(),
    },
  },
  async (input, ctx) => setForm(ctx, input),
)

const formAction = defineAction(
  app,
  {
    description: 'A form to answer: its title, description and questions with the names and options of their properties, whether it takes answers, and whether the person may change its database. People outside the workspace open only forms for anyone with the link.',
    effect: 'read',
    public: true,
    input: { form: f.string({ required: true, maxLength: 64 }) },
  },
  async (input, ctx) => filledForm(ctx, input.form),
)

const submitFormAction = defineAction(
  app,
  {
    description:
      'Answers a form: `answers` maps the property ids it asks for (and "title") to values as in addRow. The answer becomes a row of the database: made by the person when they may add rows, else by the app for them, shown as the last editor (no one on an anonymous form, which keeps every answer nameless) and shared with them as the form\'s `access` says; for people outside the workspace by the app. Answers `id` of the new row when the person made it.',
    effect: 'write',
    public: true,
    input: { form: f.string({ required: true, maxLength: 64 }), answers: f.json({ required: true }), language: f.string({ maxLength: 20, description: 'The language of the person answering, for the copy of their answers when the form sends one.' }) },
  },
  async (input, ctx) => submitForm(ctx, input),
)

const publishPageAction = defineAction(
  app,
  {
    description: 'Publishes a page to the web, read-only, at /p/<slug> of the app\'s public address; `children` takes the pages inside it along (at most 50), `indexed` lets search engines list it. Visitors see no people, mentions, comments, files or pages that are not published, and of a database only the properties its first view shows, without people and relations. Needs the right to change the page, and, when an admin turned it off for members, to be an admin; publishing again updates what is published. Moving the page or changing who may read it or the pages above it takes it off the web.',
    effect: 'write',
    input: { page: f.ref('pages', { required: true }), children: f.boolean(), indexed: f.boolean() },
  },
  async (input, ctx) => publishPage(ctx, await requirePage(ctx, input.page), { children: input.children === true, indexed: input.indexed === true }),
)

const unpublishPageAction = defineAction(
  app,
  {
    description: 'Takes a page off the web at once, with every page published together with it. Whoever may change the page, who published it and workspace admins may.',
    effect: 'write',
    input: { page: f.ref('pages', { required: true }) },
  },
  async (input, ctx) => unpublishPage(ctx, input.page),
)

const publishedPagesAction = defineAction(
  app,
  {
    description: 'Every page of the workspace on the web, for workspace admins: its title, address, who published it, how many pages went with it and whether search engines may find it.',
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => ({ pages: await publishedListing(ctx) }),
)

const publishSettingsAction = defineAction(
  app,
  {
    description: 'Whether members may publish pages to the web, and whether the person is a workspace admin who may change that.',
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => publishSettings(ctx),
)

const setPublishSettingsAction = defineAction(
  app,
  {
    description: 'Lets members publish pages to the web, make share links and open forms to anyone with the link, or leaves all three to workspace admins. Turning it off also takes pages members published off the web, closes the forms they opened to anyone with the link to the workspace and ends the share links they made, at once and in steps when there are many; a share link on a page the admin may not change stays. Only admins change it.',
    effect: 'write',
    input: { membersPublish: f.boolean({ required: true }) },
  },
  async (input, ctx) => {
    const set = await setPublishSettings(ctx, input.membersPublish)
    if (!set.membersPublish) await Promise.all([takeDownMembers(ctx, BY_ADMIN), takeDownLater(ctx, BY_APP)])
    return set
  },
)

const siteAction = defineAction(
  app,
  {
    description: 'The published site as a whole: its banner and home page, and for workspace admins the workspace domain it is served under with the DNS records to set, whether it is verified and whether it serves yet.',
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => siteOf(ctx),
)

const setSiteDomainAction = defineAction(
  app,
  {
    description: 'Serves the published pages under a domain of the workspace, such as www.example.com: adds it and answers the TXT and CNAME records to set at the DNS provider; null lets the domain go. Only workspace admins do.',
    effect: 'write',
    input: { domain: f.string({ maxLength: 253 }) },
  },
  async (input, ctx) => setSiteDomain(ctx, input.domain ?? null),
)

const checkSiteDomainAction = defineAction(
  app,
  {
    description: 'Looks for the DNS records of the site\'s domain; once they are found the domain is verified and OpenPages is mounted at its root, so /p/<slug> serves the published pages there. DNS changes take minutes to hours, so check again later. Only workspace admins do.',
    effect: 'write',
    input: {},
  },
  async (_input, ctx) => checkSiteDomain(ctx),
)

const setSiteAction = defineAction(
  app,
  {
    description: 'Sets what the published site shows: `home` the address slug of a page on the web the domain opens with (null: none), `banner` a line above every published page (up to 200 characters; null: none) and `bannerLink` an https address it leads to. Only workspace admins do.',
    effect: 'write',
    input: { home: f.string({ maxLength: 80 }), banner: f.string({ maxLength: 200 }), bannerLink: f.string({ maxLength: 2_000 }) },
  },
  async (input, ctx) => setSite(ctx, { ...(input.home !== undefined ? { home: input.home } : {}), ...(input.banner !== undefined ? { banner: input.banner } : {}), ...(input.bannerLink !== undefined ? { bannerLink: input.bannerLink } : {}) }),
)

const setSiteIconAction = defineAction(
  app,
  {
    description: 'Sets the small picture browsers show in the tab of every published page: `icon` a PNG, ICO, GIF, JPEG or WebP picture of up to 1 MB uploaded for site.icon; without it the site has none. Only workspace admins do.',
    effect: 'write',
    input: { icon: f.file({ accept: SITE_ICON_TYPES, maxSizeMb: 1 }) },
  },
  async (input, ctx) => setSiteIcon(ctx, input.icon ?? null),
)

const searchSiteAction = defineAction(
  app,
  {
    description: 'Searches the published pages search engines may find, for visitors of the published site: every word must match the title or the text. Up to 20 pages with their address slug, title, icon and the words around the match.',
    effect: 'read',
    public: true,
    input: { query: f.string({ required: true, maxLength: 200 }) },
  },
  async (input, ctx) => ({ hits: await searchSite(ctx, input.query) }),
)

const exportWorkspaceAction = defineAction(
  app,
  {
    description: 'Starts an export of every page the workspace admin may read, in every space, with databases as CSV and the pictures and files the pages show; spaces that may not be exported are left out. It runs in steps, up to 5,000 pages; `workspaceExport` tells how far it is and, once done, the parts to download. Starting again replaces the last export; while one runs, it is returned.',
    effect: 'write',
    input: {},
  },
  async (_input, ctx) => startWorkspaceExport(ctx),
)

const workspaceExportAction = defineAction(
  app,
  {
    description: 'The person\'s last workspace export: running, done or failed, how many pages are exported of how many, whether there were more than one export holds (`cut`), and once done the ids of its parts, JSON files of pages, tables and files to download and put together.',
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => workspaceExportOf(ctx),
)

const publicationAction = defineAction(
  app,
  {
    description: 'Whether a page is on the web: its address slug, whether search engines may list it and how many pages were published with it; null when it is not published. `preview` is the start of what visitors read, as markdown, without people and pictures.',
    effect: 'read',
    input: { page: f.ref('pages', { required: true }) },
  },
  async (input, ctx) => {
    const page = await requirePage(ctx, input.page)
    const [publication, preview] = await Promise.all([publicationOf(ctx, page), previewOf(ctx, page)])
    return { publication, preview }
  },
)

const publishedPageAction = defineAction(
  app,
  {
    description: 'A page on the web, by its address slug, as visitors read it: title, icon, text as Markdown, the published pages inside it, the one above it and the banner of the site. Members get the same.',
    effect: 'read',
    public: true,
    input: { slug: f.string({ required: true, maxLength: 80 }) },
  },
  async (input, ctx) => {
    const view = await publishedView(ctx, input.slug)
    if (!view) throw notFound('Page')
    return view
  },
)

const fillWithAiAction = defineAction(
  app,
  {
    description: 'Has the AI fill a property set up to be filled by AI (`ai` on a text, select or multi-select property) from the row\'s title, its other properties and its page: with `row` that one cell, without it up to 10 empty cells whose row changed since the AI last looked, `more` when others wait. Each cell counts towards the person\'s hourly limit of requests to the model. Only someone who may change the database does.',
    effect: 'write',
    input: { database: f.ref('pages', { required: true }), property: f.string({ required: true, maxLength: 20 }), row: f.ref('pages') },
  },
  async (input, ctx) => {
    const filled = await fillWithAi(ctx, { database: input.database, property: input.property, row: input.row ?? null })
    if (filled.filled) await republishSoon(ctx, input.database)
    return filled
  },
)

const proposeDatabaseAction = defineAction(
  app,
  {
    description: 'Asks the model for a database that fits what the person describes ("Describe what you want to build"): a title and a setup of properties, views and options, as createDatabase takes it. Nothing is made: the person checks the proposal and creates it with createDatabase. Counts towards the person\'s hourly limit of requests to the model.',
    effect: 'write',
    input: { description: f.text({ required: true, maxLength: 1_000 }) },
  },
  async (input, ctx) => proposeDatabase(ctx, { description: input.description }),
)

const importCsvAction = defineAction(
  app,
  {
    description: 'Makes a database inside a space or a page from a CSV file in Files the person may read: its name is the title, the first column the row titles, each other column a property of the type its values fit (number, date, checkbox, URL, email, select, multi-select, else text), each line a row; up to 200 rows and 40 columns. The person needs to be allowed to change the place.',
    effect: 'write',
    input: { parent: f.ref('pages', { required: true }), file: f.string({ required: true, maxLength: 64 }) },
  },
  async (input, ctx) => {
    const made = await importCsv(ctx, { parent: input.parent, file: input.file.trim() })
    await quietly(() => autoFollow(ctx, made.id, ctx.user.id))
    return made
  },
)

const mergeCsvAction = defineAction(
  app,
  {
    description: 'Adds the lines of a CSV file in Files the person may read to an existing database, as Notion\'s Merge with CSV: the first column gives the row titles, every other column fills the property of the same name (case does not matter), each line a new row; columns no property is named after are left out and listed in `skipped`. Values that do not fit a property\'s type, or name an option it lacks, stay empty. Up to 200 rows and 40 columns; the person needs to be allowed to add rows.',
    effect: 'write',
    input: { database: f.ref('pages', { required: true }), file: f.string({ required: true, maxLength: 64 }) },
  },
  async (input, ctx) => mergeCsv(ctx, { database: input.database, file: input.file.trim() }),
)

const writeWithAiAction = defineAction(
  app,
  {
    description: 'Writes text for a page with a model and returns it without changing the page: `continue` goes on from the page or the selection, `summarize` sums up, `improve` rewrites, `proofread` fixes spelling and grammar only, `explain` explains in plain words, `reformat` gives the text headings, lists or a table, `edit` changes it as `instruction` says, `shorter`, `longer` and `simplify` rewrite it so, `tone` in the `tone` named, `actionItems`, `takeaways` and `themes` list those, `table` makes a table of it, `translate` translates into `language`, `ask` answers `question` from the page and the selection, such as a comment thread. Only the page the person may read and the selection they send go to the model; the editor inserts the answer once the person accepts it.',
    effect: 'write',
    input: {
      page: f.ref('pages', { required: true }),
      mode: f.enum(AI_MODES, { required: true }),
      selection: f.text({ maxLength: 8_000 }),
      language: f.string({ maxLength: 40 }),
      question: f.string({ maxLength: 1_000 }),
      instruction: f.string({ maxLength: 1_000 }),
      tone: f.enum(AI_TONES),
    },
  },
  async (input, ctx) => writeWithAi(ctx, await requirePage(ctx, input.page), input),
)

const favoriteAction = defineAction(
  app,
  {
    description: 'Keeps a page among the person\'s favourites (`on`) or takes it out. Favourites are the person\'s own; nobody else sees them.',
    effect: 'write',
    input: { page: f.ref('pages', { required: true }), on: f.boolean({ required: true }) },
  },
  async (input, ctx) => setFavorite(ctx, input.page, input.on),
)

const favoritesAction = defineAction(
  app,
  {
    description: 'The person\'s favourite pages in their order, as far as they may still read them and they are not deleted.',
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => ({ pages: await favoritesOf(ctx) }),
)

const visitAction = defineAction(
  app,
  {
    description: 'Notes that the person opened a page, for their recent pages, and, unless view history is off for the page or the workspace, for the page\'s analytics, which people who may change the page see.',
    effect: 'write',
    input: { page: f.ref('pages', { required: true }) },
  },
  async (input, ctx) => {
    await visit(ctx, input.page)
    return { ok: true }
  },
)

const pageAnalyticsAction = defineAction(
  app,
  {
    description:
      'How a page was viewed over the last `days` (30 or 90): the people who opened it each day, counted once a day, and, while view history is on for the page and the workspace, who viewed it last, newest first. Only for someone who may change the page.',
    effect: 'read',
    input: { page: f.ref('pages', { required: true }), days: f.number({ integer: true, min: 30, max: 90 }) },
  },
  async (input, ctx) => {
    const span = ANALYTICS_SPANS.find((s) => s === input.days) ?? ANALYTICS_SPANS[0]
    return pageAnalytics(ctx, await requirePage(ctx, input.page), span)
  },
)

const setViewHistoryAction = defineAction(
  app,
  {
    description: 'Keeps who views a page and shows it in the page\'s analytics (`on`), or stops: who viewed it is then neither kept nor shown. Only someone who may change the page.',
    effect: 'write',
    input: { page: f.ref('pages', { required: true }), on: f.boolean({ required: true }) },
  },
  async (input, ctx) => setViewHistory(ctx, await requirePage(ctx, input.page), input.on),
)

const myViewHistoryAction = defineAction(
  app,
  {
    description: 'Whether people who may change a page see that the person viewed it (`shown`); on unless they chose otherwise.',
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => myViewHistory(ctx),
)

const setMyViewHistoryAction = defineAction(
  app,
  {
    description: 'The person\'s own choice, as Notion\'s Show your view history: with `shown` false people who may change a page no longer see that the person viewed it; their views still count.',
    effect: 'write',
    input: { shown: f.boolean({ required: true }) },
  },
  async (input, ctx) => setMyViewHistory(ctx, input.shown),
)

const setWorkspaceViewHistoryAction = defineAction(
  app,
  {
    description: 'Turns view history on or off for every page of the workspace: while off, who viewed a page is neither kept nor shown. Only workspace admins.',
    effect: 'write',
    input: { on: f.boolean({ required: true }) },
  },
  async (input, ctx) => setWorkspaceViewHistory(ctx, input.on),
)

const recentAction = defineAction(
  app,
  {
    description: 'The pages the person opened last, newest first, as far as they may still read them and they are not deleted.',
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => ({ pages: await recentOf(ctx) }),
)

const EXTRACT_DELAY_MS = 30_000

const pageChanged = defineTrigger(
  app,
  {
    on: { collection: 'pages', event: 'updated' },
    as: 'app',
    description: 'Writes the text of a page whose content was saved without it, keeps its published copy current, keeps who changed it for its followers, tells people newly mentioned on it, and keeps the rules of its space on a page shared on its own',
  },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    const [record, byPerson] = await Promise.all([ctx.db.collection('pages').get(event.recordId), isPerson(ctx, event.by)])
    if (!record) return
    const page = pageState(record)
    const person = byPerson ? event.by! : null
    const stale = !!page.content && page.content.id !== page.extractedFrom
    let guardFailed: unknown = null
    const kept = async () => {
      if (page.kind === 'space') await quietly(() => syncCard(ctx, page.id))
      await quietly(() => keepSpaceRules(ctx, record))
      if (page.kind === 'row') {
        await Promise.all([page.parent ? republishSoon(ctx, page.parent) : null, person ? fillLater(ctx, page.id, person) : null])
        return
      }
      if (!stale) guardFailed = await keepPublished(ctx, page)
    }
    const said = async () => {
      if (stale) {
        if (event.version < page.version) return
        await Promise.all([
          ctx.timers.set({ trigger: 'extract', key: `extract:${page.id}`, at: new Date(Date.now() + EXTRACT_DELAY_MS), data: { page: page.id, by: person } }),
          person ? quietly(() => changedBy(ctx, page, person)) : null,
        ])
        return
      }
      const synced = async () => {
        if (!(await syncReminders(ctx, page))) await ctx.timers.set({ trigger: 'extract', key: `reminders:${page.id}:later`, at: new Date(Date.now() + EXTRACT_DELAY_MS), data: { page: page.id, reminders: true } })
      }
      await Promise.all([person ? tellMentioned(ctx, page, person) : null, synced()])
    }
    await Promise.all([kept(), said()])
    if (guardFailed) {
      console.error('openpages: checking a published page failed', guardFailed)
      throw guardFailed
    }
  },
)

const sealPublishedTrigger = defineTrigger(
  app,
  { on: { timer: true }, as: 'app', description: 'Keeps where each newly published page sits and how it and every page above it are shared, to take it off the web when that changes' },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const data = (event.data ?? {}) as { root?: unknown; pages?: unknown }
    if (typeof data.root === 'string') await sealPublished(ctx, data.root, Array.isArray(data.pages) ? data.pages.filter((p): p is string => typeof p === 'string') : null)
  },
)

const dropPublishedTrigger = defineTrigger(
  app,
  { on: { timer: true }, as: 'app', description: 'Deletes the pages taken off the web and closes forms members opened to anyone once they may not publish; and deletes a page for good once it has been in the trash for the days the workspace keeps deleted pages, or tries again an erase that stopped' },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const data = (event.data ?? {}) as { group?: unknown; trash?: unknown; takingDown?: TakingDown }
    if (typeof data.group === 'string') await dropPublished(ctx, data.group)
    if (data.takingDown) await takeDownMembers(ctx, data.takingDown)
    if (data.trash && typeof data.trash === 'object') await emptyTrash(ctx, data.trash as Record<string, unknown>)
  },
)

const republish = defineTrigger(
  app,
  { on: { timer: true }, as: 'app', description: 'Writes a published database again from its rows' },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const id = (event.data as { page?: unknown } | null)?.page
    if (typeof id === 'string') await refreshPublished(ctx, id)
  },
)

const pageCreated = defineTrigger(
  app,
  { on: { collection: 'pages', event: 'created' }, as: 'app', description: 'Tells people mentioned on a new page, and puts a new page on the web when the page it is made in was published with the pages inside it' },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    const [person, page] = await Promise.all([isPerson(ctx, event.by), pageById(ctx, event.recordId)])
    await Promise.all([extendPublished(ctx, event.recordId, { by: person ? event.by : null }, page), person && page ? tellMentioned(ctx, page, event.by) : null])
  },
)

const rewritePublishedTrigger = defineTrigger(
  app,
  { on: { timer: true }, as: 'app', description: 'Writes the pages left on the web again after a page among them was taken off' },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const root = (event.data as { root?: unknown } | null)?.root
    if (typeof root === 'string') await rewritePublished(ctx, root)
  },
)

const extendPublishedTrigger = defineTrigger(
  app,
  { on: { timer: true }, as: 'app', description: 'Puts a page moved into a page published with the pages inside it on the web too' },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const data = (event.data ?? {}) as { page?: unknown; by?: unknown; from?: unknown }
    if (typeof data.page === 'string') await extendPublished(ctx, data.page, { by: typeof data.by === 'string' ? data.by : null, from: typeof data.from === 'string' ? data.from : null })
  },
)

async function quietly(call: () => Promise<unknown>): Promise<void> {
  try {
    await call()
  } catch (err) {
    console.error('openpages: keeping a change for followers failed', err)
  }
}

const commentAdded = defineTrigger(
  app,
  { on: { collection: 'comments', event: 'created' }, as: 'app', description: 'The person commenting follows the page; its other followers are told quietly' },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    await tellCommentFollowers(ctx, event.recordId)
  },
)

const tellFollowersTrigger = defineTrigger(
  app,
  { on: { timer: true }, as: 'app', description: 'Tells the followers of a page, at most once in half an hour, who changed it, and that someone started suggesting edits on it; and tells the people with full access to a page that someone who cannot open it asks for access' },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const data = event.data as { page?: unknown; suggested?: unknown; requested?: { by?: unknown; note?: unknown } } | null
    const id = data?.page
    if (typeof id !== 'string') return
    if (typeof data?.requested?.by === 'string') await tellAccessRequested(ctx, id, data.requested.by, typeof data.requested.note === 'string' ? data.requested.note : null)
    else if (typeof data?.suggested === 'string') await tellSuggested(ctx, id, data.suggested)
    else await tellFollowers(ctx, id)
  },
)

const extractContent = defineTrigger(
  app,
  { on: { timer: true }, as: 'app', description: 'Writes the text, summary and links of a page from its saved content, and sets the reminders of the people mentioned beside a date someone set a reminder on' },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const data = event.data as { page?: unknown; by?: unknown; reminders?: unknown } | null
    if (typeof data?.page !== 'string') return
    if (data.reminders === true) {
      const page = await pageById(ctx, data.page)
      if (page) await syncReminders(ctx, page)
      return
    }
    if ((await extract(ctx, data.page, typeof data.by === 'string' ? data.by : null)) !== 'done' || typeof data.by !== 'string') return
    const page = await pageById(ctx, data.page)
    if (page) await tellMentioned(ctx, page, data.by)
  },
)

const pageDeleted = defineTrigger(
  app,
  { on: { collection: 'pages', event: 'deleted' }, as: 'app', description: 'Erases a page deleted for good with the pages inside it: their reminders, favourites, visits, follows and exports, then the pages with their versions, comments and files' },
  async (event, ctx) => {
    if (event.kind === 'record') await erasing(ctx, event.recordId)
  },
)

const remindTrigger = defineTrigger(
  app,
  { on: { timer: true }, as: 'actor', description: 'Tells the person who set a reminder on a date mentioned on a page that it is due, while they may still read the page; and tells the people of a row, or who set its date, that a date property with a reminder is due' },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const data = (event.data ?? {}) as { reminder?: unknown; timer?: unknown; cell?: { row?: unknown; property?: unknown; start?: unknown; time?: unknown } }
    if (typeof data.reminder === 'string' && typeof data.timer === 'string') await remind(ctx, data.reminder, data.timer)
    const cell = data.cell
    if (cell && typeof cell.row === 'string' && typeof cell.property === 'string' && typeof cell.start === 'string') await remindCell(ctx, { row: cell.row, property: cell.property, start: cell.start, time: typeof cell.time === 'string' ? cell.time : '' })
  },
)

const automateTrigger = defineTrigger(
  app,
  { on: { timer: true }, as: 'actor', description: 'Runs the automations of a database that a row added or edited or a button pressed sets off, as the person who did it, never one automation twice in a chain and at most three deep' },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const data = (event.data ?? {}) as Partial<RowEvent>
    if (typeof data.row !== 'string' || typeof data.database !== 'string' || (data.event !== 'added' && data.event !== 'edited' && data.event !== 'pressed')) return
    const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
    await automate(ctx, { row: data.row, database: data.database, event: data.event, changed: strings(data.changed), chain: strings(data.chain), ...(typeof data.automation === 'string' ? { automation: data.automation } : {}) }, event.key)
  },
)

const automationDue = defineTrigger(
  app,
  { on: { timer: true }, as: 'app', description: 'Runs an automation of a database every day or week at its time, as the app; sends a webhook or Slack message of an automation again when the address did not answer, three tries in all; makes the row for a form answer from someone who may not add rows; mails form answer copies' },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const data = (event.data ?? {}) as { automation?: unknown; key?: unknown; response?: unknown; step?: unknown; attempt?: unknown; row?: unknown; copy?: unknown; form?: unknown; language?: unknown; copyCheck?: unknown }
    if (typeof data.copy === 'string' && typeof data.form === 'string') await sendCopy(ctx, { row: data.copy, form: data.form, language: copyLanguage(data.language) })
    else if (typeof data.copyCheck === 'string') await checkCopy(ctx, data.copyCheck)
    else if (typeof data.response === 'string') await rowFromResponse(ctx, data.response)
    else if (typeof data.automation === 'string' && typeof data.key === 'string' && typeof data.step === 'number' && typeof data.attempt === 'number') await retryHook(ctx, { automation: data.automation, step: data.step, key: data.key, attempt: data.attempt, row: typeof data.row === 'string' ? data.row : null })
    else if (typeof data.automation === 'string' && typeof data.key === 'string') await runDue(ctx, data.automation, data.key)
  },
)

const cellsAdded = defineTrigger(
  app,
  { on: { collection: 'cells', event: 'created' }, as: 'app', description: 'Has the AI fill a new row in a minute or two, when its database has properties the AI fills by itself; shares the row with the people its database\'s access rules name' },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    const [cell, person] = await Promise.all([ctx.db.collection('cells').get(event.recordId), isPerson(ctx, event.by)])
    if (cell) await Promise.all([syncRowAccess(ctx, cell.page, cell.database), person ? fillLater(ctx, cell.page, event.by!, cell.database) : null])
  },
)

const cellsChanged = defineTrigger(
  app,
  { on: { collection: 'cells', event: 'updated' }, as: 'app', description: 'Has the AI fill a row again in a minute or two after someone changed it, when its database has properties the AI fills by itself; follows the row\'s people with its database\'s access rules' },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    const [cell, person] = await Promise.all([ctx.db.collection('cells').get(event.recordId), isPerson(ctx, event.by)])
    if (cell) await Promise.all([syncRowAccess(ctx, cell.page, cell.database), person ? fillLater(ctx, cell.page, event.by!, cell.database) : null])
  },
)

const aiFillTrigger = defineTrigger(
  app,
  { on: { timer: true }, as: 'app', description: 'Fills the properties of a row the AI fills by itself, where what they are filled from changed, within the hourly limit of the person who changed the row' },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const data = (event.data ?? {}) as { row?: unknown; by?: unknown }
    if (typeof data.row === 'string' && typeof data.by === 'string') await fillAuto(ctx, { row: data.row, by: data.by })
  },
)

const expireVerificationTrigger = defineTrigger(
  app,
  { on: { timer: true }, as: 'app', description: 'Lets the verification of a row run out when its time comes, and tells who verified it' },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const data = (event.data ?? {}) as { verification?: unknown; until?: unknown }
    if (typeof data.verification === 'string' && typeof data.until === 'string') await expireVerification(ctx, { verification: data.verification, until: data.until })
  },
)

const continueWork = defineTrigger(
  app,
  { on: { timer: true }, as: 'actor', description: 'Goes on in steps, as whoever started it, with work too large for one action: deleting or restoring pages below one, emptying deleted properties, converting values, copying databases and properties, sharing rows by rules, reminders of dated rows, linking rows back, unpublishing for members, exports' },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const data = event.data as { exporting?: Exporting; cascade?: Cascade; clearing?: Clearing; converting?: Conversion; dropping?: Dropping; duplicating?: Duplicating; copying?: Copying; rowAccess?: RowAccessWork; reminding?: Reminding; keepingRules?: KeepingRules; pairing?: Pairing; takingDown?: TakingDown; importing?: Importing } | null
    if (data?.exporting) await continueExport(ctx, data.exporting)
    else if (data?.cascade) await cascade(ctx, data.cascade)
    else if (data?.clearing) await continueClearing(ctx, data.clearing)
    else if (data?.converting) await continueConversion(ctx, data.converting)
    else if (data?.dropping) await continueDropping(ctx, data.dropping)
    else if (data?.duplicating) await continueDuplicating(ctx, data.duplicating)
    else if (data?.copying) await continueCopying(ctx, data.copying)
    else if (data?.rowAccess) await syncRowsAccess(ctx, data.rowAccess)
    else if (data?.reminding) await remindRows(ctx, data.reminding)
    else if (data?.keepingRules) await keepRulesBelow(ctx, data.keepingRules)
    else if (data?.pairing) await continuePairing(ctx, data.pairing)
    else if (data?.takingDown) await takeDownMembers(ctx, data.takingDown)
    else if (data?.importing) await continueImport(ctx, data.importing)
  },
)

export type PageViewResult = Awaited<ReturnType<typeof pageView>>
export type PageBasicsResult = Awaited<ReturnType<typeof pageBasicsAction>>
export type RevisionResult = Awaited<ReturnType<typeof revision>>
export type TreeResult = Awaited<ReturnType<typeof treeAction>>
export type SidebarTreeResult = Awaited<ReturnType<typeof sidebarTreeAction>>
export type FindPagesResult = Awaited<ReturnType<typeof findPagesAction>>
export type DeletedResult = Awaited<ReturnType<typeof deletedPagesAction>>
export type EnterResult = Awaited<ReturnType<typeof enterAction>>
export type CommentsResult = Awaited<ReturnType<typeof commentsAction>>
export type UpdatesResult = Awaited<ReturnType<typeof updatesAction>>
export type PagesResult = Awaited<ReturnType<typeof recentAction>>
export type SpacesResult = Awaited<ReturnType<typeof spacesAction>>
export type PublicPagesResult = Awaited<ReturnType<typeof publicPagesAction>>
export type FormResult = Awaited<ReturnType<typeof formAction>>
export type QueryViewResult = Awaited<ReturnType<typeof queryViewAction>>
export type PageHistoryResult = Awaited<ReturnType<typeof pageHistoryAction>>
export type PageSideResult = Awaited<ReturnType<typeof pageSideAction>>
export type RowResult = Awaited<ReturnType<typeof rowAction>>
export type AutomationsResult = Awaited<ReturnType<typeof automationsAction>>
export type SidebarViewsResult = Awaited<ReturnType<typeof sidebarViewsAction>>

export default createWorker(app, {
  actions: {
    ...editorActions,
    sidebarViews: sidebarViewsAction,
    shortcuts: shortcutsAction,
    setShortcuts: setShortcutsAction,
    readPage,
    search,
    listBacklinks,
    pageView,
    pageBasics: pageBasicsAction,
    revision,
    editPage: editPageAction,
    openPage: openPageAction,
    attachAsset: attachAssetAction,
    previewLink: previewLinkAction,
    archivePage: archivePageAction,
    restorePage: restorePageAction,
    deletedPages: deletedPagesAction,
    deleteForever: deleteForeverAction,
    setTrashDays: setTrashDaysAction,
    renamePage: renamePageAction,
    enter: enterAction,
    tree: treeAction,
    sidebarTree: sidebarTreeAction,
    findPages: findPagesAction,
    createPage: createPageAction,
    placePages: placePagesAction,
    moveBlocks: moveBlocksAction,
    addToBrain: addToBrainAction,
    importPage: importPageAction,
    comments: commentsAction,
    resolveThread: resolveThreadAction,
    follow: followAction,
    updates: updatesAction,
    reminders: remindersAction,
    setReminder: setReminderAction,
    shareLinks: shareLinksAction,
    createShareLink: createShareLinkAction,
    revokeShareLink: revokeShareLinkAction,
    addComment: addCommentAction,
    setInherit: setInheritAction,
    inviteToPage: inviteToPageAction,
    editComment: editCommentAction,
    removeComment: removeCommentAction,
    reactToComment: reactToCommentAction,
    reactToWords: reactToWordsAction,
    suggestEdits: suggestEditsAction,
    settleSuggestions: settleSuggestionsAction,
    suggestBlockChange: suggestBlockChangeAction,
    createSpace: createSpaceAction,
    setSpaceAccess: setSpaceAccessAction,
    ...spaceActions,
    ...accessActions,
    ...publishOptionActions,
    ...starterActions,
    ...formulaAiActions,
    ...dashboardActions,
    ...dataSourceActions,
    ...twoWayActions,
    ...rowAccessActions,
    spaces: spacesAction,
    describeSpace: describeSpaceAction,
    publicPages: publicPagesAction,
    movePage: movePageAction,
    sharePage: sharePageAction,
    revertPage: revertPageAction,
    setPageLook: setPageLookAction,
    setPageOptions: setPageOptionsAction,
    duplicatePage: duplicatePageAction,
    favorite: favoriteAction,
    favorites: favoritesAction,
    visit: visitAction,
    recent: recentAction,
    pageAnalytics: pageAnalyticsAction,
    setViewHistory: setViewHistoryAction,
    setWorkspaceViewHistory: setWorkspaceViewHistoryAction,
    createDatabase: createDatabaseAction,
    addProperty: addPropertyAction,
    changeProperty: changePropertyAction,
    deleteProperty: deletePropertyAction,
    setPropertyAccess: setPropertyAccessAction,
    duplicateProperty: duplicatePropertyAction,
    moveCellFile: moveCellFileAction,
    moveProperty: movePropertyAction,
    databaseProperties: databasePropertiesAction,
    addRow: addRowAction,
    setCell: setCellAction,
    setPropertySettings: setPropertySettingsAction,
    describeDatabase: describeDatabaseAction,
    moveRows: moveRowsAction,
    attachCellFile: attachCellFileAction,
    attachCellLink: attachCellLinkAction,
    remoteFile: remoteFileAction,
    removeCellFile: removeCellFileAction,
    pressButton: pressButtonAction,
    verifyRow: verifyRowAction,
    unverifyRow: unverifyRowAction,
    fillWithAi: fillWithAiAction,
    row: rowAction,
    openAddress: openAddressAction,
    queryView: queryViewAction,
    setMyView: setMyViewAction,
    resetMyView: resetMyViewAction,
    saveViewForEveryone: saveViewForEveryoneAction,
    relationChoices: relationChoicesAction,
    databasePreviews: databasePreviewsAction,
    automations: automationsAction,
    saveAutomation: saveAutomationAction,
    setAutomation: setAutomationAction,
    deleteAutomation: deleteAutomationAction,
    setTemplate: setTemplateAction,
    templates: templatesAction,
    fromTemplate: fromTemplateAction,
    rowTemplates: rowTemplatesAction,
    setDefaultTemplate: setDefaultTemplateAction,
    pageSide: pageSideAction,
    pageHistory: pageHistoryAction,
    unsyncAll: unsyncAllAction,
    unsyncCopy: unsyncCopyAction,
    editSyncedBlock: editSyncedBlockAction,
    tableToDatabase: tableToDatabaseAction,
    aiSkills: aiSkillsAction,
    saveAiSkill: saveAiSkillAction,
    deleteAiSkill: deleteAiSkillAction,
    exportPages: exportPagesAction,
    exportPdf: exportPdfAction,
    pdfExport: pdfExportAction,
    startImport: startImportAction,
    confluenceSpaces: confluenceSpacesAction,
    resumeImport: resumeImportAction,
    discardImport: discardImportAction,
    setCells: setCellsAction,
    editRows: editRowsAction,
    archiveRows: archiveRowsAction,
    duplicateRows: duplicateRowsAction,
    duplicateDatabase: duplicateDatabaseAction,
    setSubItems: setSubItemsAction,
    setDependencies: setDependenciesAction,
    setPageLayout: setPageLayoutAction,
    createView: createViewAction,
    updateView: updateViewAction,
    deleteView: deleteViewAction,
    setForm: setFormAction,
    form: formAction,
    submitForm: submitFormAction,
    duplicateView: duplicateViewAction,
    publishPage: publishPageAction,
    unpublishPage: unpublishPageAction,
    publication: publicationAction,
    publishedPage: publishedPageAction,
    publishedPages: publishedPagesAction,
    publishSettings: publishSettingsAction,
    site: siteAction,
    setSiteDomain: setSiteDomainAction,
    checkSiteDomain: checkSiteDomainAction,
    setSite: setSiteAction,
    setSiteIcon: setSiteIconAction,
    searchSite: searchSiteAction,
    exportWorkspace: exportWorkspaceAction,
    workspaceExport: workspaceExportAction,
    setPublishSettings: setPublishSettingsAction,
    writeWithAi: writeWithAiAction,
    setThreadState: setThreadStateAction,
    coverFromLink: coverFromLinkAction,
    pageUpdates: pageUpdatesAction,
    versionHistory: versionHistoryAction,
    versionDiff: versionDiffAction,
    nameVersion: nameVersionAction,
    translatePage: translatePageAction,
    turnIntoWiki: turnIntoWikiAction,
    setPageOwner: setPageOwnerAction,
    verifyPage: verifyPageAction,
    unverifyPage: unverifyPageAction,
    customEmoji: customEmojiAction,
    addEmoji: addEmojiAction,
    removeEmoji: removeEmojiAction,
    setEmojiSettings: setEmojiSettingsAction,
    myViewHistory: myViewHistoryAction,
    setMyViewHistory: setMyViewHistoryAction,
    proposeDatabase: proposeDatabaseAction,
    importCsv: importCsvAction,
    mergeCsv: mergeCsvAction,
  },
  triggers: { pageChanged, pageCreated, pageDeleted, commentAdded, tellFollowers: tellFollowersTrigger, extract: extractContent, remind: remindTrigger, continueWork, republish, sealPublished: sealPublishedTrigger, dropPublished: dropPublishedTrigger, extendPublished: extendPublishedTrigger, rewritePublished: rewritePublishedTrigger, automate: automateTrigger, automationDue, expireVerification: expireVerificationTrigger, cellsAdded, cellsChanged, aiFill: aiFillTrigger, pdfRendered: pdfRenderedTrigger },
  pages,
})
