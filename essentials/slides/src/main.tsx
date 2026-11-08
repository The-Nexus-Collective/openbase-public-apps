import { mountApp } from '@openbase/app-sdk/ui'
import { titles } from './i18n'
import { EditPage } from './pages/edit'
import { HomePage } from './pages/home'
import { LicensesPage } from './pages/licenses'
import { NewPage } from './pages/new'
import { OpenPage } from './pages/open'

mountApp({
  pages: {
    '/': { title: 'OpenSlides', icon: 'presentation', sidebar: false, component: HomePage },
    '/edit/:file': { title: 'Presentation', titles: titles('document'), icon: 'presentation', sidebar: false, component: EditPage },
    '/open/:file': { title: 'Presentation', titles: titles('document'), icon: 'presentation', sidebar: false, component: OpenPage },
    '/new/:folder': { title: 'New presentation', titles: titles('newDocument'), icon: 'presentation', sidebar: false, component: NewPage },
    '/licenses': { title: 'Open-source licenses', titles: titles('licenses'), icon: 'code', nav: false, sidebar: false, component: LicensesPage },
  },
})
