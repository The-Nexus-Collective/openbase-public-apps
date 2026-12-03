import { mountApp } from '@openbase/app-sdk/ui'
import { strings } from '../shared/strings'
import { AbsencePage } from './pages/absence'
import { MinePage } from './pages/mine'
import { SetupPage } from './pages/setup'
import { TeamPage } from './pages/team'

mountApp({
  pages: {
    '/': { title: 'My leave', titles: strings.byLanguage('myLeave'), icon: 'calendar', component: MinePage },
    '/team': { title: 'Team', titles: strings.byLanguage('team'), icon: 'users', component: TeamPage },
    '/setup': { title: 'Setup', titles: strings.byLanguage('setup'), icon: 'settings', component: SetupPage },
    '/absences/:id': { title: 'Absence', titles: strings.byLanguage('absence'), icon: 'calendar', component: AbsencePage },
  },
})
