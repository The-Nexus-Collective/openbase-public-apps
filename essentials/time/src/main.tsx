import { mountApp } from '@openbase/app-sdk/ui'
import { strings } from '../shared/strings'
import { AboutPage } from './pages/about'
import { AccountPage } from './pages/account'
import { FlagsPage } from './pages/flags'
import { HomePage } from './pages/home'
import { MonthsPage } from './pages/months'
import { PoliciesPage } from './pages/policies'
import { SettingsPage } from './pages/settings'
import { TeamPage } from './pages/team'

mountApp({
  pages: {
    '/': { title: 'My time', titles: strings.byLanguage('myTime'), icon: 'clock', component: HomePage },
    '/team': { title: 'Team', titles: strings.byLanguage('team'), icon: 'users', component: TeamPage },
    '/account': { title: 'Overtime account', titles: strings.byLanguage('account'), icon: 'calculator', component: AccountPage },
    '/months': { title: 'Months', titles: strings.byLanguage('months'), icon: 'calendar', component: MonthsPage },
    '/policies': { title: 'Policies', titles: strings.byLanguage('policies'), icon: 'list', component: PoliciesPage },
    '/flags': { title: 'Flags', titles: strings.byLanguage('flags'), icon: 'flag', component: FlagsPage },
    '/about': { title: 'What Time records', titles: strings.byLanguage('about'), icon: 'info', component: AboutPage },
    '/settings': { title: 'Settings', titles: strings.byLanguage('settings'), icon: 'settings', component: SettingsPage },
  },
})
