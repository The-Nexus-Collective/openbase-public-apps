import { mountApp } from '@openbase/app-sdk/ui'
import { titles } from './i18n'
import { CampaignPage } from './pages/campaign'
import { CampaignsPage } from './pages/campaigns'
import { CardPage } from './pages/card'
import { ContactsPage } from './pages/contacts'
import { HomePage } from './pages/home'
import { LibraryPage } from './pages/library'
import { NewCardPage } from './pages/new-card'
import { OccasionsPage } from './pages/occasions'
import { PeoplePage } from './pages/people'
import { PersonPage } from './pages/person'
import { SharedPage, UnsubscribePage } from './pages/shared'

mountApp({
  pages: {
    '/': { title: 'Start', titles: titles('home'), icon: 'home', component: HomePage, visitors: false },
    '/cards': { title: 'Cards', titles: titles('cards'), icon: 'gift', component: LibraryPage, visitors: false },
    '/cards/:id': { title: 'Card', titles: titles('card'), component: CardPage, visitors: false, sidebar: false },
    '/new': { title: 'New card', titles: titles('newCard'), component: NewCardPage, visitors: false, nav: false },
    '/new/:occasion': { title: 'New card', titles: titles('newCard'), component: NewCardPage, visitors: false, nav: false },
    '/new/for/:recipient': { title: 'New card', titles: titles('newCard'), component: NewCardPage, visitors: false, nav: false },
    '/people': { title: 'Address book', titles: titles('people'), icon: 'users', component: PeoplePage, visitors: false },
    '/people/:id': { title: 'Person', titles: titles('person'), component: PersonPage, visitors: false },
    '/occasions': { title: 'Occasions', titles: titles('occasions'), icon: 'calendar', component: OccasionsPage, visitors: false },
    '/contacts': { title: 'Contacts', titles: titles('contacts'), icon: 'contact', component: ContactsPage, visitors: false },
    '/campaigns': { title: 'Campaigns', titles: titles('campaigns'), icon: 'megaphone', component: CampaignsPage, visitors: false },
    '/campaigns/:id': { title: 'Campaign', titles: titles('campaign'), component: CampaignPage, visitors: false, sidebar: false },
    '/k/:token': { title: 'A card for you', titles: titles('shared'), component: SharedPage, nav: false, sidebar: false },
    '/u/:token': { title: 'Unsubscribe', titles: titles('unsubscribe'), component: UnsubscribePage, nav: false, sidebar: false },
  },
})
