import { mountApp } from '@openbase/app-sdk/ui'
import { strings } from '../shared/strings'
import { ModulesPage } from './pages/modules'
import { ReferencePage } from './pages/reference'
import { ReferencesPage } from './pages/list'
import { PersonTab } from './pages/tab'

mountApp({
  pages: {
    '/': { title: 'HR References', titles: strings.byLanguage('appName'), icon: 'file-text', component: ReferencesPage },
    '/references/:id': { title: 'Reference', titles: strings.byLanguage('reference'), icon: 'file-text', component: ReferencePage },
    '/modules': { title: 'Text modules', titles: strings.byLanguage('modules'), icon: 'settings', component: ModulesPage },
  },
  surfaces: { 'record:employee@1': PersonTab },
})
