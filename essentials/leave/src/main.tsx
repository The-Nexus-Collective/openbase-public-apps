import { mountApp, type AppNavigation } from '@openbase/app-sdk/ui'
import { strings } from '../shared/strings'
import { useAccess, useT } from './i18n'
import { AbsencePage } from './pages/absence'
import { CalendarPage } from './pages/calendar'
import { HrPage } from './pages/hr'
import { ImportPage } from './pages/import'
import { PlanPage } from './pages/plan'
import { MinePage } from './pages/mine'
import { SettingsPage } from './pages/settings'
import { TeamPage } from './pages/team'

/** The pages only some people use, in the navigation only for them: Team for managers and HR, HR's pages together under HR. */
function useNavigation(): AppNavigation {
  const { t } = useT()
  const { hr, manager } = useAccess()
  return {
    items: hr || manager ? [{ title: t('team'), path: '/team', icon: 'users' }] : [],
    sections: hr
      ? [
          {
            id: 'hr',
            title: t('forHr'),
            items: [
              { title: t('hrDesk'), path: '/hr', icon: 'briefcase' },
              { title: t('plan'), path: '/plan', icon: 'list' },
              { title: t('import'), path: '/import', icon: 'upload' },
              { title: t('settings'), path: '/settings', icon: 'settings' },
            ],
          },
        ]
      : [],
  }
}

mountApp({
  pages: {
    '/': { title: 'My leave', titles: strings.byLanguage('myLeave'), icon: 'calendar', component: MinePage },
    '/calendar': { title: 'Team calendar', titles: strings.byLanguage('calendar'), icon: 'users', component: CalendarPage },
    '/team': { title: 'Team', titles: strings.byLanguage('team'), icon: 'users', component: TeamPage, nav: false },
    '/hr': { title: 'HR desk', titles: strings.byLanguage('hrDesk'), icon: 'briefcase', component: HrPage, nav: false },
    '/plan': { title: 'Leave plan', titles: strings.byLanguage('plan'), icon: 'list', component: PlanPage, nav: false },
    '/import': { title: 'Import', titles: strings.byLanguage('import'), icon: 'upload', component: ImportPage, nav: false },
    '/import/:target': { title: 'Import', titles: strings.byLanguage('import'), icon: 'upload', component: ImportPage },
    '/import/:target/:run': { title: 'Import', titles: strings.byLanguage('import'), icon: 'upload', component: ImportPage },
    '/settings': { title: 'Settings', titles: strings.byLanguage('settings'), icon: 'settings', component: SettingsPage, nav: false },
    '/settings/:area': { title: 'Settings', titles: strings.byLanguage('settings'), icon: 'settings', component: SettingsPage },
    // Links from before Settings had its name.
    '/setup': { title: 'Settings', titles: strings.byLanguage('settings'), icon: 'settings', component: SettingsPage, nav: false },
    '/absences/:id': { title: 'Absence', titles: strings.byLanguage('absence'), icon: 'calendar', component: AbsencePage },
  },
  navigation: useNavigation,
})
