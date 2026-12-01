import { mountApp } from '@openbase/app-sdk/ui'
import { titles } from './i18n'
import { DelegationsPage } from './pages/delegations'
import { InboxPage } from './pages/inbox'
import { PoliciesPage } from './pages/policies'
import { RequestPage } from './pages/request'
import { AppsPage, RolesPage } from './pages/roles'

mountApp({
  pages: {
    '/': { title: 'Approvals', titles: titles('appName'), icon: 'check-circle', component: InboxPage },
    '/delegations': { title: 'Delegations', titles: titles('delegations'), icon: 'users', component: DelegationsPage },
    '/policies': { title: 'Policies', titles: titles('policies'), icon: 'list', component: PoliciesPage },
    '/roles': { title: 'Roles', titles: titles('roles'), icon: 'users', component: RolesPage },
    '/apps': { title: 'Apps', titles: titles('apps'), icon: 'grid', component: AppsPage },
    '/requests/:id': { title: 'Request', titles: titles('request'), icon: 'check-circle', component: RequestPage },
  },
})
