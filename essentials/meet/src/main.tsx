import { mountApp, type AppNavigation } from '@openbase/app-sdk/ui'
import { useT } from './i18n'
import { HomePage } from './pages/home'
import { JoinPage } from './pages/join'
import { RecordingsPage } from './pages/recordings'
import { RoomPage } from './pages/room'
import { SettingsPage } from './pages/settings'

function useNavigation(): AppNavigation {
  const { t } = useT()
  return {
    page: '/',
    items: [
      { title: t('recordings'), path: '/recordings', icon: 'play' },
      { title: t('settings'), path: '/settings', icon: 'settings' },
    ],
  }
}

mountApp({
  pages: {
    '/': { title: 'Meet', icon: 'video', component: HomePage },
    '/recordings': { title: 'Aufnahmen', icon: 'play', nav: false, component: RecordingsPage },
    '/recordings/:room': { title: 'Aufnahmen', component: RecordingsPage },
    '/settings': { title: 'Einstellungen', icon: 'settings', nav: false, component: SettingsPage },
    '/r/:id': { title: 'Besprechung', component: RoomPage },
    '/j/:code': { title: 'Besprechung', component: JoinPage },
  },
  navigation: useNavigation,
})
