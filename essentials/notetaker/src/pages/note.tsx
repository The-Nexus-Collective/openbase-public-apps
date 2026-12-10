import { useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Button, Checkbox, Dialog, EmptyState, notify, Page, Progress, Section, Stack, Text, TextField, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { ActionEdit, NoteView, ShareOptions } from '../../shared/notes'
import { useT } from '../i18n'
import { attempt, NoteBody, noteTitle, StatusBadge, StatusBanner } from '../notes'

const lines = (text: string) =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)

type Draft = { summary: string; decisions: string; questions: string; actions: ActionEdit[] }

function EditDialog({ note, onClose }: { note: NoteView; onClose: () => void }) {
  const { t } = useT()
  const edit = useAction(app, 'editNote')
  const [draft, setDraft] = useState<Draft>({
    summary: note.summary,
    decisions: note.decisions.join('\n'),
    questions: note.questions.join('\n'),
    actions: note.actions.map((a) => ({ id: a.id, text: a.text, owner: a.owner, due: a.due, done: a.done })),
  })
  const setAction = (i: number, patch: Partial<ActionEdit>) => setDraft((d) => ({ ...d, actions: d.actions.map((a, j) => (j === i ? { ...a, ...patch } : a)) }))
  async function save() {
    const done = await attempt(() =>
      edit.run({
        id: note.id,
        summary: draft.summary.trim(),
        decisions: lines(draft.decisions),
        questions: lines(draft.questions),
        actions: draft.actions.filter((a) => a.text.trim()).map((a) => ({ ...a, text: a.text.trim() })),
      }),
    )
    if (done !== undefined) {
      void notify({ message: t('saved') })
      onClose()
    }
  }
  return (
    <Dialog
      open
      size="lg"
      title={t('edit')}
      onClose={onClose}
      actions={
        <Stack direction="horizontal" gap="sm" justify="end">
          <Button variant="secondary" onPress={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" onPress={() => void save()}>
            {t('save')}
          </Button>
        </Stack>
      }
    >
      <Stack gap="md">
        <TextField label={t('summary')} multiline value={draft.summary} onChange={(v) => setDraft((d) => ({ ...d, summary: v }))} />
        <Section title={t('actions')}>
          <Stack gap="sm">
            {draft.actions.map((a, i) => (
              <Stack key={a.id ?? `new-${i}`} direction="horizontal" gap="sm" align="end" wrap>
                <TextField label={t('item')} value={a.text} onChange={(v) => setAction(i, { text: v })} />
                <TextField label={t('owner')} value={a.owner?.name ?? ''} onChange={(v) => setAction(i, { owner: v.trim() ? { id: a.owner?.name === v ? a.owner.id : null, name: v } : null })} />
                <TextField label={t('dueDate')} type="date" value={a.due ?? ''} onChange={(v) => setAction(i, { due: v || null })} />
                <Button variant="ghost" icon="trash" label={t('remove')} onPress={() => setDraft((d) => ({ ...d, actions: d.actions.filter((_, j) => j !== i) }))} />
              </Stack>
            ))}
            <Stack direction="horizontal">
              <Button size="sm" variant="secondary" icon="plus" onPress={() => setDraft((d) => ({ ...d, actions: [...d.actions, { text: '', owner: null, due: null }] }))}>
                {t('addItem')}
              </Button>
            </Stack>
          </Stack>
        </Section>
        <TextField label={t('decisions')} description={t('oneLine')} multiline value={draft.decisions} onChange={(v) => setDraft((d) => ({ ...d, decisions: v }))} />
        <TextField label={t('questions')} description={t('oneLine')} multiline value={draft.questions} onChange={(v) => setDraft((d) => ({ ...d, questions: v }))} />
      </Stack>
    </Dialog>
  )
}

function RegenerateDialog({ note, onClose }: { note: NoteView; onClose: () => void }) {
  const { t } = useT()
  const regenerate = useAction(app, 'regenerate')
  const [instruction, setInstruction] = useState('')
  async function run() {
    const done = await attempt(() => regenerate.run({ id: note.id, ...(instruction.trim() ? { instruction: instruction.trim() } : {}) }))
    if (done !== undefined) {
      void notify({ message: t('regenerating') })
      onClose()
    }
  }
  return (
    <Dialog
      open
      size="md"
      title={t('regenerateTitle')}
      description={t('regenerateHint')}
      onClose={onClose}
      actions={
        <Stack direction="horizontal" gap="sm" justify="end">
          <Button variant="secondary" onPress={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" icon="refresh" onPress={() => void run()}>
            {t('regenerate')}
          </Button>
        </Stack>
      }
    >
      <TextField label={t('instruction')} placeholder={t('instructionPlaceholder')} multiline value={instruction} onChange={setInstruction} />
    </Dialog>
  )
}

function ShareDialog({ note, onClose }: { note: NoteView; onClose: () => void }) {
  const { t } = useT()
  const options = useReadAction<ShareOptions>(app, 'shareOptions', { id: note.id }, { collections: ['notes'] })
  const share = useAction(app, 'share')
  const [picked, setPicked] = useState<string[] | null>(null)
  const data = options.data
  const chosen = picked ?? data?.viewers.map((v) => v.id) ?? []
  const toggle = (id: string, on: boolean) => setPicked(on ? [...new Set([...chosen, id])] : chosen.filter((p) => p !== id))
  async function save() {
    const done = await attempt(() => share.run({ id: note.id, people: chosen }))
    if (done !== undefined) {
      void notify({ message: t('sharedDone') })
      onClose()
    }
  }
  const candidates = data ? [...data.candidates, ...data.viewers.filter((v) => !data.candidates.some((c) => c.id === v.id))] : []
  return (
    <Dialog
      open
      size="md"
      title={t('shareTitle')}
      description={data ? t(`shareHint_${data.limit}`) : undefined}
      onClose={onClose}
      actions={
        <Stack direction="horizontal" gap="sm" justify="end">
          <Button variant="secondary" onPress={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" icon="share" disabled={!data || data.limit === 'host'} onPress={() => void save()}>
            {t('share')}
          </Button>
        </Stack>
      }
    >
      {!data ? (
        <Progress label={t('loading')} />
      ) : data.limit === 'host' ? null : candidates.length ? (
        <Stack gap="sm">
          {candidates.map((p) => (
            <Checkbox key={p.id} label={p.name} checked={chosen.includes(p.id)} onChange={(on) => toggle(p.id, on)} />
          ))}
        </Stack>
      ) : (
        <Text tone="muted">{t('noCandidates')}</Text>
      )}
    </Dialog>
  )
}

export function NotePage({ params }: { params: Record<string, string> }) {
  const { t, when } = useT()
  const navigate = useNavigate()
  const id = params.id ?? ''
  const res = useReadAction<NoteView>(app, 'note', { id }, { collections: ['notes', 'noteActions'] })
  const [dialog, setDialog] = useState<'edit' | 'regenerate' | 'share' | null>(null)
  const note = res.data
  if (res.error && !note)
    return (
      <Page title={t('notFound')} icon="note">
        <EmptyState icon="note" title={t('notFound')} description={t('notFoundHint')}>
          <Stack direction="horizontal" justify="center">
            <Button variant="secondary" icon="arrow-left" onPress={() => navigate('/')}>
              {t('yourNotes')}
            </Button>
          </Stack>
        </EmptyState>
      </Page>
    )
  if (!note)
    return (
      <Page title={t('notes')} icon="note">
        <Progress label={t('loading')} />
      </Page>
    )
  const shared = note.viewers.length ? note.viewers.map((v) => v.name).join(', ') : t('onlyHost')
  const subtitle = [`${t('host')}: ${note.host.name}`, `${t('sharedWith')}: ${shared}`, note.editedAt ? t('edited', { when: when(note.editedAt) }) : null].filter(Boolean).join(' · ')
  const busy = note.status === 'waiting' || note.status === 'writing'
  return (
    <Page
      title={noteTitle(note, when)}
      subtitle={subtitle}
      icon="note"
      actions={
        <Stack direction="horizontal" gap="sm" align="center">
          <StatusBadge status={note.status} />
          {note.canEdit ? (
            <>
              <Button variant="secondary" icon="share" onPress={() => setDialog('share')}>
                {t('share')}
              </Button>
              {note.status === 'ready' ? (
                <Button variant="ghost" icon="edit" onPress={() => setDialog('edit')}>
                  {t('edit')}
                </Button>
              ) : null}
              {!busy && note.transcript ? (
                <Button variant="ghost" icon="refresh" onPress={() => setDialog('regenerate')}>
                  {t('regenerate')}
                </Button>
              ) : null}
            </>
          ) : null}
        </Stack>
      }
    >
      <Stack gap="lg">
        <StatusBanner note={note} />
        {note.status === 'ready' ? <NoteBody note={note} /> : null}
      </Stack>
      {dialog === 'edit' ? <EditDialog note={note} onClose={() => setDialog(null)} /> : null}
      {dialog === 'regenerate' ? <RegenerateDialog note={note} onClose={() => setDialog(null)} /> : null}
      {dialog === 'share' ? <ShareDialog note={note} onClose={() => setDialog(null)} /> : null}
    </Page>
  )
}
