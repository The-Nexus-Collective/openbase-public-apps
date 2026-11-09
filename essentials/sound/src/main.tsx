import { mountApp } from '@openbase/app-sdk/ui'
import { titles } from './strings'
import { EditPage } from './pages/edit'
import { HomePage } from './pages/home'
import { LicensesPage } from './pages/licenses'
import { NewPage } from './pages/new'
import { OpenPage } from './pages/open'

mountApp({
  pages: {
    '/': { title: 'OpenSound', icon: 'mic', sidebar: false, component: HomePage },
    '/edit/:file': { title: 'OpenSound', titles: titles('document'), icon: 'mic', sidebar: false, component: EditPage },
    '/open/:file': { title: 'OpenSound', titles: titles('document'), icon: 'mic', sidebar: false, component: OpenPage },
    '/new/:folder': { title: "New session", titles: titles('make'), icon: 'mic', sidebar: false, component: NewPage },
    '/licenses': { title: 'Open-source licenses', titles: titles('licenses'), icon: 'code', nav: false, sidebar: false, component: LicensesPage },
  },
})
