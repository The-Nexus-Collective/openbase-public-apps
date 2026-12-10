import { useAction } from '@openbase/app-sdk/react'
import { Badge, Banner, FileLink, List, ListItem, notify, Section, Stack, Text, type Tone } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import type { ActionItem, NoteReason, NoteStatus, NoteSummary, NoteView } from '../shared/notes'
import { useT, type Key, type T } from './i18n'

export function errorText(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err) return String((err as { message: unknown }).message)
  return String(err)
}

/** Runs an action and shows its refusal as a toast; resolves to undefined when it failed. */
export async function attempt<R>(run: () => Promise<R>): Promise<R | undefined> {
  try {
    return await run()
  } catch (err) {
    void notify({ message: errorText(err), tone: 'danger' })
    return undefined
  }
}

const STATUS_TONE: Record<NoteStatus, Tone> = { waiting: 'info', writing: 'info', ready: 'success', skipped: 'neutral', failed: 'danger' }

export function StatusBadge({ status }: { status: NoteStatus }) {
  const { t } = useT()
  return <Badge tone={STATUS_TONE[status]}>{t(`status_${status}` as Key)}</Badge>
}

export const reasonText = (t: T, reason: NoteReason | null) => t(`reason_${reason ?? 'error'}` as Key)

/** What a note without content says: still coming, skipped or failed. Nothing for a ready note. */
export function StatusBanner({ note }: { note: Pick<NoteSummary, 'status' | 'reason'> }) {
  const { t } = useT()
  if (note.status === 'ready') return null
  if (note.status === 'waiting' || note.status === 'writing') return <Banner tone="info" title={t(`status_${note.status}` as Key)} />
  return (
    <Banner tone={note.status === 'failed' ? 'danger' : 'neutral'} title={t(`status_${note.status}` as Key)}>
      {reasonText(t, note.reason)}
    </Banner>
  )
}

export function noteTitle(n: Pick<NoteSummary, 'meetingTitle' | 'startedAt'>, when: (iso: string) => string): string {
  return n.meetingTitle ? `${n.meetingTitle} · ${when(n.startedAt)}` : when(n.startedAt)
}

function Lines({ items }: { items: string[] }) {
  const { t } = useT()
  if (!items.length) return <Text tone="muted" size="sm">{t('none')}</Text>
  return (
    <List>
      {items.map((line, i) => (
        <ListItem key={i} title={line} icon="circle" />
      ))}
    </List>
  )
}

function ActionList({ items, onTick }: { items: ActionItem[]; onTick: (id: string, done: boolean) => void }) {
  const { t, date } = useT()
  if (!items.length) return <Text tone="muted" size="sm">{t('none')}</Text>
  return (
    <List>
      {items.map((a) => (
        <ListItem
          key={a.id}
          title={a.text}
          subtitle={[a.owner?.name, a.due ? t('due', { date: date(a.due) }) : null].filter(Boolean).join(' · ') || undefined}
          person={a.owner?.id ?? undefined}
          done={a.done}
          onDoneChange={a.canTick ? (done) => onTick(a.id, done) : undefined}
        />
      ))}
    </List>
  )
}

/** A ready note's sections: summary, decisions, action items, open questions, and the transcript it came from. */
export function NoteBody({ note, compact = false }: { note: NoteView; compact?: boolean }) {
  const { t, language } = useT()
  const tick = useAction(app, 'tickAction')
  const onTick = (id: string, done: boolean) => void attempt(() => tick.run({ id, done }))
  return (
    <Stack gap={compact ? 'md' : 'lg'}>
      {note.partial ? <Banner tone="warning">{t('partialHint')}</Banner> : null}
      <Section title={t('summary')} description={note.language ? t('writtenIn', { language: language(note.language) }) : undefined}>
        <Text>{note.summary || t('none')}</Text>
      </Section>
      <Section title={t('actions')}>
        <ActionList items={note.actions} onTick={onTick} />
      </Section>
      <Section title={t('decisions')}>
        <Lines items={note.decisions} />
      </Section>
      <Section title={t('questions')}>
        <Lines items={note.questions} />
      </Section>
      {note.transcript && !compact ? (
        <Section title={t('transcript')}>
          <FileLink file={note.transcript} label={t('transcript')} collection="notes" record={note.id} field="transcript" />
        </Section>
      ) : null}
    </Stack>
  )
}
