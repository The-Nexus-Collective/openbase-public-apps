import { useEffect, useMemo, useRef, useState } from 'react'
import type { FileRef, FileVersion } from '@openbase/app-sdk'
import { useClient, useMe, usePeople, usePresence, useReadAction } from '@openbase/app-sdk/react'
import {
  Avatar,
  Badge,
  Banner,
  Breadcrumbs,
  Button,
  Canvas,
  CanvasView,
  Checkbox,
  Command,
  Conversation,
  Dialog,
  Disclosure,
  EmptyState,
  FileLink,
  Form,
  List,
  ListItem,
  Menu,
  notify,
  openFileDialog,
  Page,
  PeopleField,
  Popover,
  RichText,
  RichTextField,
  saveFileDialog,
  Section,
  Select,
  Stack,
  Switch,
  TeamField,
  Text,
  TextField,
  Toggle,
  Tooltip,
  Tree,
  useNavigate,
  usePath,
  useShellContext,
  type MenuEntry,
  type TreeNode,
  type CanvasViewPlace,
} from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { useCall } from '../call'
import type { CommentsResult, PageBasicsResult, PageHistoryResult, PageSideResult, PagesResult, PageViewResult, RevisionResult, FindPagesResult } from '../../server/index'
import type { TreeNode as PlaceNode } from '../../server/tree'
import type { FoundPages } from '../canvas/find-pages'
import { useFoundPages, usePlaces, usePlaceTree } from '../places'
import { countMarkdown } from '../../shared/blocks/count'
import type { EditorMessage, EditorProps, MentionAnswer } from '../canvas/editor'
import { useSuggesting } from './suggesting'
import { useEditorExtras } from './editor-extras'
import { needsOf, othersVisiting, personMentions, type Needs } from './page-reads'
import { aboutDatabases, aboutPages, pageViewTouches, templateTouches, text as recordText, useLiveRead } from '../live-touches'
import type { LinkCard } from '../canvas/link-cards'
import type { CloudCard } from '../canvas/cloud-file'
import type { ReaderMessage, ReaderProps } from '../canvas/reader'
import type { InlineDatabase, SyncedView, TemplateChoice } from '../canvas/blocks'
import { fill, useDate, useStrings, type Strings } from '../i18n'
import { addInside, madeNow, onPageRequest } from '../navigation'
import { QuickFind } from '../quick-find'
import { useQuickDatabase } from './quick-database'
import { SharePeople, SharingHelp } from './share-people'
import { withLevel, type ShareLevel } from './share-levels'
import { errorText, readableMarkdown, useConfirm } from '../shared'
import { PublishSection } from './publish-section'
import { SpaceSettings } from './space-settings'
import { AiDialog, type AiAsk, type AiRange } from './ai-dialog'
import { CommentsPanel, threadCounts, type Anchor } from './comments-panel'
import { propertyThreads } from './row-extras'
import { useCommentMentions } from './comment-mentions'
import { UpdatesPanel } from './updates-panel'
import { AccessLabel, EditedAgo, localDay } from './page-header'
import { STARTERS, starterLanguage } from '../../shared/starter-templates'
import { VersionHistory } from './version-history'
import type { WikiState } from '../../server/wikis'
import type { CustomEmoji } from '../../server/emoji'
import { InlineDatabase as LiveDatabase, PAGE_TAB, RowProperties, type DatabaseTabs } from './database-view'
import { SourcedDatabase } from './data-sources'
import { holderOf, LinkViewDialog, placedLinked } from './linked-view'
import { NewDatabaseDialog } from './new-database'
import { PageReader } from './page-reader'
import type { ExportComment, ExportFormat } from '../exporting'
import { renderDiagram } from '../canvas/mermaid'
import { useNotionImport, type ImportProgress } from '../import-notion'
import type { Exported } from '../../server/exporting'
import type { PdfExport, PdfSize } from '../../server/pdf'
import { isNoAccess, NoAccess } from './no-access'
import { useBatched } from './batched'

const WATCHED = ['pages', 'revisions', 'links', 'assets', 'follows'] as const
const PRESENCE_SHOWN = 5
const SHOWS = ['expanded', 'popover', 'off'] as const
const TOP_HEIGHT = 360
const TOP_ROW = 90
type LinkLevel = 'read' | 'comment' | 'write'
type ShareLinkRow = { id: string; prefix: string; createdAt: string; expiresAt: string | null; revokedAt: string | null; level: LinkLevel }

const VERSIONS_SHOWN = 50
const BLOCK_ID = /^[A-Za-z0-9_-]{1,64}$/
const RESTORE_WAIT_MS = 20_000
const FIND_WAIT_MS = 150
const EDITOR_KEY = 'editor'

type Everyone = 'none' | 'view' | 'create' | 'comment' | 'edit' | 'full'
type ShareDraft = { viewers: string[]; viewerTeams: string[]; commenters: string[]; commenterTeams: string[]; contributors: string[]; contributorTeams: string[]; editors: string[]; editorTeams: string[]; rowEditors: string[]; rowEditorTeams: string[]; adders: string[]; adderTeams: string[]; ownRows: boolean; hideInSearch: boolean; everyone: Everyone }
type Panel = 'comments' | 'history' | 'details'
const NOTIFY_CHOICES = ['updates', 'all', 'replies', 'off'] as const
const NOTIFY_WORDS = { updates: 'notifyUpdates', all: 'notifyAll', replies: 'notifyReplies', off: 'notifyOff' } as const
type Copying = { title: string; children: boolean }
type BlockMove = { block: string; blocks: unknown[]; to: string | null; query: string }
type Exporting = { format: ExportFormat; children: boolean; size: PdfSize; scale: number; files: boolean; comments: boolean }
const COMMENTED_PAGES = 50
const COMMENTS_AT_ONCE = 8
type InviteLevel = 'full' | 'edit' | 'comment' | 'view'
type InviteMention = { key: string; emails: string; level: InviteLevel; message: string; place: 'page' | 'workspace' }

export const emailsIn = (text: string) => [...new Set(text.split(/[\s,;]+/).map((e) => e.trim()).filter((e) => e.includes('@')))]
type Translating = { language: string; mode: 'copy' | 'replace' }
const VERIFY_DAYS = [7, 30, 90] as const
const DAY_MS = 86_400_000

const PDF_SCALES = [50, 75, 90, 100, 110, 125, 150, 200]

export function PageView({ params }: { params: Record<string, string> }) {
  const t = useStrings()
  const me = useMe(app)
  if (!me.user) return <Page title={t.page} />
  if (me.user.role === 'visitor') return <PageReader id={params.id ?? ''} block={params.block ?? null} />
  return <MemberPageView params={params} />
}

function importProgressText(t: Strings, progress: ImportProgress): string {
  if (progress.phase === 'uploading') return progress.parts ? fill(t.notionUploading, { part: String(progress.uploaded! + 1), parts: String(progress.parts) }) : t.notionPreparing
  if (progress.phase === 'planning' || progress.total === 0) return t.notionReading
  return fill(t.notionProgress, { made: String(progress.made), filled: String(progress.filled), total: String(progress.total) })
}

function headerTrail(path: { id: string; title: string }[]): { label: string; path?: string }[] {
  const crumbs = path.map((p) => ({ label: p.title, path: `/pages/${p.id}` }))
  return crumbs.length > 6 ? [crumbs[0]!, { label: '…' }, ...crumbs.slice(-4)] : crumbs
}

export function moveTargets(nodes: PlaceNode[], from: string, t: Strings, own: string | null): TreeNode[] {
  const known = new Set(nodes.map((n) => n.id))
  const inside = new Map<string, PlaceNode[]>()
  const top: PlaceNode[] = []
  for (const n of nodes) {
    if (n.id === from || n.kind === 'database') continue
    if (n.parent && known.has(n.parent)) inside.get(n.parent)?.push(n) ?? inside.set(n.parent, [n])
    else top.push(n)
  }
  const node = (n: PlaceNode): TreeNode => ({
    id: n.id,
    label: n.id === own ? t.privateSpace : n.title,
    icon: n.kind === 'space' ? (n.private ? 'lock' : 'folder') : 'document',
    children: (inside.get(n.id) ?? []).map(node),
  })
  return top.filter((n) => n.kind === 'space').map(node)
}

function placedDatabase(data: unknown): string | null {
  const database = (data as { database?: unknown } | null)?.database
  return typeof database === 'string' && database ? database : null
}

