import { mountApp } from '@openbase/app-sdk/ui'
import { strings } from '../shared/strings'
import { SetupPage } from './pages/setup'

mountApp({
  pages: {
    '/': { title: 'Setup', titles: strings.byLanguage('setup'), icon: 'settings', component: SetupPage },
  },
})
