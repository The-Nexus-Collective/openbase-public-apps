import { mountApp } from '@openbase/app-sdk/ui'
import { HomePage } from './pages/home'
import { ImportPage } from './pages/import'
import { DeletedPage } from './pages/deleted'
import { AllItemsPage } from './pages/all-items'
import { useVaultNavigation } from './navigation'
import { shellChanged } from './session-state'
import { titles } from './i18n'
mountApp({ pages: { '/': { title: 'Vaults', titles: titles('vaults'), icon: 'lock', component: HomePage }, '/items': { title: 'All items', titles: titles('allItems'), icon: 'grid', component: AllItemsPage }, '/vaults/:id': { title: 'Vault', titles: titles('vault'), icon: 'lock', component: HomePage }, '/vaults/:id/items/:item': { title: 'Vault', titles: titles('vault'), icon: 'lock', component: HomePage }, '/import': { title: 'Import', titles: titles('importNav'), icon: 'upload', component: ImportPage, mobile: false }, '/deleted': { title: 'Recently deleted', titles: titles('recentlyDeleted'), icon: 'trash', component: DeletedPage } }, navigation: useVaultNavigation, onContextChange: shellChanged })