function MemberPageView({ params }: { params: Record<string, string> }) {
  const t = useStrings()
  const date = useDate()
  const navigate = useNavigate()
  const id = params.id ?? ''
  const askedThread = /[?&]thread=([A-Za-z0-9-]{1,64})/.exec(usePath())?.[1] ?? null
  const view = useLiveRead<PageViewResult>('pageView', id ? { id } : null, WATCHED, (data, c) => pageViewTouches(id, { slug: data.page.slug, pages: [...data.path.map((p) => p.id), ...data.backlinks.map((p) => p.id), ...Object.values(data.links).map((p) => p.id)] })(c))
  const [menus, setMenus] = useState(false)
  const [wanted, setWanted] = useState<{ page: string } & Needs>({ page: id, databases: false, dates: false })
  const written = needsOf(view.data?.page.id === id ? view.data.page.body : '')
  const wants = { databases: written.databases || (wanted.page === id && wanted.databases), dates: written.dates || (wanted.page === id && wanted.dates) }
  const want = (need: keyof Needs) => setWanted((now) => ({ ...(now.page === id ? now : { databases: false, dates: false }), page: id, [need]: true }))
  const basics = useReadAction<PageBasicsResult>(app, 'pageBasics', id && !view.data ? { id } : null, { collections: [] }).data
  const customEmoji = useReadAction<{ emoji: CustomEmoji[] }>(app, 'customEmoji', {}, { collections: ['emoji'] })
  const coverFromLink = useCall('coverFromLink')
  const translate = useCall<{ id: string; mode: 'copy' | 'replace' }>('translatePage')
  const turnIntoWiki = useCall('turnIntoWiki')
  const setOwner = useCall('setPageOwner')
  const verifyPage = useCall('verifyPage')
  const unverifyPage = useCall('unverifyPage')
  const [translating, setTranslating] = useState<Translating | null>(null)
  const [undo, setUndo] = useState(0)
  const [versionsOpen, setVersionsOpen] = useState<{ start: string | null } | null>(null)
  const edit = useCall('editPage')
  const archive = useCall('archivePage')
  const revert = useCall('revertPage')
  const loadRevision = useCall<RevisionResult>('revision')
  const share = useCall('sharePage')
  const hideInSearch = useCall('setHideInSearch')
  const requestEdit = useCall('requestEditAccess')
  const setAccess = useCall('setSpaceAccess')
  const turnIntoSpace = useCall<{ id: string }>('turnIntoSpace')
  const [spaceSettings, setSpaceSettings] = useState<string | null>(null)
  const setInherit = useCall<PageViewResult['sharing']>('setInherit')
  const invite = useCall<PageViewResult['sharing'] & { invited: { id: string; name: string; guest: boolean } }>('inviteToPage')
  const [sharingHelp, setSharingHelp] = useState(false)
  const rename = useCall('renamePage')
  const restore = useCall('restorePage')
  const createDatabase = useCall<{ id: string }>('createDatabase')
  const createPage = useCall<{ id: string; slug: string }>('createPage')
  const placePages = useCall('placePages')
  const addComment = useCall('addComment')
  const reactToWords = useCall('reactToWords')
  const reactToComment = useCall('reactToComment')
  const importPage = useCall<{ id: string }>('importPage')
  const setLook = useCall('setPageLook')
  const setOptions = useCall('setPageOptions')
  const duplicate = useCall<{ id: string }>('duplicatePage')
  const favorite = useCall('favorite')
  const move = useCall('movePage')
  const moveBlocks = useCall<{ page: string }>('moveBlocks')
  const comments = useReadAction<CommentsResult>(app, 'comments', id ? { page: id } : null, { collections: ['comments'], touches: aboutPages([id]) })
  const reminders = useReadAction<{ reminders: { mention: string; remind: string; due: boolean }[] }>(app, 'reminders', id && wants.dates ? { page: id } : null, { collections: ['reminders'], touches: aboutPages([id]) })
  const setReminder = useCall('setReminder')
  const [seen, setSeen] = useState<{ page: string; databases: string[]; linked: string[] }>({ page: id, databases: [], linked: [] })
  const seenHere = seen.page === id ? seen : { databases: [], linked: [] }
  const seeDatabases = (databases: string[], linked: string[]) =>
    setSeen((now) => {
      const base = now.page === id ? now : { page: id, databases: [], linked: [] }
      const more = (have: string[], add: string[]) => [...new Set([...have, ...add])].slice(0, 50)
      return { page: id, databases: more(base.databases, databases), linked: more(base.linked, linked) }
    })
  const previews = useLiveRead<{ databases: InlineDatabase[] }>('databasePreviews', id && wants.databases ? { page: id, ...(seenHere.databases.length ? { databases: seenHere.databases } : {}), ...(seenHere.linked.length ? { linked: seenHere.linked } : {}) } : null, ['pages', 'cells', 'views'], (data, c) => (c.collection === 'pages' && recordText(c.record, 'parent') === id) || aboutDatabases(data.databases.map((d) => d.id))(c))
  const latest = useRef({ previews, reminders })
  latest.current = { previews, reminders }
  const [needed, setNeeded] = useState<{ page: string; block: string }[]>([])
  const side = useLiveRead<PageSideResult>('pageSide', id ? { page: id, extra: needed } : null, ['pages', 'suggestions', 'pageViews'], (data, c) =>
    c.collection === 'pageViews' ? othersVisiting(id, myId)(c) : c.id === id || aboutPages([id, ...data.synced.map((v) => v.page)])(c),
  )
  const templates = useLiveRead<{ templates: (TemplateChoice & { space: string | null })[] }>('templates', menus ? {} : null, ['pages'], (data, c) => templateTouches(data.templates)(c))
  const fromTemplate = useCall<{ id: string }>('fromTemplate')
  const fromStarter = useCall<{ id: string }>('fromStarter')
  const setTemplate = useCall('setTemplate')
  const exportPages = useCall<Exported>('exportPages')
  const exportPdf = useCall<PdfExport>('exportPdf')
  const [printing, setPrinting] = useState<{ id: string; name: string } | null>(null)
  const printed = useReadAction<PdfExport>(app, 'pdfExport', printing ? { id: printing.id } : null, { collections: ['pdfExports'] })
  const notion = useNotionImport()
  const [exporting, setExporting] = useState<Exporting | null>(null)
  const [picking, setPicking] = useState(false)
  const [made, setMade] = useState<{ block: string; page: string; title: string } | null>(null)
  const [turned, setTurned] = useState<{ block: string; page: string; title: string } | null>(null)
  const [aiAsk, setAiAsk] = useState<AiAsk | null>(null)
  const [aiInsert, setAiInsert] = useState<{ page: string; block: string; text: string; at: number; replace: AiRange | null } | null>(null)
  const [failed, setFailed] = useState<string[]>([])
  const [dbView, setDbView] = useState<{ page: string; view: string | null }>({ page: id, view: null })
  const [tabs, setTabs] = useState<DatabaseTabs | null>(null)
  const [viewsHere, setViewsHere] = useState<{ page: string; views: CanvasViewPlace[] }>({ page: id, views: [] })
  const openView = dbView.page === id && dbView.view ? dbView.view : (params.block ?? null)
  const [linking, setLinking] = useState<string | null>(null)
  const [newDb, setNewDb] = useState<{ block: string | null } | null>(null)
  const linkView = useCall('createView')
  const quickDatabase = useQuickDatabase(t, id, async (made) => {
    await latest.current.previews.refresh().catch(() => null)
    setMade(made)
  }, (block) => setFailed((now) => [...now, block]))
  const followPage = useCall('follow')
  const [anchor, setAnchor] = useState<Anchor | null>(null)
  const [aboutProperty, setAboutProperty] = useState<{ property: string; at: number } | null>(null)
  const [thread, setThread] = useState<string | null>(null)
  const [focus, setFocus] = useState<{ block: string; at: number } | null>(null)
  const presence = usePresence(app, id ? { collection: 'pages', id } : null)
  const members = usePeople(app, menus ? {} : { ids: [...new Set([...personMentions(view.data?.page.body ?? ''), ...(view.data?.edited?.by ? [view.data.edited.by] : []), ...presence.here, ...(side.data?.visitors ?? []).map((v) => v.person)])] })
  const myId = useMe(app).user?.id ?? null
  const [madeLink, setMadeLink] = useState<string | null>(null)
  const [linkLevel, setLinkLevel] = useState<LinkLevel>('read')
  const createLink = useCall<{ url: string }>('createShareLink')
  const revokeLink = useCall('revokeShareLink')
  const [links, setLinks] = useState<ShareLinkRow[] | null>(null)
  const { dialog, confirm } = useConfirm(t)
  const [draft, setDraft] = useState<{ title: string; summary: string; body: string } | null>(null)
  const [shown, setShown] = useState<RevisionResult | null>(null)
  const [sharing, setSharing] = useState<ShareDraft | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [copying, setCopying] = useState<Copying | null>(null)
  const [moving, setMoving] = useState<string | null | undefined>(undefined)
  const [blockMove, setBlockMove] = useState<BlockMove | null>(null)
  const [mentioned, setMentioned] = useState<MentionAnswer | null>(null)
  const [pageIn, setPageIn] = useState<{ key: string; title: string; to: string | null } | null>(null)
  const [inviteMention, setInviteMention] = useState<InviteMention | null>(null)
  const [movedBlocks, setMovedBlocks] = useState<{ blocks: string[]; at: number } | null>(null)
  const [panel, setPanel] = useState<Panel | null>(null)
  const pastOf = useReadAction<PageHistoryResult>(app, 'pageHistory', id && (panel === 'details' || panel === 'history') ? { page: id } : null, { collections: ['revisions', 'attachments'], touches: aboutPages([id]) })
  const [rowTab, setRowTab] = useState<{ page: string; tab: string } | null>(null)
  const [findAsk, setFindAsk] = useState(0)
  const [presentAsk, setPresentAsk] = useState(0)
  const [jump, setJump] = useState<{ person: string; at: number } | null>(null)
  const [unlockedFor, setUnlockedFor] = useState<string | null>(null)
  const client = useClient(app)
  const shell = useShellContext()
  const phone = shell.formFactor === 'phone'
  const open = useCall('openPage')
  const addToBrain = useCall<{ status: 'added' | 'none' }>('addToBrain')
  const attach = useCall<{ id: string }>('attachAsset')
  const previewLink = useCall<LinkCard>('previewLink')
  const [cards, setCards] = useState<LinkCard[]>([])
  const [cloudFiles, setCloudFiles] = useState<CloudCard[]>([])
  const askedCloud = useRef(new Set<string>())
  const askedCards = useRef(new Set<string>())
  const favorites = useLiveRead<PagesResult>('favorites', {}, ['favorites', 'pages'], (data, c) => c.collection === 'favorites' || aboutPages(data.pages.map((p) => p.id))(c))
  const [versions, setVersions] = useState<FileVersion[] | null>(null)
  const [restoring, setRestoring] = useState<{ page: string; file: FileRef; at: number } | null>(null)
  const [writable, setWritable] = useState(false)
  const [unsaved, setUnsaved] = useState<string | null>(null)
  const [large, setLarge] = useState(false)
  const [fresh, setFresh] = useState(0)
  const pinned = useRef<{ page: string; file: FileRef; fresh: number } | null>(null)

  const data = view.data
  const reads = !data || data.page.kind === 'space' || data.page.kind === 'database' || data.page.status !== 'active'
  const content = data?.page.content ?? null
  const writes = (data?.access ?? (basics?.id === id ? basics.access : null))?.write === true
  const suggesting = useSuggesting(data?.page ?? null, data?.access ?? null, myId, { data: side.data, refresh: side.refresh })
  const extras = useEditorExtras(data?.page ?? null, menus, { data: side.data, refresh: side.refresh })
  const assets = data?.assets
  const assetIds = (assets ?? []).map((a) => a.id).join()
  const mentionable = useCommentMentions(id)
  const places = usePlaceTree(moving !== undefined || pageIn !== null || (blockMove !== null && !blockMove.query.trim()))
  const databases = usePlaces(['database'], linking !== null)
  const blockFound = useFoundPages(blockMove?.query ?? '', ['page'], blockMove !== null)
  const [foundPages, setFoundPages] = useState<FoundPages | null>(null)
  const finding = useRef<ReturnType<typeof setTimeout> | null>(null)
  const findPages = (key: string, ask: { query?: string; ids?: string[] }) => {
    const answer = (pages: FindPagesResult['pages']) => setFoundPages({ key, pages: pages.filter((n) => n.id !== id).map((n) => ({ id: n.id, slug: n.slug, title: n.title, icon: n.icon })) })
    const go = () => void client.action<FindPagesResult>('findPages', { ...(ask.query?.trim() ? { query: ask.query.trim() } : {}), ...(ask.ids?.length ? { ids: ask.ids } : {}) }).then((res) => answer(res.pages), () => answer([]))
    if (ask.ids?.length) return go()
    if (finding.current) clearTimeout(finding.current)
    finding.current = setTimeout(go, FIND_WAIT_MS)
  }

  useEffect(() => {
    if (!reads && !content && writes) void open.run({ id }).then(() => view.refresh(), () => {})
  }, [id, reads, content === null, writes])

  useEffect(() => {
    if (id) void client.action('visit', { page: id }).catch(() => {})
  }, [id])

  const [renameAsked, setRenameAsked] = useState(false)
  const [backlinksOpen, setBacklinksOpen] = useState(true)
  useEffect(() => onPageRequest(id, (kind) => (kind === 'move' ? setMoving(null) : setRenameAsked(true))), [id])
  const lockedNow = data?.page.locked === true
  useEffect(() => {
    if (!lockedNow) setUnlockedFor(null)
  }, [lockedNow])
  useEffect(() => {
    if (!renameAsked || view.data?.page.id !== id) return
    setRenaming(view.data.page.title)
    setRenameAsked(false)
  }, [renameAsked, view.data, id])

  useEffect(() => {
    setAiAsk(null)
    setAiInsert(null)
  }, [id])

  useEffect(() => {
    if (panel !== 'history' || reads || !content) return
    let live = true
    void client.files.versions({ collection: 'pages', id, field: 'content' }).then(
      (list) => live && setVersions(list),
      () => live && setVersions([]),
    )
    return () => {
      live = false
    }
  }, [panel, id, reads, content?.id])

  useEffect(() => {
    setRestoring(null)
    setWritable(false)
    setLarge(false)
    setAnchor(null)
    setThread(null)
    setFocus(null)
    setBlockMove(null)
    setMovedBlocks(null)
    setNeeded([])
    setMentioned(null)
    setPageIn(null)
    setInviteMention(null)
  }, [id])

  useEffect(() => {
    if (!askedThread) return
    setAnchor(null)
    setThread(askedThread)
    setPanel('comments')
  }, [id, askedThread])

  const linkedBlock = params.block ?? null
  useEffect(() => {
    if (linkedBlock) setFocus({ block: linkedBlock, at: Date.now() })
  }, [id, linkedBlock])

  const sharingOpen = sharing !== null
  const linksAllowed = view.data?.sharing.mayShare === true && view.data.page.status === 'active'
  const publishing = useReadAction<{ membersPublish: boolean; admin: boolean }>(app, 'publishSettings', sharingOpen && linksAllowed ? {} : null, { collections: ['settings'] }).data
  const mayMakeLinks = !publishing || publishing.membersPublish || publishing.admin
  const loadLinks = () => client.action<{ links: ShareLinkRow[] }>('shareLinks', { page: id }).then((res) => setLinks(res.links), () => setLinks([]))
  useEffect(() => {
    setMadeLink(null)
    setLinks(null)
    if (sharingOpen && linksAllowed) void loadLinks()
  }, [sharingOpen, linksAllowed, id])

  useEffect(() => {
    if (!restoring) return
    const timer = setTimeout(() => setRestoring((now) => (now === restoring ? null : now)), RESTORE_WAIT_MS)
    return () => clearTimeout(timer)
  }, [restoring])

  const asked = restoring?.page === id ? restoring : null
  const page = data?.page
  const look = data?.look
  const basicsHere = basics?.id === id ? basics : null
  const known = (page?.id === id ? page : null) ?? basicsHere
  const shownLook = (page?.id === id ? look : null) ?? basicsHere?.look
  const justMade = useMemo(() => madeNow.has(id), [id])
  useEffect(() => {
    madeNow.delete(id)
  }, [id])
  const pageChoices = useMemo(() => Object.entries(data?.links ?? {}).flatMap(([slug, l]) => (l.status === 'active' && l.id !== id ? [{ id: l.id, slug, title: l.title, icon: l.icon }] : [])), [data?.links, id])
  const peopleChoices = useMemo(() => members.people.map((p) => ({ id: p.id, name: p.name })), [members.people])
  const editorProps = useMemo<EditorProps>(
    () => ({
      pages: pageChoices,
      found: foundPages,
      restore: asked ? { file: asked.file.id, at: asked.at } : null,
      head: { title: known?.title ?? '', icon: shownLook?.icon ?? null, iconImage: shownLook?.iconImage?.id ?? null, cover: shownLook?.cover?.id ?? null, coverY: shownLook?.coverY ?? null, emoji: (customEmoji.data?.emoji ?? []).map((e) => ({ id: e.id, name: e.name, file: e.file.id })), mayChange: writes && known?.locked === false, fresh: justMade },
      undo,
      present: presentAsk,
      jump,
      fullWidth: known?.fullWidth ?? false,
      smallText: known?.smallText ?? false,
      font: known?.font ?? 'default',
      floatingToc: known?.floatingToc ?? true,
      inlineComments: known?.inlineComments ?? true,
      locked: (known?.locked ?? true) && unlockedFor !== id,
      databases: previews.data?.databases ?? [],
      made,
      turned,
      unplaced: writes ? data?.children.filter((c) => c.unplaced).map((c) => ({ id: c.id, title: c.title })) : [],
      failed,
      aiInsert,
      people: peopleChoices,
      reminders: reminders.data?.reminders ?? [],
      threads: threadCounts(comments.data?.comments ?? []),
      wordReactions: (comments.data?.onWords ?? []).map((w) => ({ id: w.id, block: w.block, quote: { quote: w.quote ?? '', at: w.offset, endBlock: w.endBlock, endQuote: w.endQuote, span: w.span }, reactions: w.reactions.map(({ emoji, count, mine }) => ({ emoji, count, mine })) })),
      focus,
      moved: movedBlocks,
      page: id,
      synced: (side.data?.synced ?? []) as SyncedView[],
      templates: (templates.data?.templates ?? []).map(({ id: tid, title, icon }) => ({ id: tid, title, icon })),
      cards,
      cloudFiles,
      mayShare: data?.sharing.mayShare === true && data.page.status === 'active',
      mentioned,
      ...suggesting.props,
      ...extras.props,
      trail: data ? [...data.path, { id: data.page.id, title: data.page.title, icon: data.page.icon }] : [],
    }),
    [data?.path, data?.page.id, data?.page.title, side.data, templates.data, pageChoices, foundPages, id, asked, known?.title, shownLook?.icon, shownLook?.iconImage?.id, shownLook?.cover?.id, writes, justMade, known?.fullWidth, known?.smallText, known?.font, known?.floatingToc, known?.inlineComments, known?.locked, previews.data, made, turned, data?.children, failed, aiInsert, peopleChoices, comments.data, focus, reminders.data, movedBlocks, cards, cloudFiles, mentioned, shownLook?.coverY, customEmoji.data, undo, presentAsk, jump, unlockedFor, extras.props],
  )
  const emojiFiles = (customEmoji.data?.emoji ?? []).map((e) => e.file)
  const editorFiles = useMemo(() => [...(assets ?? []), ...emojiFiles, ...(asked ? [asked.file] : [])], [assetIds, asked, emojiFiles.map((f) => f.id).join()])
  const sentProps = useBatched(editorProps, `${id}:${fresh}:${known?.content?.id ?? ''}`)
  const earlyMessages = useRef<{ page: string; message: EditorMessage }[]>([])
  const onEditorNow = useRef<((message: EditorMessage) => void) | null>(null)
  useEffect(() => {
    const handle = onEditorNow.current
    if (!data || !handle) return
    const waiting = earlyMessages.current.splice(0)
    for (const early of waiting) if (early.page === data.page.id) handle(early.message)
  }, [data?.page.id])

  const savePdf = async (file: FileRef, name: string) => {
    try {
      const target = await saveFileDialog({ name, title: t.exportPdfTitle })
      if (!target) return
      const pdf = await (await client.files.download(file.id)).arrayBuffer()
      await client.files.save(new Blob([pdf], { type: 'application/pdf' }), target)
      void notify(t.exported)
    } catch (err) {
      void notify(errorText(err, t))
    }
  }

  useEffect(() => {
    const state = printed.data
    if (!printing || !state || state.id !== printing.id || state.status === 'rendering') return
    setPrinting(null)
    if (state.status === 'done' && state.file) void savePdf(state.file, printing.name)
    else void notify(state.error ?? t.exportPdfFailed)
  }, [printed.data, printing])

  const onEarly = (message: EditorMessage) => {
    if (message.type === 'menus') return setMenus(true)
    if (message.type === 'findPages') return findPages(message.key, message)
    if (message.type === 'databases') {
      seeDatabases(message.databases ?? [], message.linked ?? [])
      return want('databases')
    }
    earlyMessages.current.push({ page: id, message })
  }

  if (!data || !page) {
    const early = !view.error && basicsHere && basicsHere.status === 'active' && basicsHere.kind !== 'space' && basicsHere.kind !== 'database' ? basicsHere.content : null
    if (early && pinned.current?.page !== id) pinned.current = { page: id, file: early, fresh }
    const opening = early && pinned.current?.page === id ? pinned.current.file : null
    const database = !view.error && basicsHere?.status === 'active' && basicsHere.kind === 'database' ? basicsHere.id : null
    const earlyRun = async (call: () => Promise<unknown>, done?: string) => {
      try {
        await call()
        if (done) void notify(done)
      } catch (err) {
        void notify(errorText(err, t))
      }
    }
    return (
      <Page title={t.page} width={opening || database ? 'full' : undefined} actions={opening ? <></> : undefined}>
        <QuickFind />
        {view.error && id && isNoAccess(view.error) ? <NoAccess page={id} /> : view.error ? <Banner tone="danger">{errorText(view.error, t)}</Banner> : null}
        {opening ? (
          <Canvas<EditorProps, EditorMessage>
            key={EDITOR_KEY}
            entry="editor"
            autoFocus={justMade}
            fill
            seamless
            label={t.page}
            document={{ collection: 'pages', record: id, field: 'content', file: opening }}
            props={sentProps}
            files={editorFiles}
            saveTo={{ collection: 'assets', field: 'file' }}
            onMessage={onEarly}
            onOpened={(opened) => setWritable(opened.writable)}
          />
        ) : null}
        {database ? <SourcedDatabase database={database} run={earlyRun} viewId={openView} onViewId={(to) => setDbView({ page: database, view: to })} onTabs={setTabs} /> : null}
      </Page>
    )
  }
  const active = page.status === 'active'
  const favored = (favorites.data?.pages ?? []).some((p) => p.id === page.id)
  const others = presence.here.filter((p) => p !== myId)
  const lately = (side.data?.visitors ?? []).filter((v) => !others.includes(v.person))
  const lockedHere = page.locked && unlockedFor !== page.id
  const lockable = active && page.kind !== 'space' && page.kind !== 'database'
  const space = page.kind === 'space'
  const own = data.sharing.own && space
  const mayChange = data.access.write
  const ownEveryone = space && !data.sharing.private && data.admin
  const inherited = !space && page.kind !== 'row' ? data.sharing.inherited : null
  const narrowed = inherited !== null && data.sharing.restricted
  const everyoneHere = ownEveryone || (!space && data.sharing.mayShare)
  if (reads) pinned.current = null
  else if (content && (pinned.current?.page !== page.id || pinned.current.fresh !== fresh)) pinned.current = { page: page.id, file: content, fresh }
  const editing = !reads && pinned.current?.page === page.id ? pinned.current.file : null
  const reading = !editing && !active && page.kind !== 'space' && page.kind !== 'database' ? page.content ?? null : null
  const title = own ? t.privateSpace : page.title

  const reopen = async () => {
    await view.refresh()
    setFresh((n) => n + 1)
  }

  const run = async (call: () => Promise<unknown>, done?: string, rewrites = false) => {
    try {
      await call()
      if (done) void notify(done)
      if (rewrites) await reopen()
      else await view.refresh()
    } catch (err) {
      void notify(errorText(err, t))
    }
  }

  const save = async () => {
    if (!draft) return
    if (!draft.body.trim()) {
      void notify(t.bodyRequired)
      return
    }
    await run(() => edit.run({ id: page.id, title: draft.title, summary: draft.summary, body: draft.body }), t.saved, true)
    setDraft(null)
  }

  const placed = async (file: FileRef) => (await attach.run({ page: page.id, file })).id

  const onEditor = (message: EditorMessage) => {
    if (message.type === 'menus') return setMenus(true)
    if (message.type === 'findPages') return findPages(message.key, message)
    if (message.type === 'databases') {
      seeDatabases(message.databases ?? [], message.linked ?? [])
      return want('databases')
    }
    if (message.type === 'createDatabase' || message.type === 'linkView' || message.type === 'tableToDatabase') want('databases')
    if (message.type === 'setReminder') want('dates')
    if (suggesting.message(message)) return
    if (extras.message(message)) return
    if (message.type === 'open') {
      const to = data.links[message.slug]?.id
      if (to) navigate(`/pages/${to}`)
      else void client.action<FindPagesResult>('findPages', { slugs: [message.slug], kinds: ['page', 'database', 'space'] }).then((res) => res.pages[0] && navigate(`/pages/${res.pages[0].id}`), () => {})
    } else if (message.type === 'asset') void run(() => attach.run({ page: page.id, file: message.file }))
    else if (message.type === 'missing') void view.refresh()
    else if (message.type === 'preview') {
      const url = message.url
      if (askedCards.current.has(url) || !writes) return
      askedCards.current.add(url)
      void previewLink.run({ page: page.id, url }).then(
        (card) => {
          setCards((now) => [...now.filter((c) => c.url !== url), { ...card, url }].slice(-50))
          void view.refresh()
        },
        () => {},
      )
    }
    else if (message.type === 'cloudFile') {
      const url = message.url
      if (askedCloud.current.has(url)) return
      askedCloud.current.add(url)
      void client.action<CloudCard>('remoteFile', { url }).then(
        (card) => setCloudFiles((now) => [...now.filter((c) => c.url !== url), { ...card, url }].slice(-50)),
        () => askedCloud.current.delete(url),
      )
    }
    else if (message.type === 'tooLarge') setLarge(message.large)
    else if (message.type === 'unsaved') {
      setUnsaved(message.text)
      void reopen()
    } else if (message.type === 'title') void run(() => rename.run({ id: page.id, title: message.title }))
    else if (message.type === 'icon') void run(() => setLook.run({ id: page.id, icon: message.icon }))
    else if (message.type === 'iconFile') void run(async () => setLook.run({ id: page.id, iconImage: await placed(message.file) }))
    else if (message.type === 'coverFile') void run(async () => setLook.run({ id: page.id, cover: await placed(message.file) }))
    else if (message.type === 'removeCover') void run(() => setLook.run({ id: page.id, removeCover: true }))
    else if (message.type === 'coverY') void run(() => setLook.run({ id: page.id, coverY: message.y }))
    else if (message.type === 'coverLink') void run(() => coverFromLink.run({ page: page.id, url: message.url }))
    else if (message.type === 'manageEmoji') navigate('/emoji')
    else if (message.type === 'openPage') navigate(`/pages/${message.id}`)
    else if (message.type === 'find') setFindAsk(Date.now())
    else if (message.type === 'jumped') {
      if (!message.found) void notify(t.notInText)
    }
    else if (message.type === 'blockLink' || message.type === 'pageLink') {
      const block = message.type === 'blockLink' && BLOCK_ID.test(message.block) ? message.block : null
      if (message.type === 'blockLink' && !block) return
      void notify({ message: block ? t.blockLinkReady : t.pageLinkReady, links: [{ label: t.copyLink, share: { path: block ? `/pages/${page.id}/${block}` : `/pages/${page.id}`, title: page.title } }] })
    }
    else if (message.type === 'mentionPage') {
      if (message.pick) setPageIn({ key: message.key, title: message.title, to: null })
      else void mentionNewPage(message.key, page.id, message.title)
    }
    else if (message.type === 'inviteMention') setInviteMention({ key: message.key, emails: '', level: 'edit', message: '', place: 'page' })
    else if (message.type === 'moveBlock') setBlockMove({ block: message.block, blocks: message.blocks, to: null, query: '' })
    else if (message.type === 'setReminder') {
      const { type: _type, ...ask } = message
      void run(async () => {
        await setReminder.run({ page: page.id, ...ask })
        await latest.current.reminders.refresh()
      })
    }
    else if (message.type === 'ai') setAiAsk({ block: message.block, selection: message.selection, anchor: message.anchor, ...(message.mode ? { mode: message.mode } : {}), ...(message.instruction ? { instruction: message.instruction } : {}), ...(message.question ? { question: message.question } : {}) })
    else if (message.type === 'import') void (message.kind === 'notion' ? importNotion() : bringIn())
    else if (message.type === 'aiDropped') void notify(t.aiNotInserted)
    else if (message.type === 'aiPlaced') {
      if (!message.replaced) void notify(t.aiNotReplaced)
    }
    else if (message.type === 'comment') {
      setThread(null)
      setAnchor({ block: message.block, quote: message.quote, at: message.at ?? null, endBlock: message.endBlock ?? null, endQuote: message.endQuote ?? null, span: message.span ?? null })
      setPanel('comments')
    } else if (message.type === 'reactWords') {
      const { emoji, block, quote, at, endBlock, endQuote, span } = message
      void run(async () => {
        await reactToWords.run({ page: page.id, block, emoji, quote, ...(at === null ? {} : { offset: at }), ...(endBlock ? { endBlock, endQuote: endQuote ?? '' } : {}), ...(span ? { span } : {}) })
        await comments.refresh()
      })
    } else if (message.type === 'react') {
      const { comment, emoji } = message
      void run(async () => {
        await reactToComment.run({ id: comment, emoji })
        await comments.refresh()
      })
    } else if (message.type === 'thread') {
      const open = (comments.data?.comments ?? []).filter((c) => !c.thread && c.block === message.block && !c.resolved)
      setAnchor(null)
      setThread(open.length === 1 ? open[0]!.id : null)
      setPanel('comments')
    }
    else if (message.type === 'createDatabase') {
      const block = message.block
      setFailed((now) => now.filter((b) => b !== block))
      if (message.view || message.full) void quickDatabase(block, message.view ?? null)
      else setNewDb({ block })
    }
    else if (message.type === 'linkView') setLinking(message.block)
    else if (message.type === 'blockToPage') {
      const { block, body } = message
      const title = message.title || t.untitled
      void (async () => {
        try {
          const created = await createPage.run({ parent: page.id, title })
          if (body.trim()) await edit.run({ id: created.id, body })
          setTurned({ block, page: created.id, title })
        } catch (err) {
          void notify(errorText(err, t))
        }
      })()
    }
    else if (message.type === 'placed') {
      if (message.pages.length) void placePages.run({ parent: page.id, pages: message.pages }).then(() => view.refresh(), () => {})
    }
    else if (message.type === 'createSubpage') {
      const block = message.block
      setFailed((now) => now.filter((b) => b !== block))
      void (async () => {
        try {
          const created = await createPage.run({ parent: page.id, title: t.untitled })
          setMade({ block, page: created.id, title: t.untitled })
        } catch (err) {
          setFailed((now) => [...now, block])
          void notify(errorText(err, t))
        }
      })()
    }
    else if (message.type === 'syncedNeeded') {
      const refs = message.refs
      setNeeded((now) => {
        const next = refs.reduce((list, ref) => (list.some((r) => r.page === ref.page && r.block === ref.block) ? list : [...list, ref]), now)
        return next === now ? now : next.slice(-20)
      })
    } else if (message.type === 'fromTemplate') void startFromTemplate(message.template, page.id)
    else if (message.type === 'restored' && restoring?.at === message.at) {
      setRestoring(null)
      void notify(message.ok ? t.reverted : t.versionFailed)
    }
  }

  const mentionNewPage = async (key: string, parent: string, title: string) => {
    try {
      const made = await createPage.run({ parent, title })
      setMentioned({ key, mentions: [{ type: 'pageMention', slug: made.slug, label: title }] })
      setPageIn(null)
    } catch (err) {
      void notify(errorText(err, t))
    }
  }

  const inviteAndMention = async () => {
    if (!inviteMention || inviteMention.place !== 'page') return
    const invited: { id: string; name: string }[] = []
    for (const email of emailsIn(inviteMention.emails)) {
      try {
        const done = await invite.run({ page: page.id, email, level: inviteMention.level })
        invited.push({ id: done.invited.id, name: done.invited.name })
      } catch (err) {
        void notify(`${email}: ${errorText(err, t)}`)
      }
    }
    if (!invited.length) return
    const said = inviteMention.message.trim()
    if (said) await run(() => addComment.run({ page: page.id, text: `${invited.map((p) => `@[${p.name.replace(/[\[\]]/g, '')}](person:${p.id})`).join(' ')} ${said}` }))
    setMentioned({ key: inviteMention.key, mentions: invited.map((p) => ({ type: 'personMention', id: p.id, label: p.name })) })
    setInviteMention(null)
    await view.refresh()
  }

  const startFromTemplate = async (template: string, parent: string) => {
    try {
      const today = new Date()
      const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
      const made = await fromTemplate.run({ template, parent, today: day })
      void notify(t.fromTemplateMade)
      navigate(`/pages/${made.id}`)
    } catch (err) {
      void notify(errorText(err, t))
    }
  }

  const saveSharing = async () => {
    if (!sharing) return
    const { everyone: chosen, hideInSearch: hidden, rowEditors, rowEditorTeams, adders, adderTeams, ownRows, ...lists } = sharing
    const everyone = chosen === 'create' ? 'none' : chosen
    await run(() => share.run({ id: page.id, ...lists, ...(page.kind === 'database' ? { rowEditors, rowEditorTeams, adders, adderTeams, ownRows, everyoneCreates: chosen === 'create' } : {}), ...(!space && everyone !== data.sharing.everyone ? { everyone } : {}) }), t.shared)
    if (hidden !== data.sharing.hideInSearch) await run(() => hideInSearch.run({ id: page.id, hidden }))
    if (ownEveryone && everyone !== data.sharing.everyone) await run(() => setAccess.run({ id: page.id, access: everyone }))
    setSharing(null)
  }

  const bringIn = async () => {
    const [file] = (await openFileDialog({ title: t.importPick, accept: ['.md', '.markdown', '.txt', '.docx', '.pdf'] })) ?? []
    if (!file) return
    try {
      const made = await importPage.run({ parent: page.id, file: file.id })
      void notify(t.imported)
      navigate(`/pages/${made.id}`)
    } catch (err) {
      void notify(errorText(err, t))
    }
  }

  const shaped = async (exported: Exported, choice: Exporting): Promise<Exported> => {
    const { withComments, withoutFiles } = await import('../exporting')
    const bare = choice.files ? exported : withoutFiles(exported)
    if (!choice.comments) return bare
    const pages = bare.pages.slice(0, COMMENTED_PAGES)
    const read: { comments: ExportComment[] }[] = []
    for (let i = 0; i < pages.length; i += COMMENTS_AT_ONCE) read.push(...(await Promise.all(pages.slice(i, i + COMMENTS_AT_ONCE).map((p) => client.action<{ comments: ExportComment[] }>('comments', { page: p.id }).catch(() => ({ comments: [] }))))))
    const found = new Map<string, ExportComment[]>(pages.map((p, i) => [p.id, read[i]!.comments]))
    const authors = [...new Set([...found.values()].flat().flatMap((c) => (c.author ? [c.author] : [])))]
    const named = new Map((authors.length ? await client.people({ ids: authors }).catch(() => []) : []).map((p) => [p.id, p.name]))
    return withComments(bare, found, { heading: t.comments, someone: t.someone, name: (id) => named.get(id) ?? members.name(id), date })
  }

  const startPdf = async (choice: Exporting) => {
    const exported = await shaped(await exportPages.run({ page: page.id, children: choice.children, fileIds: true }), choice)
    const { fileName, printable } = await import('../exporting')
    const doc = await printable(exported, (source) => renderDiagram(source, false))
    const name = fileName(page.title)
    const source = await client.files.upload(new Blob([doc.html], { type: 'text/html' }), { collection: 'pdfExports', field: 'source', name: `${name}.html` })
    const started = await exportPdf.run({ page: page.id, source, files: doc.files, size: choice.size, scale: choice.scale })
    setPrinting({ id: started.id, name: `${name}.pdf` })
    setExporting(null)
    void notify(t.exportPdfStarted)
  }

  const exportPage = async () => {
    if (!exporting) return
    try {
      if (exporting.format === 'pdf') {
        await startPdf(exporting)
        return
      }
      const exported = await shaped(await exportPages.run({ page: page.id, children: exporting.children }), exporting)
      const { pack } = await import('../exporting')
      const packed = await pack(exported, exporting.format, async (file) => new Uint8Array(await (await client.files.download(file)).arrayBuffer()), (source) => renderDiagram(source, false))
      const target = await saveFileDialog({ name: packed.name, title: t.exportTitle })
      if (!target) return
      const copy = new Uint8Array(packed.bytes.byteLength)
      copy.set(packed.bytes)
      await client.files.save(new Blob([copy.buffer], { type: packed.type }), target)
      setExporting(null)
      void notify(t.exported)
    } catch (err) {
      void notify(errorText(err, t))
    }
  }

  const imported = async (done: Awaited<ReturnType<typeof notion.start>>) => {
    if (!done) return
    if (done.phase === 'done') {
      notion.clear()
      void notify(fill(t.notionImported, { count: String(done.made) }))
      if (done.skipped?.length) void notify(fill(t.notionSkipped, { names: done.skipped.join(', ') }))
    }
    await view.refresh()
  }
  const importNotion = async () => imported(await notion.start(page.id))
  const goOn = async (id: string) => imported(await notion.resume(id))
  const dropImport = async (id: string) => {
    try {
      await notion.discard(id)
      void notify(t.notionDiscarded)
      await view.refresh()
    } catch (err) {
      void notify(errorText(err, t))
    }
  }

  const makeCopy = async () => {
    if (!copying?.title.trim()) return
    try {
      const made = await duplicate.run({ id: page.id, title: copying.title, children: copying.children })
      setCopying(null)
      void notify(t.duplicated)
      navigate(`/pages/${made.id}`)
    } catch (err) {
      void notify(errorText(err, t))
    }
  }

  const moveInto = async () => {
    if (!moving) return
    await run(() => move.run({ id: page.id, parent: moving }), t.moved)
    setMoving(undefined)
  }

  const blockMatches = blockFound.filter((n) => n.kind === 'page' && n.id !== page.id)
  const blockTarget = blockMove?.to ? ([...blockMatches, ...places.nodes].find((n) => n.id === blockMove.to && n.kind === 'page' && n.id !== page.id) ?? null) : null
  const moveBlockTo = async () => {
    if (!blockMove || !blockTarget) return
    const { block, blocks } = blockMove
    try {
      await moveBlocks.run({ from: page.id, to: blockTarget.id, blocks })
      setMovedBlocks({ blocks: [block], at: Date.now() })
      setBlockMove(null)
      void notify({ message: fill(t.blockMoved, { title: blockTarget.title }), action: t.goToPage }).then((pressed) => {
        if (pressed === 'action') navigate(`/pages/${blockTarget.id}`)
      })
    } catch (err) {
      void notify(errorText(err, t))
    }
  }

  const makeLink = async () => {
    try {
      const made = await createLink.run({ page: page.id, level: linkLevel })
      setMadeLink(made.url)
      await loadLinks()
    } catch (err) {
      void notify(errorText(err, t))
    }
  }

  const linkLevelName = (level: LinkLevel) => (level === 'write' ? t.everyone_edit : level === 'comment' ? t.everyone_comment : t.everyone_view)

  const endLink = (linkId: string) =>
    confirm({
      text: t.revokeLinkConfirm,
      confirm: t.revokeLink,
      danger: true,
      run: async () => {
        try {
          await revokeLink.run({ id: linkId, page: id })
          await loadLinks()
        } catch (err) {
          void notify(errorText(err, t))
        }
      },
    })

  const saveName = async () => {
    if (!renaming?.trim()) return
    await run(() => rename.run({ id: page.id, title: renaming }), t.renamed)
    setRenaming(null)
  }

  const draftOf = (s: PageViewResult['sharing']): ShareDraft => ({ viewers: s.viewers, viewerTeams: s.viewerTeams, commenters: s.commenters, commenterTeams: s.commenterTeams, contributors: s.contributors.filter((p) => !s.rowEditors.includes(p)), contributorTeams: s.contributorTeams.filter((p) => !s.rowEditorTeams.includes(p)), editors: s.editors, editorTeams: s.editorTeams, rowEditors: s.rowEditors, rowEditorTeams: s.rowEditorTeams, adders: s.adders, adderTeams: s.adderTeams, ownRows: s.ownRows, hideInSearch: s.hideInSearch, everyone: s.everyoneCreates && s.everyone === 'none' ? 'create' : s.everyone })

  const changeInherit = (inherit: boolean) =>
    confirm({
      text: inherit ? t.restoreInheritedConfirm : fill(t.removeInheritedConfirm, { place: inherited?.from?.title ?? '' }),
      confirm: inherit ? t.restoreInherited : t.removeInherited,
      danger: !inherit,
      run: async () => {
        try {
          setSharing(draftOf(await setInherit.run({ id: page.id, inherit })))
          await view.refresh()
        } catch (err) {
          void notify(errorText(err, t))
        }
      },
    })

  const sendInvites = async (emails: string[], level: ShareLevel) => {
    for (const email of emails) {
      try {
        const done = await invite.run({ page: page.id, email, level })
        setSharing((now) => (now ? withLevel(now, done.invited.id, false, level) : draftOf(done)))
        void notify(fill(done.invited.guest ? t.guestInvited : t.memberAdded, { name: done.invited.name }))
      } catch (err) {
        void notify(`${email}: ${errorText(err, t)}`)
      }
    }
    await view.refresh()
  }

  const openSharing = () => setSharing(draftOf(data.sharing))

  const newDatabase = () => setNewDb({ block: null })
  const inlineDatabase = (block: string) =>
    void (async () => {
      try {
        const created = await createDatabase.run({ parent: page.id, title: t.untitledDatabase, tags: t.tagsProperty })
        await previews.refresh()
        setMade({ block, page: created.id, title: t.untitledDatabase })
      } catch (err) {
        setFailed((now) => [...now, block])
        void notify(errorText(err, t))
      }
    })()

  const more = (choice: string) => {
    if (suggesting.select(choice)) return
    if (choice === 'inside') void addInside(page.id)
    if (choice === 'database') newDatabase()
    if (choice === 'import') void bringIn()
    if (choice === 'export') setExporting({ format: 'markdown', children: false, size: 'A4', scale: 100, files: true, comments: false })
    if (choice === 'brain') {
      void (async () => {
        try {
          const res = await addToBrain.run({ page: page.id })
          void notify(res.status === 'none' ? t.noBrain : t.addedToBrain)
        } catch (err) {
          void notify(errorText(err, t))
        }
      })()
    }
    if (choice === 'notion') void importNotion()
    if (choice === 'template') void run(() => setTemplate.run({ page: page.id, on: !page.template }), page.template ? t.templateOff : t.templateOn)
    if (choice === 'fromTemplate') {
      setMenus(true)
      setPicking(true)
    }
    if (choice === 'share') openSharing()
    if (choice === 'rename') setRenaming(page.title)
    if (choice === 'editText') setDraft({ title: page.title, summary: page.summary, body: page.body })
    if (choice === 'details') setPanel('details')
    if (choice === 'history') setPanel('history')
    if (choice === 'versions') setVersionsOpen({ start: null })
    if (choice === 'undo') setUndo((n) => n + 1)
    if (choice === 'translate') setTranslating({ language: '', mode: 'copy' })
    if (choice === 'wiki') void run(() => turnIntoWiki.run({ page: page.id, on: !page.wiki, ...(page.wiki ? {} : { database: true, names: { owner: t.wikiOwner, verification: t.wikiVerification, edited: t.wikiEdited, all: t.wikiAllPages, mine: t.wikiMyPages, verified: t.wikiVerified } }) }), page.wiki ? t.wikiOff : t.wikiOn)
    if (choice === 'duplicate') setCopying({ title: fill(t.copyOf, { title: page.title }).slice(0, 300), children: false })
    if (choice === 'move') setMoving(null)
    if (choice.startsWith('notify:')) {
      const level = choice.slice(7)
      void run(() => followPage.run({ page: page.id, on: level !== 'off', ...(level === 'updates' || level === 'replies' ? { level } : level === 'all' ? { level: 'comments' } : {}) }))
    }
    if (choice === 'fullWidth') void run(() => setOptions.run({ id: page.id, fullWidth: !page.fullWidth }))
    if (choice === 'smallText') void run(() => setOptions.run({ id: page.id, smallText: !page.smallText }))
    if (choice === 'floatingToc') void run(() => setOptions.run({ id: page.id, floatingToc: !page.floatingToc }))
    if (choice === 'inlineComments') void run(() => setOptions.run({ id: page.id, inlineComments: !page.inlineComments }))
    if (choice.startsWith('font:')) void run(() => setOptions.run({ id: page.id, font: choice.slice(5) }))
    if (choice.startsWith('backlinks:')) void run(() => setOptions.run({ id: page.id, showBacklinks: choice.slice(10) }))
    if (choice.startsWith('discussions:')) void run(() => setOptions.run({ id: page.id, showDiscussions: choice.slice(12) }))
    if (choice === 'lock') void run(() => setOptions.run({ id: page.id, locked: !page.locked }), page.locked ? t.unlocked : t.lockedDone)
    if (choice === 'present') setPresentAsk(Date.now())
    if (choice === 'deleted') navigate(`/deleted/${page.id}`)
    if (choice === 'spaceSettings') setSpaceSettings(page.id)
    if (choice === 'turnIntoSpace') confirm({ text: fill(t.turnIntoSpaceConfirm, { title: page.title }), confirm: t.turnIntoSpace, run: () => run(async () => navigate(`/pages/${(await turnIntoSpace.run({ id: page.id })).id}`), t.turnedIntoSpace) })
    if (choice === 'delete') confirm({ text: t.archiveConfirm, confirm: t.archive, danger: true, run: () => run(() => archive.run({ id: page.id })) })
  }

  const translateNow = async () => {
    const ask = translating
    if (!ask?.language.trim()) return
    try {
      const done = await translate.run({ page: page.id, language: ask.language.trim(), mode: ask.mode })
      setTranslating(null)
      void notify(t.translated)
      if (done.mode === 'copy') navigate(`/pages/${done.id}`)
      else await reopen()
    } catch (err) {
      void notify(errorText(err, t))
    }
  }

  const editedName = data.edited?.by ? members.people.find((p) => p.id === data.edited?.by)?.name ?? null : null
  const edited = data.edited ? (editedName ? fill(t.editedBy, { when: date(data.edited.at), name: editedName }) : fill(t.editedAt, { when: date(data.edited.at) })) : null
  const counted = countMarkdown(page.body).words
  const pageFooter = [edited, fill(counted === 1 ? t.pageOneWord : t.pageWords, { n: counted })].filter((line): line is string => Boolean(line))

  const otherTab = page.kind === 'row' && rowTab?.page === page.id && rowTab.tab !== PAGE_TAB ? rowTab.tab : null
  const notifyItems = NOTIFY_CHOICES.map((level) => ({ id: `notify:${level}`, label: t[NOTIFY_WORDS[level]], checked: data.notify === level }))

  const pageMenu: MenuEntry[] = space
    ? [
        { id: 'import', label: t.importFile, icon: 'upload' },
        ...(mayChange ? [{ id: 'notion', label: t.importNotion, icon: 'upload' }, { id: 'fromTemplate', label: t.newFromTemplate, icon: 'copy' }] : []),
        ...(mayChange ? [{ id: 'database', label: t.newDatabase, icon: 'sheet' }] : []),
        { id: 'details', label: t.pageDetails, icon: 'list' },
        { id: 'history', label: t.history, icon: 'history' },
        ...(own ? [] : [{ id: 'rename', label: t.rename, icon: 'edit' }]),
        ...(own ? [] : [{ id: 'spaceSettings', label: t.spaceSettings, icon: 'users' }]),
        { id: 'deleted', label: t.showDeletedPages, icon: 'trash' },
        ...(own || page.defaultSpace ? [] : [{ type: 'separator' as const }, { id: 'delete', label: t.archive, icon: 'trash', tone: 'danger' as const }]),
      ]
    : [
        ...(mayChange
          ? [
              {
                id: 'appearance',
                label: t.appearance,
                icon: 'layout' as const,
                items: [
                  { type: 'group' as const, label: t.font, items: (['default', 'serif', 'mono'] as const).map((f) => ({ id: `font:${f}`, label: t[`font_${f}`], checked: (page.font ?? 'default') === f })) },
                  { id: 'smallText', label: t.smallText, icon: 'type' as const, checked: page.smallText },
                  { id: 'fullWidth', label: t.fullWidth, icon: 'layout' as const, checked: page.fullWidth },
                  ...(page.kind === 'database'
                    ? []
                    : [
                        { type: 'group' as const, label: t.backlinksShown, items: SHOWS.map((v) => ({ id: `backlinks:${v}`, label: t[`shown_${v}`], checked: page.showBacklinks === v })) },
                        { type: 'group' as const, label: t.discussionsShown, items: SHOWS.map((v) => ({ id: `discussions:${v}`, label: t[`shown_${v}`], checked: page.showDiscussions === v })) },
                        { id: 'floatingToc', label: t.floatingToc, icon: 'list' as const, checked: page.floatingToc },
                        { id: 'inlineComments', label: t.inlineComments, icon: 'message' as const, checked: page.inlineComments },
                      ]),
                ],
              },
              { id: 'lock', label: t.lockPage, icon: 'lock', checked: page.locked },
              { type: 'separator' as const },
              ...(page.kind === 'database' || page.kind === 'row' ? [] : [{ id: 'inside', label: t.newPage, icon: 'add' }, { id: 'fromTemplate', label: t.newFromTemplate, icon: 'copy' }, { id: 'database', label: t.newDatabase, icon: 'sheet' }]),
              ...(page.kind === 'database' ? [] : [{ id: 'template', label: page.kind === 'row' ? t.rowTemplate : t.useAsTemplate, icon: 'copy', checked: page.template }]),
              ...(page.kind === 'database' || page.kind === 'row' ? [] : [{ id: 'duplicate', label: t.duplicate, icon: 'copy' }]),
              ...(page.kind === 'row' ? [] : [{ id: 'move', label: t.moveTo, icon: 'arrow-right' }]),
            ]
          : []),
        { id: 'link', label: t.copyPageLink, icon: 'link', share: { path: `/pages/${page.id}`, title: page.title } },
        ...(page.kind === 'database' ? [] : [{ id: 'contents', label: t.copyPageContents, icon: 'copy' as const, copy: page.body }]),
        ...suggesting.menu,
        ...(active ? [{ id: 'notify', label: t.notifyMe, icon: 'bell' as const, items: notifyItems }] : []),
        { id: 'newTab', label: t.openInNewTab, icon: 'external', openInNewTab: `/pages/${page.id}` },
        { id: 'history', label: t.updatesAndAnalytics, icon: 'history' },
        ...(editing ? [{ id: 'versions', label: t.versionHistory, icon: 'history' as const }] : []),
        ...(editing && mayChange && writable && !lockedHere ? [{ id: 'undo', label: t.undoLast, icon: 'undo' as const }] : []),
        ...(editing ? [{ id: 'present', label: t.present, icon: 'presentation' as const, shortcut: 'Mod+Alt+P' }] : []),
        ...(active && (page.kind === 'page' || page.kind === null) && page.body.trim() ? [{ id: 'translate', label: t.translatePage, icon: 'globe' as const }] : []),
        ...(active && mayChange && (page.kind === 'page' || page.kind === null) && page.parent ? [{ id: 'wiki', label: t.turnIntoWiki, icon: 'list' as const, checked: page.wiki }] : []),
        ...(active && data.sharing.mayShare && page.kind === 'page' && !page.template && data.path.length === 1 ? [{ id: 'turnIntoSpace', label: t.turnIntoSpace, icon: 'folder' as const }] : []),
        { id: 'export', label: t.exportPage, icon: 'download' },
        ...(page.kind === 'page' || page.kind === 'row' || page.kind === null ? [{ id: 'brain', label: t.addToBrain, icon: 'sparkles' }] : []),
        ...(mayChange ? [{ id: 'import', label: t.importFile, icon: 'upload' }] : []),
        ...(mayChange && page.kind !== 'database' && page.kind !== 'row' ? [{ id: 'notion', label: t.importNotion, icon: 'upload' }] : []),
        { id: 'details', label: t.pageDetails, icon: 'list' },
        ...(editing || !mayChange ? [] : [{ id: 'rename', label: t.rename, icon: 'edit' }]),
        ...(phone && mayChange && page.kind !== 'database' && !(page as { bodyTruncated?: boolean }).bodyTruncated ? [{ id: 'editText', label: t.editAsText, icon: 'edit' }] : []),
        ...(page.kind === 'row' ? [] : [{ id: 'deleted', label: t.showDeletedPages, icon: 'trash' as const }]),
        ...(mayChange ? [{ type: 'separator' as const }, { id: 'delete', label: t.archive, icon: 'trash', tone: 'danger' as const }] : []),
      ]

  const commenting = comments.data?.commenting === true
  const pageThreads = (comments.data?.comments ?? []).filter((c) => !c.thread && !c.block && !c.resolved)
  const repliesTo = (thread: string) => (comments.data?.comments ?? []).filter((c) => c.thread === thread).length
  const discussion = (height: number) => (
    <Conversation
      label={t.pageDiscussions}
      height={height}
      mentions
      {...mentionable}
      threads
      messages={pageThreads.map((c) => ({ id: c.id, at: c.at, author: c.author ? { person: c.author } : { name: t.someone }, text: c.text, mine: c.mine, edited: c.edited, thread: { count: repliesTo(c.id) }, menu: [] }))}
      placeholder={t.commentPlaceholder}
      composer={commenting}
      draftKey={`top:${page.id}`}
      onSend={({ value }) => void run(async () => {
        await addComment.run({ page: page.id, text: value })
        await comments.refresh()
      })}
      onOpenThread={(messageId) => {
        setAnchor(null)
        setThread(messageId)
        setPanel('comments')
      }}
    />
  )
  const backlinkList = (
    <List>
      {data.backlinks.map((b) => (
        <ListItem key={b.id} icon="link" title={b.title} onPress={() => navigate(`/pages/${b.id}`)} />
      ))}
    </List>
  )
  const backlinkCount = data.backlinks.length === 1 ? t.oneBacklink : fill(t.backlinkCount, { count: data.backlinks.length })
  const threadCount = pageThreads.length === 1 ? t.onePageComment : fill(t.pageCommentCount, { count: pageThreads.length })
  const topShown = active && !space && page.kind !== 'database'
  const backlinksBehind = topShown && page.showBacklinks === 'popover' && data.backlinks.length > 0
  const discussionsBehind = topShown && page.showDiscussions === 'popover' && (pageThreads.length > 0 || commenting)
  const discussionsOpen = topShown && page.showDiscussions === 'expanded'
  const top = topShown ? (
    <>
      {page.showBacklinks === 'expanded' && data.backlinks.length ? (
        <Disclosure title={backlinkCount} variant="group" open={backlinksOpen} onToggle={setBacklinksOpen}>
          {backlinkList}
        </Disclosure>
      ) : null}
      {backlinksBehind || discussionsBehind || (discussionsOpen && !pageThreads.length && commenting) ? (
        <Stack direction="horizontal" gap="sm">
          {backlinksBehind ? (
            <Popover label={backlinkCount} icon="link" variant="ghost" size="sm" width="md">
              {backlinkList}
            </Popover>
          ) : null}
          {discussionsBehind ? (
            <Popover label={pageThreads.length ? threadCount : t.addPageComment} icon="message" variant="ghost" size="sm" width="lg">
              {discussion(TOP_HEIGHT)}
            </Popover>
          ) : null}
          {discussionsOpen && !pageThreads.length && commenting ? (
            <Button icon="message" variant="ghost" size="sm" onPress={() => {
              setAnchor(null)
              setThread(null)
              setPanel('comments')
            }}>
              {t.addPageComment}
            </Button>
          ) : null}
        </Stack>
      ) : null}
      {discussionsOpen && pageThreads.length ? discussion(Math.min(TOP_HEIGHT, TOP_ROW * (pageThreads.length + 1))) : null}
    </>
  ) : null

  const children = data.children.length ? (
    <List>
      {data.children.map((c) => (
        <ListItem key={c.id} icon="document" title={c.title} subtitle={c.summary || undefined} onPress={() => navigate(`/pages/${c.id}`)} />
      ))}
    </List>
  ) : null

  const commentOnProperty = (property: string) => {
    const open = (comments.data?.comments ?? []).filter((c) => !c.thread && c.property === property && !c.resolved)
    setAnchor(null)
    setThread(open.length === 1 ? open[0]!.id : null)
    setAboutProperty({ property, at: Date.now() })
    setPanel('comments')
  }

  const details = (
    <>
      {page.kind === 'row' && active ? <RowProperties page={page.id} run={run} part="details" /> : null}
      {page.summary ? (
        <Section title={t.summary}>
          <Text tone="muted">{page.summary}</Text>
        </Section>
      ) : null}
      {space ? null : <Section title={t.inside}>{children ?? <Text tone="muted">{t.noInside}</Text>}</Section>}
      {Object.keys(data.links).length ? (
        <Section title={t.linksTo}>
          <List>
            {Object.entries(data.links).map(([slug, p]) => (
              <ListItem key={slug} icon="link" title={p.title} quiet={p.status !== 'active'} onPress={() => navigate(`/pages/${p.id}`)} />
            ))}
          </List>
        </Section>
      ) : null}
      {space ? null : (
        <Section title={t.backlinks}>
          {data.backlinks.length ? (
            <List>
              {data.backlinks.map((b) => (
                <ListItem key={b.id} icon="link" title={b.title} onPress={() => navigate(`/pages/${b.id}`)} />
              ))}
            </List>
          ) : (
            <Text tone="muted">{t.noBacklinks}</Text>
          )}
        </Section>
      )}
      {space ? null : (
        <Section title={t.attachments}>
          {pastOf.data?.attachments.length ? (
            <Stack>
              {pastOf.data.attachments.map((a) => (
                <FileLink key={a.id} file={{ id: a.file, name: a.name, size: 0, contentType: 'application/octet-stream' }} label={a.name} />
              ))}
            </Stack>
          ) : (
            <Text tone="muted">{t.noAttachments}</Text>
          )}
        </Section>
      )}
    </>
  )

  const history = (
    <>
      <UpdatesPanel page={page.id} mayChange={mayChange} active={active} onVersion={(file) => setVersionsOpen({ start: file })} />
      {editing ? (
        <Section title={t.versions}>
          <Button icon="history" variant="ghost" onPress={() => setVersionsOpen({ start: null })}>
            {t.openVersionHistory}
          </Button>
          {versions?.length ? (
            <List>
              {versions.slice(0, VERSIONS_SHOWN).map((v) => (
                <ListItem
                  key={v.id}
                  icon="history"
                  title={date(v.createdAt)}
                  meta={v.current ? t.currentVersion : undefined}
                  menu={mayChange && writable && !v.current && !page.locked ? [{ id: 'restore', label: t.revert, icon: 'restore' }] : undefined}
                  onMenuSelect={() => confirm({ text: t.versionConfirm, confirm: t.revert, run: async () => setRestoring({ page: page.id, file: v, at: Date.now() }) })}
                />
              ))}
            </List>
          ) : (
            <Text tone="muted">{versions ? t.noVersions : t.loading}</Text>
          )}
        </Section>
      ) : null}
      <Section title={t.history}>
        {pastOf.data?.revisions.length ? (
          <List>
            {pastOf.data.revisions.map((r) => (
              <ListItem
                key={r.id}
                icon="history"
                title={`${t[`kind_${r.kind}`]} · ${t.revision} ${r.number}`}
                subtitle={[r.changeSummary, t[`by_${r.actorKind}`]].filter(Boolean).join(' · ')}
                meta={date(r.at)}
                menu={[{ id: 'view', label: t.view, icon: 'eye' }, ...(active && mayChange && !page.locked ? [{ id: 'revert', label: t.revert, icon: 'restore' }] : [])]}
                onMenuSelect={(choice) => {
                  if (choice === 'view') void loadRevision.run({ page: page.id, number: r.number }).then(setShown, (err: unknown) => void notify(errorText(err, t)))
                  if (choice === 'revert') confirm({ text: t.revertConfirm, confirm: t.revert, run: () => run(() => revert.run({ page: page.id, number: r.number }), t.reverted, true) })
                }}
              />
            ))}
          </List>
        ) : (
          <EmptyState icon="history" title={t.history} />
        )}
      </Section>
    </>
  )

  const panels = space ? null : (
    <>
      <Toggle icon="message" label={t.comments} pressed={panel === 'comments'} onChange={(on) => setPanel(on ? 'comments' : null)} />
      <Toggle icon="history" label={t.history} pressed={panel === 'history'} onChange={(on) => setPanel(on ? 'history' : null)} />
    </>
  )

  const actions = !active ? (
    <>
      {mayChange ? (
        <Button variant="primary" icon="restore" loading={restore.loading} onPress={() => void run(() => restore.run({ id: page.id }), t.restored)}>
          {t.restore}
        </Button>
      ) : null}
      {panels}
    </>
  ) : (
    <>
      {space && mayChange ? (
        <Button variant="primary" icon="add" onPress={() => void addInside(page.id)}>
          {t.newPage}
        </Button>
      ) : null}
      {page.locked && mayChange && lockable ? (
        lockedHere ? (
          <Menu
            label={t.lockedLabel}
            icon="lock"
            variant="ghost"
            size="sm"
            items={[
              { id: 'me', label: t.unlockForMe, icon: 'unlock' },
              { id: 'everyone', label: t.unlockForEveryone, icon: 'unlock' },
            ]}
            onSelect={(choice) => (choice === 'me' ? setUnlockedFor(page.id) : void run(() => setOptions.run({ id: page.id, locked: false }), t.unlocked))}
          />
        ) : (
          <Button variant="ghost" size="sm" icon="lock" onPress={() => setUnlockedFor(null)}>
            {t.relock}
          </Button>
        )
      ) : null}
      {space ? null : <AccessLabel t={t} reach={data.sharing.reach} onPress={data.sharing.mayShare ? openSharing : undefined} />}
      {data.edited && !space ? <EditedAgo t={t} at={data.edited.at} /> : null}
      {data.sharing.mayShare ? (
        <Button icon="share" onPress={openSharing}>
          {t.share}
        </Button>
      ) : null}
      {!mayChange && !space ? (
        <Button variant="ghost" size="sm" icon="edit" loading={requestEdit.loading} onPress={() => void run(() => requestEdit.run({ page: page.id }), t.editRequested)}>
          {t.requestEdit}
        </Button>
      ) : null}
      <Button variant="ghost" size="sm" icon="link" label={t.copyLink} share={{ path: `/pages/${page.id}`, title: page.title }} />
      {panels}
      {others.length || lately.length ? (
        <Stack direction="horizontal" gap="xs">
          {others.slice(0, PRESENCE_SHOWN).map((person) => (
            <Tooltip key={person} text={fill(t.goToCursor, { name: members.name(person) })}>
              <Button variant="ghost" size="sm" label={fill(t.goToCursor, { name: members.name(person) })} disabled={!editing} onPress={() => setJump({ person, at: Date.now() })}>
                <Avatar person={person} size="sm" status="online" />
              </Button>
            </Tooltip>
          ))}
          {others.length > PRESENCE_SHOWN ? <Badge>{`+${others.length - PRESENCE_SHOWN}`}</Badge> : null}
          {lately.slice(0, Math.max(0, PRESENCE_SHOWN - others.length)).map((v) => (
            <Tooltip key={v.person} text={fill(t.lastVisit, { name: members.name(v.person), when: date(v.at) })}>
              <Avatar person={v.person} size="sm" status="none" />
            </Tooltip>
          ))}
        </Stack>
      ) : null}
      <Toggle icon="star" label={favored ? t.unfavorite : t.favorite} pressed={favored} onChange={(on) => void run(async () => {
        await favorite.run({ page: page.id, on })
        await favorites.refresh()
      })} />
      {active ? <Menu icon="bell" tooltip={t.notifyMe} variant={data.following ? 'secondary' : 'ghost'} items={notifyItems} onSelect={more} /> : null}
      <Menu label={t.more} items={pageMenu} onSelect={more} search={t.searchActions} footer={space ? undefined : pageFooter} />
    </>
  )

  onEditorNow.current = onEditor
  return (
    <Page
      width={editing || reading || page.kind === 'database' ? 'full' : undefined}
      title={title}
      icon={space ? (data.sharing.private ? 'lock' : 'folder') : page.kind === 'database' ? 'sheet' : 'document'}
      breadcrumbs={phone ? undefined : headerTrail(data.path)}
      onRefresh={view.refresh}
      actions={actions}
      {...(page.kind === 'database' && tabs ? { views: tabs.views, view: tabs.view, onViewChange: (to: string) => setDbView({ page: page.id, view: to }), viewsDisplay: tabs.display, ...(tabs.add ? { onViewAdd: tabs.add, viewAddLabel: t.newView } : {}), ...(tabs.reorder ? { viewsMovable: true, onViewsReorder: tabs.reorder } : {}) } : {})}
    >
      <QuickFind ask={findAsk} />
      {editing ? <Command label={t.present} shortcut="Mod+Alt+P" icon="presentation" group={t.page} onRun={() => setPresentAsk(Date.now())} /> : null}
      {phone && data.path.length ? (
        <Breadcrumbs items={[...data.path.map((p) => ({ id: p.id, label: p.title })), { id: page.id, label: title }]} onSelect={(to) => navigate(`/pages/${to}`)} />
      ) : null}
      {active ? null : <Banner tone="warning">{t.pageArchived}</Banner>}
      {own ? <Banner tone="info">{t.privateHint}</Banner> : null}
      {active && page.locked && mayChange && !space && !lockable ? <Banner tone="info">{t.locked}</Banner> : null}
      {editing && large ? <Banner tone="danger">{t.tooLarge}</Banner> : null}
      {page.kind === 'row' && active ? <RowProperties page={page.id} run={run} tab={otherTab ?? PAGE_TAB} onTab={(tab) => setRowTab({ page: page.id, tab })} {...(comments.data?.commenting ? { onComment: commentOnProperty, threads: propertyThreads(comments.data.comments) } : {})} /> : null}
      {data.wiki && active ? <WikiBar wiki={data.wiki} mayChange={mayChange} onOwner={(owner) => void run(() => setOwner.run({ page: page.id, ...(owner ? { owner } : {}) }))} onVerify={(days) => void run(() => (days === null ? unverifyPage.run({ page: page.id }) : verifyPage.run({ page: page.id, ...(days ? { until: new Date(Date.now() + days * DAY_MS).toISOString() } : {}) })))} /> : null}
      {top}
      {page.kind === 'database' && active ? (
        <SourcedDatabase database={page.id} run={run} viewId={openView} onViewId={(to) => setDbView({ page: page.id, view: to })} onTabs={setTabs} />
      ) : otherTab ? null : editing ? (
        <Canvas<EditorProps, EditorMessage>
          key={EDITOR_KEY}
          entry="editor"
          autoFocus={justMade}
          fill
          seamless
          label={page.title}
          document={{ collection: 'pages', record: page.id, field: 'content', file: editing }}
          props={sentProps}
          files={editorFiles}
          saveTo={{ collection: 'assets', field: 'file' }}
          onMessage={onEditor}
          onOpened={(opened) => setWritable(opened.writable)}
          onViews={(views) => setViewsHere({ page: page.id, views })}
        >
          {viewsHere.page === page.id
            ? viewsHere.views.map((v) => {
                const database = placedDatabase(v.data)
                const linked = placedLinked(v.data)
                return database ? (
                  <CanvasView key={v.name} name={v.name}>
                    <LiveDatabase database={database} run={run} {...(linked ? { holder: holderOf(page.id, linked) } : {})} />
                  </CanvasView>
                ) : null
              })
            : null}
        </Canvas>
      ) : space ? (
        <Section>{children ?? <EmptyState icon="document" title={t.noInside} />}</Section>
      ) : reading ? (
        <Canvas<ReaderProps, ReaderMessage>
          entry="reader"
          fill
          bare
          label={page.title}
          props={{ content: reading, fullWidth: page.fullWidth ?? false, smallText: page.smallText ?? false, font: page.font ?? 'default', focus }}
          files={[reading, ...editorFiles]}
          onMessage={onEditor}
        />
      ) : (
        <Section>
          {look?.icon ? <Text>{look.icon}</Text> : null}
          <RichText value={readableMarkdown(page.body, data.links)} />
        </Section>
      )}

      {extras.dialog}
      <AiDialog
        t={t}
        page={page.id}
        ask={aiAsk}
        onClose={() => setAiAsk(null)}
        onInsert={(block, text, replace) => {
          setAiInsert({ page: page.id, block, text, at: Date.now(), replace })
          setAiAsk(null)
        }}
      />

      <Dialog open={panel === 'comments'} title={t.comments} side="right" modal={false} onClose={() => { setPanel(null); setAnchor(null) }}>
        <CommentsPanel
          t={t}
          page={page.id}
          active={active}
          commenting={comments.data?.commenting === true}
          comments={comments.data?.comments ?? []}
          refresh={comments.refresh}
          run={(call) => run(call)}
          confirm={confirm}
          anchor={anchor}
          onAnchorDone={() => setAnchor(null)}
          thread={thread}
          onThread={setThread}
          onShow={(block) => setFocus({ block, at: Date.now() })}
          row={page.kind === 'row'}
          aboutProperty={aboutProperty}
        />
      </Dialog>

      <Dialog open={panel === 'history'} title={t.updatesAndAnalytics} side="right" modal={false} onClose={() => setPanel(null)}>
        {history}
      </Dialog>

      <VersionHistory
        open={versionsOpen !== null}
        page={page.id}
        start={versionsOpen?.start ?? null}
        files={editorFiles}
        mayChange={mayChange && active}
        mayRestore={mayChange && writable && !page.locked && active}
        onClose={() => setVersionsOpen(null)}
        onRestore={(file) => confirm({ text: t.versionConfirm, confirm: t.revert, run: async () => {
          setRestoring({ page: page.id, file, at: Date.now() })
          setVersionsOpen(null)
        } })}
      />

      <Dialog
        open={translating !== null}
        title={t.translatePage}
        size="sm"
        onClose={() => setTranslating(null)}
        actions={
          <Button variant="primary" icon="globe" loading={translate.loading} disabled={!translating?.language.trim()} onPress={() => void translateNow()}>
            {t.translateNow}
          </Button>
        }
      >
        <Stack gap="sm">
          <TextField label={t.translateLanguage} placeholder={t.translateLanguageHint} value={translating?.language ?? ''} onChange={(language) => setTranslating((now) => (now ? { ...now, language } : now))} />
          <Select
            label={t.translateInto}
            value={translating?.mode ?? 'copy'}
            options={[
              { value: 'copy', label: t.translateCopy },
              ...(mayChange && !page.locked ? [{ value: 'replace', label: t.translateReplace }] : []),
            ]}
            onChange={(mode) => setTranslating((now) => (now ? { ...now, mode: mode === 'replace' ? 'replace' : 'copy' } : now))}
          />
          <Text tone="muted" size="sm">{t.translateHint}</Text>
        </Stack>
      </Dialog>

      <Dialog open={panel === 'details'} title={t.pageDetails} side="right" modal={false} onClose={() => setPanel(null)}>
        {details}
      </Dialog>

      <Dialog
        open={unsaved !== null}
        title={t.unsavedTitle}
        description={t.unsavedHint}
        size="lg"
        onClose={() => setUnsaved(null)}
        actions={
          <Button variant="primary" onPress={() => setUnsaved(null)}>
            {t.close}
          </Button>
        }
      >
        <TextField label={t.unsavedText} value={unsaved ?? ''} multiline onChange={() => {}} />
      </Dialog>

      <Dialog
        open={draft !== null}
        title={t.edit}
        size="lg"
        onClose={() => setDraft(null)}
        actions={
          <>
            <Button variant="ghost" onPress={() => setDraft(null)}>
              {t.cancel}
            </Button>
            <Button variant="primary" loading={edit.loading} onPress={() => void save()}>
              {t.save}
            </Button>
          </>
        }
      >
        {draft ? (
          <Form onSubmit={() => void save()}>
            <TextField label={t.title} value={draft.title} onChange={(value) => setDraft({ ...draft, title: value })} required />
            <TextField label={t.summary} value={draft.summary} multiline onChange={(summary) => setDraft({ ...draft, summary })} />
            <RichTextField label={t.body} value={draft.body} mentions minRows={12} onChange={(body) => setDraft({ ...draft, body })} />
          </Form>
        ) : null}
      </Dialog>

      <Dialog
        open={sharing !== null}
        title={t.share}
        description={t.shareHint}
        onClose={() => setSharing(null)}
        actions={
          <>
            <Button variant="ghost" onPress={() => setSharingHelp(true)}>
              {t.learnSharing}
            </Button>
            <Button variant="ghost" icon="link" share={{ path: `/pages/${page.id}`, title: page.title }}>
              {t.copyLink}
            </Button>
            <Button variant="ghost" onPress={() => setSharing(null)}>
              {t.cancel}
            </Button>
            <Button variant="primary" loading={share.loading || setAccess.loading} onPress={() => void saveSharing()}>
              {t.save}
            </Button>
          </>
        }
      >
        {sharing ? (
          <Form onSubmit={() => void saveSharing()}>
            {inherited && !narrowed ? (
              <Section title={fill(t.inheritedFrom, { place: inherited.from?.title ?? '' })}>
                {inherited.everyone !== 'none' ? <Text tone="muted">{`${t.everyone}: ${inherited.everyone === 'full' ? t.everyone_full : inherited.everyone === 'edit' ? t.everyone_edit : inherited.everyone === 'comment' ? t.everyone_comment : t.everyone_view}`}</Text> : null}
                {inherited.editors.length ? <PeopleField label={t.editors} value={inherited.editors} disabled /> : null}
                {inherited.editorTeams.length ? <TeamField label={t.editorTeams} value={inherited.editorTeams} disabled /> : null}
                {inherited.contributors.length ? <PeopleField label={t.contributors} value={inherited.contributors} disabled /> : null}
                {inherited.contributorTeams.length ? <TeamField label={t.contributorTeams} value={inherited.contributorTeams} disabled /> : null}
                {inherited.commenters.length ? <PeopleField label={t.commenters} value={inherited.commenters} disabled /> : null}
                {inherited.commenterTeams.length ? <TeamField label={t.commenterTeams} value={inherited.commenterTeams} disabled /> : null}
                {inherited.viewers.length ? <PeopleField label={t.viewers} value={inherited.viewers} disabled /> : null}
                {inherited.viewerTeams.length ? <TeamField label={t.viewerTeams} value={inherited.viewerTeams} disabled /> : null}
                {data.sharing.mayShare && active ? (
                  <Button variant="ghost" icon="lock" loading={setInherit.loading} onPress={() => changeInherit(false)}>
                    {t.removeInherited}
                  </Button>
                ) : null}
              </Section>
            ) : null}
            {narrowed ? (
              <Stack gap="sm">
                <Banner tone="info">{fill(t.notInherited, { place: inherited?.from?.title ?? '' })}</Banner>
                {data.sharing.mayShare && active ? (
                  <Button variant="ghost" icon="restore" loading={setInherit.loading} onPress={() => changeInherit(true)}>
                    {t.restoreInherited}
                  </Button>
                ) : null}
              </Stack>
            ) : null}
            {everyoneHere ? (
              <Select
                label={`${t.generalAccess}: ${t.everyone}`}
                value={sharing.everyone}
                options={[
                  { value: 'full', label: t.everyone_full, description: t.level_full_hint },
                  { value: 'edit', label: t.everyone_edit, description: t.level_edit_hint },
                  ...(page.kind === 'database' ? [{ value: 'create', label: t.level_create, description: t.level_create_hint }] : []),
                  { value: 'comment', label: t.everyone_comment, description: t.level_comment_hint },
                  { value: 'view', label: t.everyone_view, description: t.level_view_hint },
                  { value: 'none', label: t.everyone_none, description: t.level_none_hint },
                ]}
                onChange={(everyone) => setSharing({ ...sharing, everyone: everyone === 'full' || everyone === 'edit' || everyone === 'create' || everyone === 'comment' || everyone === 'view' ? everyone : 'none' })}
              />
            ) : null}
            {sharing.everyone !== 'none' || (inherited && inherited.everyone !== 'none') ? (
              <Switch label={t.hideInSearch} description={t.hideInSearchHint} checked={sharing.hideInSearch} onChange={(on) => setSharing({ ...sharing, hideInSearch: on })} />
            ) : null}
            <SharePeople t={t} draft={sharing} onChange={setSharing} database={page.kind === 'database'} me={myId} inviting={invite.loading} onInvite={(emails, level) => void sendInvites(emails, level)} />
            {page.kind === 'database' && data.sharing.mayShare ? <Switch label={t.ownRows} description={t.ownRowsHint} checked={sharing.ownRows} onChange={(on) => setSharing({ ...sharing, ownRows: on })} /> : null}
            {active ? <Text tone="muted">{t.inviteHint}</Text> : null}
          </Form>
        ) : null}
        {sharing && linksAllowed ? (
          <Section title={t.shareLinks}>
            <Text tone="muted">{t.shareLinksHint}</Text>
            {madeLink ? (
              <Stack>
                <TextField label={t.newLink} value={madeLink} onChange={() => {}} />
                <Button icon="copy" copy={madeLink}>
                  {t.copyLink}
                </Button>
              </Stack>
            ) : null}
            {links?.length ? (
              <List>
                {links.map((l) => (
                  <ListItem
                    key={l.id}
                    icon="link"
                    title={`${l.prefix}…`}
                    subtitle={`${linkLevelName(l.level)} · ${l.revokedAt ? t.linkRevoked : l.expiresAt ? `${t.linkExpires} ${date(l.expiresAt)}` : t.linkNoExpiry}`}
                    meta={date(l.createdAt)}
                    quiet={Boolean(l.revokedAt)}
                    menu={l.revokedAt ? [] : [{ id: 'revoke', label: t.revokeLink, icon: 'trash', tone: 'danger' }]}
                    onMenuSelect={() => endLink(l.id)}
                  />
                ))}
              </List>
            ) : null}
            {mayMakeLinks ? (
              <Stack gap="sm">
                <Select
                  label={t.linkLevel}
                  value={linkLevel}
                  options={(['read', 'comment', 'write'] as const).map((l) => ({ value: l, label: linkLevelName(l) }))}
                  onChange={(next) => setLinkLevel(next === 'comment' || next === 'write' ? next : 'read')}
                />
                {linkLevel !== 'read' ? <Text tone="muted">{t.linkLevelHint}</Text> : null}
                <Button icon="link" loading={createLink.loading} onPress={() => void makeLink()}>
                  {t.createLink}
                </Button>
              </Stack>
            ) : (
              <Text tone="muted">{t.shareLinksAdminsOnly}</Text>
            )}
          </Section>
        ) : null}
        {sharing && !space && page.kind !== 'row' ? <PublishSection t={t} page={page.id} canPublish={mayChange && active} /> : null}
      </Dialog>

      <Dialog
        open={copying !== null}
        title={t.duplicateTitle}
        onClose={() => setCopying(null)}
        actions={
          <>
            <Button variant="ghost" onPress={() => setCopying(null)}>
              {t.cancel}
            </Button>
            <Button variant="primary" loading={duplicate.loading} onPress={() => void makeCopy()}>
              {t.duplicate}
            </Button>
          </>
        }
      >
        {copying ? (
          <Form onSubmit={() => void makeCopy()}>
            <TextField label={t.title} value={copying.title} onChange={(value) => setCopying({ ...copying, title: value })} required />
            {data.children.length ? <Checkbox label={t.withChildren} checked={copying.children} onChange={(on) => setCopying({ ...copying, children: on })} /> : null}
          </Form>
        ) : null}
      </Dialog>

      <Dialog
        open={exporting !== null}
        title={t.exportPage}
        onClose={() => setExporting(null)}
        actions={
          <>
            <Button variant="ghost" onPress={() => setExporting(null)}>
              {t.cancel}
            </Button>
            <Button variant="primary" loading={exportPages.loading || exportPdf.loading} onPress={() => void exportPage()}>
              {t.exportSave}
            </Button>
          </>
        }
      >
        {exporting ? (
          <Form onSubmit={() => void exportPage()}>
            <Select
              label={t.exportFormat}
              value={exporting.format}
              options={[
                { value: 'markdown', label: t.exportAsMarkdown },
                { value: 'html', label: t.exportAsHtml },
                { value: 'pdf', label: t.exportAsPdf },
              ]}
              onChange={(value) => setExporting({ ...exporting, format: value === 'html' || value === 'pdf' ? value : 'markdown' })}
            />
            {exporting.format === 'pdf' ? (
              <>
                <Select
                  label={t.exportPageSize}
                  value={exporting.size}
                  options={[
                    { value: 'A4', label: 'A4' },
                    { value: 'Letter', label: 'Letter' },
                  ]}
                  onChange={(value) => setExporting({ ...exporting, size: value === 'Letter' ? 'Letter' : 'A4' })}
                />
                <Select
                  label={t.exportScale}
                  value={String(exporting.scale)}
                  options={PDF_SCALES.map((s) => ({ value: String(s), label: `${s} %` }))}
                  onChange={(value) => setExporting({ ...exporting, scale: Number(value) || 100 })}
                />
              </>
            ) : null}
            {data.children.length ? <Checkbox label={t.withChildren} checked={exporting.children} onChange={(on) => setExporting({ ...exporting, children: on })} /> : null}
            <Checkbox label={t.exportWithFiles} checked={exporting.files} onChange={(on) => setExporting({ ...exporting, files: on })} />
            <Checkbox label={t.exportWithComments} checked={exporting.comments} onChange={(on) => setExporting({ ...exporting, comments: on })} />
          </Form>
        ) : null}
      </Dialog>

      <SharingHelp t={t} open={sharingHelp} onClose={() => setSharingHelp(false)} database={page.kind === 'database'} />
      <NewDatabaseDialog
        open={newDb !== null}
        parent={page.id}
        onClose={() => {
          const block = newDb?.block
          setNewDb(null)
          if (block) inlineDatabase(block)
        }}
        onMade={(made) => {
          const block = newDb?.block
          setNewDb(null)
          if (!block) return navigate(`/pages/${made.id}`)
          void previews.refresh().then(() => setMade({ block, page: made.id, title: made.title }), () => setMade({ block, page: made.id, title: made.title }))
        }}
      />
      <LinkViewDialog
        open={linking !== null}
        sources={databases.places}
        onClose={() => setLinking(null)}
        onPick={(source) => {
          const block = linking
          setLinking(null)
          if (!block) return
          void (async () => {
            try {
              await linkView.run({ database: source.id, name: t.viewTable, type: 'table', holder: holderOf(page.id, block) })
            } catch (err) {
              if ((err as { status?: number }).status !== 403) void notify(errorText(err, t))
            }
            setMade({ block, page: source.id, title: source.title })
          })()
        }}
      />
      <Dialog open={picking} title={t.newFromTemplate} onClose={() => setPicking(false)}>
        {!templates.data && !templates.error ? (
          <Text tone="muted">{t.loading}</Text>
        ) : (templates.data?.templates ?? []).length ? (
          <List>
            {(templates.data?.templates ?? []).map((tpl) => (
              <ListItem
                key={tpl.id}
                icon="document"
                title={`${tpl.icon ? `${tpl.icon} ` : ''}${tpl.title}`}
                onPress={() => {
                  setPicking(false)
                  void startFromTemplate(tpl.id, page.id)
                }}
              />
            ))}
          </List>
        ) : (
          <EmptyState title={t.noTemplates} description={t.noTemplatesHint} />
        )}
        <Section title={t.templateGallery}>
          <List>
            {STARTERS.map((s) => (
              <ListItem
                key={s.id}
                title={`${s.icon} ${s.title[starterLanguage(shell.locale)].replace(/\s*@today\s*/g, ' ').trim()}`}
                subtitle={s.description[starterLanguage(shell.locale)]}
                onPress={() => {
                  setPicking(false)
                  void run(async () => navigate(`/pages/${(await fromStarter.run({ starter: s.id, parent: page.id, language: shell.locale, today: localDay(new Date()) })).id}`), t.fromTemplateMade)
                }}
              />
            ))}
          </List>
          <Button variant="ghost" icon="layers" onPress={() => navigate('/templates')}>
            {t.templateGallery}
          </Button>
        </Section>
      </Dialog>

      <Dialog open={notion.progress !== null && notion.progress.phase !== 'done' && notion.progress.phase !== 'failed'} title={t.importNotion} onClose={() => {}}>
        {notion.progress ? <Text>{importProgressText(t, notion.progress)}</Text> : null}
      </Dialog>

      <Dialog
        open={notion.progress?.phase === 'failed'}
        title={t.notionFailed}
        onClose={() => notion.clear()}
        actions={
          <>
            {notion.progress?.id && notion.progress.made ? (
              <Button variant="danger" onPress={() => void dropImport(notion.progress!.id!)}>
                {t.notionDiscard}
              </Button>
            ) : null}
            {notion.progress?.id && notion.progress.resumable ? (
              <Button variant="primary" onPress={() => void goOn(notion.progress!.id!)}>
                {t.notionResume}
              </Button>
            ) : (
              <Button onPress={() => notion.clear()}>{t.cancel}</Button>
            )}
          </>
        }
      >
        <Text>{notion.progress?.error ?? t.notionFailed}</Text>
      </Dialog>

      <Dialog
        open={moving !== undefined}
        title={t.moveTo}
        description={t.moveHint}
        onClose={() => setMoving(undefined)}
        actions={
          <>
            <Button variant="ghost" onPress={() => setMoving(undefined)}>
              {t.cancel}
            </Button>
            <Button variant="primary" disabled={!moving} loading={move.loading} onPress={() => void moveInto()}>
              {t.moveTo}
            </Button>
          </>
        }
      >
        {moving && places.web.includes(moving) && page.parent !== moving ? <Banner tone="warning">{t.webPlaceMove}</Banner> : null}
        <Tree label={t.moveTo} items={moveTargets(places.nodes, page.id, t, places.own)} selected={moving ?? undefined} onToggle={places.toggle} onSelect={(to) => setMoving(to)} />
      </Dialog>

      <Dialog
        open={pageIn !== null}
        title={t.newPageInTitle}
        description={t.newPageInHint}
        onClose={() => setPageIn(null)}
        actions={
          <>
            <Button variant="ghost" onPress={() => setPageIn(null)}>
              {t.cancel}
            </Button>
            <Button variant="primary" disabled={!pageIn?.to || !pageIn.title.trim()} loading={createPage.loading} onPress={() => pageIn?.to && void mentionNewPage(pageIn.key, pageIn.to, pageIn.title.trim())}>
              {t.create}
            </Button>
          </>
        }
      >
        {pageIn ? (
          <Stack>
            <TextField label={t.title} value={pageIn.title} onChange={(title) => setPageIn({ ...pageIn, title })} />
            <Tree label={t.newPageInTitle} items={moveTargets(places.nodes, '', t, places.own)} selected={pageIn.to ?? undefined} onToggle={places.toggle} onSelect={(to) => setPageIn({ ...pageIn, to })} />
          </Stack>
        ) : null}
      </Dialog>

      <Dialog
        open={inviteMention !== null}
        title={t.inviteMentionTitle}
        onClose={() => setInviteMention(null)}
        actions={
          <>
            <Button variant="ghost" onPress={() => setInviteMention(null)}>
              {t.cancel}
            </Button>
            <Button variant="primary" disabled={!inviteMention || inviteMention.place !== 'page' || !emailsIn(inviteMention.emails).length} loading={invite.loading} onPress={() => void inviteAndMention()}>
              {t.invite}
            </Button>
          </>
        }
      >
        {inviteMention ? (
          <Stack>
            <TextField label={t.inviteEmails} description={t.inviteEmailsHint} value={inviteMention.emails} onChange={(emails) => setInviteMention({ ...inviteMention, emails })} />
            <Select
              label={t.inviteLevel}
              value={inviteMention.level}
              options={[
                { value: 'full', label: t.everyone_full, description: t.level_full_hint },
                { value: 'edit', label: t.everyone_edit, description: t.level_edit_hint },
                { value: 'comment', label: t.everyone_comment, description: t.level_comment_hint },
                { value: 'view', label: t.everyone_view, description: t.level_view_hint },
              ]}
              onChange={(level) => setInviteMention({ ...inviteMention, level: level === 'full' || level === 'edit' || level === 'comment' ? level : 'view' })}
            />
            <TextField label={t.inviteMessage} description={t.inviteMessageHint} multiline value={inviteMention.message} onChange={(message) => setInviteMention({ ...inviteMention, message })} />
            <Select
              label={t.inviteAddTo}
              value={inviteMention.place}
              options={[
                { value: 'workspace', label: t.inviteToWorkspace, description: t.inviteToWorkspaceHint },
                { value: 'page', label: t.inviteToPageOnly, description: t.inviteToPageOnlyHint },
              ]}
              onChange={(place) => setInviteMention({ ...inviteMention, place: place === 'workspace' ? 'workspace' : 'page' })}
            />
            {inviteMention.place === 'workspace' ? <Banner tone="warning">{t.inviteWorkspaceNote}</Banner> : null}
          </Stack>
        ) : null}
      </Dialog>

      <Dialog
        open={blockMove !== null}
        title={t.moveTo}
        description={t.moveBlockHint}
        onClose={() => setBlockMove(null)}
        actions={
          <>
            <Button variant="ghost" onPress={() => setBlockMove(null)}>
              {t.cancel}
            </Button>
            <Button variant="primary" disabled={!blockTarget} loading={moveBlocks.loading} onPress={() => void moveBlockTo()}>
              {t.moveTo}
            </Button>
          </>
        }
      >
        {blockMove ? (
          <>
            <TextField label={t.searchPages} value={blockMove.query} onChange={(query) => setBlockMove({ ...blockMove, query, to: null })} />
            {blockMove.query.trim() ? (
              blockMatches.length ? (
                <List>
                  {blockMatches.map((n) => (
                    <ListItem key={n.id} icon={n.id === blockMove.to ? 'check' : 'document'} title={n.title} onPress={() => setBlockMove({ ...blockMove, to: n.id })} />
                  ))}
                </List>
              ) : (
                <Text tone="muted">{t.noMatches}</Text>
              )
            ) : (
              <Tree label={t.moveTo} items={moveTargets(places.nodes, page.id, t, places.own)} selected={blockMove.to ?? undefined} onToggle={places.toggle} onSelect={(to) => setBlockMove({ ...blockMove, to })} />
            )}
          </>
        ) : null}
      </Dialog>

      <Dialog
        open={renaming !== null}
        title={t.rename}
        onClose={() => setRenaming(null)}
        actions={
          <>
            <Button variant="ghost" onPress={() => setRenaming(null)}>
              {t.cancel}
            </Button>
            <Button variant="primary" loading={rename.loading} onPress={() => void saveName()}>
              {t.save}
            </Button>
          </>
        }
      >
        <Form onSubmit={() => void saveName()}>
          <TextField label={t.title} value={renaming ?? ''} onChange={setRenaming} required />
        </Form>
      </Dialog>

      <Dialog open={shown !== null} title={shown ? `${t.revision} ${shown.number}: ${shown.title}` : ''} size="lg" side="right" onClose={() => setShown(null)}>
        {shown ? (
          <Stack>
            <Badge tone="neutral">{t[`kind_${shown.kind}`]}</Badge>
            {shown.summary ? <Text tone="muted">{shown.summary}</Text> : null}
            <RichText value={readableMarkdown(shown.body)} />
          </Stack>
        ) : null}
      </Dialog>
      <SpaceSettings t={t} space={spaceSettings} onClose={() => setSpaceSettings(null)} />
      {dialog}
    </Page>
  )
}

