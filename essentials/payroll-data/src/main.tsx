import { mountApp } from '@openbase/app-sdk/ui'
import { strings } from '../shared/strings'
import { HomePage } from './pages/home'
import { ImportPage } from './pages/import'
import { ExportsPage } from './pages/exports'
import { MePage } from './pages/me'
import { MonthsPage } from './pages/months'
import { PeoplePage } from './pages/people'
import { ProposalsPage } from './pages/proposals'
import { RulesPage } from './pages/rules'
import { SettingsPage } from './pages/settings'

mountApp({
  pages: {
    '/': { title: 'HR Payroll data', titles: strings.byLanguage('appName'), icon: 'banknote', component: HomePage },
    '/me': { title: 'My payroll data', titles: strings.byLanguage('myData'), icon: 'user', component: MePage },
    '/months': { title: 'Months', titles: strings.byLanguage('months'), icon: 'calendar', component: MonthsPage },
    '/exports': { title: 'Exports', titles: strings.byLanguage('exports'), icon: 'download', component: ExportsPage },
    '/people': { title: 'People', titles: strings.byLanguage('people'), icon: 'users', component: PeoplePage },
    '/proposals': { title: 'Proposed changes', titles: strings.byLanguage('proposals'), icon: 'inbox', component: ProposalsPage },
    '/import': { title: 'Import', titles: strings.byLanguage('import'), icon: 'upload', component: ImportPage },
    '/import/:run': { title: 'Import', titles: strings.byLanguage('import'), icon: 'upload', component: ImportPage },
    '/rules': { title: 'Country rules', titles: strings.byLanguage('rules'), icon: 'scale', component: RulesPage },
    '/settings': { title: 'Settings', titles: strings.byLanguage('settings'), icon: 'settings', component: SettingsPage },
  },
})
