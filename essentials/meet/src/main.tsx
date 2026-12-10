import { mountApp, type AppNavigation } from '@openbase/app-sdk/ui'
import { titles, useT } from './i18n'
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
    // Apps that ask for meeting@1 (a coach, notes) add their pages here; Meet never names them.
    extensions: true,
  }
}

mountApp({
  pages: {
    '/': { title: 'Meet', titles: titles('appName'), icon: 'video', component: HomePage },
    '/recordings': { title: 'Recordings', titles: titles('recordings'), icon: 'play', nav: false, component: RecordingsPage },
    '/recordings/:room': { title: 'Recordings', titles: titles('recordings'), component: RecordingsPage },
    '/settings': { title: 'Settings', titles: titles('settings'), icon: 'settings', nav: false, component: SettingsPage },
    '/r/:id': { title: 'Meeting', titles: titles('meetingTitle'), component: RoomPage },
    '/j/:code': { title: 'Meeting', titles: titles('meetingTitle'), component: JoinPage },
  },
  navigation: useNavigation,
})
