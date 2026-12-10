import { useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, EmptyState, List, ListItem, notify, Page, Progress, Section, Stack, Switch, Tabs, Text, TextField, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { CoachBrief, CoachHome } from '../../shared/coach'
import { BriefDialog } from '../brief-dialog'
import { statusText, useCoachT } from '../i18n'
import { errorText } from '../errors'

type Tab = 'calls' | 'briefs' | 'notes' | 'settings'

export function CoachingPage() {
  const { t, locale } = useCoachT()
  const navigate = useNavigate()
  const home = useReadAction<CoachHome>(app, 'coachHome', {}, { collections: ['coachSessions', 'coachBriefs', 'coachNotes', 'coachSettings'] })
  const saveNotes = useAction(app, 'saveCoachNotes')
  const setOff = useAction(app, 'setCoachOff')
  const [tab, setTab] = useState<Tab>('calls')
  const [editing, setEditing] = useState<CoachBrief | 'new' | null>(null)
  const [notes, setNotes] = useState<string | null>(null)

  const data = home.data
  if (!data)
    return (
      <Page title={t('coaching')} icon="sparkles">
        <Progress label={t('starting')} />
      </Page>
    )

  const when = (iso: string) => new Date(iso).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

  async function storeNotes() {
    if (notes === null) return
    try {
      await saveNotes.run({ text: notes })
      void notify({ message: t('notesSaved') })
    } catch (err) {
      void notify({ message: errorText(err, t('error')), tone: 'danger' })
    }
  }

  return (
    <Page
      title={t('coaching')}
      icon="sparkles"
      actions={
        tab === 'briefs' ? (
          <Button variant="primary" icon="add" onPress={() => setEditing('new')}>
            {t('newBrief')}
          </Button>
        ) : undefined
      }
    >
      <Stack gap="lg">
        {data.off ? <Text tone="muted">{t('coachOff')}</Text> : null}
        <Tabs
          value={tab}
          onChange={(v) => setTab(v as Tab)}
          tabs={[
            { value: 'calls', label: t('sessions'), icon: 'history' },
            { value: 'briefs', label: t('briefs'), icon: 'file-text' },
            { value: 'notes', label: t('notes'), icon: 'pen' },
            ...(data.isAdmin ? [{ value: 'settings', label: t('settings'), icon: 'settings' }] : []),
          ]}
        />

        {tab === 'calls' ? (
          data.sessions.length ? (
            <List>
              {data.sessions.map((s) => (
                <ListItem
                  key={s.id}
                  icon="sparkles"
                  title={s.title}
                  subtitle={[when(s.startedAt), s.deal?.title, t('cards', { n: s.cards })].filter(Boolean).join(' · ')}
                  meta={statusText(t, s.status)}
                  onPress={() => navigate(`/r/${s.id}`)}
                />
              ))}
            </List>
          ) : (
            <EmptyState icon="sparkles" title={t('noSessions')} description={t('noSessionsText')} />
          )
        ) : null}

        {tab === 'briefs' ? (
          data.briefs.length ? (
            <List>
              {data.briefs.map((b) => (
                <ListItem
                  key={b.id}
                  icon="file-text"
                  title={b.title}
                  subtitle={b.mustAsk.length ? `${t('mustAsk')}: ${b.mustAsk.length}` : undefined}
                  meta={when(b.updatedAt)}
                  {...(b.canEdit ? { onPress: () => setEditing(b) } : {})}
                />
              ))}
            </List>
          ) : (
            <EmptyState icon="file-text" title={t('noBriefs')} description={t('noBriefsText')}>
              <Stack direction="horizontal" justify="center">
                <Button variant="primary" icon="add" onPress={() => setEditing('new')}>
                  {t('newBrief')}
                </Button>
              </Stack>
            </EmptyState>
          )
        ) : null}

        {tab === 'notes' ? (
          <Section title={t('notes')} description={t('notesHint')}>
            <Stack gap="sm">
              <TextField label={t('notes')} value={notes ?? data.notes} multiline onChange={setNotes} />
              <Stack direction="horizontal" justify="end">
                <Button variant="primary" disabled={notes === null || notes === data.notes} loading={saveNotes.loading} onPress={() => void storeNotes()}>
                  {t('save')}
                </Button>
              </Stack>
            </Stack>
          </Section>
        ) : null}

        {tab === 'settings' && data.isAdmin ? (
          <Section title={t('adminTitle')} description={t('adminText')}>
            <Switch
              label={t('adminOff')}
              checked={data.off}
              onChange={(off) => void setOff.run({ off }).catch((err: unknown) => notify({ message: errorText(err, t('error')), tone: 'danger' }))}
            />
          </Section>
        ) : null}
      </Stack>

      {editing ? <BriefDialog brief={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
    </Page>
  )
}

export function DeleteSessionDialog({ onConfirm, onClose }: { onConfirm: () => void; onClose: () => void }) {
  const { t } = useCoachT()
  return (
    <Dialog
      open
      size="sm"
      title={t('deleteSession')}
      description={t('deleteSessionConfirm')}
      onClose={onClose}
      actions={
        <Stack direction="horizontal" gap="sm" justify="end">
          <Button variant="secondary" onPress={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="danger" icon="trash" onPress={onConfirm}>
            {t('delete')}
          </Button>
        </Stack>
      }
    />
  )
}
