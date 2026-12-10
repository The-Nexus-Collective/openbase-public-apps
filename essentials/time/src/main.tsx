import { mountApp, type AppNavigation, type NavItem } from '@openbase/app-sdk/ui'
import { strings } from '../shared/strings'
import { useAccess, useT } from './i18n'
import { AccountPage } from './pages/account'
import { FlagsPage } from './pages/flags'
import { HomePage } from './pages/home'
import { ImportPage } from './pages/import'
import { MonthsPage } from './pages/months'
import { PoliciesPage } from './pages/policies'
import { SettingsPage } from './pages/settings'
import { TeamPage } from './pages/team'

/**
 * The pages only some people use, in the navigation only for them, as in HR Leave: Team for managers and HR, HR's
 * pages together under "For HR", each for the roles that work on it.
 */
function useNavigation(): AppNavigation {
  const { t } = useT()
  const { admin, setup, payroll, scoped, hr, manager } = useAccess()
  const forHr: NavItem[] = [
    ...(payroll || scoped ? [{ title: t('months'), path: '/months', icon: 'calendar' }] : []),
    ...(setup ? [{ title: t('policies'), path: '/policies', icon: 'list' }] : []),
    ...(admin ? [{ title: t('flags'), path: '/flags', icon: 'flag' }] : []),
    ...(payroll ? [{ title: t('import'), path: '/import', icon: 'upload' }] : []),
    ...(setup ? [{ title: t('settings'), path: '/settings', icon: 'settings' }] : []),
  ]
  return {
    items: hr || manager ? [{ title: t('team'), path: '/team', icon: 'users' }] : [],
    sections: forHr.length ? [{ id: 'hr', title: t('forHr'), items: forHr }] : [],
  }
}

mountApp({
  pages: {
    '/': { title: 'My time', titles: strings.byLanguage('myTime'), icon: 'clock', component: HomePage },
    '/account': { title: 'Overtime account', titles: strings.byLanguage('account'), icon: 'calculator', component: AccountPage },
    '/team': { title: 'Team', titles: strings.byLanguage('team'), icon: 'users', nav: false, component: TeamPage },
    '/months': { title: 'Months', titles: strings.byLanguage('months'), icon: 'calendar', nav: false, component: MonthsPage },
    '/policies': { title: 'Policies', titles: strings.byLanguage('policies'), icon: 'list', nav: false, component: PoliciesPage },
    '/flags': { title: 'Flags', titles: strings.byLanguage('flags'), icon: 'flag', nav: false, component: FlagsPage },
    // No menu item: the information opens from My time and Settings; old links to /about open it on My time.
    '/about': { title: 'What is recorded', titles: strings.byLanguage('about'), icon: 'eye', nav: false, component: () => <HomePage about /> },
    '/import': { title: 'Import', titles: strings.byLanguage('import'), icon: 'upload', nav: false, component: ImportPage },
    '/import/:run': { title: 'Import', titles: strings.byLanguage('import'), icon: 'upload', nav: false, component: ImportPage },
    '/settings': { title: 'Settings', titles: strings.byLanguage('settings'), icon: 'settings', nav: false, component: SettingsPage },
    '/settings/:area': { title: 'Settings', titles: strings.byLanguage('settings'), icon: 'settings', nav: false, component: SettingsPage },
  },
  navigation: useNavigation,
})
