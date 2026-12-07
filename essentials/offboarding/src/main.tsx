import { mountApp } from '@openbase/app-sdk/ui'
import { strings } from '../shared/strings'
import { HomePage, RunPage, RunsPage, TasksPage } from './pages/runs'
import { SetupPage } from './pages/setup'
import { StepPage } from './pages/step'
import { PersonTab } from './pages/tab'

mountApp({
  pages: {
    '/': { title: 'HR Offboarding', titles: strings.byLanguage('appName'), icon: 'briefcase', component: HomePage },
    '/runs': { title: 'Offboardings', titles: strings.byLanguage('offboardings'), icon: 'list', component: RunsPage },
    '/runs/:id': { title: 'Offboarding', titles: strings.byLanguage('offboarding'), icon: 'briefcase', component: RunPage },
    '/steps/:id': { title: 'Step', titles: strings.byLanguage('step'), icon: 'check-circle', component: StepPage },
    '/tasks': { title: 'My tasks', titles: strings.byLanguage('myTasks'), icon: 'check-circle', component: TasksPage },
    '/setup': { title: 'Setup', titles: strings.byLanguage('setup'), icon: 'settings', component: SetupPage },
  },
  surfaces: { 'record:employee@1': PersonTab },
})
