import { useEffect, useMemo, useRef, useState } from 'react'
import { useAction, useCollection, useMe, useOutbox, usePresence, useReadAction, useWindow } from '@openbase/app-sdk/react'
import type { FileRef } from '@openbase/app-sdk'
import { Conversation, notify, useNavigate, type ConversationMessage } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { ChannelDetail, Extras, MessageRecord, Sidebar } from '../../shared/teams'
import { useT } from '../i18n'
import { errorText, toMessage } from '../teams'

type Props = {
  channel: ChannelDetail
  /** The root of a thread; without it the channel's own messages. */
  root?: MessageRecord | null
  focus?: string
  placeholder: string
  sidebar: Sidebar | null
}

type PostInput = { channel: string; text: string; parent?: string; files?: FileRef[]; key: string }

const newKey = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

export function Chat({ channel, root, focus, placeholder, sidebar }: Props) {
  const { t, locale } = useT()
  const navigate = useNavigate()
  const { user } = useMe(app)
  const me = user?.id ?? ''
  const thread = root?.id ?? null
  const where: Record<string, string | null> = thread ? { parent: thread } : { channel: channel.id, parent: null }
  const win = useWindow(app, 'messages', focus ? { where, around: focus, limit: 50 } : { where, from: 'end', limit: 50 })
  const items = win.items as unknown as MessageRecord[]
  const shown = root ? [root, ...items] : items
  const withFiles = shown.filter((m) => m.hasFiles && !m.deleted).map((m) => m.id)
  const withThreads = thread ? [] : items.filter((m) => m.lastReplyAt).map((m) => m.id)
  const extras = useReadAction<Extras>(
    app,
    'extras',
    withFiles.length || withThreads.length ? { files: withFiles.slice(-100), threads: withThreads.slice(-100) } : null,
    { collections: ['messages', 'attachments'] },
  ).data
  const saved = useCollection(app, 'saved', { where: { person: me }, limit: 500 })
  const savedIds = useMemo(() => new Set(saved.items.map((s) => s.message as string).filter(Boolean)), [saved.items])
  const drafts = useCollection(app, 'drafts', { where: { person: me }, limit: 200 })
  const draftKey = thread ? `thread:${thread}` : channel.id
  const draft = drafts.items.find((d) => d.key === draftKey)
  const { typing, setTyping } = usePresence(app, { collection: thread ? 'messages' : 'channels', id: thread ?? channel.id })
  const outbox = useOutbox(app)
  const react = useAction(app, 'react')
  const edit = useAction(app, 'editMessage')
  const remove = useAction(app, 'deleteMessage')
  const pin = useAction(app, 'pinMessage')
  const save = useAction(app, 'saveMessage')
  const read = useAction(app, 'read')
  const [editing, setEditing] = useState<string>()

  // The divider stays where the person left off while they read on.
  const [unreadAfter, setUnreadAfter] = useState<{ channel: string; lastRead: string | null } | null>(null)
  useEffect(() => {
    if (!thread && unreadAfter?.channel !== channel.id) setUnreadAfter({ channel: channel.id, lastRead: channel.lastRead })
  }, [channel.id, channel.lastRead, thread, unreadAfter?.channel])
  const unreadFrom = useMemo(() => {
    if (thread || !unreadAfter?.lastRead) return undefined
    const at = items.findIndex((m) => m.id === unreadAfter.lastRead)
    if (at < 0) return undefined
    return items.slice(at + 1).find((m) => m.author !== me && m.kind !== 'system')?.id
  }, [items, unreadAfter, me, thread])

  const shownKeys = useMemo(() => new Set(items.map((m) => m.key).filter(Boolean)), [items])
  const pending: ConversationMessage[] = outbox.pending
    .filter((e) => e.action === 'post')
    .map((e) => ({ entry: e, input: e.input as PostInput }))
    .filter(({ input }) => input.channel === channel.id && (input.parent ?? null) === thread && !shownKeys.has(input.key))
    .map(({ entry, input }) => ({
      id: `pending:${entry.key}`,
      at: entry.queuedAt,
      author: { person: me },
      text: input.text,
      mine: true,
      attachments: input.files ?? [],
      status: entry.state === 'failed' ? 'failed' : 'sending',
    }))

  const opts = { saved: savedIds, admin: channel.admin, locale, extras: extras ?? null }
  const messages = [...items.filter((m) => m.id !== thread).map((m) => toMessage(m, me, t, { ...opts, inThread: Boolean(thread) })), ...pending]
  const head = root ? toMessage(root, me, t, { ...opts, inThread: true }) : undefined

  const lastSeen = useRef<string | null>(null)
  const onRead = (messageId: string) => {
    if (thread || messageId.startsWith('pending:') || lastSeen.current === messageId || !channel.member) return
    lastSeen.current = messageId
    void read.run({ channel: channel.id, message: messageId }).catch(() => undefined)
  }

  const send = (detail: { value: string; attachments: FileRef[] }) => {
    const key = newKey()
    const input: PostInput = { channel: channel.id, text: detail.value, key, ...(thread ? { parent: thread } : {}), ...(detail.attachments.length ? { files: detail.attachments } : {}) }
    void outbox.send('post', input, { key })
  }

  const run = (call: Promise<unknown>) => void call.catch((err: unknown) => notify({ message: errorText(err, t), tone: 'danger' }))

  const onMenu = ({ messageId, actionId }: { messageId: string; actionId: string }) => {
    if (actionId === 'thread') navigate(`/t/${messageId}`)
    else if (actionId === 'edit') setEditing(messageId)
    else if (actionId === 'delete') run(remove.run({ id: messageId }))
    else if (actionId === 'pin' || actionId === 'unpin') run(pin.run({ id: messageId, pinned: actionId === 'pin' }))
    else if (actionId === 'save' || actionId === 'unsave') run(save.run({ id: messageId, saved: actionId === 'save' }))
  }

  const saveDraft = (d: { key: string | null; value: string; attachments: FileRef[] }) => {
    if (!d.key) return
    const found = drafts.items.find((x) => x.key === d.key)
    const empty = !d.value.trim()
    if (found && empty) void drafts.remove(found.id).catch(() => undefined)
    else if (found) void drafts.update(found.id, { value: d.value }).catch(() => undefined)
    else if (!empty) void drafts.insert({ person: me, key: d.key, value: d.value }).catch(() => undefined)
  }

  const channels = sidebar ? [...sidebar.starred, ...sidebar.channels].filter((c) => c.kind === 'channel') : []
  const writable = !channel.archived

  return (
    <Conversation
      messages={messages}
      {...(head ? { head } : {})}
      scrollKey={thread ? `thread:${thread}` : channel.id}
      {...(focus ? { focus } : {})}
      hasMore={win.hasBefore}
      onLoadMore={win.loadBefore}
      hasNewer={win.hasAfter}
      onLoadNewer={win.loadAfter}
      loading={win.loading}
      {...(unreadFrom ? { unreadFrom } : {})}
      placeholder={placeholder}
      composer={writable}
      mentions
      collection="attachments"
      field="file"
      capture={['audio', 'video', 'screen']}
      reactions
      threads={!thread}
      typing={typing}
      onTyping={setTyping}
      draftKey={draftKey}
      {...(draft ? { draft: { value: (draft.value as string) ?? '', attachments: [] } } : {})}
      onDraft={saveDraft}
      suggestions={[{ trigger: '#', items: channels.map((c) => ({ id: c.id, label: c.name, insert: `[#${c.name}](/c/${c.id})` })) }]}
      editing={editing}
      onEdit={({ messageId, value }) => {
        setEditing(undefined)
        run(edit.run({ id: messageId, text: value }))
      }}
      onEditCancel={() => setEditing(undefined)}
      onSend={send}
      onRetry={(id) => outbox.retry(id.replace(/^pending:/, ''))}
      onReact={({ messageId, emoji }) => run(react.run({ id: messageId, emoji }))}
      onOpenThread={(id) => navigate(`/t/${id}`)}
      onMessageMenu={onMenu}
      onRead={onRead}
      onPerson={(person) => {
        if (person !== me) navigate(`/dm/${person}`)
      }}
      fill
    />
  )
}
