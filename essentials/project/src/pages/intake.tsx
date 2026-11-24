import { useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, EmptyState, Form, List, ListItem, Page, Select, TextField, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { INTAKE_STATUSES, type IntakeStatus, type KeyedTask, type Space, type Stage } from '../../shared/project'
import { useT, type Key } from '../i18n'
import { attempt, stageOptions } from '../project'

const STATUS_KEYS: Record<IntakeStatus, Key> = { pending: 'intakePending', snoozed: 'intakeSnoozed', declined: 'intakeDeclined', duplicate: 'intakeDuplicate' }

type Decision = { id: string; kind: 'accept' | 'snooze' | 'duplicate'; stage: string; until: string; of: string }

export function IntakePage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const navigate = useNavigate()
  const id = params.id ?? ''
  const [status, setStatus] = useState<IntakeStatus>('pending')
  const [asking, setAsking] = useState<{ title: string; description: string } | null>(null)
  const [decision, setDecision] = useState<Decision | null>(null)
  const data = useReadAction<{ space: Space; tasks: KeyedTask[] }>(app, 'listRequests', { space: id, status }, { collections: ['tasks'] })
  const stages = useCollection(app, 'stages', { where: { space: id }, orderBy: { field: 'position', direction: 'asc' }, limit: 50 }).items as unknown as Stage[]
  const submit = useAction(app, 'submitRequest')
  const triage = useAction(app, 'triageRequest')
  const space = data.data?.space
  const send = () => asking?.title.trim() && void attempt(submit.run({ space: id, title: asking.title, ...(asking.description ? { description: asking.description } : {}) }), t).then((ok) => ok && setAsking(null))
  const decide = () => {
    if (!decision) return
    const extra = decision.kind === 'accept' ? (decision.stage ? { stage: decision.stage } : {}) : decision.kind === 'snooze' ? { until: decision.until } : { of: decision.of }
    void attempt(triage.run({ id: decision.id, decision: decision.kind, ...extra }), t).then((ok) => ok && setDecision(null))
  }
  const locked = !space || !!space.archived
  return (
    <Page
      width="full"
      bar
      title={t('intake')}
      subtitle={space?.name}
      breadcrumbs={space ? [{ label: t('spaces'), path: '/spaces' }, { label: space.name, path: `/spaces/${space.id}` }] : undefined}
      views={INTAKE_STATUSES.map((s) => ({ value: s, label: t(STATUS_KEYS[s]) }))}
      view={status}
      onViewChange={(v) => setStatus(v as IntakeStatus)}
      actions={locked ? null : <Button size="sm" variant="primary" icon="add" onPress={() => setAsking({ title: '', description: '' })}>{t('sendRequest')}</Button>}
    >
      {!data.loading && !data.data?.tasks.length ? <EmptyState icon="check" title={t('noRequests')} description={t('noRequestsText')} /> : null}
      <List>
        {(data.data?.tasks ?? []).map(({ task, key }) => (
          <ListItem
            key={task.id}
            title={task.title}
            subtitle={[key, task.snoozedUntil && status === 'snoozed' ? task.snoozedUntil : ''].filter(Boolean).join(' · ')}
            person={task.author ?? undefined}
            preview={task.description ?? undefined}
            menu={
              locked || status === 'duplicate'
                ? undefined
                : [
                    { id: 'accept', label: t('intakeAccept'), icon: 'check' },
                    ...(status !== 'declined' ? [{ id: 'decline', label: t('intakeDecline'), icon: 'trash' as const }] : []),
                    { id: 'snooze', label: t('intakeSnooze'), icon: 'calendar' },
                    { id: 'duplicate', label: t('intakeMarkDuplicate'), icon: 'copy' },
                  ]
            }
            onMenuSelect={(action) =>
              action === 'decline'
                ? void attempt(triage.run({ id: task.id, decision: 'decline' }), t)
                : setDecision({ id: task.id, kind: action as Decision['kind'], stage: '', until: '', of: '' })
            }
            onPress={() => navigate(`/tasks/${task.id}`)}
          />
        ))}
      </List>
      <Dialog
        open={asking !== null}
        title={t('sendRequest')}
        onClose={() => setAsking(null)}
        actions={
          <>
            <Button onPress={() => setAsking(null)}>{t('cancel')}</Button>
            <Button variant="primary" disabled={!asking?.title.trim()} onPress={send}>
              {t('create')}
            </Button>
          </>
        }
      >
        <Form onSubmit={send}>
          <TextField label={t('title')} value={asking?.title ?? ''} onChange={(title) => asking && setAsking({ ...asking, title })} autoFocus required />
          <TextField label={t('description')} multiline value={asking?.description ?? ''} onChange={(description) => asking && setAsking({ ...asking, description })} />
        </Form>
      </Dialog>
      <Dialog
        open={decision !== null}
        title={decision ? t(decision.kind === 'accept' ? 'intakeAccept' : decision.kind === 'snooze' ? 'intakeSnooze' : 'intakeMarkDuplicate') : ''}
        onClose={() => setDecision(null)}
        actions={
          <>
            <Button onPress={() => setDecision(null)}>{t('cancel')}</Button>
            <Button variant="primary" disabled={(decision?.kind === 'snooze' && !decision.until) || (decision?.kind === 'duplicate' && !decision.of.trim())} onPress={decide}>
              {t('save')}
            </Button>
          </>
        }
      >
        {decision ? (
          <Form onSubmit={decide}>
            {decision.kind === 'accept' ? <Select label={t('stage')} value={decision.stage} options={stageOptions(stages)} placeholder={stages.find((s) => s.category === 'todo')?.name} onChange={(stage) => setDecision({ ...decision, stage })} /> : null}
            {decision.kind === 'snooze' ? <TextField label={t('intakeUntil')} type="date" value={decision.until} onChange={(until) => setDecision({ ...decision, until })} required /> : null}
            {decision.kind === 'duplicate' ? <TextField label={t('otherTask')} placeholder="DESK-12" value={decision.of} onChange={(of) => setDecision({ ...decision, of })} autoFocus required /> : null}
          </Form>
        ) : null}
      </Dialog>
    </Page>
  )
}
