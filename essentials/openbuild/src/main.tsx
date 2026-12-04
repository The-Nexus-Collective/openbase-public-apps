import { mountApp } from '@openbase/app-sdk/ui'
import { HomePage } from './pages/home'

mountApp({
  pages: {
    '/': { title: 'OpenBuild', icon: 'layout', sidebar: false, component: HomePage },
  },
})
