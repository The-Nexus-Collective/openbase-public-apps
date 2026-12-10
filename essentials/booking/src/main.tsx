import { mountApp } from '@openbase/app-sdk/ui'
import { strings } from '../shared/strings'
import { BookPage, HostPage } from './pages/book'
import { HomePage } from './pages/home'
import { ManagePage } from './pages/manage'
import { SetupPage } from './pages/setup'
import { TypePage } from './pages/type'

mountApp({
  pages: {
    '/': { title: 'Booking', titles: strings.byLanguage('appName'), icon: 'calendar', component: HomePage, visitors: false },
    '/setup': { title: 'Setup', titles: strings.byLanguage('setup'), icon: 'settings', component: SetupPage, visitors: false, nav: false },
    '/types/:id': { title: 'Booking page', titles: strings.byLanguage('typeTitle'), component: TypePage, visitors: false, sidebar: false },
    '/b/:handle': { title: 'Book', titles: strings.byLanguage('bookTitle'), component: HostPage, sidebar: false },
    '/b/:handle/:slug': { title: 'Book', titles: strings.byLanguage('bookTitle'), component: BookPage, sidebar: false },
    '/m/:token': { title: 'Your booking', titles: strings.byLanguage('manageTitle'), component: ManagePage, sidebar: false },
  },
})
