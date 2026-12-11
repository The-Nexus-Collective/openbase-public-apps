import { useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import {
  Banner,
  Button,
  Card,
  Command,
  Dialog,
  EmptyState,
  Form,
  Grid,
  Heading,
  List,
  ListItem,
  Menu,
  notify,
  Page,
  Progress,
  Section,
  Stack,
  Text,
  TextField,
  useNavigate,
  useShellContext,
  type MenuEntry,
} from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { codeFrom, guestUrlFrom, type RoomRow, type Upcoming } from '../../shared/meet'
import { PlanDialog } from '../components/plan'
import { useT } from '../i18n'
import { dayText, errorText, rangeText } from '../meet'

type Home = { rooms: RoomRow[]; upcoming: Upcoming[]; calendar: boolean }

export function HomePage() {
  const { t, locale } = useT()
  const { formFactor } = useShellContext()
  const phone = formFactor === 'phone'
  const navigate = useNavigate()
  const data = useReadAction<Home>(app, 'home', {}, { collections: ['rooms', 'members'] })
  const create = useAction<{ id: string; code: string; link: string }>(app, 'create')
  const remove = useAction<{ deleted: boolean; cancelled: boolean }>(app, 'remove')
  const restore = useAction<{ id: string }>(app, 'restore')
  const [code, setCode] = useState('')
  const [codeError, setCodeError] = useState<string | undefined>()
  const [planning, setPlanning] = useState(false)
  const [ready, setReady] = useState<{ id: string; code: string; link: string } | null>(null)
  const [busy, setBusy] = useState<'now' | 'later' | null>(null)
  const [confirm, setConfirm] = useState<RoomRow | null>(null)

  const rooms = data.data?.rooms ?? []
  const upcoming = data.data?.upcoming ?? []

  async function startNow() {
    setBusy('now')
    try {
      const r = await create.run({ title: t('instantTitle', { when: new Date().toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) }) })
      navigate(`/r/${r.id}`)
    } catch (err) {
      void notify({ message: errorText(err), tone: 'danger' })
    } finally {
      setBusy(null)
    }
  }

  async function forLater() {
    setBusy('later')
    try {
      const r = await create.run({ title: t('forLaterTitle') })
      setReady({ id: r.id, code: r.code, link: r.link })
    } catch (err) {
      void notify({ message: errorText(err), tone: 'danger' })
    } finally {
      setBusy(null)
    }
  }

  function joinCode() {
    if (guestUrlFrom(code)) return
    const c = codeFrom(code)
    if (!c) return setCodeError(t('invalidCode'))
    setCodeError(undefined)
    navigate(`/j/${c}`)
  }

  async function deleteRoom(r: RoomRow) {
    setConfirm(null)
    try {
      const res = await remove.run({ id: r.id })
      if (res.cancelled) {
        void notify({ message: t('deletedCancelled') })
        return
      }
      const choice = await notify({ message: t('deleted'), action: t('undo') })
      if (choice === 'action') await restore.run({ id: r.id })
    } catch (err) {
      void notify({ message: errorText(err), tone: 'danger' })
    }
  }

  const roomMenu = (r: RoomRow): MenuEntry[] => [
    { id: 'open', label: t('join'), icon: 'video' },
    { id: 'copy', label: t('copyLink'), icon: 'copy', copy: r.link },
    ...(r.role !== 'member' ? ([{ type: 'separator' }, { id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' }] as MenuEntry[]) : []),
  ]

  const roomSubtitle = (r: RoomRow) => {
    const when = r.start ? rangeText(r.start, r.end ?? r.start, false, locale, t) : r.lastUsed ? t('lastUsed', { when: dayText(r.lastUsed, locale, t) }) : t('created', { when: dayText(r.createdAt, locale, t) })
    return `${r.code} · ${when}`
  }

  const openUpcoming = (u: Upcoming) => {
    if (u.room) navigate(`/r/${u.room}`)
    else if (u.code) navigate(`/j/${u.code}`)
  }

  return (
    <Page
      title={t('appName')}
      subtitle={t('tagline')}
      icon="video"
      onRefresh={data.refresh}
    >
      <Command label={t('startNow')} group={t('shortcuts')} icon="video" shortcut="Mod+Shift+M" onRun={() => void startNow()} />
      <Command label={t('plan')} group={t('shortcuts')} icon="calendar" onRun={() => setPlanning(true)} />

      <Grid columns={phone ? 1 : 2} gap="md">
        <Card padding="lg">
          <Stack gap="md">
            <Stack gap="xs">
              <Heading level={3}>{t('newMeeting')}</Heading>
              <Text tone="muted" size="sm">
                {t('readyText')}
              </Text>
            </Stack>
            <Stack direction="horizontal" gap="sm" wrap>
              <Button variant="primary" icon="video" loading={busy === 'now'} onPress={() => void startNow()}>
                {t('startNow')}
              </Button>
              <Button variant="secondary" icon="calendar" onPress={() => setPlanning(true)}>
                {t('plan')}
              </Button>
              <Button variant="ghost" icon="link" loading={busy === 'later'} onPress={() => void forLater()}>
                {t('forLater')}
              </Button>
            </Stack>
          </Stack>
        </Card>
        <Card padding="lg">
          <Form onSubmit={joinCode}>
            <Stack gap="md">
              <Heading level={3}>{t('joinTitle')}</Heading>
              <Stack direction="horizontal" gap="sm" align="start">
                <Stack grow>
                  <TextField
                    label={t('codeLabel')}
                    placeholder={t('codePlaceholder')}
                    value={code}
                    error={codeError}
                    description={codeError ? undefined : t('codeHint')}
                    onChange={(v) => {
                      setCode(v)
                      if (codeError) setCodeError(undefined)
                    }}
                  />
                </Stack>
              </Stack>
              <Stack direction="horizontal">
                {guestUrlFrom(code) ? (
                  <Button variant="primary" icon="external" href={guestUrlFrom(code)!}>
                    {t('openLink')}
                  </Button>
                ) : (
                  <Button type="submit" variant="secondary" icon="arrow-right" disabled={!code.trim()}>
                    {t('join')}
                  </Button>
                )}
              </Stack>
            </Stack>
          </Form>
        </Card>
      </Grid>

      {data.error && !data.data ? <Banner tone="danger" title={t('errorTitle')}>{errorText(data.error)}</Banner> : null}

      <Section title={t('upcoming')}>
        {data.loading && !data.data ? (
          <Progress label={t('loading')} />
        ) : !data.data?.calendar ? (
          <Text tone="muted" size="sm">
            {t('noCalendar')}
          </Text>
        ) : upcoming.length ? (
          <List>
            {upcoming.map((u) => {
              const room = u.room ? rooms.find((r) => r.id === u.room) : undefined
              const live = room?.live
              const sub = [rangeText(u.start, u.end, u.allDay, locale, t), u.attendees ? t('attendees', { n: u.attendees }) : '', u.url ? u.label || t('external') : ''].filter(Boolean).join(' · ')
              if (u.url)
                return (
                  <ListItem key={u.key} icon="external" title={u.title || t('meetingTitle')} subtitle={sub} menu={[{ id: 'copy', label: t('copyLink'), icon: 'copy', copy: u.url }]} actions={<Button variant="primary" size="sm" icon="external" href={u.url}>{t('openLink')}</Button>} />
                )
              const copy: MenuEntry | null = room?.link
                ? { id: 'copy', label: t('copyLink'), icon: 'copy', copy: room.link }
                : u.code
                  ? { id: 'copy', label: t('copyLink'), icon: 'copy', share: { path: `/j/${u.code}`, title: u.title } }
                  : null
              return (
                <ListItem
                  key={u.key}
                  icon="video"
                  title={u.title || t('meetingTitle')}
                  subtitle={sub}
                  unread={Boolean(live)}
                  marker={live ? 'video' : undefined}
                  markerLabel={live ? t('live') : undefined}
                  menu={[{ id: 'join', label: t('join'), icon: 'video' }, ...(copy ? [copy] : [])]}
                  onMenuSelect={(id) => (id === 'join' ? openUpcoming(u) : undefined)}
                  onPress={() => openUpcoming(u)}
                  actions={
                    <Button size="sm" variant={live ? 'primary' : 'secondary'} icon="video" onPress={() => openUpcoming(u)}>
                      {t('join')}
                    </Button>
                  }
                />
              )
            })}
          </List>
        ) : (
          <Text tone="muted" size="sm">
            {t('upcomingEmpty')}
          </Text>
        )}
      </Section>

      <Section title={t('yourMeetings')}>
        {data.loading && !data.data ? null : rooms.length ? (
          <List>
            {rooms.map((r) => (
              <ListItem
                key={r.id}
                icon="video"
                person={r.role === 'member' ? r.host : undefined}
                title={r.title}
                subtitle={roomSubtitle(r)}
                meta={r.live ? (r.inCall === 1 ? t('liveOne') : t('liveCount', { n: r.inCall })) : r.start ? t('planned') : r.role !== 'host' ? (r.role === 'cohost' ? t('cohost') : t('invited')) : undefined}
                unread={r.live}
                marker={r.hasRecording ? 'play' : undefined}
                markerLabel={r.hasRecording ? t('recording') : undefined}
                menu={roomMenu(r)}
                onMenuSelect={(id) => (id === 'open' ? navigate(`/r/${r.id}`) : id === 'delete' ? setConfirm(r) : undefined)}
                onPress={() => navigate(`/r/${r.id}`)}
              />
            ))}
          </List>
        ) : (
          <EmptyState icon="video" title={t('noMeetings')} description={t('noMeetingsHint')} />
        )}
      </Section>

      {planning ? (
        <PlanDialog
          onClose={() => setPlanning(false)}
          onDone={(id) => {
            setPlanning(false)
            navigate(`/r/${id}`)
          }}
        />
      ) : null}

      <Dialog
        open={Boolean(ready)}
        title={t('readyTitle')}
        description={t('readyText')}
        onClose={() => setReady(null)}
        actions={
          <Stack direction="horizontal" gap="sm" justify="end">
            <Button variant="secondary" onPress={() => setReady(null)}>
              {t('close')}
            </Button>
            <Button variant="primary" icon="video" onPress={() => ready && navigate(`/r/${ready.id}`)}>
              {t('join')}
            </Button>
          </Stack>
        }
      >
        {ready ? (
          <List>
            <ListItem
              icon="globe"
              title={ready.code}
              subtitle={ready.link || t('memberLinkHint')}
              actions={
                <Stack direction="horizontal" gap="sm">
                  {ready.link ? (
                    <Button variant="secondary" size="sm" icon="external" href={ready.link}>
                      {t('openLink')}
                    </Button>
                  ) : null}
                  <Menu variant="secondary" size="sm" icon="copy" label={t('copyLink')} items={[{ id: 'copy', label: t('copyLink'), icon: 'copy', copy: ready.link }]} />
                </Stack>
              }
            />
          </List>
        ) : null}
      </Dialog>

      <Dialog
        open={Boolean(confirm)}
        title={t('confirmDelete')}
        description={confirm?.start ? t('confirmDeletePlanned') : t('confirmDeleteText')}
        size="sm"
        onClose={() => setConfirm(null)}
        actions={
          <Stack direction="horizontal" gap="sm" justify="end">
            <Button variant="secondary" onPress={() => setConfirm(null)}>
              {t('cancel')}
            </Button>
            <Button variant="danger" icon="trash" onPress={() => confirm && void deleteRoom(confirm)}>
              {t('delete')}
            </Button>
          </Stack>
        }
      />
    </Page>
  )
}
