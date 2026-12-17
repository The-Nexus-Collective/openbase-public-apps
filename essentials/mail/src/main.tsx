import { useEffect } from 'react'
import { onMailAccountsChanged } from '@openbase/app-sdk/client'
import { mountApp, useNavigate, usePath, type AppNavigation, type NavAvatarColor, type NavItem, type NavSection } from '@openbase/app-sdk/ui'
import type { Account, Folder } from '../shared/mail'
import { titles, useT } from './i18n'
import { FOLDER_ICON, folderName, openCompose, refreshAll, useOverview } from './mail'
import { MailboxPage, SearchPage, SettingsPage, StarredPage } from './pages/pages'

const FOLDER_PALETTE: readonly NavAvatarColor[] = ['blue', 'teal', 'green', 'amber', 'orange', 'red', 'pink', 'violet', 'indigo']

function folderColor(seed: string): NavAvatarColor {
  let hash = 0
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0
  return FOLDER_PALETTE[hash % FOLDER_PALETTE.length]!
}

let lastViewPath = '/'

function entry(folder: Folder, t: ReturnType<typeof useT>['t'], colored = false): NavItem {
  const attention = folder.role === 'inbox' || folder.role === 'other'
  const useDot = colored || folder.role === 'other'
  return {
    title: folderName(folder, t),
    path: `/f/${encodeURIComponent(folder.id)}`,
    icon: FOLDER_ICON[folder.role],
    ...(useDot ? { avatar: { color: folderColor(folder.name || folder.id), icon: FOLDER_ICON[folder.role] } } : {}),
    ...(attention && folder.unseen ? { badge: folder.unseen } : {}),
    ...(folder.role === 'drafts' && folder.messages ? { count: folder.messages } : {}),
    ...(folder.role === 'junk' && folder.unseen ? { count: folder.unseen } : {}),
  }
}

function sharedSection(account: Account, t: ReturnType<typeof useT>['t']): NavSection {
  return {
    id: `account:${account.id}`,
    title: account.name,
    items: account.folders.map((f) => entry(f, t, f.role === 'inbox' || f.role === 'other')),
    collapsible: true,
    collapsed: false,
    limit: 6,
  }
}

function ComposePage() {
  const { primary } = useOverview()
  const navigate = useNavigate()
  useEffect(() => {
    openCompose({ mode: 'new', account: primary?.id })
    navigate(lastViewPath || '/', { replace: true })
  }, [navigate, primary?.id])
  return <MailboxPage params={{}} />
}

function useNavigation(): AppNavigation | null {
  const { t } = useT()
  const path = usePath()
  const { accounts, primary } = useOverview()
  const connected = accounts.some((a) => a.connected)
  useEffect(() => onMailAccountsChanged(() => { void refreshAll() }), [])
  useEffect(() => {
    if (!connected) return
    const timer = setInterval(() => { void refreshAll() }, 60_000)
    return () => clearInterval(timer)
  }, [connected])
  useEffect(() => {
    if (path && path !== '/compose') lastViewPath = path
  }, [path])
  if (!primary) return null

  const primaryRoles = ['sent', 'drafts'] as const
  const secondaryRoles = ['archive', 'junk', 'trash'] as const
  const topItems = primaryRoles
    .map((role) => primary.folders.find((f) => f.role === role))
    .filter((f): f is Folder => Boolean(f))
    .map((f) => entry(f, t))

  const customFolders = primary.folders.filter((f) => f.role === 'other').map((f) => entry(f, t, true))
  const secondaryFolders = secondaryRoles
    .map((role) => primary.folders.find((f) => f.role === role))
    .filter((f): f is Folder => Boolean(f))
    .map((f) => entry(f, t))

  const sections: NavSection[] = []
  if (customFolders.length) {
    sections.push({
      id: `folders:${primary.id}`,
      title: t('folders'),
      items: customFolders,
      collapsible: true,
      collapsed: false,
      limit: 8,
    })
  }
  if (secondaryFolders.length) {
    sections.push({
      id: `more:${primary.id}`,
      title: t('more'),
      items: secondaryFolders,
      collapsible: true,
      collapsed: false,
      limit: 3,
    })
  }
  const shared = accounts.filter((a) => a.id !== primary.id)
  for (const a of shared) sections.push(sharedSection(a, t))

  return {
    page: '/',
    action: { title: t('compose'), path: '/compose', icon: 'edit' },
    items: topItems,
    sections,
  }
}

mountApp({
  pages: {
    '/': { title: 'Inbox', titles: titles('inbox'), icon: 'inbox', component: MailboxPage },
    '/starred': { title: 'Starred', titles: titles('starred'), icon: 'star', component: StarredPage },
    '/search': { title: 'Search', titles: titles('search'), icon: 'search', nav: false, component: SearchPage },
    '/compose': { title: 'Compose', titles: titles('compose'), icon: 'edit', nav: false, component: ComposePage },
    '/settings': { title: 'Settings', titles: titles('settings'), icon: 'settings', nav: false, component: SettingsPage },
    '/f/:folder': { title: 'Folder', titles: titles('folder'), component: MailboxPage },
    '/m/:folder/:uid': { title: 'Message', titles: titles('message'), component: MailboxPage },
  },
  navigation: useNavigation,
})
