import { mountApp } from '@openbase/app-sdk/ui'
import { titles } from './strings'
import { EditPage } from './pages/edit'
import { HomePage } from './pages/home'
import { LicensesPage } from './pages/licenses'
import { NewPage } from './pages/new'
import { OpenPage } from './pages/open'

mountApp({
  pages: {
    '/': { title: 'OpenFilm', icon: 'video', sidebar: false, component: HomePage },
    '/edit/:file': { title: 'OpenFilm', titles: titles('document'), icon: 'video', sidebar: false, component: EditPage },
    '/open/:file': { title: 'OpenFilm', titles: titles('document'), icon: 'video', sidebar: false, component: OpenPage },
    '/new/:folder': { title: "New project", titles: titles('make'), icon: 'video', sidebar: false, component: NewPage },
    '/licenses': { title: 'Open-source licenses', titles: titles('licenses'), icon: 'code', nav: false, sidebar: false, component: LicensesPage },
  },
})
