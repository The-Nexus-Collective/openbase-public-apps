import { useState } from 'react'
import { useMe, useReadAction } from '@openbase/app-sdk/react'
import { arrangeNavigation, notify, useNavigate, useNavigationLayout, usePath, type AppNavigation, type MenuEntry, type NavigationEvent, type NavigationLayout, type NavItem, type NavSection } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import { useCall } from './call'
import type { PagesResult, SidebarTreeResult, SidebarViewsResult } from '../server/index'
import { fill, useStrings, type Strings } from './i18n'
import { MOST_PINNED_VIEWS, MOST_SHORTCUTS, SHORTCUT_KINDS } from '../shared/shortcuts'
import { moveQuick, placeQuick, quickPage, toggleQuick } from './quick-entries'
import { aboutDatabases, aboutPages, sidebarTouches, useLiveRead } from './live-touches'
import { errorText } from './shared'

type Node = SidebarTreeResult['nodes'][number]
type SidebarView = SidebarViewsResult['views'][number]
type TreeView = SidebarTreeResult['views'][number]
type Run = (input: Record<string, unknown>) => Promise<unknown>
type Request = 'move' | 'rename'

const SHOWN = 450
const CHILDREN = 200
const PATH = /^\/pages\/([^/]+)$/
const AT = /^\/pages\/([^/]+)/
const MOST_OPEN = 200
const VIEW = 'view:'
const QUICK = 'quick'
const QUICK_ICONS: Record<string, string> = { page: 'add', database: 'sheet', library: 'list' }
const VIEW_ICONS: Record<string, string> = { table: 'grid', board: 'layout', list: 'list', gallery: 'image', calendar: 'calendar', timeline: 'chart', chart: 'chart', form: 'edit', feed: 'inbox' }

const nav: {
  t: Strings | null
  navigate: ((path: string, options?: { replace?: boolean }) => void) | null
  nodes: Map<string, Node>
  own: string | null
  favorites: Set<string>
  web: Set<string>
  calls: Record<'setShortcuts' | 'createPage' | 'movePage' | 'favorite' | 'archivePage' | 'duplicatePage' | 'duplicateDatabase' | 'createDatabase' | 'turnIntoSpace', Run> | null
  request: { id: string; kind: Request; listener: ((id: string) => void) | null }
  layout: NavigationLayout | null
  views: Map<string, SidebarView>
  quick: Map<string, string>
  quickKeys: string[]
  open: ((id: string) => void) | null
} = { open: null, quick: new Map(), quickKeys: [], t: null, navigate: null, nodes: new Map(), own: null, favorites: new Set(), web: new Set(), calls: null, request: { id: '', kind: 'move', listener: null }, layout: null, views: new Map() }

export function viewInSidebar(layout: NavigationLayout, view: string): boolean {
  return layout.added.some((a) => a.id === VIEW + view)
}

export function toggleViewInSidebar(layout: NavigationLayout, view: string, title: string): Promise<boolean> {
  const id = VIEW + view
  if (!viewInSidebar(layout, view) && layout.added.filter((a) => a.id.startsWith(VIEW)).length >= MOST_PINNED_VIEWS) {
    if (nav.t) void notify({ message: fill(nav.t.pinnedViewsFull, { count: MOST_PINNED_VIEWS }), tone: 'warning' })
    return Promise.resolve(false)
  }
  return arrangeNavigation({ added: viewInSidebar(layout, view) ? layout.added.filter((a) => a.id !== id) : [...layout.added, { id, title: title.slice(0, 80) }] })
}

export function onPageRequest(page: string, open: (kind: Request) => void): () => void {
  const listener = (id: string) => {
    if (id !== page) return
    nav.request.id = ''
    open(nav.request.kind)
  }
  nav.request.listener = listener
  listener(nav.request.id)
  return () => {
    if (nav.request.listener === listener) nav.request.listener = null
  }
}

function ask(id: string, kind: Request): void {
  nav.request.id = id
  nav.request.kind = kind
  nav.navigate?.(`/pages/${id}`)
  nav.request.listener?.(id)
}

export const madeNow = new Set<string>()

const pageOf = (path: string | null) => (path ? (PATH.exec(path)?.[1] ?? null) : null)
const label = (n: { title: string; icon: string | null }) => (n.icon ? `${n.icon} ${n.title}` : n.title)

function quickTitle(key: string, t: Strings): string {
  return key === 'page' ? t.newPage : key === 'database' ? t.newDatabase : t.library
}

