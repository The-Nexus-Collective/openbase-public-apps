import { mountApp } from '@openbase/app-sdk/ui'
import { strings } from '../shared/strings'
import { AccountPage } from './pages/account'
import { FlagsPage } from './pages/flags'
import { HomePage } from './pages/home'
import { SettingsPage } from './pages/settings'
import { TeamPage } from './pages/team'

mountApp({
  pages: {
    '/': { title: 'My time', titles: strings.byLanguage('myTime'), icon: 'clock', component: HomePage },
    '/team': { title: 'Team', titles: strings.byLanguage('team'), icon: 'users', component: TeamPage },
    '/account': { title: 'Overtime account', titles: strings.byLanguage('account'), icon: 'calculator', component: AccountPage },
    '/flags': { title: 'Flags', titles: strings.byLanguage('flags'), icon: 'flag', component: FlagsPage },
    '/settings': { title: 'Settings', titles: strings.byLanguage('settings'), icon: 'settings', component: SettingsPage },
  },
})
