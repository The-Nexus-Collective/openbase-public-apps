import { useMemo, useRef } from 'react'
import type { LiveChange } from '@openbase/app-sdk/client'
import { useMe, usePeople, useReadAction } from '@openbase/app-sdk/react'
import { deviceStore, type ConversationMessage, type MenuEntry } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import { isSystemEvent, systemText } from '../shared/system'
import { cardsOf, type ChannelDetail, type ChannelRow, type Extras, type MessageRecord, type Sidebar } from '../shared/teams'
import { languageOf, type T } from './i18n'
import { controlMenu } from './slack'

/**
 * Whether a change can concern what a conversation screen shows: changes in
 * other conversations of the workspace do not, so they do not reload it. A
 * deletion carries no record and always does.
 */
export function inConversation(channel: string | null | undefined) {
  return (change: LiveChange) => !change.record || !channel || (change.collection === 'channels' ? change.id === channel : change.record.channel === channel)
}

export function useSidebar() {
  const me = useMe(app).user?.id
  const shown = useRef(new Set<string>())
  const r = useReadAction<Sidebar>(app, 'sidebar', {}, {
    collections: ['channels', 'memberships', 'states', 'unread', 'threadReads', 'blocks'],
    touches: (change) => !change.record || !me || (change.collection === 'channels' ? shown.current.has(change.id) : change.record.person === me),
  })
  if (r.data) shown.current = new Set([...r.data.starred, ...r.data.channels, ...r.data.direct].map((c) => c.id))
  return r
}

export function useChannel(id: string | null) {
  return useReadAction<ChannelDetail>(app, 'channel', id ? { id } : null, {
    collections: ['channels', 'memberships', 'states', 'unread', 'messages', 'attachments'],
    touches: inConversation(id),
  })
}

const LAST_OPEN = 'lastOpen'

export function rememberOpen(id: string | null): void {
  void deviceStore.set(LAST_OPEN, id)
}

export function lastOpen(): Promise<string | null> {
  return deviceStore.get(LAST_OPEN)
}

/** Where a computer starts, as the desktop program does: the conversation open last on this device, else the first channel. */
export function startConversation(s: Sidebar, last: string | null): string | null {
  if (last && [...s.starred, ...s.channels, ...s.direct].some((c) => c.id === last)) return last
  return (s.channels[0] ?? s.starred[0] ?? s.direct[0])?.id ?? null
}

/** The time of the newest message: the hour today, the weekday this week, the date before. */
export function lastActivity(at: string | null, locale: string, now = new Date()): string | undefined {
  if (!at) return undefined
  const d = new Date(at)
  if (Number.isNaN(d.getTime())) return undefined
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  if (now.getTime() - d.getTime() < 6 * 86_400_000) return d.toLocaleDateString(locale, { weekday: 'short' })
  return d.toLocaleDateString(locale, { day: 'numeric', month: 'short', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) })
}

/** What a conversation is called: bare `name` beside its `#`/`lock` icon, `#name` in running text (`hash: true`), and the other people for a direct message. */
export function formatTitle(
  c: Pick<ChannelRow, 'kind' | 'name' | 'people'> & { public?: boolean },
  me: string | undefined,
  personName: (id: string) => string | undefined,
  t: T,
  opts?: { hash?: boolean },
): string {
  if (c.kind === 'channel') return opts?.hash && c.public !== false ? `#${c.name}` : c.name
  const others = c.people.filter((p) => p !== me)
  if (!others.length && c.name) return c.name
  return others.length ? others.map((p) => personName(p) || '…').join(', ') : t('you')
}

export function useTitle() {
  const { user } = useMe(app)
  const rows = useSidebar().data
  const ids = useMemo(() => [...new Set([...(rows?.direct ?? []), ...(rows?.starred ?? [])].flatMap((r) => r.people))], [rows])
  const { name } = usePeople(app, { ids })
  return (c: Pick<ChannelRow, 'kind' | 'name' | 'people'> & { public?: boolean }, t: T, opts?: { hash?: boolean }) => formatTitle(c, user?.id, name, t, opts)
}

export function reactionsOf(m: MessageRecord, me: string): ConversationMessage['reactions'] {
  return Object.entries(m.reactions ?? {}).map(([emoji, people]) => ({ emoji, count: people.length, mine: people.includes(me), people }))
}

