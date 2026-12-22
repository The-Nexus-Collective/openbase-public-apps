import { useEffect, useRef, useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Avatar, Banner, Button, Dialog, EmptyState, Form, Meeting, Menu, notify, Page, Progress, Stack, Text, TextField, useNavigate, type MenuEntry } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { ChannelDetail, Meeting as StartedMeeting, Thread } from '../../shared/teams'
import { Chat } from '../components/chat'
import { DetailsDialog } from '../components/details'
import { useT, type T } from '../i18n'
import { errorText, inConversation, rememberOpen, useChannel, useSidebar, useTitle } from '../teams'

function NotFound({ t }: { t: T }) {
  const navigate = useNavigate()
  return (
    <Page title={t('notFound')} icon="hash">
      <EmptyState icon="hash" title={t('notFound')} description={t('notFoundText')}>
        <Stack direction="horizontal" justify="center">
          <Button variant="secondary" icon="arrow-left" onPress={() => navigate('/')}>
            {t('back')}
          </Button>
        </Stack>
      </EmptyState>
    </Page>
  )
}

export function ChannelPage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const id = params.id ?? ''
  const channel = useChannel(id)
  const sidebar = useSidebar()
  const title = useTitle()
  const navigate = useNavigate()
  const settings = useAction(app, 'settings')
  const join = useAction(app, 'joinChannel')
  const leave = useAction(app, 'leaveChannel')
  const archive = useAction(app, 'archiveChannel')
  const meeting = useAction<StartedMeeting>(app, 'startMeeting')
  const [dialog, setDialog] = useState<'details' | 'plan' | null>(null)
  const [plan, setPlan] = useState({ title: '', day: '', from: '', to: '' })
  const [joinUrl, setJoinUrl] = useState<string | null>(null)
  const [detailed, setDetailed] = useState(false)
  if (dialog === 'details' && !detailed) setDetailed(true)

  const c = channel.data
  const openId = c?.member ? c.id : null
  useEffect(() => {
    if (openId) rememberOpen(openId)
  }, [openId])
  if (channel.error && !c) return <NotFound t={t} />
  if (!c) return <Page title={t('loading')} icon="hash" width="full"><Progress label={t('loading')} /></Page>

  const name = title(c, t)
  const label = title(c, t, { hash: true })
  const run = async (call: Promise<unknown>) => {
    try {
      await call
    } catch (err) {
      notify({ message: errorText(err, t), tone: 'danger' })
    }
  }
  const startMeeting = async (input: Record<string, string>) => {
    try {
      const m = await meeting.run({ channel: c.id, ...input })
      setDialog(null)
      if (!input.start && m) setJoinUrl(m.joinUrl)
    } catch (err) {
      notify({ message: errorText(err, t), tone: 'danger' })
    }
  }
  const plannedMeeting = () =>
    void startMeeting({
      ...(plan.title ? { title: plan.title } : {}),
      start: new Date(`${plan.day}T${plan.from}`).toISOString(),
      ...(plan.to ? { end: new Date(`${plan.day}T${plan.to}`).toISOString() } : {}),
    })

  const items: MenuEntry[] = [
    { id: 'details', label: t('details'), icon: 'users' },
    ...(c.member
      ? ([
          { id: 'star', label: c.starred ? t('unstar') : t('star'), icon: c.starred ? 'star-filled' : 'star' },
          { id: 'mute', label: c.muted ? t('unmute') : t('mute'), icon: 'bell' },
          {
            id: 'notify',
            label: t('notifications'),
            icon: 'bell',
            items: [
              { id: 'notify:all', label: t('notifyAll'), checked: c.notify === 'all' },
              { id: 'notify:mentions', label: t('notifyMentions'), checked: c.notify === 'mentions' },
              { id: 'notify:nothing', label: t('notifyNothing'), checked: c.notify === 'nothing' },
            ],
          },
          { type: 'separator' },
        ] as MenuEntry[])
      : []),
    ...(c.admin && !c.mandatory ? [{ id: 'archive', label: c.archived ? t('unarchive') : t('archive'), icon: 'archive' } as MenuEntry] : []),
    ...(c.member && c.kind === 'channel' && !c.mandatory ? [{ id: 'leave', label: t('leave'), icon: 'arrow-left', tone: 'danger' } as MenuEntry] : []),
  ]
  const onSelect = (choice: string) => {
    if (choice === 'details') setDialog('details')
    else if (choice === 'star') void run(settings.run({ channel: c.id, starred: !c.starred }))
    else if (choice === 'mute') void run(settings.run({ channel: c.id, muted: !c.muted }))
    else if (choice.startsWith('notify:')) void run(settings.run({ channel: c.id, notify: choice.slice(7) }))
    else if (choice === 'archive') void run(archive.run({ id: c.id, archived: !c.archived }))
    else if (choice === 'leave') void run(leave.run({ id: c.id })).then(() => {
      rememberOpen(null)
      navigate('/')
    })
  }

  const canCall = !c.archived && (c.member || c.public)
  const actions = (
    <Stack direction="horizontal" gap="sm" align="center">
      {canCall && c.huddle.length > 0 && (
        <Stack direction="horizontal" gap="xs" align="center">
          {c.huddle.slice(0, 3).map((p) => <Avatar key={p} person={p} size="sm" status="none" />)}
          {c.huddle.length > 3 && <Text tone="muted" size="sm">+{c.huddle.length - 3}</Text>}
        </Stack>
      )}
      {canCall && (
        <Button
          icon="mic"
          variant={c.huddle.length ? 'primary' : 'secondary'}
          label={c.huddle.length ? t('joinHuddle') : t('startHuddle')}
          onPress={() => navigate(`/h/${c.id}`)}
        >
          {c.huddle.length ? t('joinHuddle') : t('huddle')}
        </Button>
      )}
      {canCall && (
        <Menu
          icon="video"
          label={t('startMeeting')}
          variant="secondary"
          items={[
            { id: 'now', label: t('startMeeting'), icon: 'video' },
            { id: 'plan', label: t('planMeeting'), icon: 'calendar' },
          ]}
          onSelect={(v) => (v === 'now' ? void startMeeting({}) : setDialog('plan'))}
        />
      )}
      <Menu items={items} onSelect={onSelect} />
    </Stack>
  )

  const people = c.kind === 'direct' ? c.people : undefined
  return (
    <Page title={name} {...(c.topic ? { subtitle: c.topic } : {})} {...(people?.length ? { people } : { icon: c.public ? 'hash' : 'lock' })} width="full" actions={actions}>
      {joinUrl && (
        <Banner tone="success" title={t('meetingBadge')}>
          <Stack direction="horizontal" justify="end" gap="sm">
            <Button variant="ghost" onPress={() => setJoinUrl(null)}>{t('cancel')}</Button>
            <Button variant="primary" icon="video" href={joinUrl}>{t('joinMeeting')}</Button>
          </Stack>
        </Banner>
      )}
      {c.archived && <Banner tone="warning" title={t('archived')}>{t('archivedText')}</Banner>}
      {!c.member && !c.archived && (
        <Banner tone="info">
          <Stack direction="horizontal" justify="between" align="center">
            <Text>{t('joinText', { name: c.name })}</Text>
            <Button variant="primary" loading={join.loading} onPress={() => void run(join.run({ id: c.id }))}>
              {t('join')}
            </Button>
          </Stack>
        </Banner>
      )}
      <Chat channel={c} draftFiles={c.draftFiles} {...(params.message ? { focus: params.message } : {})} placeholder={t('messageTo', { name: label })} sidebar={sidebar.data} />
      {detailed ? <DetailsDialog channel={c} open={dialog === 'details'} onClose={() => setDialog(null)} /> : null}
      <Dialog
        open={dialog === 'plan'}
        title={t('planMeeting')}
        onClose={() => setDialog(null)}
        actions={
          <>
            <Button onPress={() => setDialog(null)}>{t('cancel')}</Button>
            <Button variant="primary" loading={meeting.loading} disabled={!plan.day || !plan.from} onPress={plannedMeeting}>
              {t('create')}
            </Button>
          </>
        }
      >
        <Form onSubmit={plannedMeeting}>
          <TextField label={t('title')} value={plan.title} placeholder={label} onChange={(v) => setPlan({ ...plan, title: v })} />
          <TextField label={t('day')} type="date" value={plan.day} onChange={(v) => setPlan({ ...plan, day: v })} />
          <Stack direction="horizontal">
            <TextField label={t('when')} type="time" value={plan.from} onChange={(v) => setPlan({ ...plan, from: v })} />
            <TextField label={t('until')} type="time" value={plan.to} onChange={(v) => setPlan({ ...plan, to: v })} />
          </Stack>
        </Form>
      </Dialog>
    </Page>
  )
}

