import { mountApp } from '@openbase/app-sdk/ui'
import { strings } from '../shared/strings'
import { BandsPage } from './pages/bands'
import { EvaluationPage } from './pages/evaluation'
import { PositionsPage } from './pages/positions'
import { SettingsPage } from './pages/settings'
import { PersonTab } from './pages/tab'

mountApp({
  pages: {
    '/': { title: 'Positions in band', titles: strings.byLanguage('positions'), icon: 'scale', component: PositionsPage },
    '/bands': { title: 'Salary bands', titles: strings.byLanguage('bands'), icon: 'sliders', component: BandsPage },
    '/evaluation': { title: 'Job evaluation', titles: strings.byLanguage('evaluation'), icon: 'clipboard-check', component: EvaluationPage },
    '/settings': { title: 'Settings', titles: strings.byLanguage('settings'), icon: 'settings', component: SettingsPage },
  },
  surfaces: { 'record:employee@1': PersonTab },
})