export function toMessage(m: MessageRecord, me: string, t: T, opts: { saved: Set<string>; admin: boolean; locale: string; extras: Extras | null; inThread?: boolean; canWrite?: boolean }): ConversationMessage {
  const mine = m.author === me && !m.bot && !m.from
  const replies = opts.extras?.replies[m.id] ?? 0
  const name = m.bot || m.from
  const author = name ? { name } : m.author ? { person: m.author } : { name: '…' }
  if (m.kind === 'system') return { kind: 'system', id: m.id, at: m.createdAt, text: messageText(m, t, opts.locale), author }
  const menu: MenuEntry[] = m.deleted
    ? []
    : [
        ...(opts.inThread || m.echo ? [] : [{ id: 'thread', label: t('replyInThread'), icon: 'thread' } as MenuEntry]),
        ...(m.echoRoot ? [{ id: `open:${m.echoRoot}:${m.echo ?? ''}`, label: t('showInThread'), icon: 'thread' } as MenuEntry] : []),
        ...(opts.canWrite ? [{ id: 'quote', label: t('quote'), icon: 'quote' } as MenuEntry] : []),
        { id: opts.saved.has(m.id) ? 'unsave' : 'save', label: opts.saved.has(m.id) ? t('unsave') : t('save'), icon: 'save' },
        { id: m.pinned ? 'unpin' : 'pin', label: m.pinned ? t('unpin') : t('pin'), icon: 'pin' },
        { id: 'link', label: t('copyLink'), icon: 'link', share: { path: linkPath(m) } },
        ...(mine && m.kind === 'message' ? [{ id: 'edit', label: t('edit'), icon: 'edit' } as MenuEntry] : []),
        ...(mine || opts.admin ? [{ id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' } as MenuEntry] : []),
        ...(!mine && !m.bot && m.kind === 'message' ? [{ id: 'report', label: t('report'), icon: 'flag', tone: 'danger' } as MenuEntry] : []),
        ...(m.app && m.blocks && opts.canWrite ? controlMenu(m.blocks, m.bot ?? '') : []),
      ]
  const badges = [
    ...(m.pinned ? [{ icon: 'pin', label: t('pinnedBadge') }] : []),
    ...(opts.saved.has(m.id) ? [{ icon: 'save', label: t('savedBadge') }] : []),
    ...(m.kind === 'meeting' ? [{ icon: 'video', label: t('meetingBadge') }] : []),
    ...(m.bot ? [{ icon: 'grid', label: t('appBadge') }] : []),
    ...(m.echo ? [{ icon: 'thread', label: t('fromThread') }] : []),
    ...(m.alsoInChannel && opts.inThread ? [{ icon: 'hash', label: t('alsoSentToChannel') }] : []),
  ]
  return {
    id: m.id,
    at: m.createdAt,
    author,
    text: messageText(m, t, opts.locale),
    mine,
    attachments: m.deleted ? [] : (opts.extras?.files[m.id] ?? []),
    reactions: reactionsOf(m, me),
    ...(m.links && !m.deleted && cardsOf(m.links).length ? { links: cardsOf(m.links) } : {}),
    ...(replies && !opts.inThread ? { thread: { count: replies, ...(m.lastReplyAt ? { lastAt: m.lastReplyAt } : {}), people: m.repliers ?? [] } } : {}),
    ...(m.edited ? { edited: true } : {}),
    menu,
    ...(badges.length ? { badges } : {}),
  }
}

function linkPath(m: MessageRecord): string {
  if (m.parent) return `/t/${m.parent}/m/${m.id}`
  if (m.echoRoot && m.echo) return `/t/${m.echoRoot}/m/${m.echo}`
  return `/c/${m.channel}/m/${m.id}`
}

/** What a message says: a line about the conversation in the reader's language, a meeting with its time and link. */
export function messageText(m: MessageRecord, t: T, locale: string): string {
  if (m.deleted) return t('deleted')
  if (m.kind === 'system') return isSystemEvent(m.event) ? systemText(m.event, languageOf(locale)) : (m.text ?? '')
  if (m.kind !== 'meeting') return m.text ?? ''
  const when = m.meetingStart ? `${t('meetingAt', { when: new Date(m.meetingStart).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) })}\n\n` : ''
  return `**${m.text ?? ''}**\n\n${when}[${t('joinMeeting')}](${m.meetingUrl ?? ''})`
}

export function errorText(err: unknown, t: T): string {
  const message = (err as { message?: unknown } | null)?.message
  return typeof message === 'string' && message ? message : t('failed')
}
