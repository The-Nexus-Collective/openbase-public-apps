import { mountApp, type AppNavigation } from '@openbase/app-sdk/ui'
import { strings } from '../shared/strings'
import { useAdmin, useT } from './i18n'
import { DelegationsPage } from './pages/delegations'
import { InboxPage } from './pages/inbox'
import { RequestPage } from './pages/request'
import { SettingsPage } from './pages/settings'

/** Settings only in the navigation of approval admins. */
function useNavigation(): AppNavigation {
  const { t } = useT()
  const { admin } = useAdmin()
  return { items: admin ? [{ title: t('settings'), path: '/settings', icon: 'settings' }] : [] }
}

mountApp({
  pages: {
    '/': { title: 'Approvals', titles: strings.byLanguage('appName'), icon: 'inbox', component: InboxPage },
    '/delegations': { title: 'Delegations', titles: strings.byLanguage('delegations'), icon: 'users', component: DelegationsPage },
    '/settings': { title: 'Settings', titles: strings.byLanguage('settings'), icon: 'settings', component: SettingsPage, nav: false },
    '/settings/:area': { title: 'Settings', titles: strings.byLanguage('settings'), icon: 'settings', component: SettingsPage },
    // Links from before Policies, Roles and Apps became areas of Settings.
    '/policies': { title: 'Settings', titles: strings.byLanguage('settings'), icon: 'settings', component: () => <SettingsPage params={{ area: 'policies' }} />, nav: false },
    '/roles': { title: 'Settings', titles: strings.byLanguage('settings'), icon: 'settings', component: () => <SettingsPage params={{ area: 'roles' }} />, nav: false },
    '/apps': { title: 'Settings', titles: strings.byLanguage('settings'), icon: 'settings', component: () => <SettingsPage params={{ area: 'apps' }} />, nav: false },
    '/requests/:id': { title: 'Request', titles: strings.byLanguage('request'), icon: 'check', component: RequestPage },
  },
  navigation: useNavigation,
})
