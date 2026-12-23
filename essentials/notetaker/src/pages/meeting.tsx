import { useEffect, useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, EmptyState, List, ListItem, notify, Progress, Section, Stack, Text, useCall, useNavigate, type SurfaceObject } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { MeetingPanel, NoteView, TakeNotesResult } from '../../shared/notes'
import { useT, type Key } from '../i18n'
import { MeetAccessWarning, useMeetAccessCheck } from '../meet-access'
import { attempt, NoteBody, StatusBadge, StatusBanner } from '../notes'

const REFRESH_MS = 15_000

/** Keeps a read fresh while something can change without this app hearing of it (a call starting, a transcript arriving). */
function useRefreshWhile(active: boolean, refresh: () => unknown) {
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => void refresh(), REFRESH_MS)
    return () => clearInterval(timer)
  }, [active, refresh])
}

function CallControls({ panel, onChange }: { panel: MeetingPanel; onChange: () => void }) {
  const { t } = useT()
  const take = useAction<TakeNotesResult>(app, 'takeNotes')
  const [pending, setPending] = useState(false)
  const warning = t('startUnconfirmed')
  useEffect(() => {
    if (!pending) return
    if (panel.capturing || panel.optedOut) {
      setPending(false)
      return
    }
    const timer = setTimeout(() => {
      setPending(false)
      void notify({ message: warning, tone: 'warning' })
    }, 30_000)
    return () => clearTimeout(timer)
  }, [pending, panel.capturing, panel.optedOut, warning])

  async function set(on: boolean) {
    const res = await attempt(() => take.run({ meeting: panel.meeting, on }))
    if (res?.status === 'pending') setPending(true)
    if (res && (res.status === 'busy' || res.status === 'refused' || res.status === 'none')) void notify({ message: t(`res_${res.status}` as Key), tone: 'warning' })
    onChange()
  }
  if (panel.capturing) {
    return (
      <Banner tone="info" title={t('capturing')}>
        <Stack gap="sm">
          <Text size="sm">{t('capturingHint')}</Text>
          {panel.isHost ? (
            <Stack direction="horizontal">
              <Button size="sm" variant="secondary" icon="stop" onPress={() => void set(false)}>
                {t('stopNotes')}
              </Button>
            </Stack>
          ) : null}
        </Stack>
      </Banner>
    )
  }
  if (panel.mode === 'off') return panel.isHost ? <Text tone="muted" size="sm">{t('offHint')}</Text> : null
  if (!panel.isHost && (panel.mode !== 'participants' || panel.optedOut)) {
    return <Text tone="muted" size="sm">{t(panel.optedOut ? 'optedOut' : 'hostDecides')}</Text>
  }
  if (pending) return <Progress label={t('startRequested')} />
  return (
    <Banner tone="neutral" title={panel.optedOut ? t('optedOut') : undefined}>
      <Stack gap="sm">
        <Text size="sm">{t(panel.optedOut ? 'optedOutHint' : panel.isHost ? 'optInHint' : 'participantHint')}</Text>
        <Stack direction="horizontal">
          <Button size="sm" variant="primary" icon="mic" disabled={take.loading} onPress={() => void set(true)}>
            {t('takeNotes')}
          </Button>
        </Stack>
      </Stack>
    </Banner>
  )
}

/** The newest note in full, so the people who may read it don't have to leave Meet. */
function LatestNote({ id }: { id: string }) {
  const { t } = useT()
  const navigate = useNavigate()
  const res = useReadAction<NoteView>(app, 'note', { id }, { collections: ['notes', 'noteActions'] })
  const note = res.data
  useRefreshWhile(Boolean(note && (note.status === 'waiting' || note.status === 'writing')), res.refresh)
  if (!note) return res.loading ? <Progress label={t('loading')} /> : null
  return (
    <Stack gap="md">
      <StatusBanner note={note} />
      {note.status === 'ready' ? <NoteBody note={note} compact /> : null}
      <Stack direction="horizontal">
        <Button size="sm" variant="secondary" icon="file-text" onPress={() => navigate(`/n/${note.id}`)}>
          {t('open')}
        </Button>
      </Stack>
    </Stack>
  )
}

/** Notetaker's tab and in-call panel on a meeting in Meet (record:meeting@1). */
export function MeetingNotes({ object }: { object: SurfaceObject }) {
  const { t, when } = useT()
  const navigate = useNavigate()
  const inCall = useCall() !== null
  const meeting = object.ref ?? null
  const res = useReadAction<MeetingPanel>(app, 'panel', meeting ? { meeting } : null, { collections: ['notes', 'callStates', 'settings'] })
  const panel = res.data
  const pending = Boolean(panel?.notes.some((n) => n.status === 'waiting' || n.status === 'writing'))
  useMeetAccessCheck(panel?.mode, panel?.access, meeting ?? undefined)
  useRefreshWhile(Boolean(panel && (inCall || panel.live || pending)), res.refresh)
  if (!panel) return res.loading ? <Progress label={t('loading')} /> : <EmptyState icon="note" title={t('noMeetingNotes')} />
  const [latest, ...older] = panel.notes
  const participantControls = panel.mode === 'participants' ? inCall : panel.mode !== 'off'
  // The start is hidden too: without Meet's permission it could only fail.
  const denied = panel.mode !== 'off' && panel.access === 'denied' && !panel.capturing
  const showControls = !denied && panel.live && (panel.capturing || panel.isHost || participantControls)
  return (
    <Stack gap="md">
      {denied ? <MeetAccessWarning /> : null}
      {showControls ? <CallControls key={panel.meeting} panel={panel} onChange={() => void res.refresh()} /> : null}
      {latest ? (
        <LatestNote id={latest.id} />
      ) : !panel.live ? (
        <EmptyState icon="note" title={t('noMeetingNotes')} description={t('afterCallHint')} />
      ) : null}
      {older.length ? (
        <Section title={t('notes')}>
          <List>
            {older.map((n) => (
              <ListItem key={n.id} title={when(n.startedAt)} preview={n.summary || undefined} actions={<StatusBadge status={n.status} />} onPress={() => navigate(`/n/${n.id}`)} />
            ))}
          </List>
        </Section>
      ) : null}
    </Stack>
  )
}
