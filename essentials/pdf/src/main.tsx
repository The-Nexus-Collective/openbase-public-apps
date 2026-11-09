import { mountApp } from '@openbase/app-sdk/ui'
import { titles } from './strings'
import { EditPage } from './pages/edit'
import { HomePage } from './pages/home'
import { LicensesPage } from './pages/licenses'
import { OpenPage } from './pages/open'

mountApp({
  pages: {
    '/': { title: 'OpenPDF', icon: 'file-text', sidebar: false, component: HomePage },
    '/edit/:file': { title: 'PDF', titles: titles('document'), icon: 'file-text', sidebar: false, component: EditPage },
    '/open/:file': { title: 'PDF', titles: titles('document'), icon: 'file-text', sidebar: false, component: OpenPage },
    '/licenses': { title: 'Open-source licenses', titles: titles('licenses'), icon: 'code', nav: false, sidebar: false, component: LicensesPage },
  },
})
