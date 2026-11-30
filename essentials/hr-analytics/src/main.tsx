import { mountApp } from '@openbase/app-sdk/ui'
import { titles } from './i18n'
import { OverviewPage } from './pages/overview'
import { ReportPage } from './pages/report'
import { ReportsPage } from './pages/reports'

mountApp({
  pages: {
    '/': { title: 'Overview', titles: titles('overview'), icon: 'chart', component: OverviewPage },
    '/reports': { title: 'Reports', titles: titles('reports'), icon: 'list', component: ReportsPage },
    '/report/:id': { title: 'Report', titles: titles('report'), icon: 'chart', component: ReportPage },
  },
})
