import { useEffect } from 'react'
import { useAction, useMe } from '@openbase/app-sdk/react'
import { mountApp, notify, useNavigate, type AppNavigation, type NavigationEvent, type NavItem } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import type { ChannelRow } from '../shared/teams'
import { useT, type T } from './i18n'
import { ChannelPage, ThreadPage } from './pages/channel'
import { ActivityPage, BrowsePage, DirectPage, HomePage, NewChannelPage, SavedPage, SearchPage } from './pages/more'
import { ImportPage, ImportsPage } from './pages/import'
import { AppsPage } from './pages/apps'
import { useActivity } from './activity'
import { errorText, useSidebar, useTitle } from './teams'

/** What `onNavigation`, called outside React, needs from the mounted navigation. */
const nav: { settings: ((input: Record<string, unknown>) => Promise<unknown>) | null; t: T | null; navigate: ((path: string) => void) | null } = { settings: null, t: null, navigate: null }

function useNavigation(): AppNavigation | null {
  const { t } = useT()
  const sidebar = useSidebar().data
  const title = useTitle()
  const run = useAction(app, 'settings')
  const activity = useActivity({ unread: true, limit: 1 })
  const admin = useMe(app).access?.isAdmin === true
  const joinMandatory = useAction(app, 'joinMandatory').run
  useEffect(() => {
    void joinMandatory({}).catch(() => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  nav.settings = run.run
  nav.t = t
  nav.navigate = useNavigate()
  if (!sidebar) return null
  const entry = (c: ChannelRow): NavItem => {
    const count = c.kind === 'direct' ? c.unread : c.mentions
    return {
      title: title(c, t),
      path: `/c/${c.id}`,
      ...(c.kind === 'direct' ? (c.people.length === 1 ? { person: c.people[0]! } : c.people.length ? { people: c.people } : { icon: 'code' }) : { icon: c.public ? 'hash' : 'lock' }),
      ...(count && !c.muted ? { badge: count } : {}),
      ...(c.unread > 0 && !c.muted ? { unread: true } : {}),
      ...(c.muted ? { quiet: true } : {}),
      menu: [
        { id: c.starred ? 'unstar' : 'star', label: c.starred ? t('unstar') : t('star'), icon: 'star' },
        { id: c.muted ? 'unmute' : 'mute', label: c.muted ? t('unmute') : t('mute'), icon: 'bell' },
      ],
    }
  }
  return {
    page: '/',
    filter: t('jump'),
    items: [
      { title: t('activity'), path: '/activity', icon: 'bell', ...(activity.unread ? { badge: activity.unread, unread: true } : {}) },
      { title: t('search'), path: '/search', icon: 'search' },
      { title: t('saved'), path: '/saved', icon: 'save' },
    ],
    sections: [
      ...(sidebar.starred.length ? [{ id: 'starred', title: t('starred'), items: sidebar.starred.map(entry) }] : []),
      {
        id: 'channels',
        title: t('channels'),
        items: sidebar.channels.map(entry),
        collapsible: true,
        add: { title: t('newChannel'), path: '/new' },
        menu: [{ id: 'browse', label: t('browse'), icon: 'search' }, ...(admin ? [{ id: 'import', label: t('importNav'), icon: 'upload' as const }, { id: 'apps', label: t('appsNav'), icon: 'code' as const }] : [])],
      },
      { id: 'direct', title: t('direct'), items: sidebar.direct.map(entry), collapsible: true, add: { title: t('newDirect'), path: '/dm' } },
    ],
  }
}

function onNavigation(e: NavigationEvent) {
  if (e.type === 'section-menu' && e.entry === 'browse') nav.navigate?.('/browse')
  if (e.type === 'section-menu' && e.entry === 'import') nav.navigate?.('/import')
  if (e.type === 'section-menu' && e.entry === 'apps') nav.navigate?.('/apps')
  const settings = nav.settings
  const tr = nav.t
  if (e.type === 'menu' && settings) {
    const channel = e.path.replace(/^\/c\//, '')
    const patch = e.entry === 'star' ? { starred: true } : e.entry === 'unstar' ? { starred: false } : e.entry === 'mute' ? { muted: true } : { muted: false }
    void settings({ channel, ...patch }).catch((err: unknown) => tr && notify({ message: errorText(err, tr), tone: 'danger' }))
  }
}

mountApp({
  pages: {
    '/': { title: 'OpenTeams', titles: { en: 'OpenTeams' }, icon: 'message', component: HomePage },
    '/activity': { title: 'Aktivität', titles: { en: 'Activity' }, icon: 'bell', nav: false, component: ActivityPage },
    '/search': { title: 'Suche', titles: { en: 'Search' }, icon: 'search', nav: false, component: SearchPage },
    '/saved': { title: 'Gespeichert', titles: { en: 'Saved' }, icon: 'save', nav: false, component: SavedPage },
    '/browse': { title: 'Kanäle durchsuchen', titles: { en: 'Browse channels' }, icon: 'hash', nav: false, component: BrowsePage },
    '/new': { title: 'Neuer Kanal', titles: { en: 'New channel' }, nav: false, component: NewChannelPage },
    '/dm': { title: 'Neue Direktnachricht', titles: { en: 'New direct message' }, nav: false, component: DirectPage },
    '/dm/:people': { title: 'Direktnachricht', titles: { en: 'Direct message' }, component: DirectPage },
    '/c/:id': { title: 'Kanal', titles: { en: 'Channel' }, component: ChannelPage },
    '/c/:id/m/:message': { title: 'Kanal', titles: { en: 'Channel' }, component: ChannelPage },
    '/import': { title: 'Aus Slack importieren', titles: { en: 'Import from Slack' }, icon: 'upload', nav: false, component: ImportsPage },
    '/import/:id': { title: 'Slack-Import', titles: { en: 'Slack import' }, nav: false, component: ImportPage },
    '/apps': { title: 'Slack-Apps', titles: { en: 'Slack apps' }, icon: 'code', nav: false, component: AppsPage },
    '/t/:id': { title: 'Thread', component: ThreadPage },
    '/t/:id/m/:message': { title: 'Thread', component: ThreadPage },
  },
  navigation: useNavigation,
  onNavigation,
})
