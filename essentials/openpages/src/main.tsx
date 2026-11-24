import { mountApp } from '@openbase/app-sdk/ui'
import { AboutPage } from './pages/about'
import { DeletedPage, HomePage } from './pages/home'
import { RowOpening } from './pages/opening'
import { PageView } from './pages/page-view'
import { StartPage } from './pages/start'
import { UpdatesPage } from './pages/updates'
import { titles } from './i18n'
import { onNavigation, useNavigation } from './navigation'

mountApp({
  pages: {
    '/': { title: 'Pages', titles: titles('startTitle'), icon: 'document', component: StartPage, visitors: false },
    '/all': { title: 'All pages', titles: titles('allPages'), icon: 'list', component: HomePage, visitors: false },
    '/pages/:id': { title: 'Page', titles: titles('page'), icon: 'document', component: PageView },
    '/rows/:id': { title: 'Page', titles: titles('page'), icon: 'document', component: RowOpening, nav: false },
    '/updates': { title: 'Updates', titles: titles('updates'), icon: 'bell', component: UpdatesPage, visitors: false, nav: false },
    '/deleted': { title: 'Deleted pages', titles: titles('deletedPages'), icon: 'trash', component: DeletedPage, visitors: false, nav: false },
    '/about': { title: 'About', titles: titles('about'), icon: 'text', component: AboutPage, visitors: false },
  },
  navigation: useNavigation,
  onNavigation,
})
