import { useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Button, Dialog, notify, Stack, TeamField, TextField } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import type { CoachBrief } from '../shared/coach'
import { errorText } from './errors'
import { useCoachT } from './i18n'

export function BriefDialog({ brief, onClose }: { brief: CoachBrief | null; onClose: () => void }) {
  const { t } = useCoachT()
  const save = useAction<{ id: string }>(app, 'saveBrief')
  const remove = useAction(app, 'deleteBrief')
  const [title, setTitle] = useState(brief?.title ?? '')
  const [teams, setTeams] = useState<string[]>(brief?.teams ?? [])
  const [facts, setFacts] = useState(brief?.facts ?? '')
  const [method, setMethod] = useState(brief?.method ?? '')
  const [mustAsk, setMustAsk] = useState((brief?.mustAsk ?? []).join('\n'))
  const [confirmDelete, setConfirmDelete] = useState(false)

  async function submit() {
    try {
      await save.run({
        ...(brief ? { id: brief.id } : {}),
        title: title.trim(),
        teams,
        facts,
        method,
        mustAsk: mustAsk
          .split('\n')
          .map((q) => q.trim())
          .filter(Boolean)
          .slice(0, 30),
      })
      void notify({ message: t('saved') })
      onClose()
    } catch (err) {
      void notify({ message: errorText(err, t('error')), tone: 'danger' })
    }
  }

  async function drop() {
    if (!brief) return
    try {
      await remove.run({ id: brief.id })
      void notify({ message: t('deleted') })
      onClose()
    } catch (err) {
      void notify({ message: errorText(err, t('error')), tone: 'danger' })
    }
  }

  return (
    <Dialog
      open
      size="lg"
      side="right"
      title={brief ? t('editBrief') : t('newBrief')}
      onClose={onClose}
      actions={
        <Stack direction="horizontal" gap="sm" justify={brief ? 'between' : 'end'}>
          {brief ? (
            <Button variant={confirmDelete ? 'danger' : 'ghost'} icon="trash" onPress={() => (confirmDelete ? void drop() : setConfirmDelete(true))}>
              {confirmDelete ? t('deleteBriefConfirm') : t('delete')}
            </Button>
          ) : null}
          <Stack direction="horizontal" gap="sm">
            <Button variant="secondary" onPress={onClose}>
              {t('cancel')}
            </Button>
            <Button variant="primary" disabled={!title.trim()} loading={save.loading} onPress={() => void submit()}>
              {t('save')}
            </Button>
          </Stack>
        </Stack>
      }
    >
      <Stack gap="md">
        <TextField label={t('title')} value={title} required autoFocus onChange={setTitle} />
        <TeamField label={t('teams')} description={t('teamsHint')} value={teams} onChange={setTeams} />
        <TextField label={t('facts')} description={t('factsHint')} value={facts} multiline onChange={setFacts} />
        <TextField label={t('method')} description={t('methodHint')} value={method} multiline onChange={setMethod} />
        <TextField label={t('mustAsk')} description={t('mustAskHint')} value={mustAsk} multiline onChange={setMustAsk} />
      </Stack>
    </Dialog>
  )
}
