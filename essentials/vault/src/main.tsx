import { mountApp } from '@openbase/app-sdk/ui'
import { HomePage } from './pages/home'
import { ImportPage } from './pages/import'
import { useVaultNavigation } from './navigation'
import { shellChanged } from './session-state'
mountApp({ pages: { '/': { title: 'Vaults', icon: 'lock', component: HomePage }, '/vaults/:id': { title: 'Vault', icon: 'lock', component: HomePage }, '/import': { title: 'Import', icon: 'upload', component: ImportPage, mobile: false } }, navigation: useVaultNavigation, onContextChange: shellChanged })
