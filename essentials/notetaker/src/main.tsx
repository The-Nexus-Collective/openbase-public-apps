import { mountApp, type AppNavigation } from '@openbase/app-sdk/ui'
import { titles, useT } from './i18n'
import { HomePage } from './pages/home'
import { MeetingNotes } from './pages/meeting'
import { NotePage } from './pages/note'
import { SettingsPage } from './pages/settings'

function useNavigation(): AppNavigation {
  const { t } = useT()
  return {
    page: '/',
    items: [
      { title: t('settings'), path: '/settings', icon: 'settings' },
    ],
  }
}

mountApp({
  pages: {
    '/': { title: 'Your notes', titles: titles('yourNotes'), icon: 'note', component: HomePage },
    '/n/:id': { title: 'Notes', titles: titles('notes'), icon: 'note', component: NotePage },
    '/settings': { title: 'Settings', titles: titles('settings'), icon: 'settings', nav: false, component: SettingsPage },
  },
  surfaces: { 'record:meeting@1': MeetingNotes },
  navigation: useNavigation,
})
