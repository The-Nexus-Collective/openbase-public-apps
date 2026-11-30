import { mountApp } from '@openbase/app-sdk/ui'
import { CreatorsPage } from './pages/creators'
import { IdeaPage, IdeasPage } from './pages/ideas'
import { SettingsPage } from './pages/settings'
import { TodayPage } from './pages/today'
import { TopicPage, TopicsPage } from './pages/topics'

mountApp({
  pages: {
    '/': { title: 'Today', titles: { de: 'Heute', pl: 'Dziś', nb: 'I dag' }, icon: 'chart', component: TodayPage },
    '/ideas': { title: 'Ideas', titles: { de: 'Ideen', pl: 'Pomysły', nb: 'Ideer' }, icon: 'sparkles', component: IdeasPage },
    '/creators': { title: 'Creators', titles: { de: 'Creator', pl: 'Twórcy', nb: 'Skapere' }, icon: 'users', component: CreatorsPage },
    '/topics': { title: 'Topics', titles: { de: 'Themen', pl: 'Tematy', nb: 'Temaer' }, icon: 'search', component: TopicsPage },
    '/settings': { title: 'Settings', titles: { de: 'Einstellungen', pl: 'Ustawienia', nb: 'Innstillinger' }, icon: 'settings', component: SettingsPage },
    '/ideas/:id': { title: 'Idea', titles: { de: 'Idee', pl: 'Pomysł', nb: 'Idé' }, component: IdeaPage },
    '/topics/:id': { title: 'Topic', titles: { de: 'Thema', pl: 'Temat', nb: 'Tema' }, component: TopicPage },
  },
})
