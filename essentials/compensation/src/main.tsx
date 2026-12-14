import { useReadAction } from '@openbase/app-sdk/react'
import { mountApp, type AppNavigation, type NavItem } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import { strings } from '../shared/strings'
import { useT } from './i18n'
import { BandsPage } from './pages/bands'
import { ChangesPage } from './pages/changes'
import { CyclePage } from './pages/cycle'
import { CyclesPage } from './pages/cycles'
import { EvaluationPage } from './pages/evaluation'
import { PositionsPage } from './pages/positions'
import { SettingsPage } from './pages/settings'
import { GapPage } from './pages/gap'
import { TransparencyPage } from './pages/transparency'
import { PersonTab } from './pages/tab'

type Menu = { hr: boolean; cycles: boolean; changes: boolean; gap: boolean }

/**
 * Each page only for whom it is (UI rule 1), as in HR Leave and HR Time: Pay transparency for everyone; Review cycles,
 * Pay changes and the pay gap page for HR and for those who have something there; HR's own pages together under "For HR".
 */
function useNavigation(): AppNavigation {
  const { t } = useT()
  const menu = useReadAction<Menu>(app, 'myMenu', {}, { collections: ['cycles', 'changes', 'gapReports'] }).data
  const items: NavItem[] = [
    ...(menu?.cycles ? [{ title: t('cycles'), path: '/cycles', icon: 'calendar' as const }] : []),
    ...(menu?.changes ? [{ title: t('changes'), path: '/changes', icon: 'edit' as const }] : []),
    ...(menu?.gap ? [{ title: t('gapTitle'), path: '/gap', icon: 'bar-chart' as const }] : []),
  ]
  const forHr: NavItem[] = menu?.hr
    ? [
        { title: t('positions'), path: '/', icon: 'scale' },
        { title: t('bands'), path: '/bands', icon: 'sliders' },
        { title: t('evaluation'), path: '/evaluation', icon: 'clipboard-check' },
        { title: t('settings'), path: '/settings', icon: 'settings' },
      ]
    : []
  return { items, sections: forHr.length ? [{ id: 'hr', title: t('forHrTitle'), items: forHr }] : [] }
}

mountApp({
  pages: {
    '/': { title: 'Positions in band', titles: strings.byLanguage('positions'), icon: 'scale', component: PositionsPage, nav: false },
    '/bands': { title: 'Salary bands', titles: strings.byLanguage('bands'), icon: 'sliders', component: BandsPage, nav: false },
    '/cycles': { title: 'Review cycles', titles: strings.byLanguage('cycles'), icon: 'calendar', component: CyclesPage, nav: false },
    '/cycles/:id': { title: 'Review cycle', titles: strings.byLanguage('cycle'), icon: 'calendar', component: CyclePage, nav: false },
    '/changes': { title: 'Pay changes', titles: strings.byLanguage('changes'), icon: 'edit', component: ChangesPage, nav: false },
    '/evaluation': { title: 'Job evaluation', titles: strings.byLanguage('evaluation'), icon: 'clipboard-check', component: EvaluationPage, nav: false },
    '/transparency': { title: 'Pay transparency', titles: strings.byLanguage('transparency'), icon: 'eye', component: TransparencyPage },
    '/gap': { title: 'Pay gap report', titles: strings.byLanguage('gapTitle'), icon: 'bar-chart', component: GapPage, nav: false },
    '/settings': { title: 'Settings', titles: strings.byLanguage('settings'), icon: 'settings', component: SettingsPage, nav: false },
  },
  surfaces: { 'record:employee@1': PersonTab },
  navigation: useNavigation,
})
