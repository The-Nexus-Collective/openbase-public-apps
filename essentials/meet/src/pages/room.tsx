import { useState } from 'react'
import { useAction, useMe, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, EmptyState, Extensions, Meeting, Menu, notify, Page, Pane, Progress, Split, Stack, Text, useNavigate, type MenuEntry } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { InCall, RoomDetail } from '../../shared/meet'
import { DetailsDialog, RequestItem, type DetailsTab } from '../components/details'
import { PlanDialog } from '../components/plan'
import { ShareDialog } from '../components/share'
import { useT } from '../i18n'
import { errorText, hereText, rangeText, usePrefs } from '../meet'

type Phase = 'before' | 'in' | 'left' | 'ended'

export function RoomPage({ params }: { params: Record<string, string> }) {
  const { t, locale } = useT()
  const navigate = useNavigate()
  const { user } = useMe(app)
  const { prefs, ready: prefsReady } = usePrefs()
  const id = params.id ?? ''
  const room = useReadAction<RoomDetail>(app, 'room', { id }, { collections: ['rooms', 'members', 'requests'] })
  const end = useAction(app, 'end')
  const remove = useAction<{ deleted: boolean; cancelled: boolean }>(app, 'remove')
  const restore = useAction(app, 'restore')
  const [phase, setPhase] = useState<Phase>('before')
  const [attempt, setAttempt] = useState(0)
  const [inCall, setInCall] = useState<InCall[] | null>(null)
  const [dialog, setDialog] = useState<'share' | 'details' | 'plan' | 'end' | 'delete' | null>(null)
  const [tab, setTab] = useState<DetailsTab>('people')
  // Decided once per page: switching the layout later would remount <Meeting> and drop the call.
  const [withApps, setWithApps] = useState<boolean | null>(null)

  const r = room.data
  if (r && withApps === null) setWithApps(r.addons)
  if (room.error && !r)
    return (
      <Page title={t('notFound')} icon="video">
        <EmptyState icon="video-off" title={t('notFound')} description={t('notFoundText')}>
          <Stack direction="horizontal" justify="center">
            <Button variant="secondary" icon="arrow-left" onPress={() => navigate('/')}>
              {t('backHome')}
            </Button>
          </Stack>
        </EmptyState>
      </Page>
    )
  if (!r || !prefsReady)
    return (
      <Page title={t('meetingTitle')} icon="video">
        <Progress label={t('loading')} />
      </Page>
    )

  const people = phase === 'in' && inCall ? inCall : r.inCall
  const pending = r.requests.filter((q) => q.status === 'pending')
  const when = r.start && r.end ? rangeText(r.start, r.end, false, locale, t) : null
  const subtitle = [r.code, when, r.recordingNow ? t('recordingNow') : null].filter(Boolean).join(' · ')

  const more: MenuEntry[] = [
    { id: 'people', label: t('people'), icon: 'users' },
    { id: 'access', label: t('access'), icon: 'lock' },
    { id: 'history', label: t('history'), icon: 'history' },
    ...(r.recording ? [{ id: 'recording', label: t('recording'), icon: 'play' } as MenuEntry] : []),
    ...(r.canEdit && r.start ? [{ id: 'plan', label: t('editPlan'), icon: 'calendar' } as MenuEntry] : []),
    ...(r.moderator && (r.live || phase === 'in') ? ([{ type: 'separator' }, { id: 'end', label: t('endForAll'), icon: 'phone-off', tone: 'danger' }] as MenuEntry[]) : []),
    ...(r.role !== 'member' ? ([{ type: 'separator' }, { id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' }] as MenuEntry[]) : []),
  ]
  const onMore = (choice: string) => {
    if (choice === 'people' || choice === 'access' || choice === 'history' || choice === 'recording') {
      setTab(choice)
      setDialog('details')
    } else setDialog(choice as 'plan' | 'end' | 'delete')
  }

  async function endForAll() {
    setDialog(null)
    try {
      await end.run({ id })
      void notify({ message: t('ended') })
    } catch (err) {
      void notify({ message: errorText(err), tone: 'danger' })
    }
  }

  async function deleteRoom() {
    setDialog(null)
    try {
      const res = await remove.run({ id })
      navigate('/', { replace: true })
      if (res.cancelled) void notify({ message: t('deletedCancelled') })
      else if ((await notify({ message: t('deleted'), action: t('undo') })) === 'action') {
        await restore.run({ id })
        navigate(`/r/${id}`)
      }
    } catch (err) {
      void notify({ message: errorText(err), tone: 'danger' })
    }
  }

  const rejoin = () => {
    setAttempt((n) => n + 1)
    setPhase('before')
    setInCall(null)
  }

  const call =
    phase === 'left' || phase === 'ended' ? (
      <EmptyState icon="video-off" title={phase === 'ended' ? t('endedTitle') : t('leftTitle')} description={r.title}>
        <Stack direction="horizontal" gap="sm" justify="center">
          <Button variant="secondary" icon="video" onPress={rejoin}>
            {t('joinAgain')}
          </Button>
          <Button variant="primary" icon="arrow-left" onPress={() => navigate('/')}>
            {t('backHome')}
          </Button>
        </Stack>
      </EmptyState>
    ) : (
      <Stack gap="sm" grow>
        {phase === 'before' ? (
          <Text tone="muted" size="sm">
            {hereText(r.inCall, user?.id, t)}
          </Text>
        ) : null}
        <Meeting
          key={attempt}
          collection="rooms"
          record={r.id}
          title={r.title}
          fill
          layout={prefs.layout}
          camera={prefs.camera}
          microphone={prefs.microphone}
          prejoin={!prefs.skipPreview}
          onJoined={() => setPhase('in')}
          onLeft={() => setPhase((p) => (p === 'ended' ? p : 'left'))}
          onEnded={() => setPhase('ended')}
          onParticipants={(list) => setInCall(list.map((p) => ({ ...p, joinedAt: '' })))}
        />
      </Stack>
    )

  return (
    <Page
      width="full"
      title={r.title}
      subtitle={subtitle}
      icon="video"
      actions={
        <Stack direction="horizontal" gap="sm">
          <Button variant="secondary" icon="share" onPress={() => setDialog('share')}>
            {t('share')}
          </Button>
          <Button
            variant="ghost"
            icon="users"
            label={t('people')}
            onPress={() => {
              setTab('people')
              setDialog('details')
            }}
          >
            {people.length ? String(people.length) : undefined}
          </Button>
          <Menu variant="ghost" icon="more" label={t('details')} items={more} onSelect={onMore} />
        </Stack>
      }
    >
      {r.canEdit && pending.length ? (
        <Banner tone="info" title={pending.length === 1 ? t('requestBanner', { name: pending[0]!.person.name || t('someone') }) : t('requestsBanner', { n: pending.length })}>
          {pending.length === 1 ? (
            <RequestItem room={r} request={pending[0]!} />
          ) : (
            <Button
              size="sm"
              variant="secondary"
              onPress={() => {
                setTab('people')
                setDialog('details')
              }}
            >
              {t('requests')}
            </Button>
          )}
        </Banner>
      ) : null}

      {withApps ? (
        <Split direction="horizontal" sizes={[68, 32]} resizable fill>
          <Pane minSize={45} label={r.title}>
            {call}
          </Pane>
          <Pane minSize={20} label={t('addons')}>
            {/* Every app's view stays mounted for the whole call, also while it is out of sight. */}
            <Extensions collection="rooms" id={r.id} />
          </Pane>
        </Split>
      ) : (
        call
      )}

      {dialog === 'share' ? <ShareDialog room={r} onClose={() => setDialog(null)} /> : null}
      {dialog === 'details' ? <DetailsDialog room={r} inCall={people} tab={tab} onTab={setTab} onClose={() => setDialog(null)} /> : null}
      {dialog === 'plan' ? <PlanDialog existing={{ id: r.id, title: r.title, start: r.start, end: r.end, notes: r.notes }} onClose={() => setDialog(null)} onDone={() => setDialog(null)} /> : null}
      <Dialog
        open={dialog === 'end'}
        size="sm"
        title={t('endConfirm')}
        description={t('endConfirmText')}
        onClose={() => setDialog(null)}
        actions={
          <Stack direction="horizontal" gap="sm" justify="end">
            <Button variant="secondary" onPress={() => setDialog(null)}>
              {t('cancel')}
            </Button>
            <Button variant="danger" icon="phone-off" onPress={() => void endForAll()}>
              {t('endForAll')}
            </Button>
          </Stack>
        }
      />
      <Dialog
        open={dialog === 'delete'}
        size="sm"
        title={t('confirmDelete')}
        description={r.start ? t('confirmDeletePlanned') : t('confirmDeleteText')}
        onClose={() => setDialog(null)}
        actions={
          <Stack direction="horizontal" gap="sm" justify="end">
            <Button variant="secondary" onPress={() => setDialog(null)}>
              {t('cancel')}
            </Button>
            <Button variant="danger" icon="trash" onPress={() => void deleteRoom()}>
              {t('delete')}
            </Button>
          </Stack>
        }
      />
    </Page>
  )
}
