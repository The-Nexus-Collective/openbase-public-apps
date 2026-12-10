import { mountApp } from '@openbase/app-sdk/ui'
import { CallCoach } from './call-coach'
import { coachTitles } from './i18n'
import { CoachingPage } from './pages/coaching'
import { CoachReportPage } from './pages/report'

mountApp({
  pages: {
    '/': { title: 'Coaching', titles: coachTitles('coaching'), icon: 'sparkles', component: CoachingPage },
    '/r/:session': { title: 'Coaching report', titles: coachTitles('report'), icon: 'sparkles', component: CoachReportPage },
  },
  surfaces: { 'record:meeting@1': CallCoach },
})
