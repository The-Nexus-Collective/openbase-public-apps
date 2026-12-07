import { useEffect, useState } from 'react'
import { usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Conversation, EmptyState, SegmentedControl, Select, Stack, type ConversationMessage } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { useCall } from '../call'
import type { CommentsResult, RowResult } from '../../server/index'
import { fill, type Strings } from '../i18n'
import { useCommentMentions } from './comment-mentions'
import { ThreadAi, threadText } from './comment-ai'

type Comment = CommentsResult['comments'][number]
export type Anchor = { block: string; quote: string; at: number | null; endBlock?: string | null; endQuote?: string | null; span?: string | null }
type Mark = { quote: string; at: number | null; endBlock: string | null; endQuote: string | null; span: string | null }

const HEIGHT = 520
const ANYONE = 'anyone'
const WHOLE = ''

export const quoted = (c: { quote: string | null; endBlock?: string | null; endQuote?: string | null }) => (c.quote && c.endBlock ? `${c.quote} … ${c.endQuote ?? ''}`.trim() : (c.quote ?? ''))

export function threadCounts(comments: Comment[]): { block: string; count: number; quotes: Mark[] }[] {
  const open = new Map<string, { count: number; quotes: Mark[] }>()
  for (const c of comments) {
    if (c.thread || !c.block || c.resolved) continue
    const now = open.get(c.block) ?? { count: 0, quotes: [] }
    now.count++
    if ((c.quote && c.offset !== null) || c.endBlock || c.span) now.quotes.push({ quote: c.quote ?? '', at: c.offset, endBlock: c.endBlock, endQuote: c.endQuote, span: c.span })
    open.set(c.block, now)
  }
  return [...open].map(([block, v]) => ({ block, ...v }))
}

