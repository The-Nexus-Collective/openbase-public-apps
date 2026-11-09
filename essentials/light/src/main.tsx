import { mountApp } from '@openbase/app-sdk/ui'
import { titles } from './strings'
import { EditPage } from './pages/edit'
import { HomePage } from './pages/home'
import { LicensesPage } from './pages/licenses'
import { NewPage } from './pages/new'
import { OpenPage } from './pages/open'

mountApp({
  pages: {
    '/': { title: 'OpenLight', icon: 'crop', sidebar: false, component: HomePage },
    '/edit/:file': { title: 'OpenLight', titles: titles('document'), icon: 'crop', sidebar: false, component: EditPage },
    '/open/:file': { title: 'OpenLight', titles: titles('document'), icon: 'crop', sidebar: false, component: OpenPage },
    '/new/:folder': { title: "Develop a photo", titles: titles('make'), icon: 'crop', sidebar: false, component: NewPage },
    '/licenses': { title: 'Open-source licenses', titles: titles('licenses'), icon: 'code', nav: false, sidebar: false, component: LicensesPage },
  },
})
