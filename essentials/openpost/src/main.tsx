import { mountApp } from '@openbase/app-sdk/ui'
import { CalendarPage } from './pages/calendar'
import { ChannelPage, ChannelsPage } from './pages/channels'
import { PostPage } from './pages/post'
import { PostsPage } from './pages/posts'

mountApp({
  pages: {
    '/': { title: 'Calendar', titles: { de: 'Kalender', pl: 'Kalendarz', nb: 'Kalender' }, icon: 'calendar', component: CalendarPage },
    '/posts': { title: 'Posts', titles: { de: 'Beiträge', pl: 'Posty', nb: 'Innlegg' }, icon: 'list', component: PostsPage },
    '/channels': { title: 'Channels', titles: { de: 'Kanäle', pl: 'Kanały', nb: 'Kanaler' }, icon: 'globe', component: ChannelsPage },
    '/posts/:id': { title: 'Post', titles: { de: 'Beitrag', pl: 'Post', nb: 'Innlegg' }, component: PostPage },
    '/channels/:id': { title: 'Channel', titles: { de: 'Kanal', pl: 'Kanał', nb: 'Kanal' }, component: ChannelPage },
  },
})
