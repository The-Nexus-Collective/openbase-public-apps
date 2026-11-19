import { mountApp, type AppNavigation, type NavItem, type NavSection } from '@openbase/app-sdk/ui'
import type { Account, Folder } from '../shared/mail'
import { titles, useT } from './i18n'
import { FOLDER_ICON, folderName, useOverview } from './mail'
import { FolderPage, InboxPage, MessageLinkPage, SearchPage, SettingsPage, StarredPage } from './pages/pages'

function entry(folder: Folder, t: ReturnType<typeof useT>['t']): NavItem {
  const attention = folder.role === 'inbox' || folder.role === 'other'
  return {
    title: folderName(folder, t),
    path: `/f/${encodeURIComponent(folder.id)}`,
    icon: FOLDER_ICON[folder.role],
    ...(attention && folder.unseen ? { badge: folder.unseen } : {}),
    ...(folder.role === 'drafts' && folder.messages ? { count: folder.messages } : {}),
    ...(folder.role === 'junk' && folder.unseen ? { count: folder.unseen } : {}),
  }
}

function section(account: Account, primary: boolean, t: ReturnType<typeof useT>['t']): NavSection {
  const folders = primary ? account.folders.filter((f) => f.role !== 'inbox') : account.folders
  return {
    id: `account:${account.id}`,
    title: primary ? t('folders') : account.name,
    items: folders.map((f) => entry(f, t)),
    collapsible: !primary,
    collapsed: false,
  }
}

function useNavigation(): AppNavigation | null {
  const { t } = useT()
  const { accounts, primary } = useOverview()
  if (!primary) return null
  const shared = accounts.filter((a) => a.id !== primary.id)
  return {
    page: '/',
    sections: [section(primary, true, t), ...shared.map((a) => section(a, false, t))],
  }
}

mountApp({
  pages: {
    '/': { title: 'Inbox', titles: titles('inbox'), icon: 'message', component: InboxPage },
    '/starred': { title: 'Starred', titles: titles('starred'), icon: 'star', component: StarredPage },
    '/search': { title: 'Search', titles: titles('search'), icon: 'search', component: SearchPage },
    '/settings': { title: 'Settings', titles: titles('settings'), icon: 'settings', nav: false, component: SettingsPage },
    '/f/:folder': { title: 'Folder', titles: titles('folder'), component: FolderPage },
    '/m/:folder/:uid': { title: 'Message', titles: titles('message'), component: MessageLinkPage },
  },
  navigation: useNavigation,
})
