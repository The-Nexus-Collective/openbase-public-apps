import { useEffect, useMemo, useRef, useState } from 'react'
import { useAction, useClient, useCollection, useMe, useOutbox, usePeople, usePresence, useReadAction, useWindow } from '@openbase/app-sdk/react'
import type { FileRef } from '@openbase/app-sdk'
import { Avatar, Button, Checkbox, Conversation, Dialog, notify, Stack, Text, TextField, useNavigate, type ConversationMessage, type MenuEntry } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { authorIds, type ChannelDetail, draftKeyOf, type Extras, type MessageRecord, quote, type Sidebar } from '../../shared/teams'
import { useReadNotices } from '../activity'
import { useT } from '../i18n'
import { controlMenu, isControlEntry, SlackForms, useControls, useSlackApps } from '../slack'
import { errorText, inConversation, toMessage } from '../teams'

type Props = {
  channel: ChannelDetail
  /** The root of a thread; without it the channel's own messages. */
  root?: MessageRecord | null
  /** The files waiting in the person's draft for this conversation or thread. */
  draftFiles: FileRef[]
  /** With `root`: how many of its replies the person has not read. */
  unread?: number
  focus?: string
  placeholder: string
  sidebar: Sidebar | null
}

type EphemeralRow = { id: string; createdAt: string; channel: string; parent?: string | null; app?: string | null; text?: string | null; blocks?: unknown }

type PostInput = { channel: string; text: string; parent?: string; files?: FileRef[]; key: string; alsoInChannel?: boolean }

/** Messages kept in the window; older ones load again on scrolling up. */
const WINDOW = 50

/** What this device last saw of a draft: a write based on an older version than stored is refused, so a stale screen does not overwrite a newer draft. */
type Seen = { version: number; value: string; typed: boolean }

const sameFiles = (a: FileRef[], b: FileRef[]) => a.length === b.length && a.every((x, i) => x.id === b[i]?.id)

const newKey = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

/**
 * Who someone is, after a click on their picture, name or mention: a panel at the right with
 * their picture, their role in the workspace, how they are reachable, the status they wrote,
 * and the way into the direct conversation with them. The conversation stays usable beside it.
 */
function ProfileDialog({ person, name, me, blocked, onClose }: { person: string | undefined; name: string; me: string; blocked: boolean; onClose: () => void }) {
  const { t } = useT()
  const navigate = useNavigate()
  const block = useAction(app, 'block')
  const toggle = (person: string) =>
    void block
      .run({ person, blocked: !blocked })
      .then(() => notify({ message: blocked ? t('unblocked', { name }) : t('blocked', { name }) }))
      .catch((err: unknown) => notify({ message: errorText(err, t), tone: 'danger' }))
  // Read when the profile opens, so it shows how they are reachable and what they wrote now.
  const { byId } = usePeople(app, { ids: person ? [person] : [] })
  const known = person ? byId.get(person) : undefined
  const reachable = { online: t('online'), away: t('away'), busy: t('busy'), offline: t('offline') }[known?.availability ?? 'offline']
  const role = known && (known.role === 'admin' ? t('roleAdmin') : t('roleMember'))
  return (
    <Dialog
      open={!!person}
      side="right"
      size="sm"
      modal={false}
      title={t('profile')}
      onClose={onClose}
      actions={
        person ? (
          <>
            {person !== me && (
              <Button variant={blocked ? 'secondary' : 'danger'} onPress={() => toggle(person)}>
                {blocked ? t('unblock') : t('block')}
              </Button>
            )}
            <Button
              variant="primary"
              onPress={() => {
                onClose()
                navigate(`/dm/${person}`)
              }}
            >
              {t('profileMessage')}
            </Button>
          </>
        ) : undefined
      }
    >
      {person && (
        <Stack gap="sm">
          <Avatar person={person} size="lg" />
          <Text size="lg" weight="semibold">
            {name}
          </Text>
          {role && <Text tone="muted">{role}</Text>}
          <Text tone="muted">{reachable}</Text>
          {(known?.statusEmoji || known?.statusText) && <Text>{[known.statusEmoji, known.statusText].filter(Boolean).join(' ')}</Text>}
          {blocked && <Text tone="muted">{t('blockedText')}</Text>}
        </Stack>
      )}
    </Dialog>
  )
}

