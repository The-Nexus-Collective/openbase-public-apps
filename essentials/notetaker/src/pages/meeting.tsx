import { useEffect } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, EmptyState, List, ListItem, notify, Progress, Section, Stack, Text, useNavigate, type SurfaceObject } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { MeetingPanel, NoteView, TakeNotesResult } from '../../shared/notes'
import { useT, type Key } from '../i18n'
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

/** Start or stop notes of the running call; only the host sees it, and only when the workspace allows notes. */
function CallControls({ panel, onChange }: { panel: MeetingPanel; onChange: () => void }) {
  const { t } = useT()
  const take = useAction<TakeNotesResult>(app, 'takeNotes')
  async function set(on: boolean) {
    const res = await attempt(() => take.run({ meeting: panel.meeting, on }))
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
  if (!panel.isHost) return <Text tone="muted" size="sm">{t('hostDecides')}</Text>
  return (
    <Banner tone="neutral" title={panel.optedOut ? t('optedOut') : undefined}>
      <Stack gap="sm">
        <Text size="sm">{panel.optedOut ? t('optedOutHint') : t('optInHint')}</Text>
        <Stack direction="horizontal">
          <Button size="sm" variant="primary" icon="mic" onPress={() => void set(true)}>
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
  const meeting = object.ref ?? null
  const res = useReadAction<MeetingPanel>(app, 'panel', meeting ? { meeting } : null, { collections: ['notes', 'callStates', 'settings'] })
  const panel = res.data
  const pending = Boolean(panel?.notes.some((n) => n.status === 'waiting' || n.status === 'writing'))
  useRefreshWhile(Boolean(panel && (panel.live || pending)), res.refresh)
  if (!panel) return res.loading ? <Progress label={t('loading')} /> : <EmptyState icon="note" title={t('noMeetingNotes')} />
  const [latest, ...older] = panel.notes
  const showControls = panel.live && (panel.capturing || panel.isHost || panel.mode !== 'off')
  return (
    <Stack gap="md">
      {showControls ? <CallControls panel={panel} onChange={() => void res.refresh()} /> : null}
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
