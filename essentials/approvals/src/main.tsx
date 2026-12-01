import { mountApp } from '@openbase/app-sdk/ui'
import { strings } from '../shared/strings'
import { DelegationsPage } from './pages/delegations'
import { InboxPage } from './pages/inbox'
import { PoliciesPage } from './pages/policies'
import { RequestPage } from './pages/request'
import { AppsPage, RolesPage } from './pages/roles'

mountApp({
  pages: {
    '/': { title: 'Approvals', titles: strings.byLanguage('appName'), icon: 'check-circle', component: InboxPage },
    '/delegations': { title: 'Delegations', titles: strings.byLanguage('delegations'), icon: 'users', component: DelegationsPage },
    '/policies': { title: 'Policies', titles: strings.byLanguage('policies'), icon: 'list', component: PoliciesPage },
    '/roles': { title: 'Roles', titles: strings.byLanguage('roles'), icon: 'users', component: RolesPage },
    '/apps': { title: 'Apps', titles: strings.byLanguage('apps'), icon: 'grid', component: AppsPage },
    '/requests/:id': { title: 'Request', titles: strings.byLanguage('request'), icon: 'check-circle', component: RequestPage },
  },
})
