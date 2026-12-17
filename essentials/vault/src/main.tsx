import { mountApp } from '@openbase/app-sdk/ui'
import { HomePage } from './pages/home'
import { ImportPage } from './pages/import'
import { DeletedPage } from './pages/deleted'
import { AllItemsPage } from './pages/all-items'
import { WatchtowerPage } from './pages/watchtower'
import { SharedItemPage } from './pages/shared'
import { SettingsPage } from './pages/settings'
import { useVaultNavigation } from './navigation'
import { shellChanged } from './session-state'
import { titles } from './i18n'
mountApp({
  pages: {
    '/': { title: 'Vaults', titles: titles('vaults'), icon: 'lock', component: HomePage, visitors: false },
    '/items': { title: 'All items', titles: titles('allItems'), icon: 'grid', component: AllItemsPage, visitors: false },
    '/vaults/:id': { title: 'Vault', titles: titles('vault'), icon: 'lock', component: HomePage, visitors: false },
    '/vaults/:id/items/:item': { title: 'Vault', titles: titles('vault'), icon: 'lock', component: HomePage, visitors: false },
    '/watchtower': { title: 'Watchtower', titles: titles('watchtower'), icon: 'eye', component: WatchtowerPage, visitors: false },
    '/import': { title: 'Import', titles: titles('importNav'), icon: 'upload', component: ImportPage, mobile: false, visitors: false },
    '/deleted': { title: 'Recently deleted', titles: titles('recentlyDeleted'), icon: 'trash', component: DeletedPage, visitors: false },
    '/settings': { title: 'Settings', titles: titles('settings'), icon: 'settings', component: SettingsPage, visitors: false },
    '/s/:id': { title: 'Shared item', titles: titles('sharedItem'), icon: 'link', component: SharedItemPage, sidebar: false },
  },
  navigation: useVaultNavigation,
  onContextChange: shellChanged,
})