function menuFor(n: Node, t: Strings): MenuEntry[] {
  const quick = nav.quickKeys.includes(quickPage(n.id))
  return [
    ...(n.kind === 'database' ? [] : [{ id: 'add', label: t.addInside, icon: 'add' }, { id: 'database', label: t.newDatabase, icon: 'sheet' }]),
    nav.favorites.has(n.id) ? { id: 'unfavorite', label: t.unfavorite, icon: 'star' } : { id: 'favorite', label: t.favorite, icon: 'star' },
    quick ? { id: 'quick', label: t.removeFromQuick, icon: 'pin' } : { id: 'quick', label: t.addToQuick, icon: 'pin' },
    ...(n.kind !== 'space'
      ? [
          { id: 'duplicate', label: t.duplicate, icon: 'copy' },
          { id: 'rename', label: t.rename, icon: 'edit' },
          { id: 'move', label: t.moveTo, icon: 'arrow-right' },
          { id: 'link', label: t.copyPageLink, icon: 'link', share: { path: `/pages/${n.id}`, title: n.title } },
          { id: 'newTab', label: t.openInNewTab, icon: 'external', openInNewTab: `/pages/${n.id}` },
          ...(n.kind === 'page' && n.parent && nav.nodes.get(n.parent)?.kind === 'space' ? [{ id: 'turnIntoSpace', label: t.turnIntoSpace, icon: 'folder' }] : []),
          { type: 'separator' as const },
          { id: 'delete', label: t.archive, icon: 'trash', tone: 'danger' as const },
        ]
      : []),
  ]
}

