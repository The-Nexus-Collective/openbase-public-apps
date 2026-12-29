import { mountApp } from '@openbase/app-sdk/ui'
import { source, strings } from '../shared/strings'
import { HomePage } from './pages/home'

mountApp({
  pages: {
    '/': { title: source('nav'), titles: strings.byLanguage('nav'), icon: 'calculator', component: HomePage },
  },
})
