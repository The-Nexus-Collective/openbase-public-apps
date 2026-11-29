import { mountApp, type AppNavigation, type MenuEntry, type NavigationEvent, type NavItem } from '@openbase/app-sdk/ui'
import { PALETTE, type CalendarSummary } from '../shared/calendar'
import { hexToNavColor, useCalendarLooks, useOverview, type CalendarLook } from './cal'
import { titles, useT } from './i18n'
import { CallPage, JoinPage } from './pages/call'
import { CalendarScreen } from './pages/screen'
import { CalendarPage, SettingsPage } from './pages/settings'

type Handlers = {
  calendars: CalendarSummary[]
  looks: Map<string, CalendarLook>
  set: (calendar: string, patch: { hidden?: boolean; color?: string }) => Promise<void>
}
let handlers: Handlers | null = null

const pathOf = (id: string) => `/calendars/${encodeURIComponent(id)}`

function useNavigation(): AppNavigation | null {
  const { t } = useT()
  const { calendars } = useOverview()
  const { looks, set } = useCalendarLooks(calendars)
  handlers = { calendars, looks, set }
  if (!calendars.length) return null
  const item = (c: CalendarSummary): NavItem => {
    const look = looks.get(c.id)
    const hidden = look?.hidden ?? false
    const color = look?.color ?? '#039be5'
    const colorEntries: MenuEntry[] = PALETTE.map((hex, idx) => ({
      id: `color:${idx}`,
      label: hex.toUpperCase(),
      checked: color.toLowerCase() === hex.toLowerCase(),
    }))
    return {
      title: c.name,
      path: pathOf(c.id),
      icon: 'calendar',
      avatar: { color: hexToNavColor(color), icon: 'calendar' },
      ...(hidden ? { quiet: true, marker: 'eye-off', markerLabel: t('hideCalendar') } : {}),
      menu: [
        { id: 'toggle', label: hidden ? t('showCalendar') : t('hideCalendar'), icon: hidden ? 'eye' : 'eye-off' },
        { id: 'only', label: t('onlyThis'), icon: 'filter' },
        { id: 'all', label: t('showAll'), icon: 'eye' },
        { type: 'separator' },
        { id: 'palette', label: t('color'), icon: 'brush', items: colorEntries },
      ],
    }
  }
  const own = calendars.filter((c) => c.own)
  const byAccount = new Map<string, CalendarSummary[]>()
  for (const c of calendars.filter((x) => !x.own)) byAccount.set(c.accountName, [...(byAccount.get(c.accountName) ?? []), c])
  return {
    page: '/',
    sections: [
      { id: 'own', title: t('myCalendars'), items: own.map(item), add: { title: t('newCalendar'), path: '/settings' } },
      ...[...byAccount.entries()].map(([name, list]) => ({ id: `account:${name}`, title: name, items: list.map(item), collapsible: true })),
    ],
  }
}

function onNavigation(e: NavigationEvent) {
  if (e.type !== 'menu' || !handlers) return
  const { calendars, looks, set } = handlers
  const target = calendars.find((c) => pathOf(c.id) === e.path)
  if (!target) return
  if (e.entry === 'toggle') void set(target.id, { hidden: !looks.get(target.id)?.hidden })
  else if (e.entry === 'only') for (const c of calendars) void set(c.id, { hidden: c.id !== target.id })
  else if (e.entry === 'all') for (const c of calendars) if (looks.get(c.id)?.hidden) void set(c.id, { hidden: false })
  else if (e.entry.startsWith('color:')) {
    const hex = PALETTE[Number(e.entry.slice(6))]
    if (hex) void set(target.id, { color: hex })
  }
}

mountApp({
  pages: {
    '/': { title: 'Calendar', titles: titles('appName'), icon: 'calendar', component: CalendarScreen },
    '/settings': { title: 'Settings', titles: titles('settings'), icon: 'settings', nav: false, component: SettingsPage },
    '/calendars/:id': { title: 'Calendar', titles: titles('calendar'), component: CalendarPage },
    '/e/:calendar/:uid': { title: 'Event', titles: titles('event'), component: CalendarScreen },
    '/e/:calendar/:uid/:at': { title: 'Event', titles: titles('event'), component: CalendarScreen },
    '/call/:id': { title: 'Video meeting', titles: titles('meeting'), component: CallPage },
    '/join/:calendar/:uid': { title: 'Video meeting', titles: titles('meeting'), component: JoinPage },
  },
  navigation: useNavigation,
  onNavigation,
})
