import { useMemo } from 'react'
import { useMe, usePeople, useReadAction } from '@openbase/app-sdk/react'
import type { ConversationMessage, MenuEntry } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import type { ChannelDetail, ChannelRow, Extras, MessageRecord, Sidebar } from '../shared/teams'
import type { T } from './i18n'

export function useSidebar() {
  return useReadAction<Sidebar>(app, 'sidebar', {}, { collections: ['channels', 'memberships', 'states', 'unread'] })
}

export function useChannel(id: string | null) {
  return useReadAction<ChannelDetail>(app, 'channel', id ? { id } : null, { collections: ['channels', 'memberships', 'states', 'unread', 'messages'] })
}

/** What a conversation is called: `#name` for a channel, the other people for a direct message. */
export function useTitle() {
  const { user } = useMe(app)
  const rows = useSidebar().data
  const ids = useMemo(() => [...new Set([...(rows?.direct ?? []), ...(rows?.starred ?? [])].flatMap((r) => r.people))], [rows])
  const { name } = usePeople(app, { ids })
  return (c: Pick<ChannelRow, 'kind' | 'name' | 'people'>, t: T) => {
    if (c.kind === 'channel') return `#${c.name}`
    const others = c.people.filter((p) => p !== user?.id)
    return others.length ? others.map((p) => name(p) || '…').join(', ') : t('you')
  }
}

export function reactionsOf(m: MessageRecord, me: string): ConversationMessage['reactions'] {
  return Object.entries(m.reactions ?? {}).map(([emoji, people]) => ({ emoji, count: people.length, mine: people.includes(me), people }))
}

export function toMessage(m: MessageRecord, me: string, t: T, opts: { saved: Set<string>; admin: boolean; locale: string; extras: Extras | null; inThread?: boolean }): ConversationMessage {
  const mine = m.author === me
  const replies = opts.extras?.replies[m.id] ?? 0
  if (m.kind === 'system') return { kind: 'system', id: m.id, at: m.createdAt, text: m.text ?? '', author: { person: m.author } }
  const menu: MenuEntry[] = m.deleted
    ? []
    : [
        ...(opts.inThread ? [] : [{ id: 'thread', label: t('replyInThread'), icon: 'thread' } as MenuEntry]),
        { id: opts.saved.has(m.id) ? 'unsave' : 'save', label: opts.saved.has(m.id) ? t('unsave') : t('save'), icon: 'save' },
        { id: m.pinned ? 'unpin' : 'pin', label: m.pinned ? t('unpin') : t('pin'), icon: 'pin' },
        { id: 'link', label: t('copyLink'), icon: 'link', share: { path: m.parent ? `/t/${m.parent}/m/${m.id}` : `/c/${m.channel}/m/${m.id}` } },
        ...(mine && m.kind === 'message' ? [{ id: 'edit', label: t('edit'), icon: 'edit' } as MenuEntry] : []),
        ...(mine || opts.admin ? [{ id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' } as MenuEntry] : []),
      ]
  const badges = [
    ...(m.pinned ? [{ icon: 'pin', label: t('pinnedBadge') }] : []),
    ...(opts.saved.has(m.id) ? [{ icon: 'save', label: t('savedBadge') }] : []),
    ...(m.kind === 'meeting' ? [{ icon: 'video', label: t('meetingBadge') }] : []),
  ]
  return {
    id: m.id,
    at: m.createdAt,
    author: { person: m.author },
    text: m.deleted ? t('deleted') : messageText(m, t, opts.locale),
    mine,
    attachments: m.deleted ? [] : (opts.extras?.files[m.id] ?? []),
    reactions: reactionsOf(m, me),
    ...(replies && !opts.inThread ? { thread: { count: replies, ...(m.lastReplyAt ? { lastAt: m.lastReplyAt } : {}), people: m.repliers ?? [] } } : {}),
    ...(m.edited ? { edited: true } : {}),
    menu,
    ...(badges.length ? { badges } : {}),
  }
}

function messageText(m: MessageRecord, t: T, locale: string): string {
  if (m.kind !== 'meeting') return m.text ?? ''
  const when = m.meetingStart ? `${t('meetingAt', { when: new Date(m.meetingStart).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) })}\n\n` : ''
  return `**${m.text ?? ''}**\n\n${when}[${t('joinMeeting')}](${m.meetingUrl ?? ''})`
}

export function errorText(err: unknown, t: T): string {
  const message = (err as { message?: unknown } | null)?.message
  return typeof message === 'string' && message ? message : t('failed')
}