export function useNavigation(): AppNavigation | null {
  const t = useStrings()
  const me = useMe(app).user
  const member = me !== null && me.role !== 'visitor'
  const layout = useNavigationLayout()
  const viewIds = layout.added.filter((a) => a.id.startsWith(VIEW)).map((a) => a.id.slice(VIEW.length))
  const byChange = Object.values(layout.sorts).includes('changed')
  const [open, setOpen] = useState<string[]>([])
  const at = AT.exec(usePath())?.[1] ?? null
  nav.open = (id) => setOpen((list) => (list.includes(id) ? list : [...list, id].slice(-MOST_OPEN)))
  const tree = useLiveRead<SidebarTreeResult>('sidebarTree', member ? { open, ...(at ? { at } : {}) } : null, ['pages', 'views'], (data, c) => sidebarTouches(data.nodes, me?.id ?? null, { edits: byChange })(c)).data
  const favorites = useLiveRead<PagesResult>('favorites', member ? {} : null, ['favorites', 'pages'], (data, c) => c.collection === 'favorites' || aboutPages(data.pages.map((p) => p.id))(c)).data?.pages ?? []
  const viewsRead = useLiveRead<SidebarViewsResult>('sidebarViews', member && viewIds.length ? { views: viewIds } : null, ['pages', 'cells', 'views'], (data, c) => (c.collection === 'views' && viewIds.includes(c.id)) || aboutDatabases(data.views.map((v) => v.database.id))(c))
  const views = viewsRead.data?.views ?? []
  const shortcuts = useReadAction<{ keys: string[] }>(app, 'shortcuts', member ? {} : null, { collections: ['shortcuts'] }).data?.keys
  const setShortcuts = useCall('setShortcuts')
  const createPage = useCall('createPage')
  const movePage = useCall('movePage')
  const favorite = useCall('favorite')
  const archivePage = useCall('archivePage')
  const duplicatePage = useCall('duplicatePage')
  const duplicateDatabase = useCall('duplicateDatabase')
  const createDatabase = useCall('createDatabase')
  const turnIntoSpace = useCall('turnIntoSpace')
  nav.t = t
  nav.layout = layout
  nav.views = new Map(views.map((v) => [VIEW + v.id, v]))
  nav.navigate = useNavigate()
  nav.quickKeys = shortcuts ?? []
  nav.calls = { setShortcuts: setShortcuts.run, createPage: createPage.run, movePage: movePage.run, favorite: favorite.run, archivePage: archivePage.run, duplicatePage: duplicatePage.run, duplicateDatabase: duplicateDatabase.run, createDatabase: createDatabase.run, turnIntoSpace: turnIntoSpace.run }
  if (!member || !tree) return null

  nav.nodes = new Map(tree.nodes.map((n) => [n.id, n]))
  nav.own = tree.own
  nav.favorites = new Set(favorites.map((p) => p.id))
  nav.web = new Set(tree.web ?? [])
  const inside = new Map<string, Node[]>()
  const viewsIn = new Map<string, TreeView[]>()
  for (const v of tree.views ?? []) viewsIn.get(v.database)?.push(v) ?? viewsIn.set(v.database, [v])
  const top: Node[] = []
  for (const n of tree.nodes) {
    if (n.parent && nav.nodes.has(n.parent)) inside.get(n.parent)?.push(n) ?? inside.set(n.parent, [n])
    else top.push(n)
  }
  let left = SHOWN
  const item = (n: Node, open = false): NavItem | null => {
    if (left-- <= 0) return null
    const children = [
      ...(n.kind === 'database' ? favorites.filter((p) => p.template === n.id).map((p) => ({ title: fill(t.newFromShortcut, { title: label(p) }), path: `/new-row/${p.template}/${p.id}/${added}`, icon: 'add' })) : []),
      ...(viewsIn.get(n.id) ?? []).map((v) => ({ title: v.name, path: `/pages/${n.id}/${v.id}`, icon: VIEW_ICONS[v.type] ?? 'sheet' })),
      ...(inside.get(n.id) ?? []).slice(0, CHILDREN).map((c) => item(c)).filter((c): c is NavItem => c !== null),
    ]
    return {
      title: n.id === tree.own ? t.privateSpace : label(n),
      path: `/pages/${n.id}`,
      icon: n.icon ? undefined : n.kind === 'space' ? (n.private ? 'lock' : 'folder') : n.kind === 'database' ? 'sheet' : 'document',
      menu: menuFor(n, t),
      ...(n.kind === 'database' ? {} : { add: { title: t.addInside } }),
      ...(children.length ? { children, expanded: open } : {}),
      ...(byChange ? { changed: n.edited } : {}),
    }
  }
  const items = (list: Node[], open = false) => list.map((n) => item(n, open)).filter((i): i is NavItem => i !== null)

  nav.quick = new Map()
  const quickItem = (key: string, at: number, all: number): NavItem | null => {
    const page = key.startsWith('p:') ? nav.nodes.get(key.slice(2)) : undefined
    const path = page ? `/pages/${page.id}` : key === 'page' && tree.own ? `/new/${tree.own}/${added}` : key === 'database' && tree.own ? `/new-database/${tree.own}/${added}` : key === 'library' ? '/all' : null
    if (!path) return null
    nav.quick.set(path, key)
    return {
      title: page ? (page.id === tree.own ? t.privateSpace : label(page)) : quickTitle(key, t),
      path,
      icon: page ? (page.icon ? undefined : page.kind === 'database' ? 'sheet' : 'document') : QUICK_ICONS[key],
      menu: [
        { id: 'quick:up', label: t.moveUp, icon: 'arrow-up', ...(at === 0 ? { disabled: true } : {}) },
        { id: 'quick:down', label: t.moveDown, icon: 'arrow-down', ...(at === all - 1 ? { disabled: true } : {}) },
        { id: 'quick:remove', label: t.removeFromQuick, icon: 'x' },
      ],
    }
  }
  const quick = nav.quickKeys
  const quickItems = quick.map((key, at) => quickItem(key, at, quick.length)).filter((i): i is NavItem => i !== null)
  const quickMenu: MenuEntry[] = [
    ...SHORTCUT_KINDS.map((key) => ({ id: `quick:${key}`, label: quickTitle(key, t), icon: QUICK_ICONS[key], checked: quick.includes(key) })),
    { type: 'separator' as const },
    { id: 'quick:reset', label: t.quickReset, icon: 'refresh' },
  ]
  const kept = (p: (typeof favorites)[number]) => !p.template || !nav.nodes.has(p.template)
  const spaces = top.filter((n) => n.kind === 'space' && n.id !== tree.own)
  const own = tree.own ? (inside.get(tree.own) ?? []) : []
  const shared = top.filter((n) => n.kind !== 'space')
  const sections: NavSection[] = [
    { id: QUICK, title: t.quickEntries, collapsible: true, arrange: true, movable: true, items: quickItems, menu: quickMenu },
    ...(favorites.some(kept)
      ? [{ id: 'favorites', title: t.favorites, collapsible: true, arrange: true, items: favorites.filter(kept).map((p) => (p.template ? { title: fill(t.newFromShortcut, { title: label(p) }), path: `/new-row/${p.template}/${p.id}/${added}`, icon: 'add' } : { title: label(p), path: `/pages/${p.id}`, icon: p.icon ? undefined : 'star' })) }]
      : []),
    { id: 'spaces', title: t.spaces, collapsible: true, movable: true, arrange: true, items: items(spaces, true) },
    ...(tree.own ? [{ id: 'private', title: t.privateSpace, collapsible: true, movable: true, arrange: true, items: items(own), add: { title: t.newPage, path: `/new/${tree.own}/${added}` }, menu: newMenu(t) }] : []),
    ...(shared.length ? [{ id: 'shared', title: t.sharedWithMe, collapsible: true, arrange: true, items: items(shared) }] : []),
    ...views.map((v) => ({
      id: VIEW + v.id,
      title: `${v.database.title} · ${v.name}`,
      collapsible: true,
      arrange: true,
      menu: [{ id: 'open', label: t.openView, icon: 'external' }],
      items: v.rows.map((r) => ({ title: label(r), path: `/pages/${r.id}`, icon: r.icon ? undefined : 'document' })),
    })),
  ]
  return { sections, ...(tree.own ? { action: { title: t.newPage, path: `/new/${tree.own}/${added}`, icon: 'add' } } : {}), items: [{ title: t.updates, path: '/updates', icon: 'bell' }, ...(tree.admin ? [{ title: t.publicPages, path: '/published', icon: 'globe' }] : []), { title: t.templateGallery, path: '/templates', icon: 'layers' }, { title: t.deletedPages, path: '/deleted', icon: 'trash', dropTarget: true }], page: '/' }
}

