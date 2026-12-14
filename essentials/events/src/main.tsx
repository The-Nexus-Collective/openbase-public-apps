import { mountApp } from '@openbase/app-sdk/ui'
import { titles } from './i18n'
import { EventPage } from './pages/event'
import { HomePage, VisitorHome } from './pages/home'
import { LandingPage, PreviewPage } from './pages/landing'
import { ManagePage } from './pages/manage'
import { SettingsPage } from './pages/settings'
import { DesignWidget } from './widgets/design'

mountApp({
  widgets: { design: DesignWidget },
  pages: {
    '/': { title: 'Events', titles: titles('events'), icon: 'calendar', component: HomePage },
    '/e': { title: 'Events', titles: titles('events'), component: VisitorHome, nav: false, sidebar: false },
    '/e/:slug': { title: 'Event', titles: titles('page'), component: LandingPage, sidebar: false },
    '/i/:slug/:entry': { title: 'Event', titles: titles('page'), component: LandingPage, sidebar: false },
    '/r/:token': { title: 'Reservation', titles: titles('reservation'), component: ManagePage, sidebar: false },
    '/events/:id/preview/:version': { title: 'Preview', titles: titles('preview'), component: PreviewPage, visitors: false, sidebar: false },
    '/events/:id': { title: 'Event', titles: titles('event'), component: EventPage, visitors: false, sidebar: false },
    '/settings': { title: 'Settings', titles: titles('settings'), icon: 'settings', component: SettingsPage, visitors: false },
  },
})
