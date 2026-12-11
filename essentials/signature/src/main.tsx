import { mountApp } from '@openbase/app-sdk/ui'
import { titles } from './i18n'
import { DocumentPage } from './pages/document'
import { GuestPage } from './pages/guest'
import { HomePage, TemplatesPage } from './pages/home'
import { LicensesPage } from './pages/licenses'
import { PreparePage } from './pages/prepare'
import { SettingsPage } from './pages/settings'
import { SignPage } from './pages/sign'
import { SubjectTab } from './pages/crm-tab'
import { VerifyPage } from './pages/verify'

mountApp({
  pages: {
    '/': { title: 'Documents', titles: titles('documents'), icon: 'pen', component: HomePage, visitors: false },
    '/templates': { title: 'Templates', titles: titles('templates'), icon: 'copy', component: TemplatesPage, visitors: false },
    '/verify': { title: 'Check signature', titles: titles('verify'), icon: 'check', component: VerifyPage, visitors: false },
    '/settings': { title: 'Settings', titles: titles('settings'), icon: 'settings', component: SettingsPage, visitors: false },
    '/documents/:id': { title: 'Document', titles: titles('document'), component: DocumentPage, visitors: false },
    '/documents/:id/prepare': { title: 'Place fields', titles: titles('prepare'), component: PreparePage, visitors: false, sidebar: false, mobile: false },
    '/sign/:signer': { title: 'Sign', titles: titles('sign'), component: SignPage, visitors: false, sidebar: false },
    '/s/:token': { title: 'Sign document', titles: titles('guest'), component: GuestPage, sidebar: false },
    '/licenses': { title: 'Open-source licenses', titles: titles('licenses'), icon: 'code', nav: false, component: LicensesPage, visitors: false },
  },
  surfaces: {
    'record:deal@2': SubjectTab,
    'record:organization@1': SubjectTab,
  },
})
