import { mountApp } from '@openbase/app-sdk/ui'
import { strings } from '../shared/strings'
import { HomePage } from './pages/home'
import { SettingsPage } from './pages/settings'

mountApp({
  pages: {
    '/': { title: 'My time', titles: strings.byLanguage('myTime'), icon: 'clock', component: HomePage },
    '/settings': { title: 'Settings', titles: strings.byLanguage('settings'), icon: 'settings', component: SettingsPage },
  },
})
