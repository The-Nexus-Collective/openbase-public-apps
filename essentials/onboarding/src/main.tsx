import { mountApp, useShellContext, type AppNavigation } from '@openbase/app-sdk/ui'
import { strings } from '../shared/strings'
import { useAccess, useT } from './i18n'
import { navEntries } from './nav'
import { HomePage, RunPage, RunsPage, TasksPage } from './pages/runs'
import { SetupPage } from './pages/setup'
import { StepPage } from './pages/step'
import { PersonTab } from './pages/tab'
import { ReportsPage, StartPage } from './pages/reports'

/** Every page in the navigation once, only for whom it is (OPEN-245): see `navEntries`. */
function useNavigation(): AppNavigation {
  const { t } = useT()
  const { hr } = useAccess()
  const guest = useShellContext().user?.role === 'guest'
  return { items: navEntries({ hr, guest }, t) }
}

mountApp({
  pages: {
    '/': { title: 'HR Onboarding', titles: strings.byLanguage('appName'), icon: 'briefcase', component: HomePage, nav: false },
    '/runs': { title: 'Onboardings', titles: strings.byLanguage('onboardings'), icon: 'list', component: RunsPage, nav: false },
    '/runs/:id': { title: 'Onboarding', titles: strings.byLanguage('onboarding'), icon: 'briefcase', component: RunPage },
    '/steps/:id': { title: 'Step', titles: strings.byLanguage('step'), icon: 'check', component: StepPage },
    '/tasks': { title: 'My tasks', titles: strings.byLanguage('myTasks'), icon: 'check', component: TasksPage, nav: false },
    '/start': { title: 'Start onboardings', titles: strings.byLanguage('startOnboardings'), icon: 'play', component: StartPage, nav: false },
    '/reports': { title: 'Reports', titles: strings.byLanguage('reports'), icon: 'chart', component: ReportsPage, nav: false },
    '/setup': { title: 'Settings', titles: strings.byLanguage('setup'), icon: 'settings', component: SetupPage, nav: false },
    '/setup/:part': { title: 'Settings', titles: strings.byLanguage('setup'), icon: 'settings', component: SetupPage, nav: false },
  },
  surfaces: { 'record:employee@1': PersonTab },
  navigation: useNavigation,
})
