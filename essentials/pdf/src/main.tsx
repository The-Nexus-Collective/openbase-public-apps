import { mountApp } from '@openbase/app-sdk/ui'
import { HomePage } from './pages/home'
import { OpenPage } from './pages/open'

mountApp({
  pages: {
    '/': { title: 'PDF', icon: 'document', component: HomePage },
    '/open/:file': { title: 'PDF', icon: 'document', component: OpenPage },
  },
})
