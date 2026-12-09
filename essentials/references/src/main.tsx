import { mountApp, type AppNavigation } from '@openbase/app-sdk/ui'
import { strings } from '../shared/strings'
import { useAccess, useT } from './i18n'
import { navEntries } from './nav'
import { ModulesPage } from './pages/modules'
import { ReferencePage } from './pages/reference'
import { ReferencesPage } from './pages/list'
import { PersonTab } from './pages/tab'

/** The text modules in the navigation only for HR (references). */
function useNavigation(): AppNavigation {
  const { t } = useT()
  const { hr } = useAccess()
  return { items: navEntries({ hr }, t) }
}

mountApp({
  pages: {
    '/': { title: 'HR References', titles: strings.byLanguage('appName'), icon: 'document', component: ReferencesPage },
    '/references/:id': { title: 'Reference', titles: strings.byLanguage('reference'), icon: 'document', component: ReferencePage },
    '/modules': { title: 'Text modules', titles: strings.byLanguage('modules'), icon: 'settings', component: ModulesPage, nav: false },
  },
  surfaces: { 'record:employee@1': PersonTab },
  navigation: useNavigation,
})