export function Chat({ channel, root, draftFiles, unread = 0, focus, placeholder, sidebar }: Props) {
  const { t, locale } = useT()
  const navigate = useNavigate()
  const { user } = useMe(app)
  const me = user?.id ?? ''
  const thread = root?.id ?? null
  const where: Record<string, string | null> = thread ? { parent: thread } : { channel: channel.id, parent: null }
  const win = useWindow(app, 'messages', focus ? { where, around: focus, limit: WINDOW } : { where, from: 'end', limit: WINDOW })
  const items = win.items as unknown as MessageRecord[]
  const shown = root ? [root, ...items] : items
  const authors = useMemo(() => [...new Set(shown.flatMap(authorIds))], [shown])
  const { name } = usePeople(app, { ids: authors })
  const [profile, setProfile] = useState<string>()
  const withFiles = shown.filter((m) => m.hasFiles && !m.deleted).map((m) => m.id)
  const withThreads = thread ? [] : items.filter((m) => m.lastReplyAt).map((m) => m.id)
  const extras = useReadAction<Extras>(
    app,
    'extras',
    withFiles.length || withThreads.length ? { files: withFiles.slice(-100), threads: withThreads.slice(-100) } : null,
    { collections: ['messages', 'attachments'], touches: inConversation(channel.id) },
  ).data
  const saved = useCollection(app, 'saved', { where: { person: me }, limit: 500 })
  const savedIds = useMemo(() => new Set(saved.items.map((s) => s.message as string).filter(Boolean)), [saved.items])
  const drafts = useCollection(app, 'drafts', { where: { person: me }, limit: 200 })
  const draftKey = draftKeyOf(channel.id, thread)
  const draft = drafts.items.find((d) => d.key === draftKey)
  const client = useClient(app)
  const keepFiles = useAction(app, 'setDraftFiles')
  const known = useRef(new Map<string, { channel: string; files: FileRef[] }>())
  known.current.set(draftKey, { channel: channel.id, files: draftFiles })
  const seen = useRef(new Map<string, Seen>())
  const opened = useRef<string | null>(null)
  if (opened.current !== draftKey) {
    opened.current = draftKey
    seen.current.delete(draftKey)
  }
  const before = seen.current.get(draftKey)
  if (draft && (!before || !before.typed || draft.value === before.value)) seen.current.set(draftKey, { version: draft.version, value: (draft.value as string) ?? '', typed: before?.typed ?? false })
  const justSent = useRef<string | null>(null)
  const { typing, setTyping } = usePresence(app, { collection: thread ? 'messages' : 'channels', id: thread ?? channel.id })
  const outbox = useOutbox(app)
  const react = useAction(app, 'react')
  const edit = useAction(app, 'editMessage')
  const remove = useAction(app, 'deleteMessage')
  const pin = useAction(app, 'pinMessage')
  const save = useAction(app, 'saveMessage')
  const report = useAction(app, 'report')
  const [reporting, setReporting] = useState<string>()
  const [reason, setReason] = useState('')
  const read = useAction(app, 'read')
  const [editing, setEditing] = useState<string>()
  const [insert, setInsert] = useState<{ id: string; text: string }>()
  const [alsoInChannel, setAlsoInChannel] = useState(false)
  useReadNotices(channel.member ? channel.id : null, items[items.length - 1]?.id)

  // The divider stays where the person left off while they read on.
  const [unreadAfter, setUnreadAfter] = useState<{ channel: string; lastRead: string | null } | null>(null)
  useEffect(() => {
    if (!thread && unreadAfter?.channel !== channel.id) setUnreadAfter({ channel: channel.id, lastRead: channel.lastRead })
  }, [channel.id, channel.lastRead, thread, unreadAfter?.channel])
  const unreadFrom = useMemo(() => {
    if (thread || !unreadAfter?.lastRead) return undefined
    const at = items.findIndex((m) => m.id === unreadAfter.lastRead)
    if (at < 0) return undefined
    return items.slice(at + 1).find((m) => (m.bot || m.author !== me) && m.kind !== 'system')?.id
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

  const slackApps = useSlackApps()
  const ephemerals = useCollection(app, 'ephemerals', { where: { person: me, channel: channel.id }, limit: 50 })
  const ephemeralRows = ephemerals.items as unknown as EphemeralRow[]
  const dismiss = useAction(app, 'dismissEphemeral')
  const controls = useControls()
  const oldest = win.hasBefore ? items[0]?.createdAt : undefined
  const ownOnly: ConversationMessage[] = ephemeralRows
    .filter((e) => (e.parent ?? null) === thread && (!oldest || e.createdAt >= oldest))
    .map((e) => {
      const appName = slackApps.find((a) => a.id === e.app)?.name ?? t('appBadge')
      return {
        id: `eph:${e.id}`,
        at: e.createdAt,
        author: { name: appName },
        text: e.text ?? '',
        menu: [{ id: 'dismiss', label: t('dismiss'), icon: 'close' } as MenuEntry, ...(e.blocks ? controlMenu(e.blocks, appName) : [])],
        badges: [{ icon: 'eye', label: t('onlyYou') }],
      }
    })

  const opts = { saved: savedIds, admin: channel.admin, locale, extras: extras ?? null, canWrite: !channel.archived }
  const blocked = new Set(sidebar?.blocked ?? [])
  const messages = [...items.filter((m) => m.id !== thread && !(m.author && blocked.has(m.author) && !m.bot)).map((m) => toMessage(m, me, t, { ...opts, inThread: Boolean(thread) })), ...ownOnly]
    .sort((a, b) => (a.at ?? '').localeCompare(b.at ?? ''))
    .concat(pending)
  const head = root ? toMessage(root, me, t, { ...opts, inThread: true }) : undefined

  const lastSeen = useRef<string | null>(null)
  const [seenReply, setSeenReply] = useState<string | null>(null)
  const readThread = useAction(app, 'readThreads')
  const newestReply = thread ? messages[messages.length - 1]?.id : undefined
  // The newest one shown: a blocked person's reply after it never is. A reply counts as unread only a moment after it showed, so seeing the newest one and the count each lead here.
  useEffect(() => {
    if (thread && unread > 0 && newestReply && seenReply === newestReply) void readThread.run({ thread }).catch(() => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thread, unread, newestReply, seenReply])
  const onRead = (messageId: string) => {
    if (thread) setSeenReply(messageId)
    if (thread || messageId.startsWith('pending:') || lastSeen.current === messageId || !channel.member) return
    lastSeen.current = messageId
    void read.run({ channel: channel.id, message: messageId }).catch(() => undefined)
  }

  const command = useAction(app, 'slackCommand')
  const invite = useAction(app, 'inviteSlackApp')
  /** `/invite AppName` adds a Slack app, `/command text` runs an app's command, as in Slack; anything else is a message. */
  const slashed = (value: string): boolean => {
    const m = /^\s*(\/[a-z0-9][a-z0-9_-]*)(?:\s+([\s\S]*))?$/i.exec(value)
    if (!m) return false
    const name = m[1]!.toLowerCase()
    const rest = (m[2] ?? '').trim()
    if (name === '/invite' && channel.kind === 'channel') {
      const wanted = rest.replace(/^@/, '').replace(/^\[@?([^\]]+)\]\([^)]*\)$/, '$1').toLowerCase()
      const found = slackApps.find((a) => a.name.toLowerCase() === wanted)
      if (!found) {
        if (!slackApps.some((a) => a.commands.some((c) => c.command === name))) notify({ message: t('noSuchApp', { name: rest }), tone: 'danger' })
        return true
      }
      run(invite.run({ channel: channel.id, app: found.id }).then(() => notify({ message: t('appInvited', { app: found.name }) })))
      return true
    }
    const owner = slackApps.find((a) => a.commands.some((c) => c.command === name))
    if (!owner) return false
    run(command.run({ channel: channel.id, command: name, text: rest, ...(thread ? { parent: thread } : {}) }))
    justSent.current = draftKey
    return true
  }

  const send = (detail: { value: string; attachments: FileRef[] }) => {
    if (!detail.attachments.length && slashed(detail.value)) return
    const key = newKey()
    const input: PostInput = {
      channel: channel.id,
      text: detail.value,
      key,
      ...(thread ? { parent: thread } : {}),
      ...(thread && alsoInChannel ? { alsoInChannel: true } : {}),
      ...(detail.attachments.length ? { files: detail.attachments } : {}),
    }
    void outbox.send('post', input, { key })
    justSent.current = draftKey
    setAlsoInChannel(false)
  }

  const run = (call: Promise<unknown>) => void call.catch((err: unknown) => notify({ message: errorText(err, t), tone: 'danger' }))

  const onMenu = ({ messageId, actionId }: { messageId: string; actionId: string }) => {
    if (messageId.startsWith('eph:')) {
      const id = messageId.slice(4)
      if (actionId === 'dismiss') run(dismiss.run({ id }))
      else if (isControlEntry(actionId)) controls.choose({ ephemeral: id }, ephemeralRows.find((e) => e.id === id)?.blocks, actionId)
      return
    }
    if (isControlEntry(actionId)) {
      controls.choose({ message: messageId }, shown.find((x) => x.id === messageId)?.blocks, actionId)
      return
    }
    if (actionId === 'thread') navigate(`/t/${messageId}`)
    else if (actionId === 'edit') setEditing(messageId)
    else if (actionId === 'quote') {
      const m = shown.find((x) => x.id === messageId)
      if (m) setInsert({ id: newKey(), text: quote(m.text ?? '', m.bot || m.from || (m.author ? name(m.author) : '')) })
    } else if (actionId.startsWith('open:')) {
      const [, root, reply] = actionId.split(':')
      navigate(reply ? `/t/${root}/m/${reply}` : `/t/${root}`)
    }
    else if (actionId === 'delete') run(remove.run({ id: messageId }))
    else if (actionId === 'pin' || actionId === 'unpin') run(pin.run({ id: messageId, pinned: actionId === 'pin' }))
    else if (actionId === 'save' || actionId === 'unsave') run(save.run({ id: messageId, saved: actionId === 'save' }).then(() => notify({ message: t(actionId === 'save' ? 'addedToSaved' : 'removedFromSaved') })))
    else if (actionId === 'report') {
      setReason('')
      setReporting(messageId)
    }
  }

  const sendReport = (id: string) => {
    setReporting(undefined)
    run(report.run({ id, ...(reason.trim() ? { reason: reason.trim() } : {}) }).then(() => notify({ message: t('reported') })))
  }

  const saveDraft = (d: { key: string | null; value: string; attachments: FileRef[] }) => {
    if (!d.key) return
    const key = d.key
    const found = drafts.items.find((x) => x.key === key)
    const empty = !d.value.trim()
    const where = known.current.get(key)
    const held = where?.files ?? []
    // Right after sending, the files still waiting in the draft move to the message on the server.
    const sent = justSent.current === key && empty && !d.attachments.length
    if (sent) justSent.current = null
    const s = seen.current.get(key)
    if (where && !sent && !sameFiles(d.attachments, held)) {
      known.current.set(key, { ...where, files: d.attachments })
      seen.current.set(key, { version: s?.version ?? 0, value: d.value, typed: true })
      void keepFiles.run({ channel: where.channel, key, value: d.value, files: d.attachments }).catch(() => undefined)
      return
    }
    if (found && s && d.value === s.value) return
    seen.current.set(key, { version: s?.version ?? (found?.version as number | undefined) ?? 0, value: d.value, typed: true })
    const kept = (rec: { version: number } | null) => {
      const now = seen.current.get(key)
      if (rec && now?.value === d.value) seen.current.set(key, { ...now, version: rec.version })
    }
    if (found && empty && !held.length) void drafts.remove(found.id).catch(() => undefined)
    else if (found) void client.collection('drafts').update(found.id, { value: d.value }, s ? { expectedVersion: s.version } : {}).then(kept, () => undefined)
    else if (!empty) void drafts.insert({ person: me, key, value: d.value }).then(kept, () => undefined)
  }

  const channels = sidebar ? [...sidebar.starred, ...sidebar.channels].filter((c) => c.kind === 'channel') : []
  const writable = !channel.archived

  return (
    <>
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
      reactionText
      threads={!thread}
      typing={typing}
      onTyping={setTyping}
      draftKey={draftKey}
      {...(draft || draftFiles.length ? { draft: { value: (draft?.value as string | undefined) ?? '', attachments: draftFiles } } : {})}
      onDraft={saveDraft}
      suggestions={[
        { trigger: '#', items: channels.map((c) => ({ id: c.id, label: c.name, insert: `[#${c.name}](/c/${c.id})` })) },
        ...(channel.kind === 'channel'
          ? [{ trigger: '@', items: (['channel', 'here'] as const).map((w) => ({ id: w, label: w, description: t(w === 'here' ? 'notifiesOnline' : 'notifiesEveryone'), icon: 'at' as const, insert: `@${w}` })) }]
          : []),
        {
          trigger: '/',
          items: [
            ...slackApps.flatMap((a) => a.commands.map((c) => ({ id: `${a.id}${c.command}`, label: c.command.slice(1), description: [c.usageHint, c.description, a.name].filter(Boolean).join(' · '), icon: 'code' as const, insert: `${c.command} ` }))),
            ...(channel.kind === 'channel' && slackApps.length ? [{ id: 'invite', label: 'invite', description: slackApps.map((a) => a.name).join(', '), icon: 'plus' as const, insert: '/invite ' }] : []),
          ],
        },
      ]}
      editing={editing}
      {...(insert ? { insert } : {})}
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
      onPerson={setProfile}
      fill
    />
    <ProfileDialog person={profile} name={name(profile)} me={me} blocked={Boolean(profile && blocked.has(profile))} onClose={() => setProfile(undefined)} />
    <Dialog
      open={!!reporting}
      size="sm"
      title={t('reportTitle')}
      onClose={() => setReporting(undefined)}
      actions={
        <>
          <Button onPress={() => setReporting(undefined)}>{t('cancel')}</Button>
          <Button variant="danger" onPress={() => reporting && sendReport(reporting)}>
            {t('reportSend')}
          </Button>
        </>
      }
    >
      <Stack gap="sm">
        <Text>{t('reportText')}</Text>
        <TextField label={t('reportReason')} multiline value={reason} onChange={setReason} />
      </Stack>
    </Dialog>
    {!thread && <SlackForms channel={channel.id} />}
    {controls.dialog}
    {thread && writable && (
      <Checkbox
        label={channel.kind === 'channel' ? t('alsoInChannel', { name: channel.name ?? '' }) : t('alsoInDirect')}
        checked={alsoInChannel}
        onChange={setAlsoInChannel}
      />
    )}
    </>
  )
}
