import { useState } from 'react'
import { useAction, useClient, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Checkbox, Dialog, EmptyState, Page, Progress, Section, SegmentedControl, Stack, Table, Text, TextField, saveFileDialog, useNavigate } from '@openbase/app-sdk/ui'
import type { FileRef } from '@openbase/app-sdk'
import app from '../../openbase.app'
import type { Key } from '../../shared/strings'
import { Help, NoPeople, usePeopleReady } from '../help'
import { attempt, useAccess, useT } from '../i18n'
import { legalBasis } from '../legal'
import type { RunDetail, RunView, StepView } from '../views'
import { HistorySection } from './history'
import { STATUS_TONE } from '../views'
import { DismissalSection } from './dismissal'

/** The offboardings the reader may see (§8, O13, O19): HR all, the leaver their own once released. */
export function RunsPage() {
  const { t, date } = useT()
  const navigate = useNavigate()
  const [state, setState] = useState<'open' | 'closed' | 'cancelled'>('open')
  const [lateOnly, setLateOnly] = useState(false)
  const res = useReadAction<{ items: RunView[]; hr: boolean }>(app, 'listRuns', { state, ...(lateOnly ? { late: true } : {}) }, { collections: ['runs'] })
  const exporter = useAction<{ file: FileRef; rows: number }>(app, 'exportRuns')
  const client = useClient(app)
  const runs = res.data?.items ?? []
  // No runs is the usual quiet list; for HR, an empty HR Core is the likelier reason, and it says so.
  const hrCoreEmpty = usePeopleReady(Boolean(res.data?.hr) && !res.loading && runs.length === 0) === false
  return (
    <Page title={t('offboardings')} subtitle={t('runsHint')} icon="briefcase" actions={<Help terms={['offboarding']} />}>
      <Stack gap="md">
        <Stack direction="horizontal" gap="md" align="center" wrap>
          <SegmentedControl value={state} onChange={(v) => setState(v as typeof state)} options={(['open', 'closed', 'cancelled'] as const).map((s) => ({ value: s, label: t(`run_${s}` as Key) }))} />
          <Checkbox label={t('lateOnly')} checked={lateOnly} onChange={setLateOnly} />
          <Button
            variant="ghost"
            icon="download"
            onPress={() =>
              void attempt(t, async () => {
                const out = await exporter.run({ state, ...(lateOnly ? { late: true } : {}) })
                const target = out ? await saveFileDialog({ name: out.file.name }) : null
                if (out && target) await client.files.save(await client.files.download(out.file.id), target)
              })
            }
          >
            {t('export')}
          </Button>
        </Stack>
        {runs.length ? (
          <Table
            columns={[
              { key: 'name', label: t('person') },
              { key: 'exit', label: t('exitDate'), width: 'sm' },
              { key: 'released', label: t('releasedColumn'), width: 'sm' },
              { key: 'progress', label: t('progress'), width: 'sm' },
              { key: 'late', label: t('late'), width: 'sm' },
            ]}
            rows={runs.map((r) => ({ id: r.id, name: r.name, exit: r.exit ? date(r.exit) : '', released: r.released ? t('yes') : t('no'), progress: `${r.finished}/${r.total}`, late: r.late || '' }))}
            rowPath="/runs/{id}"
            onRowPress={(id) => navigate(`/runs/${id}`)}
          />
        ) : hrCoreEmpty ? (
          <NoPeople />
        ) : (
          <EmptyState icon="briefcase" title={t('noRuns')} description={res.data?.hr ? t('noRunsHint') : t('noRunsMemberHint')} />
        )}
      </Stack>
    </Page>
  )
}

/** The steps of one run in order, each opening its page. A legal step shows its legal basis in words, never its code. */
export function StepsTable({ steps }: { steps: StepView[] }) {
  const { t, tx, date } = useT()
  const navigate = useNavigate()
  return (
    <Table
      columns={[
        { key: 'name', label: t('step') },
        { key: 'due', label: t('due'), width: 'sm' },
        { key: 'status', label: t('status'), width: 'sm', type: 'badge', tones: Object.fromEntries(Object.entries(STATUS_TONE).map(([k, v]) => [t(`status_${k}` as Key), v])) },
        { key: 'people', label: t('responsible'), type: 'people' },
      ]}
      rows={steps.map((s) => {
        const name = tx(s.name)
        // Some step names already carry their basis, e.g. "Told to register as job-seeking (§ 2 SGB III)".
        const basis = s.legal ? t(legalBasis(s.legal)) : null
        return {
          id: s.id,
          name: [name, basis && !name.includes(basis) ? basis : null, s.blocks ? t('blocksDismissal') : null].filter(Boolean).join(' · '),
          due: s.due ? date(s.due) : '',
          status: t(`status_${s.status}` as Key),
          people: s.people,
        }
      })}
      rowPath="/steps/{id}"
      onRowPress={(id) => navigate(`/steps/${id}`)}
    />
  )
}

