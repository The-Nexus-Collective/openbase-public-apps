import { mountApp } from '@openbase/app-sdk/ui'
import { strings } from '../shared/strings'
import { ReferencePage } from './pages/reference'
import { ReferencesPage } from './pages/list'
import { SettingsPage } from './pages/settings'
import { PersonTab } from './pages/tab'

// The sidebar shows only "HR References" (Till, 2026-12-09): Settings, with the text modules, is HR's and opens from
// the start page. `/modules` stays for links from before.
mountApp({
  pages: {
    '/': { title: 'HR References', titles: strings.byLanguage('appName'), icon: 'document', component: ReferencesPage },
    '/references/:id': { title: 'Reference', titles: strings.byLanguage('reference'), icon: 'document', component: ReferencePage },
    '/settings': { title: 'Settings', titles: strings.byLanguage('settings'), icon: 'settings', component: SettingsPage, nav: false },
    '/modules': { title: 'Settings', titles: strings.byLanguage('settings'), icon: 'settings', component: SettingsPage, nav: false },
  },
  surfaces: { 'record:employee@1': PersonTab },
})
