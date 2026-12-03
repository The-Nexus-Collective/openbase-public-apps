import { mountApp } from '@openbase/app-sdk/ui'
import { strings } from '../shared/strings'
import { AbsencePage } from './pages/absence'
import { CalendarPage } from './pages/calendar'
import { HrPage } from './pages/hr'
import { ImportPage } from './pages/import'
import { PlanPage } from './pages/plan'
import { MinePage } from './pages/mine'
import { SetupPage } from './pages/setup'
import { TeamPage } from './pages/team'

mountApp({
  pages: {
    '/': { title: 'My leave', titles: strings.byLanguage('myLeave'), icon: 'calendar', component: MinePage },
    '/calendar': { title: 'Team calendar', titles: strings.byLanguage('calendar'), icon: 'calendar', component: CalendarPage },
    '/team': { title: 'Team', titles: strings.byLanguage('team'), icon: 'users', component: TeamPage },
    '/hr': { title: 'HR desk', titles: strings.byLanguage('hrDesk'), icon: 'briefcase', component: HrPage },
    '/plan': { title: 'Leave plan', titles: strings.byLanguage('plan'), icon: 'calendar', component: PlanPage },
    '/import': { title: 'Import', titles: strings.byLanguage('import'), icon: 'upload', component: ImportPage },
    '/import/:target': { title: 'Import', titles: strings.byLanguage('import'), icon: 'upload', component: ImportPage },
    '/import/:target/:run': { title: 'Import', titles: strings.byLanguage('import'), icon: 'upload', component: ImportPage },
    '/setup': { title: 'Setup', titles: strings.byLanguage('setup'), icon: 'settings', component: SetupPage },
    '/absences/:id': { title: 'Absence', titles: strings.byLanguage('absence'), icon: 'calendar', component: AbsencePage },
  },
})
