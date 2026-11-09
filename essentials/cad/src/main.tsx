import { mountApp } from '@openbase/app-sdk/ui'
import { titles } from './strings'
import { EditPage } from './pages/edit'
import { HomePage } from './pages/home'
import { LicensesPage } from './pages/licenses'
import { NewPage } from './pages/new'
import { OpenPage } from './pages/open'

mountApp({
  pages: {
    '/': { title: 'OpenCAD', icon: 'grid', sidebar: false, component: HomePage },
    '/edit/:file': { title: 'OpenCAD', titles: titles('document'), icon: 'grid', sidebar: false, component: EditPage },
    '/open/:file': { title: 'OpenCAD', titles: titles('document'), icon: 'grid', sidebar: false, component: OpenPage },
    '/new/:folder': { title: "New drawing", titles: titles('make'), icon: 'grid', sidebar: false, component: NewPage },
    '/licenses': { title: 'Open-source licenses', titles: titles('licenses'), icon: 'code', nav: false, sidebar: false, component: LicensesPage },
  },
})
