import { mountApp } from '@openbase/app-sdk/ui'
import { strings } from '../shared/strings'
import { HomePage } from './pages/home'
import { RulesPage } from './pages/rules'
import { SettingsPage } from './pages/settings'

mountApp({
  pages: {
    '/': { title: 'Payroll data', titles: strings.byLanguage('appName'), icon: 'banknote', component: HomePage },
    '/rules': { title: 'Country rules', titles: strings.byLanguage('rules'), icon: 'scale', component: RulesPage },
    '/settings': { title: 'Settings', titles: strings.byLanguage('settings'), icon: 'settings', component: SettingsPage },
  },
})