export function CommentsPanel(props: {
  t: Strings
  page: string
  active: boolean
  commenting: boolean
  comments: Comment[]
  refresh: () => Promise<unknown>
  run: (call: () => Promise<unknown>) => Promise<void>
  confirm: (input: { text: string; confirm: string; danger?: boolean; run: () => Promise<unknown> }) => void
  anchor: Anchor | null
  onAnchorDone: () => void
  thread: string | null
  onThread: (id: string | null) => void
  onShow: (block: string) => void
  pages?: { id: string; title: string }[]
  row?: boolean
  aboutProperty?: { property: string; at: number } | null
}) {
  const { t, comments, active, run, refresh } = props
  const mentionable = useCommentMentions(props.pages ?? [])
  const [tab, setTab] = useState<'open' | 'resolved'>('open')
  const [editing, setEditing] = useState<string | undefined>(undefined)
  const [from, setFrom] = useState(ANYONE)
  const [about, setAbout] = useState(WHOLE)
  useEffect(() => {
    if (!props.aboutProperty) return
    setAbout(props.aboutProperty.property)
    setTab('open')
  }, [props.aboutProperty?.at])
  const row = useReadAction<RowResult>(app, 'row', props.row ? { page: props.page } : null, { collections: ['pages'], touches: (c) => c.id === props.page })
  const properties = row.data?.row?.properties ?? []
  const propertyName = (id: string | null) => (id ? (properties.find((p) => p.id === id)?.name ?? null) : null)
  const people = usePeople(app)
  const add = useCall('addComment')
  const edit = useCall('editComment')
  const remove = useCall('removeComment')
  const resolve = useCall('resolveThread')
  const react = useCall('reactToComment')
  const mark = useCall('setThreadState')

  const replies = new Map<string, Comment[]>()
  for (const c of comments) if (c.thread) replies.set(c.thread, [...(replies.get(c.thread) ?? []), c])
  const roots = comments.filter((c) => !c.thread)
  const head = props.thread ? (roots.find((c) => c.id === props.thread) ?? null) : null
  const headUnread = head?.unread === true ? head.id : null
  useEffect(() => {
    if (headUnread) void mark.run({ id: headUnread, unread: false }).then(() => refresh(), () => {})
  }, [headUnread])

  const done = (call: () => Promise<unknown>) => run(async () => {
    await call()
    await refresh()
  })

  const message = (c: Comment, root: boolean): ConversationMessage => {
    const answers = replies.get(c.id) ?? []
    return {
      id: c.id,
      at: c.at,
      author: c.author ? { person: c.author } : { name: t.someone },
      text: root && c.quote && !head ? `> ${quoted(c).replace(/\n/g, ' ')}\n\n${c.text}` : c.text,
      mine: c.mine,
      edited: c.edited,
      reactions: c.reactions,
      ...(root && !head ? { thread: { count: answers.length, ...(answers.length ? { lastAt: answers.at(-1)!.at, people: [...new Set(answers.map((a) => a.author).filter((a): a is string => Boolean(a)))].reverse() } : {}) } } : {}),
      attachments: c.attachments,
      badges: [
        ...(c.resolved ? [{ icon: 'check' as const, label: t.resolvedThreads }] : c.block ? [{ icon: 'message' as const, label: t.onBlockShort }] : []),
        ...(root && propertyName(c.property) ? [{ icon: 'tag' as const, label: fill(t.onProperty, { name: propertyName(c.property)! }) }] : []),
        ...(root && c.unread ? [{ icon: 'circle' as const, label: t.unreadThread }] : []),
        ...(root && c.muted ? [{ icon: 'bell' as const, label: t.repliesMuted }] : []),
      ],
      menu: [
        ...(root && active ? [c.unread ? { id: 'read', label: t.markRead, icon: 'check' as const } : { id: 'unread', label: t.markUnread, icon: 'circle' as const }] : []),
        ...(root && active ? [c.muted ? { id: 'unmute', label: t.unmuteReplies, icon: 'bell' as const } : { id: 'mute', label: t.muteReplies, icon: 'bell' as const }] : []),
        { id: 'copyLink', label: t.copyCommentLink, icon: 'link' as const, share: { path: `/pages/${props.page}?thread=${c.thread ?? c.id}`, title: t.comments } },
        ...(root && c.block ? [{ id: 'show', label: t.showInPage, icon: 'search' as const }] : []),
        ...(root && c.resolvable && active ? [c.resolved ? { id: 'reopen', label: t.reopen, icon: 'restore' as const } : { id: 'resolve', label: t.resolve, icon: 'check' as const }] : []),
        ...(c.mine && active ? [{ id: 'edit', label: t.edit, icon: 'edit' as const }] : []),
        ...(c.removable ? [{ id: 'delete', label: t.removeComment, icon: 'trash' as const, tone: 'danger' as const }] : []),
      ],
    }
  }

  const onMenu = ({ messageId, actionId }: { messageId: string; actionId: string }) => {
    const c = comments.find((x) => x.id === messageId)
    if (!c) return
    if (actionId === 'show' && c.block) props.onShow(c.block)
    if (actionId === 'unread' || actionId === 'read') {
      void done(() => mark.run({ id: c.id, unread: actionId === 'unread' }))
      if (actionId === 'unread' && head?.id === c.id) props.onThread(null)
    }
    if (actionId === 'mute' || actionId === 'unmute') void done(() => mark.run({ id: c.id, muted: actionId === 'mute' }))
    if (actionId === 'resolve' || actionId === 'reopen') {
      void done(() => resolve.run({ id: c.id, resolved: actionId === 'resolve' }))
      if (actionId === 'resolve' && head?.id === c.id) props.onThread(null)
    }
    if (actionId === 'edit') setEditing(messageId)
    if (actionId === 'delete') {
      props.confirm({
        text: !c.thread && (replies.get(c.id) ?? []).length ? t.removeThreadConfirm : t.removeCommentConfirm,
        confirm: t.removeComment,
        danger: true,
        run: async () => {
          await done(() => remove.run({ id: messageId }))
          if (head?.id === messageId) props.onThread(null)
        },
      })
    }
  }

  const common = {
    label: t.comments,
    height: HEIGHT,
    mentions: true,
    ...mentionable,
    collection: 'commentFiles',
    field: 'file',
    reactions: active && props.commenting,
    onReact: ({ messageId, emoji }: { messageId: string; emoji: string }) => void done(() => react.run({ id: messageId, emoji })),
    editing,
    onMessageMenu: onMenu,
    onEdit: ({ messageId, value }: { messageId: string; value: string }) => {
      setEditing(undefined)
      void done(() => edit.run({ id: messageId, text: value }))
    },
    onEditCancel: () => setEditing(undefined),
  }

  if (head) {
    return (
      <Stack gap="sm">
        <Button icon="back" variant="ghost" onPress={() => props.onThread(null)}>
          {t.backToThreads}
        </Button>
        {head.quote ? <Banner tone="info">{fill(t.onBlock, { quote: quoted(head) })}</Banner> : null}
        {propertyName(head.property) ? <Banner tone="info">{fill(t.onProperty, { name: propertyName(head.property)! })}</Banner> : null}
        <Conversation
          {...common}
          head={message(head, true)}
          messages={(replies.get(head.id) ?? []).map((c) => message(c, false))}
          placeholder={t.replyPlaceholder}
          composer={props.active && props.commenting}
          draftKey={`reply:${head.id}`}
          onSend={({ value, attachments }) => void done(() => add.run({ page: props.page, text: value, thread: head.id, ...(attachments.length ? { files: attachments } : {}) }))}
        />
        {props.active && props.commenting ? (
          <ThreadAi
            t={t}
            page={props.page}
            thread={threadText(quoted(head), [head, ...(replies.get(head.id) ?? [])].map((c) => ({ name: c.author ? people.name(c.author) : t.someone, text: c.text })))}
            run={run}
            onReply={async (text) => {
              await add.run({ page: props.page, text, thread: head.id })
              await refresh()
            }}
          />
        ) : null}
      </Stack>
    )
  }

  const authors = [...new Set(comments.map((c) => c.author).filter((a): a is string => Boolean(a)))]
  const wrote = (c: Comment) => c.author === from || (replies.get(c.id) ?? []).some((r) => r.author === from)
  const shown = roots.filter((c) => (tab === 'resolved' ? c.resolved : !c.resolved) && (from === ANYONE || wrote(c)))
  const anchor = props.anchor
  return (
    <Stack gap="sm">
      <SegmentedControl
        label={t.comments}
        value={tab}
        options={[
          { value: 'open', label: t.openThreads },
          { value: 'resolved', label: t.resolvedThreads },
        ]}
        onChange={(v) => setTab(v === 'resolved' ? 'resolved' : 'open')}
      />
      {authors.length > 1 ? (
        <Select
          label={t.commentsFrom}
          value={from}
          options={[{ value: ANYONE, label: t.commentsFromAnyone }, ...authors.map((a) => ({ value: a, label: people.name(a) }))]}
          onChange={setFrom}
        />
      ) : null}
      {anchor ? <Banner tone="info">{anchor.quote ? fill(t.onBlock, { quote: quoted(anchor) }) : t.onBlockShort}</Banner> : null}
      {!anchor && properties.length > 0 && props.active && props.commenting && tab === 'open' ? (
        <Select label={t.commentAbout} value={about} options={[{ value: WHOLE, label: t.commentAboutPage }, ...properties.map((p) => ({ value: p.id, label: p.name }))]} onChange={setAbout} />
      ) : null}
      {!shown.length && !anchor ? <EmptyState icon="message" title={from !== ANYONE ? t.noCommentsFrom : tab === 'resolved' ? t.noResolved : t.noThreads} /> : null}
      <Conversation
        {...common}
        messages={shown.map((c) => message(c, true))}
        threads
        placeholder={anchor ? t.threadPlaceholder : t.commentPlaceholder}
        composer={props.active && props.commenting && tab === 'open'}
        draftKey={anchor ? `block:${anchor.block}` : about ? `property:${props.page}:${about}` : `page:${props.page}`}
        onOpenThread={(messageId) => props.onThread(messageId)}
        onSend={({ value, attachments }) => {
          const at = anchor
          const on = !at && about ? about : null
          void done(() => add.run({ page: props.page, text: value, ...(attachments.length ? { files: attachments } : {}), ...(on ? { property: on } : {}), ...(at ? { block: at.block, quote: at.quote, ...(at.at !== null ? { offset: at.at } : {}), ...(at.endBlock ? { endBlock: at.endBlock, endQuote: at.endQuote ?? null } : {}), ...(at.span ? { span: at.span } : {}) } : {}) }))
          if (at) props.onAnchorDone()
        }}
      />
    </Stack>
  )
}
