import { mountApp, type AppNavigation, type NavItem } from '@openbase/app-sdk/ui'
import { strings } from '../shared/strings'
import { SetupHint } from './components/setup'
import { useCrm, useSetup } from './lib'
import { DealPage } from './pages/deal'
import { DealsPage } from './pages/deals'
import { ImportPage } from './pages/import'
import { OrganizationPage } from './pages/organization'
import { OrganizationsPage } from './pages/organizations'
import { PeoplePage } from './pages/people'
import { PersonPage } from './pages/person'
import { SettingsPage } from './pages/settings'
import { TasksPage } from './pages/tasks'

const titles = (key: Parameters<typeof strings.byLanguage>[0]) => strings.byLanguage(key)

/** The customer list: people for private customers or both, organizations for a company that sells to companies. */
function CustomersPage() {
  const { t } = useCrm()
  const setup = useSetup()
  const List = setup.customers === 'business' ? OrganizationsPage : PeoplePage
  return <List title={t('customers')} top={<SetupHint />} />
}

/**
 * Only what the workspace uses shows (ADR 0095 §14): the second list when it has both kinds of
 * customers, inquiries once they are switched on or exist, under the workspace's own word for them.
 */
function useNavigation(): AppNavigation {
  const { t } = useCrm()
  const setup = useSetup()
  const items: NavItem[] = []
  if (setup.customers === 'both') items.push({ title: t('organizations'), path: '/organizations', icon: 'building' })
  if (setup.customers === 'business') items.push({ title: t('people'), path: '/people', icon: 'users' })
  if (setup.showsDeals) items.push({ title: setup.word('deals'), path: '/deals', icon: 'kanban' })
  items.push({ title: t('settings'), path: '/settings', icon: 'settings' })
  // Apps that ask for OpenCRM's contracts (Pipeline, Outreach, Signals, …) add their navigation here, under OpenCRM's pages (ADR 0040).
  return { items, extensions: true }
}

mountApp({
  pages: {
    '/': { title: 'Customers', titles: titles('customers'), icon: 'users', component: CustomersPage },
    '/tasks': { title: 'Tasks', titles: titles('myTasks'), icon: 'check', component: TasksPage },
    '/organizations': { title: 'Organizations', titles: titles('organizations'), icon: 'building', nav: false, component: () => <OrganizationsPage /> },
    '/people': { title: 'People', titles: titles('people'), icon: 'users', nav: false, component: () => <PeoplePage /> },
    '/deals': { title: 'Deals', titles: titles('deals'), icon: 'kanban', nav: false, component: DealsPage },
    '/settings': { title: 'Settings', titles: titles('settings'), icon: 'settings', nav: false, component: SettingsPage },
    '/organizations/:id': { title: 'Organization', titles: titles('organization'), icon: 'building', component: OrganizationPage },
    '/people/:id': { title: 'Person', titles: titles('person'), icon: 'user', component: PersonPage },
    '/deals/:id': { title: 'Deal', titles: titles('deal'), icon: 'briefcase', component: DealPage },
    '/import/:target': { title: 'Import', titles: titles('import'), icon: 'upload', component: ImportPage },
    '/import/:target/:run': { title: 'Import', titles: titles('import'), icon: 'upload', component: ImportPage },
  },
  navigation: useNavigation,
})