/**
 * The huddle of a conversation: its record's meeting room, with the microphone on and the camera
 * off. A running huddle is joined at once; one the person starts waits at the prejoin, so they
 * check their microphone, camera and speaker first, and going back before joining starts nothing.
 * Once in, going elsewhere keeps the call in the shell's corner window. Its chat
 * is the thread of its line, as on the Mac and the phone: the call's chat button opens it with
 * the call running, and it stays in the conversation (the conversation until the line is written).
 */
export function HuddlePage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const id = params.id ?? ''
  const channel = useChannel(id)
  const title = useTitle()
  const navigate = useNavigate()
  const c = channel.data
  // Decided once: the person's own joining makes the huddle run, and the room must not then skip the prejoin.
  const [starting, setStarting] = useState<{ channel: string; prejoin: boolean } | null>(null)
  if (c && starting?.channel !== c.id) setStarting({ channel: c.id, prejoin: c.huddle.length === 0 })
  if (channel.error && !c) return <NotFound t={t} />
  if (!c || starting?.channel !== c.id) return <Page title={t('huddle')} icon="mic" width="full"><Progress label={t('loading')} /></Page>
  const name = title(c, t)
  const label = title(c, t, { hash: true })
  const back = () => navigate(`/c/${c.id}`)
  return (
    <Page
      title={t('huddle')}
      subtitle={label}
      icon="mic"
      width="full"
      actions={<Button variant="ghost" icon={c.kind === 'direct' ? 'message' : c.public ? 'hash' : 'lock'} onPress={back}>{name}</Button>}
    >
      <Meeting
        collection="channels"
        record={c.id}
        title={label}
        microphone
        camera={false}
        prejoin={starting.prejoin}
        fill
        onLeft={back}
        onEnded={back}
        onChat={() => navigate(c.huddleThread ? `/t/${c.huddleThread}` : `/c/${c.id}`)}
      />
    </Page>
  )
}

