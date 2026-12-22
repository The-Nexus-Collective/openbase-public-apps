import { useEffect } from 'react'
import { useAction, useMe } from '@openbase/app-sdk/react'
import { mountApp, notify, useNavigate, type AppNavigation, type NavigationEvent, type NavItem } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import type { ChannelRow } from '../shared/teams'
import { titles, useT, type T } from './i18n'
import { ChannelPage, HuddlePage, ThreadPage } from './pages/channel'
import { ActivityPage, BrowsePage, DirectPage, HomePage, NewChannelPage, SearchPage } from './pages/more'
import { SavedPage, ThreadsPage } from './pages/threads'
import { ImportPage, ImportsPage } from './pages/import'
import { AppsPage } from './pages/apps'
import { WebhooksPage } from './pages/webhooks'
import { useActivity } from './activity'
import { useRing } from './ring'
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
  useRing(sidebar ?? null, (c) => title(c, t, { hash: true }), t)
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
      ...(c.huddle.length ? { marker: 'mic', markerLabel: t('huddleNow') } : {}),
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
      { title: t('threads'), path: '/threads', icon: 'thread', ...(sidebar.threads ? { badge: sidebar.threads, unread: true } : {}) },
      { title: t('search'), path: '/search', icon: 'search' },
      { title: t('saved'), path: '/saved', icon: 'save' },
      ...(admin
        ? [
            { title: t('appsNav'), path: '/apps', icon: 'code' as const },
            { title: t('webhooks'), path: '/webhooks', icon: 'link' as const },
            { title: t('importNav'), path: '/import', icon: 'upload' as const },
          ]
        : []),
    ],
    sections: [
      ...(sidebar.starred.length ? [{ id: 'starred', title: t('starred'), items: sidebar.starred.map(entry) }] : []),
      {
        id: 'channels',
        title: t('channels'),
        items: sidebar.channels.map(entry),
        collapsible: true,
        add: { title: t('newChannel'), path: '/new' },
        menu: [{ id: 'browse', label: t('browse'), icon: 'search' }],
      },
      { id: 'direct', title: t('direct'), items: sidebar.direct.map(entry), collapsible: true, add: { title: t('newDirect'), path: '/dm' } },
    ],
  }
}

function onNavigation(e: NavigationEvent) {
  if (e.type === 'section-menu' && e.entry === 'browse') nav.navigate?.('/browse')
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
    '/': { title: 'Teams', titles: titles('appName'), icon: 'message', component: HomePage },
    '/activity': { title: 'Activity', titles: titles('activity'), icon: 'bell', nav: false, component: ActivityPage },
    '/threads': { title: 'Threads', titles: titles('threads'), icon: 'thread', nav: false, component: ThreadsPage },
    '/search': { title: 'Search', titles: titles('search'), icon: 'search', nav: false, component: SearchPage },
    '/saved': { title: 'Saved', titles: titles('saved'), icon: 'save', nav: false, component: SavedPage },
    '/browse': { title: 'Browse channels', titles: titles('browse'), icon: 'hash', nav: false, component: BrowsePage },
    '/new': { title: 'New channel', titles: titles('newChannel'), nav: false, component: NewChannelPage },
    '/dm': { title: 'New direct message', titles: titles('newDirect'), nav: false, component: DirectPage },
    '/dm/:people': { title: 'Direct message', titles: titles('directMessage'), component: DirectPage },
    '/c/:id': { title: 'Channel', titles: titles('channel'), component: ChannelPage },
    '/c/:id/m/:message': { title: 'Channel', titles: titles('channel'), component: ChannelPage },
    '/import': { title: 'Import from Slack', titles: titles('importTitle'), icon: 'upload', nav: false, component: ImportsPage },
    '/import/:id': { title: 'Slack import', titles: titles('slackImport'), nav: false, component: ImportPage },
    '/apps': { title: 'Slack apps', titles: titles('appsTitle'), icon: 'code', nav: false, component: AppsPage },
    '/webhooks': { title: 'Webhooks', titles: titles('webhooks'), icon: 'link', nav: false, component: WebhooksPage },
    '/h/:id': { title: 'Huddle', titles: titles('huddle'), icon: 'mic', nav: false, component: HuddlePage },
    '/t/:id': { title: 'Thread', titles: titles('thread'), component: ThreadPage },
    '/t/:id/m/:message': { title: 'Thread', titles: titles('thread'), component: ThreadPage },
  },
  navigation: useNavigation,
  onNavigation,
})
