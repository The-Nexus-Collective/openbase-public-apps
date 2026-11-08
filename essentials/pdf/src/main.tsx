import { mountApp } from '@openbase/app-sdk/ui'
import { titles } from './strings'
import { HomePage } from './pages/home'
import { LicensesPage } from './pages/licenses'
import { OpenPage } from './pages/open'

mountApp({
  pages: {
    '/': { title: 'OpenPDF', icon: 'document', component: HomePage },
    '/open/:file': { title: 'OpenPDF', icon: 'document', sidebar: false, component: OpenPage },
    '/licenses': { title: 'Open-source licenses', titles: titles('licenses'), icon: 'code', component: LicensesPage },
  },
})