export function ThreadPage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const id = params.id ?? ''
  const navigate = useNavigate()
  const conversation = useRef<string | null>(null)
  const root = useReadAction<Thread>(app, 'thread', { id }, { collections: ['messages', 'attachments', 'unread', 'threadReads'], touches: (change) => inConversation(conversation.current)(change) })
  const r = root.data?.root ?? null
  conversation.current = r?.channel ?? null
  const channel = useChannel(r?.channel ?? null)
  const sidebar = useSidebar()
  const title = useTitle()
  if ((root.error && !r) || (channel.error && !channel.data)) return <NotFound t={t} />
  const c: ChannelDetail | null = channel.data
  if (!r || !c) return <Page title={t('thread')} icon="thread" width="full"><Progress label={t('loading')} /></Page>
  return (
    <Page
      title={t('thread')}
      subtitle={title(c, t, { hash: true })}
      icon="thread"
      width="full"
      actions={<Button variant="ghost" icon={c.kind === 'direct' ? 'message' : c.public ? 'hash' : 'lock'} onPress={() => navigate(`/c/${c.id}/m/${r.id}`)}>{title(c, t)}</Button>}
    >
      <Chat channel={c} root={r} draftFiles={root.data?.draftFiles ?? []} unread={root.data?.unread ?? 0} {...(params.message ? { focus: params.message } : {})} placeholder={t('replyPlaceholder')} sidebar={sidebar.data} />
    </Page>
  )
}
