import { mountApp } from '@openbase/app-sdk/ui'
import { AboutPage } from './pages/about'
import { HomePage } from './pages/home'
import { PageView } from './pages/page-view'
import { titles } from './i18n'

mountApp({
  pages: {
    '/': { title: 'Pages', titles: titles('home'), icon: 'document', component: HomePage, visitors: false },
    '/pages/:id': { title: 'Page', titles: titles('page'), icon: 'document', component: PageView },
    '/about': { title: 'About', titles: titles('about'), icon: 'text', component: AboutPage, visitors: false },
  },
})
