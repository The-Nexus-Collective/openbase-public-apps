import { useCollection } from '@openbase/app-sdk/react'
import { mountApp, type AppNavigation } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import type { Space } from '../shared/project'
import { useT } from './i18n'
import { CyclePage, CyclesPage } from './pages/cycles'
import { JiraPage } from './pages/jira'
import { LabelsPage } from './pages/labels'
import { MyTasksPage } from './pages/my'
import { ProjectPanel } from './pages/panel'
import { SpaceSettingsPage } from './pages/settings'
import { SpacePage } from './pages/space'
import { SpacesPage } from './pages/spaces'
import { TaskPage } from './pages/task'

function useNavigation(): AppNavigation {
  const { t } = useT()
  const spaces = useCollection(app, 'spaces', { where: { archived: null }, orderBy: { field: 'name', direction: 'asc' }, limit: 200 }).items as unknown as Space[]
  return {
    sections: [
      {
        id: 'spaces',
        title: t('spaces'),
        collapsible: true,
        items: spaces.map((s) => ({ title: s.name, path: `/spaces/${s.id}`, icon: 'folder', page: '/spaces', ...(s.open ? {} : { marker: 'lock', markerLabel: t('privateMark') }) })),
      },
    ],
  }
}

mountApp({
  pages: {
    '/': { title: 'My tasks', titles: { de: 'Meine Aufgaben', pl: 'Moje zadania', nb: 'Mine oppgaver' }, icon: 'check', component: MyTasksPage },
    '/spaces': { title: 'Spaces', titles: { de: 'Bereiche', pl: 'Przestrzenie', nb: 'Områder' }, icon: 'folder', component: SpacesPage },
    '/labels': { title: 'Labels', titles: { de: 'Labels', pl: 'Etykiety', nb: 'Etiketter' }, icon: 'tag', component: LabelsPage },
    '/spaces/:id': { title: 'Space', titles: { de: 'Bereich', pl: 'Przestrzeń', nb: 'Område' }, component: SpacePage },
    '/spaces/:id/cycles': { title: 'Cycles', titles: { de: 'Zyklen', pl: 'Cykle', nb: 'Sykluser' }, component: CyclesPage },
    '/cycles/:id': { title: 'Cycle', titles: { de: 'Zyklus', pl: 'Cykl', nb: 'Syklus' }, component: CyclePage },
    '/spaces/:id/settings': { title: 'Settings', titles: { de: 'Einstellungen', pl: 'Ustawienia', nb: 'Innstillinger' }, component: SpaceSettingsPage },
    '/import': { title: 'Import from Jira', titles: { de: 'Aus Jira importieren', pl: 'Import z Jiry', nb: 'Importer fra Jira' }, icon: 'upload', component: JiraPage, nav: false, mobile: false },
    '/tasks/:id': { title: 'Task', titles: { de: 'Aufgabe', pl: 'Zadanie', nb: 'Oppgave' }, component: TaskPage },
  },
  navigation: useNavigation,
  surfaces: { 'project.panel': ProjectPanel },
})