export function RunPage({ params }: { params: Record<string, string> }) {
  const { t, date } = useT()
  const { hr } = useAccess()
  const res = useReadAction<RunDetail>(app, 'getRun', { run: params.id }, { collections: ['runs', 'steps'] })
  const close = useAction(app, 'closeRun')
  const cancel = useAction(app, 'cancelRun')
  const release = useAction(app, 'releaseRun')
  const notice = useAction(app, 'setNotice')
  const [ending, setEnding] = useState<'close' | 'cancel' | null>(null)
  const [reason, setReason] = useState('')
  const d = res.data
  if (!d) return <Page title={t('offboarding')} icon="briefcase">{!res.loading && <EmptyState icon="lock" title={t('runNotFound')} />}</Page>
  const { run } = d
  const open = run.state === 'open'
  return (
    <Page title={run.name} subtitle={run.exit ? t('leavesOn', { date: date(run.exit) }) : undefined} icon="briefcase">
      <Stack gap="md">
        {open && run.withdrawn && <Banner tone="warning" title={t('withdrawnBanner')}>{hr ? t('withdrawnHint') : ''}</Banner>}
        {open && hr && !run.released && (
          <Stack gap="sm">
            <Banner tone="info" title={t('notReleased')}>{t('releaseHint')}</Banner>
            <Stack direction="horizontal" gap="xs" align="center">
              <Button variant="primary" onPress={() => void attempt(t, () => release.run({ run: run.id }))}>{t('release')}</Button>
              <Help terms={['release']} />
            </Stack>
          </Stack>
        )}
        {open && d.blocking.length > 0 && <Banner tone="warning" title={t('dismissalNotReady')}>{t('dismissalHint', { n: d.blocking.length })}</Banner>}
        {!open && <Banner tone="info" title={t(`run_${run.state}` as Key)}>{run.reason ?? ''}</Banner>}
        <Progress value={run.total ? Math.round((run.finished * 100) / run.total) : 100} label={`${run.finished}/${run.total}`} />
        {hr && (
          <Section title={t('dates')} description={t('datesHint')} actions={<Help terms={['noticeOn']} />}>
            <Stack direction="horizontal" gap="sm" align="end" wrap>
              {run.lastWorkingDay && <Text>{`${t('lastWorkingDay')}: ${date(run.lastWorkingDay)}`}</Text>}
              <TextField label={t('noticeOn')} type="date" value={run.noticeOn ?? ''} disabled={!open} onChange={(v) => void attempt(t, () => notice.run({ run: run.id, on: v || null }))} />
            </Stack>
          </Section>
        )}
        {hr && (open || run.dismissal) && <DismissalSection run={run} />}
        <Section title={t('steps', { count: d.steps.length })} description={t('runStepsHint')}>
          <StepsTable steps={d.steps} />
        </Section>
        {hr && run.history.length > 0 && <HistorySection run={run} steps={d.steps} />}
        {hr && open && (
          <Stack direction="horizontal" gap="sm">
            <Button variant="secondary" onPress={() => setEnding('close')}>{t('closeRun')}</Button>
            <Button variant="ghost" onPress={() => setEnding('cancel')}>{t('cancelRun')}</Button>
          </Stack>
        )}
        <Dialog
          open={ending !== null}
          title={ending === 'cancel' ? t('cancelRun') : t('closeRun')}
          onClose={() => setEnding(null)}
          actions={
            <Button
              variant="primary"
              onPress={() =>
                void attempt(t, async () => {
                  if (ending === 'cancel') await cancel.run({ run: run.id, reason })
                  else await close.run({ run: run.id, reason: reason || null })
                  setEnding(null)
                })
              }
            >
              {ending === 'cancel' ? t('cancelRun') : t('closeRun')}
            </Button>
          }
        >
          <Stack gap="sm">
            {ending === 'close' && d.legal.length > 0 && <Text>{t('legalOpenHint', { count: d.legal.length })}</Text>}
            <TextField label={t('reason')} multiline value={reason} onChange={setReason} />
          </Stack>
        </Dialog>
      </Stack>
    </Page>
  )
}

/** The reader's open steps and their own offboarding once HR released it (§2.2, O19). */
export function TasksPage() {
  const { t } = useT()
  const navigate = useNavigate()
  const res = useReadAction<{ steps: StepView[]; own: RunView[] }>(app, 'myTasks', {}, { collections: ['steps', 'runs'] })
  const steps = res.data?.steps ?? []
  const own = res.data?.own ?? []
  return (
    <Page title={t('myTasks')} subtitle={t('tasksHint')} icon="check">
      <Stack gap="md">
        {own.map((r) => (
          <Section key={r.id} title={t('yourOffboarding')} description={t('yourOffboardingHint')}>
            <Progress value={r.total ? Math.round((r.finished * 100) / r.total) : 100} label={`${r.finished}/${r.total}`} />
            <Button variant="secondary" onPress={() => navigate(`/runs/${r.id}`)}>{t('open')}</Button>
          </Section>
        ))}
        {steps.length ? <StepsTable steps={steps} /> : <EmptyState icon="check" title={t('noTasks')} description={t('noTasksHint')} />}
      </Stack>
    </Page>
  )
}

export function HomePage() {
  const { hr, loading } = useAccess()
  if (loading) return null
  return hr ? <RunsPage /> : <TasksPage />
}
