import { useAction, useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import { mountApp, useNavigate, type AppNavigation, type MenuEntry, type NavigationEvent, type NavItem } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import type { Member, SavedView, Space } from '../shared/project'
import { useT } from './i18n'
import { attempt } from './project'
import { WorkspaceAnalyticsPage } from './pages/analytics'
import { ArchivesPage } from './pages/archives'
import { DraftsPage, NewTaskPage } from './pages/drafts'
import { CyclePage, CyclesPage, WorkspaceCyclesPage } from './pages/cycles'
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
import { NewSpacePage, SpacesPage } from './pages/spaces'
import { TaskPage } from './pages/task'
import { SpaceViewsPage, WorkspaceViewListPage, WorkspaceViewsPage } from './pages/views'

const nav: { run: ((space: Space, entry: string) => void) | null; spaces: Space[] } = { run: null, spaces: [] }

function useNavigation(): AppNavigation {
  const { t } = useT()
  const navigate = useNavigate()
  const spaces = useCollection(app, 'spaces', { where: { archived: null }, orderBy: { field: 'name', direction: 'asc' }, limit: 200 }).items as unknown as Space[]
  const me = useMe(app).user?.id
  const mine = useCollection(app, 'members', me ? { where: { person: me }, limit: 500 } : { where: { person: '' }, limit: 1 }).items as unknown as Member[]
  const favorite = useAction(app, 'favoriteSpace')
  const archive = useAction(app, 'archiveSpace')
  const leave = useAction(app, 'removeMember')
  const favorites = (useReadAction<{ views: SavedView[] }>(app, 'listViews', me ? { favorites: true } : null, { collections: ['savedViews'] }).data?.views ?? [])
  const starred = spaces.filter((s) => !!me && s.favorites?.includes(me))
  const admin = (s: Space) => !!me && (s.owners.includes(me) || mine.some((m) => m.space === s.id && m.role === 'admin'))
  nav.spaces = spaces
  nav.run = (space, entry) => {
    if (entry === 'star' || entry === 'unstar') void attempt(favorite.run({ id: space.id, on: entry === 'star' }), t)
    else if (entry === 'settings' || entry === 'archives') navigate(`/spaces/${space.id}/${entry}`)
    else if (entry === 'archive') void attempt(archive.run({ id: space.id, archived: true }), t).then((ok) => ok && navigate('/spaces'))
    else if (entry === 'leave' && me) void attempt(leave.run({ space: space.id, person: me }), t).then((ok) => ok && navigate('/spaces'))
  }
  const menu = (s: Space): MenuEntry[] => [
    { id: 'settings', label: t('settings'), icon: 'settings' },
    { id: 'link', label: t('copyLink'), icon: 'link', share: { path: `/spaces/${s.id}`, title: s.name } },
    starred.includes(s) ? { id: 'unstar', label: t('unstarSpace'), icon: 'star-filled' } : { id: 'star', label: t('starSpace'), icon: 'star' },
    { id: 'archives', label: t('openArchives'), icon: 'archive' },
    { type: 'separator' },
    ...(admin(s) ? [{ id: 'archive', label: t('archiveSpace'), icon: 'archive' as const }] : []),
    ...(me && !s.owners.includes(me) && mine.some((m) => m.space === s.id) ? [{ id: 'leave', label: t('leaveSpace'), icon: 'arrow-right' as const, tone: 'danger' as const }] : []),
  ]
  const item = (s: Space, where: string): NavItem => ({
    title: s.name,
    path: `/spaces/${s.id}`,
    ...(s.icon ? { avatar: { color: s.color ?? 'blue', icon: s.icon } } : { icon: 'folder' }),
    ...(s.open ? {} : { marker: 'lock', markerLabel: t('privateMark') }),
    menu: menu(s),
    ...(where === 'spaces'
      ? {
          children: [
            { title: t('overview'), path: `/spaces/${s.id}/overview`, icon: 'chart' },
            { title: t('spaceTasks'), path: `/spaces/${s.id}/items`, icon: 'list' },
            { title: t('cycles'), path: `/spaces/${s.id}/cycles`, icon: 'refresh' },
            { title: t('modules'), path: `/spaces/${s.id}/modules`, icon: 'layers' },
            ...(s.views !== false ? [{ title: t('views'), path: `/spaces/${s.id}/views`, icon: 'eye' }] : []),
            ...(s.intake ? [{ title: t('intake'), path: `/spaces/${s.id}/intake`, icon: 'inbox' }] : []),
          ],
        }
      : {}),
  })
  const views = favorites.map((v) => ({ title: v.name, path: v.space ? `/spaces/${v.space}/views/${v.id}` : `/views/${v.id}`, icon: 'star', page: v.space ? '/spaces' : '/views' }))
  return {
    sections: [
      ...(starred.length || views.length ? [{ id: 'favorites', title: t('favorites'), collapsible: true, items: [...starred.map((s) => item(s, 'favorites')), ...views] }] : []),
      { id: 'spaces', title: t('spaces'), collapsible: true, add: { title: t('newSpace'), path: '/new-space' }, items: spaces.map((s) => item(s, 'spaces')) },
    ],
    action: { title: t('newTask'), path: '/new', icon: 'add' },
  }
}

function onNavigation(e: NavigationEvent) {
  if (e.type !== 'menu' || !nav.run) return
  const id = /^\/spaces\/([^/?]+)/.exec(e.path)?.[1]
  const space = nav.spaces.find((s) => s.id === id)
  if (space) nav.run(space, e.entry)
}

mountApp({
  pages: {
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
    '/cycles': { title: 'Cycles', titles: { de: 'Zyklen', pl: 'Cykle', nb: 'Sykluser' }, icon: 'refresh', component: WorkspaceCyclesPage },
    '/views/:view': { title: 'View', titles: { de: 'Ansicht', pl: 'Widok', nb: 'Visning' }, component: WorkspaceViewsPage },
    '/spaces/:id/cycles': { title: 'Cycles', titles: { de: 'Zyklen', pl: 'Cykle', nb: 'Sykluser' }, component: CyclesPage },
    '/spaces/:id/modules': { title: 'Modules', titles: { de: 'Module', pl: 'Moduły', nb: 'Moduler' }, component: ModulesPage },
    '/spaces/:id/views': { title: 'Views', titles: { de: 'Ansichten', pl: 'Widoki', nb: 'Visninger' }, component: SpaceViewsPage },
    '/spaces/:id/archives': { title: 'Archives', titles: { de: 'Archiv', pl: 'Archiwum', nb: 'Arkiv' }, component: ArchivesPage },
    '/archives': { title: 'Archived spaces', titles: { de: 'Archivierte Bereiche', pl: 'Zarchiwizowane przestrzenie', nb: 'Arkiverte områder' }, component: ArchivesPage, nav: false },
    '/stickies': { title: 'Stickies', titles: { de: 'Notizzettel', pl: 'Karteczki', nb: 'Lapper' }, component: StickiesPage, nav: false },
    '/spaces/:id/intake': { title: 'Intake', titles: { de: 'Eingang', pl: 'Zgłoszenia', nb: 'Innboks' }, component: IntakePage },
    '/modules/:id': { title: 'Module', titles: { de: 'Modul', pl: 'Moduł', nb: 'Modul' }, component: ModulePage },
    '/cycles/:id': { title: 'Cycle', titles: { de: 'Zyklus', pl: 'Cykl', nb: 'Syklus' }, component: CyclePage },
    '/spaces/:id/settings': { title: 'Settings', titles: { de: 'Einstellungen', pl: 'Ustawienia', nb: 'Innstillinger' }, component: SpaceSettingsPage },
    '/import': { title: 'Import from Jira', titles: { de: 'Aus Jira importieren', pl: 'Import z Jiry', nb: 'Importer fra Jira' }, icon: 'upload', component: JiraPage, nav: false, mobile: false },
    '/people/:id': { title: 'Profile', titles: { de: 'Profil', pl: 'Profil', nb: 'Profil' }, component: PersonPage },
    '/tasks/:id': { title: 'Task', titles: { de: 'Aufgabe', pl: 'Zadanie', nb: 'Oppgave' }, component: TaskPage },
  },
  navigation: useNavigation,
  onNavigation,
  surfaces: { 'project.panel': ProjectPanel },
})
