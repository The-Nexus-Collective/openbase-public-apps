import { createElement, lazy, type ComponentType } from 'react'
import { mountApp } from '@openbase/app-sdk/ui'
import { DeletedPage, HomePage } from './pages/home'
import { NewDatabasePage, NewPage } from './pages/new-page'
import { NewRowPage } from './pages/new-row'
import { AddressOpening, RowOpening } from './pages/opening'
import { PageView } from './pages/page-view'
import { StartPage } from './pages/start'
import { titles } from './i18n'
import { onNavigation, useNavigation } from './navigation'

type Params = { params: Record<string, string> }

function later(load: () => Promise<ComponentType<Params>>): ComponentType<Params> {
  const Loaded = lazy(async () => ({ default: await load() }))
  return (props: Params) => createElement(Loaded, props)
}

const AboutPage = later(async () => (await import('./pages/about')).AboutPage)
const EmojiSettings = later(async () => (await import('./pages/emoji-settings')).EmojiSettings)
const FormPage = later(async () => (await import('./pages/form')).FormPage)
const PublishedPage = later(async () => (await import('./pages/published')).PublishedPage)
const PublishedAdminPage = later(async () => (await import('./pages/published-admin')).PublishedAdminPage)
const TemplatesPage = later(async () => (await import('./pages/templates')).TemplatesPage)
const UpdatesPage = later(async () => (await import('./pages/updates')).UpdatesPage)

mountApp({
  pages: {
    '/': { title: 'Pages', titles: titles('startTitle'), icon: 'document', component: StartPage, visitors: false, nav: false },
    '/all': { title: 'Library', titles: titles('library'), icon: 'list', component: HomePage, visitors: false },
    '/pages/:id': { title: 'Page', titles: titles('page'), icon: 'document', component: PageView },
    '/pages/:id/:block': { title: 'Page', titles: titles('page'), icon: 'document', component: PageView, nav: false },
    '/new/:parent/:n': { title: 'New page', titles: titles('newPage'), icon: 'add', component: NewPage, visitors: false, nav: false },
    '/new-database/:parent/:n': { title: 'New database', titles: titles('newDatabase'), icon: 'sheet', component: NewDatabasePage, visitors: false, nav: false },
    '/new-row/:database/:template/:n': { title: 'New page', titles: titles('newPage'), icon: 'add', component: NewRowPage, visitors: false, nav: false },
    '/f/:id': { title: 'Form', titles: titles('viewForm'), icon: 'edit', component: FormPage, nav: false },
    '/p/:slug': { title: 'Published page', titles: titles('publishedPage'), icon: 'globe', component: PublishedPage, nav: false },
    '/published': { title: 'Public pages', titles: titles('publicPages'), icon: 'globe', component: PublishedAdminPage, visitors: false, nav: false },
    '/rows/:id': { title: 'Page', titles: titles('page'), icon: 'document', component: RowOpening, nav: false },
    '/id/:address': { title: 'Page', titles: titles('page'), icon: 'document', component: AddressOpening, nav: false },
    '/updates': { title: 'Updates', titles: titles('updates'), icon: 'bell', component: UpdatesPage, visitors: false, nav: false },
    '/deleted': { title: 'Deleted pages', titles: titles('deletedPages'), icon: 'trash', component: DeletedPage, visitors: false, nav: false },
    '/deleted/:in': { title: 'Deleted pages', titles: titles('deletedPages'), icon: 'trash', component: DeletedPage, visitors: false, nav: false },
    '/emoji': { title: 'Custom emoji', titles: titles('customEmoji'), icon: 'emoji', component: EmojiSettings, visitors: false, nav: false },
    '/templates': { title: 'Templates', titles: titles('templateGallery'), icon: 'layers', component: TemplatesPage, visitors: false, nav: false },
    '/about': { title: 'About', titles: titles('about'), icon: 'text', component: AboutPage, visitors: false },
  },
  navigation: useNavigation,
  onNavigation,
})
