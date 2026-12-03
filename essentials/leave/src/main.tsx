import { mountApp } from '@openbase/app-sdk/ui'
import { strings } from '../shared/strings'
import { OverviewPage } from './pages/overview'

mountApp({
  pages: {
    '/': { title: 'Leave', titles: strings.byLanguage('appName'), icon: 'calendar', component: OverviewPage },
  },
})
