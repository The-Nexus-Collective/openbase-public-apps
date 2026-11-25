import { useAction, useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import { mountApp, type PageDefinition, useNavigate, type AppNavigation, type MenuEntry, type NavigationEvent, type NavItem } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import { placeOrder, rankBetween, type Cycle, type FavoritePlace, type Member, type Module, type SavedView, type Space } from '../shared/project'
import { withCommands } from './commands'
import { useT } from './i18n'
import { attempt } from './project'
import { WorkspaceAnalyticsPage } from './pages/analytics'
import { ArchivesPage } from './pages/archives'
import { DraftsPage, NewTaskPage } from './pages/drafts'
import { CyclePage, CyclesPage, WorkspaceCyclesPage } from './pages/cycles'
import { FavoriteFolderPage } from './pages/favorites'
import { HomePage, StickiesPage } from './pages/home'
import { IntakePage } from './pages/intake'
import { JiraPage } from './pages/jira'
import { LabelsPage } from './pages/labels'
import { ModulePage, ModulesPage } from './pages/modules'
import { MyTasksPage, PersonPage } from './pages/my'
import { OverviewPage } from './pages/overview'
import { ProjectPanel } from './pages/panel'
import { SpaceSettingsPage } from './pages/settings'
import { SpacePage } from './pages/space'
import { ArchivedSpacesPage, NewSpacePage, SpacesPage } from './pages/spaces'
import { TaskPage } from './pages/task'
import { SpaceViewsPage, WorkspaceViewListPage, WorkspaceViewsPage } from './pages/views'

type Move = Extract<NavigationEvent, { type: 'move' }>
type Favorite = { path: string; title: string; icon?: string; avatar?: NavItem['avatar']; marker?: string; markerLabel?: string; menu: MenuEntry[]; off: () => Promise<unknown> }

const nav: { menu: ((path: string, entry: string) => void) | null; section: ((section: string, entry: string) => void) | null; move: ((e: Move) => void) | null } = { menu: null, section: null, move: null }
const FOLDER = '/favorites/'
const none = { where: { person: '' }, limit: 1 }

function useNavigation(): AppNavigation {
  const { t } = useT()
  const navigate = useNavigate()
  const spaces = useCollection(app, 'spaces', { where: { archived: null }, orderBy: { field: 'name', direction: 'asc' }, limit: 200 }).items as unknown as Space[]
  const me = useMe(app).user?.id
  const mine = useCollection(app, 'members', me ? { where: { person: me }, limit: 500 } : none).items as unknown as Member[]
  const cycles = useCollection(app, 'cycles', me ? { where: { favorites: me }, orderBy: { field: 'name', direction: 'asc' }, limit: 100 } : none).items as unknown as Cycle[]
  const modules = useCollection(app, 'modules', me ? { where: { favorites: me }, orderBy: { field: 'name', direction: 'asc' }, limit: 100 } : none).items as unknown as Module[]
  const placed = useCollection(app, 'favoritePlaces', me ? { where: { person: me }, limit: 500 } : none)
  const places = placed.items as unknown as FavoritePlace[]
  const favorite = useAction(app, 'favoriteSpace')
  const favoriteCycle = useAction(app, 'favoriteCycle')
  const favoriteModule = useAction(app, 'favoriteModule')
  const favoriteView = useAction(app, 'favoriteView')
  const archive = useAction(app, 'archiveSpace')
  const leave = useAction(app, 'removeMember')
  const order = useAction(app, 'moveSpace')
  const arrange = useAction(app, 'arrangeFavorites')
  const removeFolder = useAction(app, 'removeFavoriteFolder')
  const views = (useReadAction<{ views: SavedView[] }>(app, 'listViews', me ? { favorites: true } : null, { collections: ['savedViews'] }).data?.views ?? [])
  const starred = spaces.filter((s) => !!me && s.favorites?.includes(me))
  const admin = (s: Space) => !!me && (s.owners.includes(me) || mine.some((m) => m.space === s.id && m.role === 'admin'))
  const rankOf = new Map(mine.map((m) => [m.space, m.rank]))
  const joined = spaces
    .filter((s) => rankOf.has(s.id))
    .map((s) => ({ s, rank: rankOf.get(s.id), name: s.name }))
    .sort(placeOrder)
    .map((x) => x.s)
  const unstar: MenuEntry = { id: 'unstar', label: t('unstarSpace'), icon: 'star-filled' }
  const menu = (s: Space): MenuEntry[] => [
    { id: 'settings', label: t('settings'), icon: 'settings' },
    { id: 'link', label: t('copyLink'), icon: 'link', share: { path: `/spaces/${s.id}`, title: s.name } },
    starred.includes(s) ? unstar : { id: 'star', label: t('starSpace'), icon: 'star' },
    { id: 'archives', label: t('openArchives'), icon: 'archive' },
    { type: 'separator' },
    ...(admin(s) ? [{ id: 'archive', label: t('archiveSpace'), icon: 'archive' as const }] : []),
    ...(me && !s.owners.includes(me) && mine.some((m) => m.space === s.id) ? [{ id: 'leave', label: t('leaveSpace'), icon: 'arrow-right' as const, tone: 'danger' as const }] : []),
  ]
  const look = (s: Space) => ({ ...(s.icon ? { avatar: { color: s.color ?? 'blue', icon: s.icon } } : { icon: 'folder' }), ...(s.open ? {} : { marker: 'lock', markerLabel: t('privateMark') }) })
  const item = (s: Space): NavItem => ({
    title: s.name,
    path: `/spaces/${s.id}`,
    ...look(s),
    menu: menu(s),
    children: [
      { title: t('overview'), path: `/spaces/${s.id}/overview`, icon: 'chart' },
      { title: t('spaceTasks'), path: `/spaces/${s.id}/items`, icon: 'list' },
      ...(s.cycles ? [{ title: t('cycles'), path: `/spaces/${s.id}/cycles`, icon: 'refresh' }] : []),
      ...(s.modules ? [{ title: t('modules'), path: `/spaces/${s.id}/modules`, icon: 'layers' }] : []),
      ...(s.views !== false ? [{ title: t('views'), path: `/spaces/${s.id}/views`, icon: 'eye' }] : []),
      ...(s.intake ? [{ title: t('intake'), path: `/spaces/${s.id}/intake`, icon: 'inbox' }] : []),
    ],
  })
  const favorites: Favorite[] = [
    ...starred.map((s) => ({ path: `/spaces/${s.id}`, title: s.name, ...look(s), menu: menu(s), off: () => favorite.run({ id: s.id, on: false }) })),
    ...cycles.map((c) => ({ path: `/cycles/${c.id}`, title: c.name, icon: 'refresh', menu: [unstar], off: () => favoriteCycle.run({ id: c.id, on: false }) })),
    ...modules.map((m) => ({ path: `/modules/${m.id}`, title: m.name, icon: 'layers', menu: [unstar], off: () => favoriteModule.run({ id: m.id, on: false }) })),
    ...views.map((v) => ({ path: v.space ? `/spaces/${v.space}/views/${v.id}` : `/views/${v.id}`, title: v.name, icon: 'eye', menu: [unstar], off: () => favoriteView.run({ id: v.id, on: false }) })),
  ]
  const placeOf = new Map(places.filter((p) => p.path).map((p) => [p.path!, p]))
  const folders = places.filter((p) => !p.path)
  const folderOf = (f: Favorite) => folders.find((x) => x.id === placeOf.get(f.path)?.folder)?.id ?? null
  const ranked = <X,>(list: X[], rank: (x: X) => string | null | undefined) => list.map((x) => ({ x, rank: rank(x), name: '' })).sort(placeOrder).map((y) => y.x)
  const inside = (folder: string | null) => ranked(favorites.filter((f) => folderOf(f) === folder), (f) => placeOf.get(f.path)?.rank)
  const top = ranked<FavoritePlace | Favorite>([...folders, ...inside(null)], (x) => ('off' in x ? placeOf.get(x.path)?.rank : x.rank))
  const entry = ({ off: _, ...f }: Favorite): NavItem => f
  const favoriteItems = top.map((x): NavItem =>
    'off' in x
      ? entry(x)
      : {
          title: x.name || t('newFolder'),
          path: `${FOLDER}${x.id}`,
          icon: 'folder',
          menu: [{ id: 'rename', label: t('renameFolder'), icon: 'edit' }, unstar],
          children: inside(x.id).map(entry),
        },
  )
  nav.move = (e) => {
    if (e.section === 'spaces') {
      const id = (p: string) => /^\/spaces\/([^/]+)$/.exec(p)?.[1]
      const space = id(e.path)
      if (!e.into && space && rankOf.has(space)) void attempt(order.run({ space, ...(e.before && id(e.before) ? { before: id(e.before) } : {}) }), t)
      return
    }
    const into = e.into?.startsWith(FOLDER) ? e.into.slice(FOLDER.length) : null
    if ((e.into && !into) || (into && e.path.startsWith(FOLDER))) return
    const peers = (into ? inside(into).map((f) => f.path) : favoriteItems.map((i) => i.path)).filter((p) => p !== e.path)
    const at = e.before ? peers.indexOf(e.before) : -1
    peers.splice(at < 0 ? peers.length : at, 0, e.path)
    void attempt(arrange.run({ paths: peers, ...(into ? { folder: into } : {}) }), t)
  }
  nav.section = (section, chosen) => {
    if (section !== 'favorites' || chosen !== 'folder' || !me) return
    const first = top.map((x) => ('off' in x ? placeOf.get(x.path)?.rank : x.rank)).find((r) => !!r) ?? null
    void placed.insert({ person: me, name: t('newFolder'), rank: rankBetween(null, first) }).then(
      (row) => navigate(`${FOLDER}${(row as { id: string }).id}`),
      (err: unknown) => void attempt(Promise.reject(err), t),
    )
  }
  nav.menu = (path, chosen) => {
    if (path.startsWith(FOLDER)) {
      const folder = path.slice(FOLDER.length)
      if (chosen === 'rename') navigate(path)
      else if (chosen === 'unstar') void attempt(removeFolder.run({ id: folder }), t)
      return
    }
    const fav = favorites.find((f) => f.path === path)
    if (chosen === 'unstar' && fav) {
      const row = placeOf.get(path)
      void attempt(Promise.all([fav.off(), ...(row ? [placed.remove(row.id)] : [])]), t)
      return
    }
    const space = spaces.find((s) => path === `/spaces/${s.id}`)
    if (!space) return
    if (chosen === 'star') void attempt(favorite.run({ id: space.id, on: true }), t)
    else if (chosen === 'settings' || chosen === 'archives') navigate(`/spaces/${space.id}/${chosen}`)
    else if (chosen === 'archive') void attempt(archive.run({ id: space.id, archived: true }), t).then((ok) => ok && navigate('/spaces'))
    else if (chosen === 'leave' && me) void attempt(leave.run({ space: space.id, person: me }), t).then((ok) => ok && navigate('/spaces'))
  }
  return {
    sections: [
      ...(favoriteItems.length ? [{ id: 'favorites', title: t('favorites'), collapsible: true, movable: true, menu: [{ id: 'folder', label: t('createFolder'), icon: 'add' }], items: favoriteItems }] : []),
      { id: 'spaces', title: t('spaces'), collapsible: true, movable: true, add: { title: t('newSpace'), path: '/new-space' }, items: joined.map(item) },
    ],
    action: { title: t('newTask'), path: '/new', icon: 'add' },
    filter: t('filterNav'),
  }
}

function onNavigation(e: NavigationEvent) {
  if (e.type === 'menu') nav.menu?.(e.path, e.entry)
  else if (e.type === 'section-menu') nav.section?.(e.section, e.entry)
  else if (e.type === 'move') nav.move?.(e)
}

const PAGES: Record<string, PageDefinition> = {
    '/': { title: 'Home', titles: { de: 'Start', pl: 'Start', nb: 'Hjem' }, icon: 'home', component: HomePage },
    '/my': { title: 'Your work', titles: { de: 'Meine Arbeit', pl: 'Moja praca', nb: 'Mitt arbeid' }, icon: 'user', component: MyTasksPage },
    '/spaces': { title: 'Spaces', titles: { de: 'Bereiche', pl: 'Przestrzenie', nb: 'Områder' }, icon: 'folder', component: SpacesPage },
    '/labels': { title: 'Labels', titles: { de: 'Labels', pl: 'Etykiety', nb: 'Etiketter' }, icon: 'tag', component: LabelsPage },
    '/spaces/:id': { title: 'Space', titles: { de: 'Bereich', pl: 'Przestrzeń', nb: 'Område' }, component: SpacePage },
    '/spaces/:id/overview': { title: 'Overview', titles: { de: 'Übersicht', pl: 'Przegląd', nb: 'Oversikt' }, component: OverviewPage },
    '/spaces/:id/items': { title: 'Space', titles: { de: 'Bereich', pl: 'Przestrzeń', nb: 'Område' }, component: SpacePage },
    '/spaces/:id/views/:view': { title: 'Space', titles: { de: 'Bereich', pl: 'Przestrzeń', nb: 'Område' }, component: SpacePage },
    '/views': { title: 'Views', titles: { de: 'Ansichten', pl: 'Widoki', nb: 'Visninger' }, icon: 'eye', component: WorkspaceViewsPage },
    '/views/all': { title: 'All views', titles: { de: 'Alle Ansichten', pl: 'Wszystkie widoki', nb: 'Alle visninger' }, component: WorkspaceViewListPage, nav: false },
    '/new': { title: 'New task', titles: { de: 'Neue Aufgabe', pl: 'Nowe zadanie', nb: 'Ny oppgave' }, component: NewTaskPage, nav: false },
    '/new-space': { title: 'New space', titles: { de: 'Neuer Bereich', pl: 'Nowa przestrzeń', nb: 'Nytt område' }, component: NewSpacePage, nav: false },
    '/drafts': { title: 'Drafts', titles: { de: 'Entwürfe', pl: 'Szkice', nb: 'Utkast' }, icon: 'edit', component: DraftsPage },
    '/analytics': { title: 'Analytics', titles: { de: 'Analysen', pl: 'Analityka', nb: 'Analyse' }, icon: 'chart', component: WorkspaceAnalyticsPage },
    '/analytics/:tab': { title: 'Analytics', titles: { de: 'Analysen', pl: 'Analityka', nb: 'Analyse' }, component: WorkspaceAnalyticsPage, nav: false },
    '/cycles': { title: 'Cycles', titles: { de: 'Zyklen', pl: 'Cykle', nb: 'Sykluser' }, icon: 'refresh', component: WorkspaceCyclesPage },
    '/views/tasks/:mine': { title: 'Views', titles: { de: 'Ansichten', pl: 'Widoki', nb: 'Visninger' }, component: WorkspaceViewsPage },
    '/views/:view': { title: 'View', titles: { de: 'Ansicht', pl: 'Widok', nb: 'Visning' }, component: WorkspaceViewsPage },
    '/spaces/:id/cycles': { title: 'Cycles', titles: { de: 'Zyklen', pl: 'Cykle', nb: 'Sykluser' }, component: CyclesPage },
    '/spaces/:id/modules': { title: 'Modules', titles: { de: 'Module', pl: 'Moduły', nb: 'Moduler' }, component: ModulesPage },
    '/spaces/:id/views': { title: 'Views', titles: { de: 'Ansichten', pl: 'Widoki', nb: 'Visninger' }, component: SpaceViewsPage },
    '/spaces/:id/archives': { title: 'Archives', titles: { de: 'Archiv', pl: 'Archiwum', nb: 'Arkiv' }, component: ArchivesPage },
    '/archives': { title: 'Archived spaces', titles: { de: 'Archivierte Bereiche', pl: 'Zarchiwizowane przestrzenie', nb: 'Arkiverte områder' }, component: ArchivedSpacesPage, nav: false },
    '/stickies': { title: 'Stickies', titles: { de: 'Notizzettel', pl: 'Karteczki', nb: 'Lapper' }, component: StickiesPage, nav: false },
    '/spaces/:id/intake': { title: 'Intake', titles: { de: 'Eingang', pl: 'Zgłoszenia', nb: 'Innboks' }, component: IntakePage },
    '/modules/:id': { title: 'Module', titles: { de: 'Modul', pl: 'Moduł', nb: 'Modul' }, component: ModulePage },
    '/cycles/:id': { title: 'Cycle', titles: { de: 'Zyklus', pl: 'Cykl', nb: 'Syklus' }, component: CyclePage },
    '/spaces/:id/settings': { title: 'Settings', titles: { de: 'Einstellungen', pl: 'Ustawienia', nb: 'Innstillinger' }, component: SpaceSettingsPage },
    '/import': { title: 'Import from Jira', titles: { de: 'Aus Jira importieren', pl: 'Import z Jiry', nb: 'Importer fra Jira' }, icon: 'upload', component: JiraPage, nav: false, mobile: false },
    '/favorites/:id': { title: 'Folder', titles: { de: 'Ordner', pl: 'Folder', nb: 'Mappe' }, component: FavoriteFolderPage },
    '/people/:id': { title: 'Profile', titles: { de: 'Profil', pl: 'Profil', nb: 'Profil' }, component: PersonPage },
    '/tasks/:id': { title: 'Task', titles: { de: 'Aufgabe', pl: 'Zadanie', nb: 'Oppgave' }, component: TaskPage },
}

mountApp({
  pages: Object.fromEntries(Object.entries(PAGES).map(([path, page]) => [path, { ...page, component: withCommands(page.component, path.startsWith('/spaces/:id')) }])),
  navigation: useNavigation,
  onNavigation,
  surfaces: { 'project.panel': ProjectPanel },
})
