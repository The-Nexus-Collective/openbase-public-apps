import { mountApp } from '@openbase/app-sdk/ui'
import { strings } from '../shared/strings'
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
    '/account': { title: 'Overtime account', titles: strings.byLanguage('account'), icon: 'chart', component: AccountPage },
    '/months': { title: 'Months', titles: strings.byLanguage('months'), icon: 'calendar', component: MonthsPage },
    '/policies': { title: 'Policies', titles: strings.byLanguage('policies'), icon: 'list', component: PoliciesPage },
    '/flags': { title: 'Flags', titles: strings.byLanguage('flags'), icon: 'bell', component: FlagsPage },
    // No menu item: the information opens from My time and Settings; old links to /about open it on My time.
    '/about': { title: 'What is recorded', titles: strings.byLanguage('about'), icon: 'eye', nav: false, component: () => <HomePage about /> },
    '/settings': { title: 'Settings', titles: strings.byLanguage('settings'), icon: 'settings', component: SettingsPage },
  },
})
