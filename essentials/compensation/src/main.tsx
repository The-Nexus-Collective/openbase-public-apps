import { mountApp } from '@openbase/app-sdk/ui'
import { strings } from '../shared/strings'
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

mountApp({
  pages: {
    '/': { title: 'Positions in band', titles: strings.byLanguage('positions'), icon: 'scale', component: PositionsPage },
    '/bands': { title: 'Salary bands', titles: strings.byLanguage('bands'), icon: 'sliders', component: BandsPage },
    '/cycles': { title: 'Review cycles', titles: strings.byLanguage('cycles'), icon: 'calendar', component: CyclesPage },
    '/cycles/:id': { title: 'Review cycle', titles: strings.byLanguage('cycle'), icon: 'calendar', component: CyclePage, nav: false },
    '/changes': { title: 'Pay changes', titles: strings.byLanguage('changes'), icon: 'edit', component: ChangesPage },
    '/evaluation': { title: 'Job evaluation', titles: strings.byLanguage('evaluation'), icon: 'clipboard-check', component: EvaluationPage },
    '/transparency': { title: 'Pay transparency', titles: strings.byLanguage('transparency'), icon: 'eye', component: TransparencyPage },
    '/gap': { title: 'Pay gap report', titles: strings.byLanguage('gapTitle'), icon: 'bar-chart', component: GapPage },
    '/settings': { title: 'Settings', titles: strings.byLanguage('settings'), icon: 'settings', component: SettingsPage },
  },
  surfaces: { 'record:employee@1': PersonTab },
})
