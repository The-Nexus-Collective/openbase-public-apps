import { mountApp } from '@openbase/app-sdk/ui'
import { strings } from '../shared/strings'
import { FlagsPage } from './pages/flags'
import { HomePage } from './pages/home'
import { SettingsPage } from './pages/settings'
import { TeamPage } from './pages/team'

mountApp({
  pages: {
    '/': { title: 'My time', titles: strings.byLanguage('myTime'), icon: 'clock', component: HomePage },
    '/team': { title: 'Team', titles: strings.byLanguage('team'), icon: 'users', component: TeamPage },
    '/flags': { title: 'Flags', titles: strings.byLanguage('flags'), icon: 'flag', component: FlagsPage },
    '/settings': { title: 'Settings', titles: strings.byLanguage('settings'), icon: 'settings', component: SettingsPage },
  },
})