const newMenu = (t: Strings): MenuEntry[] => [
  { id: 'new:page', label: t.newPage, icon: 'add' },
  { id: 'new:database', label: t.newDatabase, icon: 'sheet' },
  { id: 'new:template', label: t.newFromTemplate, icon: 'layers' },
]

async function attempt(call: () => Promise<unknown>, done?: string): Promise<void> {
  try {
    await call()
    if (done) void notify(done)
  } catch (err) {
    if (nav.t) void notify(errorText(err, nav.t))
  }
}

let added = 0

export function rowAdded(): void {
  added += 1
}

export async function addDatabase(parent: string): Promise<boolean> {
  const { calls, t, navigate } = nav
  if (!calls || !t) return false
  let ok = false
  await attempt(async () => {
    const made = (await calls.createDatabase({ parent, title: t.untitledDatabase, tags: t.tagsProperty })) as { id: string }
    ok = true
    added += 1
    navigate?.(`/pages/${made.id}`, { replace: true })
  })
  return ok
}

function saveQuick(keys: string[] | null): void {
  const { calls, t } = nav
  if (!calls || !t) return
  if (!keys) {
    void notify({ message: fill(t.quickFull, { count: MOST_SHORTCUTS }), tone: 'warning' })
    return
  }
  nav.quickKeys = keys
  void attempt(() => calls.setShortcuts({ keys }))
}

function quickChosen(entry: string, key: string | undefined): void {
  const keys = nav.quickKeys
  if (entry === 'quick:reset') {
    const calls = nav.calls
    if (calls) void attempt(() => calls.setShortcuts({ reset: true }))
  } else if (entry === 'quick:up' || entry === 'quick:down') {
    if (key) saveQuick(moveQuick(keys, key, entry === 'quick:up' ? -1 : 1))
  } else if (entry === 'quick:remove') {
    if (key) saveQuick(keys.filter((k) => k !== key))
  } else {
    const kind = entry.slice('quick:'.length)
    if ((SHORTCUT_KINDS as readonly string[]).includes(kind)) saveQuick(toggleQuick(keys, kind))
  }
}

function quickMoved(e: Extract<NavigationEvent, { type: 'move' }>): void {
  const page = pageOf(e.path)
  const key = nav.quick.get(e.path) ?? (page ? quickPage(page) : null)
  if (!key) return
  const fresh = !nav.quickKeys.includes(key)
  const before = e.before ? (nav.quick.get(e.before) ?? null) : null
  saveQuick(fresh && nav.quickKeys.length >= MOST_SHORTCUTS ? null : placeQuick(nav.quickKeys, key, before))
}

export async function addInside(parent: string, replace = false): Promise<boolean> {
  const { calls, t, navigate } = nav
  if (!calls || !t) return false
  let ok = false
  await attempt(async () => {
    const made = (await calls.createPage({ parent, title: t.untitled, inBody: true, ready: true })) as { id: string }
    ok = true
    added += 1
    madeNow.add(made.id)
    if (nav.web.has(parent)) void notify({ message: t.webPlaceNew, tone: 'warning' })
    navigate?.(`/pages/${made.id}`, { replace })
  })
  return ok
}

