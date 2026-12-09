import { mountApp, type AppNavigation } from '@openbase/app-sdk/ui'
import { strings } from '../shared/strings'
import { useAccess, useT } from './i18n'
import { navEntries } from './nav'
import { HomePage, RunPage, RunsPage, TasksPage } from './pages/runs'
import { SetupPage } from './pages/setup'
import { StepPage } from './pages/step'
import { PersonTab } from './pages/tab'

/** The settings in the navigation only for HR (offboarding). */
function useNavigation(): AppNavigation {
  const { t } = useT()
  const { hr } = useAccess()
  return { items: navEntries({ hr }, t) }
}

mountApp({
  pages: {
    '/': { title: 'HR Offboarding', titles: strings.byLanguage('appName'), icon: 'briefcase', component: HomePage },
    '/runs': { title: 'Offboardings', titles: strings.byLanguage('offboardings'), icon: 'list', component: RunsPage, nav: false },
    '/runs/:id': { title: 'Offboarding', titles: strings.byLanguage('offboarding'), icon: 'briefcase', component: RunPage },
    '/steps/:id': { title: 'Step', titles: strings.byLanguage('step'), icon: 'check', component: StepPage },
    '/tasks': { title: 'My tasks', titles: strings.byLanguage('myTasks'), icon: 'check', component: TasksPage },
    '/setup': { title: 'Settings', titles: strings.byLanguage('setup'), icon: 'settings', component: SetupPage, nav: false },
  },
  surfaces: { 'record:employee@1': PersonTab },
  navigation: useNavigation,
})
