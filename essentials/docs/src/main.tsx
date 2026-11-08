import { mountApp } from '@openbase/app-sdk/ui'
import { titles } from './i18n'
import { EditPage } from './pages/edit'
import { HomePage } from './pages/home'
import { LicensesPage } from './pages/licenses'
import { NewPage } from './pages/new'
import { OpenPage } from './pages/open'

mountApp({
  pages: {
    '/': { title: 'OpenDocs', icon: 'document', sidebar: false, component: HomePage },
    '/edit/:file': { title: 'Document', titles: titles('document'), icon: 'document', sidebar: false, component: EditPage },
    '/open/:file': { title: 'Document', titles: titles('document'), icon: 'document', sidebar: false, component: OpenPage },
    '/new/:folder': { title: 'New document', titles: titles('newDocument'), icon: 'document', sidebar: false, component: NewPage },
    '/licenses': { title: 'Open-source licenses', titles: titles('licenses'), icon: 'code', nav: false, sidebar: false, component: LicensesPage },
  },
})