function moved(e: Extract<NavigationEvent, { type: 'move' }>): void {
  if (e.section === QUICK) return quickMoved(e)
  if (e.from === QUICK) return
  const id = pageOf(e.path)
  const calls = nav.calls
  if (!id || !calls) return
  const before = pageOf(e.before)
  const into = pageOf(e.into) ?? (e.section === 'private' ? nav.own : before ? (nav.nodes.get(before)?.parent ?? null) : null)
  if (!into) return
  const from = nav.nodes.get(id)?.parent ?? null
  const move = () => attempt(() => calls.movePage({ id, parent: into, ...(before ? { before } : {}) }), nav.t?.moved)
  if (!nav.web.has(into) || from === into || (from && nav.web.has(from)) || !nav.t) {
    void move()
    return
  }
  void notify({ message: nav.t.webPlaceMove, tone: 'warning', action: nav.t.moveTo }).then((answer) => (answer === 'action' ? move() : undefined))
}

export function onNavigation(e: NavigationEvent): void {
  const { calls, t } = nav
  if (!calls || !t) return
  if (e.type === 'add') {
    const id = pageOf(e.path)
    if (id) void addInside(id)
  } else if (e.type === 'expand') {
    const id = pageOf(e.path)
    if (id && e.expanded) nav.open?.(id)
  } else if (e.type === 'move') moved(e)
  else if (e.type === 'drop' && e.target === '/deleted') {
    const id = pageOf(e.path)
    if (id && nav.nodes.get(id)?.kind !== 'space') void attempt(() => calls.archivePage({ id }), t.deleted)
  }
  else if (e.type === 'section-menu' && e.section === QUICK) quickChosen(e.entry, undefined)
  else if (e.type === 'menu' && e.entry.startsWith('quick:')) quickChosen(e.entry, nav.quick.get(e.path))
  else if (e.type === 'section-menu' && e.section === 'private' && nav.own) {
    const own = nav.own
    if (e.entry === 'new:page') void addInside(own)
    if (e.entry === 'new:database') void attempt(async () => {
      const made = (await calls.createDatabase({ parent: own, title: t.untitledDatabase, tags: t.tagsProperty })) as { id: string }
      nav.navigate?.(`/pages/${made.id}`)
    })
    if (e.entry === 'new:template') nav.navigate?.('/templates')
  }
  else if (e.type === 'section-menu' && e.entry === 'open') {
    const view = nav.views.get(e.section)
    if (view) nav.navigate?.(`/pages/${view.database.id}/${view.id}`)
  }
  else if (e.type === 'menu') {
    const id = pageOf(e.path)
    const n = id ? nav.nodes.get(id) : undefined
    if (!id) return
    if (e.entry === 'add') void addInside(id)
    if (e.entry === 'database') void attempt(async () => {
      const made = (await calls.createDatabase({ parent: id, title: t.untitledDatabase, tags: t.tagsProperty })) as { id: string }
      nav.navigate?.(`/pages/${made.id}`)
    })
    if (e.entry === 'favorite' || e.entry === 'unfavorite') void attempt(() => calls.favorite({ page: id, on: e.entry === 'favorite' }))
    if (e.entry === 'quick') saveQuick(toggleQuick(nav.quickKeys, quickPage(id)))
    if (e.entry === 'delete') void attempt(() => calls.archivePage({ id }), t.deleted)
    if (e.entry === 'duplicate' && n) {
      const title = fill(t.copyOf, { title: n.title }).slice(0, 300)
      void attempt(() => (n.kind === 'database' ? calls.duplicateDatabase({ id, title }) : calls.duplicatePage({ id, title, children: true })), t.duplicated)
    }
    if (e.entry === 'move' || e.entry === 'rename') ask(id, e.entry)
    if (e.entry === 'turnIntoSpace' && n)
      void notify({ message: fill(t.turnIntoSpaceConfirm, { title: n.title }), action: t.turnIntoSpace }).then((answer) =>
        answer === 'action'
          ? attempt(async () => {
              const made = (await calls.turnIntoSpace({ id })) as { id: string }
              nav.navigate?.(`/pages/${made.id}`)
            }, t.turnedIntoSpace)
          : undefined,
      )
  }
}
