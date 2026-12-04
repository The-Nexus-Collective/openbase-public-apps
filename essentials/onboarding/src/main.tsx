import { mountApp } from '@openbase/app-sdk/ui'
import { strings } from '../shared/strings'
import { HomePage, RunPage, RunsPage, TasksPage } from './pages/runs'
import { SetupPage } from './pages/setup'
import { StepPage } from './pages/step'
import { PersonTab } from './pages/tab'

mountApp({
  pages: {
    '/': { title: 'Onboarding', titles: strings.byLanguage('appName'), icon: 'clipboard-check', component: HomePage },
    '/runs': { title: 'Onboardings', titles: strings.byLanguage('onboardings'), icon: 'list', component: RunsPage },
    '/runs/:id': { title: 'Onboarding', titles: strings.byLanguage('onboarding'), icon: 'clipboard-check', component: RunPage },
    '/steps/:id': { title: 'Step', titles: strings.byLanguage('step'), icon: 'check-circle', component: StepPage },
    '/tasks': { title: 'My tasks', titles: strings.byLanguage('myTasks'), icon: 'check-circle', component: TasksPage },
    '/setup': { title: 'Setup', titles: strings.byLanguage('setup'), icon: 'settings', component: SetupPage },
  },
  surfaces: { 'record:employee@1': PersonTab },
})
