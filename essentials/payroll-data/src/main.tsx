import { useReadAction } from '@openbase/app-sdk/react'
import { mountApp, type AppNavigation, type NavItem } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import { strings } from '../shared/strings'
import { useRoles, useT } from './i18n'
import { HomePage } from './pages/home'
import { ImportPage } from './pages/import'
import { ExportsPage } from './pages/exports'
import { MePage } from './pages/me'
import { MonthsPage } from './pages/months'
import { PeoplePage } from './pages/people'
import { ProposalsPage } from './pages/proposals'
import { SettingsPage } from './pages/settings'

/**
 * Everyone sees their own payroll data. Payroll's pages are together under "Payroll", as HR Leave and HR Time group
 * HR's pages, in the order of a month (people, their changes, the close, the files), then Settings; the tax advisor or
 * accounting office sees the files there.
 */
function useNavigation(): AppNavigation {
  const { t } = useT()
  const { payroll, advisorOf } = useRoles()
  const waiting = useReadAction<{ items: unknown[] }>(app, 'openProposals', payroll ? {} : null, { collections: ['proposals'] }).data?.items.length ?? 0
  const items: NavItem[] = payroll
    ? [
        { title: t('people'), path: '/people', icon: 'users' },
        { title: t('navProposals'), path: '/proposals', icon: 'inbox', ...(waiting ? { badge: waiting } : {}) },
        { title: t('months'), path: '/months', icon: 'calendar' },
        { title: t('exports'), path: '/exports', icon: 'download' },
        { title: t('settings'), path: '/settings', icon: 'settings' },
      ]
    : advisorOf.length
      ? [{ title: t('exports'), path: '/exports', icon: 'download' }]
      : []
  return { items: [], sections: items.length ? [{ id: 'payroll', title: t('forPayroll'), items }] : [] }
}

// The country rules are information and open as a dialog where they are read; the import is set-up work, reached from Settings and People.
mountApp({
  pages: {
    '/': { title: 'My payroll data', titles: strings.byLanguage('myData'), icon: 'user', component: HomePage },
    '/people': { title: 'People', titles: strings.byLanguage('people'), icon: 'users', component: PeoplePage, nav: false },
    '/proposals': { title: 'Proposed changes', titles: strings.byLanguage('proposals'), icon: 'inbox', component: ProposalsPage, nav: false },
    '/months': { title: 'Month close', titles: strings.byLanguage('months'), icon: 'calendar', component: MonthsPage, nav: false },
    '/exports': { title: 'Exports', titles: strings.byLanguage('exports'), icon: 'download', component: ExportsPage, nav: false },
    '/settings': { title: 'Settings', titles: strings.byLanguage('settings'), icon: 'settings', component: SettingsPage, nav: false },
    '/settings/:area': { title: 'Settings', titles: strings.byLanguage('settings'), icon: 'settings', component: SettingsPage, nav: false },
    // Notifications about a payslip or a decided change link here.
    '/me': { title: 'My payroll data', titles: strings.byLanguage('myData'), icon: 'user', component: MePage, nav: false },
    '/import': { title: 'Import', titles: strings.byLanguage('import'), icon: 'upload', component: ImportPage, nav: false },
    '/import/:run': { title: 'Import', titles: strings.byLanguage('import'), icon: 'upload', component: ImportPage },
  },
  navigation: useNavigation,
})