function WikiBar({ wiki, mayChange, onOwner, onVerify }: { wiki: WikiState; mayChange: boolean; onOwner: (owner: string | null) => void; onVerify: (days: number | null | 0) => void }) {
  const t = useStrings()
  const date = useDate()
  const people = usePeople(app, { ids: [wiki.owner, wiki.verified?.by].filter((p): p is string => Boolean(p)) })
  const v = wiki.verified
  const state = !v ? t.notVerified : v.expired ? t.verificationExpired : v.until ? fill(t.wikiVerifiedUntil, { name: people.name(v.by), when: date(v.until) }) : fill(t.wikiVerifiedBy, { name: people.name(v.by) })
  return (
    <Stack direction="horizontal" gap="sm">
      <Badge tone="info">{fill(t.inWiki, { title: wiki.root.title })}</Badge>
      {mayChange ? (
        <PeopleField label={t.pageOwner} value={wiki.owner ? [wiki.owner] : []} onChange={(ids) => onOwner(ids.at(-1) ?? null)} />
      ) : (
        <Text size="sm">{fill(t.ownedBy, { name: wiki.owner ? people.name(wiki.owner) : t.nobody })}</Text>
      )}
      <Badge tone={v && !v.expired ? 'success' : v?.expired ? 'warning' : 'neutral'}>{state}</Badge>
      {mayChange ? (
        <Menu
          label={t.verifyPage}
          items={[
            ...VERIFY_DAYS.map((d) => ({ id: String(d), label: fill(t.verifyForDays, { n: d }), icon: 'check' as const })),
            { id: '0', label: t.verifyIndefinitely, icon: 'check' },
            ...(v ? [{ type: 'separator' as const }, { id: 'remove', label: t.removeVerification, icon: 'x', tone: 'danger' as const }] : []),
          ]}
          onSelect={(choice) => onVerify(choice === 'remove' ? null : Number(choice))}
        />
      ) : null}
    </Stack>
  )
}
