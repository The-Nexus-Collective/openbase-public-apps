import { mountApp } from '@openbase/app-sdk/ui'
import { titles } from './i18n'
import { EditPage } from './pages/edit'
import { HomePage } from './pages/home'
import { LicensesPage } from './pages/licenses'
import { NewPage } from './pages/new'
import { OpenPage } from './pages/open'

mountApp({
  pages: {
    '/': { title: 'OpenSlides', icon: 'presentation', component: HomePage },
    '/edit/:file': { title: 'Presentation', titles: titles('document'), icon: 'presentation', component: EditPage },
    '/open/:file': { title: 'Presentation', titles: titles('document'), icon: 'presentation', component: OpenPage },
    '/new/:folder': { title: 'New presentation', titles: titles('newDocument'), icon: 'presentation', component: NewPage },
    '/licenses': { title: 'Open-source licenses', titles: titles('licenses'), icon: 'code', component: LicensesPage },
  },
})
