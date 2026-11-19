import { mountApp, type AppNavigation, type NavSection } from '@openbase/app-sdk/ui'
import { useBooks, useContactList, useMarks } from './contacts'
import { titles, useT } from './i18n'
import { ImportPage } from './pages/import'
import { MergePage } from './pages/merge'
import { ContactsScreen, DirectoryScreen } from './pages/screen'
import { NewLabelPage, SettingsPage } from './pages/settings'

function useNavigation(): AppNavigation {
  const { t } = useT()
  const { writable } = useBooks()
  const list = useContactList()
  const marks = useMarks()
  const present = new Set(list.items.map((r) => r.key))
  const count = (id: string) => (marks.members.get(id) ?? []).filter((k) => present.has(k)).length
  const sections: NavSection[] = []
  if (writable.length > 1)
    sections.push({
      id: 'books',
      title: t('addressBooks'),
      collapsible: true,
      items: writable.map((b) => ({ title: b.own ? b.name : `${b.name} · ${b.accountName}`, path: `/books/${encodeURIComponent(b.id)}`, icon: b.own ? 'user' : 'users' })),
    })
  sections.push({
    id: 'labels',
    title: t('labels'),
    items: marks.labels.map((l) => ({ title: l.name, path: `/labels/${encodeURIComponent(l.id)}`, icon: 'tag', count: count(l.id) })),
    add: { title: t('newLabel'), path: '/new-label' },
  })
  return {
    page: '/',
    items: [
      { title: t('directory'), path: '/directory', icon: 'users' },
      { title: t('merge'), path: '/merge', icon: 'layers' },
      { title: t('importTitle'), path: '/import', icon: 'upload' },
      { title: t('settings'), path: '/settings', icon: 'settings' },
    ],
    sections,
  }
}

mountApp({
  pages: {
    '/': { title: 'Contacts', titles: titles('appName'), icon: 'user', component: ContactsScreen },
    '/directory': { title: 'Directory', titles: titles('directory'), icon: 'users', nav: false, component: DirectoryScreen },
    '/merge': { title: 'Duplicates', titles: titles('merge'), icon: 'layers', nav: false, component: MergePage },
    '/import': { title: 'Import', titles: titles('importTitle'), icon: 'upload', nav: false, component: ImportPage },
    '/settings': { title: 'Settings', titles: titles('settings'), icon: 'settings', nav: false, component: SettingsPage },
    '/new-label': { title: 'Create label', titles: titles('newLabel'), nav: false, component: NewLabelPage },
    '/labels/:label': { title: 'Label', titles: titles('label'), component: ContactsScreen },
    '/books/:book': { title: 'Address book', titles: titles('addressBook'), component: ContactsScreen },
    '/c/:book/:uid': { title: 'Contact', titles: titles('contact'), component: ContactsScreen },
  },
  navigation: useNavigation,
})
