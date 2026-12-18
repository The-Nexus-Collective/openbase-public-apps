import { useState } from 'react'
import { useAction, useClient, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Checkbox, Dialog, EmptyState, Page, PersonSelect, Progress, Properties, Property, Section, SegmentedControl, Stack, Table, Text, TextField, notify, saveFileDialog, useNavigate, useShellContext } from '@openbase/app-sdk/ui'
import type { FileRef } from '@openbase/app-sdk'
import app from '../../openbase.app'
import { localDay } from '../../shared/day'
import type { Key } from '../../shared/strings'
import { Help, NoPeople, usePeopleReady } from '../help'
import { attempt, useAccess, useT } from '../i18n'
import { legalBasis } from '../legal'
import type { RunDetail, RunView, StepView } from '../views'
import { HistorySection } from './history'
import { STATUS_TONE } from '../views'
import { OverviewTiles } from './reports'

/** The onboardings the reader may see (§8, O13): HR all, managers their reports'. */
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
    <Page title={t('onboardings')} subtitle={t('runsHint')} icon="briefcase" actions={<Help terms={res.data?.hr ? ['onboarding', 'overview', 'repeat'] : ['onboarding', 'repeat']} />}>
      <Stack gap="md">
        {res.data?.hr && <OverviewTiles />}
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
              { key: 'start', label: t('startDate'), width: 'sm' },
              { key: 'progress', label: t('progress'), width: 'sm' },
              { key: 'late', label: t('lateSteps'), width: 'sm' },
            ]}
            rows={runs.map((r) => ({ id: r.id, name: [r.name, r.guest && r.state === 'open' ? t('guestTag') : null, r.repeat ? t('repeatTag') : null].filter(Boolean).join(' · '), start: r.start ? date(r.start) : '', progress: `${r.finished}/${r.total}`, late: r.late || '' }))}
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

/**
 * Steps, each opening its page. With `person`, a column says whose onboarding each step belongs to (My tasks, where
 * steps of several new hires mix). A legal step shows its legal basis in words, never its code.
 */
export function StepsTable({ steps, person = false }: { steps: StepView[]; person?: boolean }) {
  const { t, tx, date } = useT()
  const navigate = useNavigate()
  return (
    <Table
      columns={[
        { key: 'name', label: t('step') },
        ...(person ? [{ key: 'person', label: t('newHire') }] : []),
        { key: 'due', label: t('due'), width: 'sm' },
        { key: 'status', label: t('status'), width: 'sm', type: 'badge', tones: Object.fromEntries(Object.entries(STATUS_TONE).map(([k, v]) => [t(`status_${k}` as Key), v])) },
        { key: 'people', label: t('responsible'), type: 'people' },
      ]}
      rows={steps.map((s) => ({
        id: s.id,
        name: [tx(s.name), s.legal ? t(legalBasis(s.legal)) : null, s.blocks ? t('blocksStart') : null].filter(Boolean).join(' · '),
        person: s.values?.name ?? '',
        due: s.due ? date(s.due) : '',
        status: t(`status_${s.status}` as Key),
        people: s.people,
      }))}
      rowPath="/steps/{id}"
      onRowPress={(id) => navigate(`/steps/${id}`)}
    />
  )
}

/** HR invites the new hire as a guest of their run before the start (O3); a guest run says since when. */
export function GuestInvite({ run }: { run: Pick<RunView, 'id' | 'state' | 'person' | 'guest' | 'invitedAt' | 'zone'> }) {
  const { t, date } = useT()
  const invite = useAction(app, 'inviteAsGuest')
  if (run.state !== 'open' || (run.person && !run.guest)) return null
  const press = () => void attempt(t, async () => { await invite.run({ run: run.id }); void notify({ message: t('guestInvited'), tone: 'success' }) })
  return run.guest ? (
    <Banner tone="info" title={run.invitedAt ? t('guestSince', { date: date(localDay(run.zone, new Date(run.invitedAt))) }) : t('guestInvited')}>
      <Button variant="ghost" icon="send" onPress={press}>{t('inviteAgain')}</Button>
    </Banner>
  ) : (
    <Banner tone="neutral" title={t('inviteGuest')}>
      <Stack gap="sm">
        <Text>{t('inviteGuestHint')}</Text>
        <Stack direction="horizontal" gap="xs" align="center">
          <Button variant="secondary" icon="send" onPress={press}>{t('inviteGuest')}</Button>
          <Help terms={['guest']} />
        </Stack>
      </Stack>
    </Banner>
  )
}

export function RunPage({ params }: { params: Record<string, string> }) {
  const { t, date } = useT()
  const { hr } = useAccess()
  const me = useShellContext().user?.id ?? null
  const res = useReadAction<RunDetail>(app, 'getRun', { run: params.id }, { collections: ['runs', 'steps'] })
  const close = useAction(app, 'closeRun')
  const setPeople = useAction(app, 'setRunPeople')
  const [closing, setClosing] = useState(false)
  const [reason, setReason] = useState('')
  const d = res.data
  if (!d) return <Page title={t('onboarding')} icon="briefcase">{!res.loading && <EmptyState icon="lock" title={t('runNotFound')} />}</Page>
  const { run } = d
  // Only HR and the new hire's manager name the buddy and mentor (setRunPeople); everyone else sees who they are.
  const mayName = hr || (!!me && run.supervisor === me)
  return (
    <Page title={run.repeat ? `${run.name} · ${t('repeatTag')}` : run.name} subtitle={run.start ? t('startsOn', { date: date(run.start) }) : undefined} icon="briefcase" actions={run.state === 'open' && !run.repeat ? <Help terms={['readyToStart']} /> : undefined}>
      <Stack gap="md">
        {run.state === 'open' && !run.repeat && (d.readyToStart ? <Banner tone="success" title={t('readyToStart')} /> : <Banner tone="warning" title={t('notReadyToStart')}>{t('notReadyHint', { n: d.blocking.length })}</Banner>)}
        {run.state !== 'open' && <Banner tone="info" title={t(`run_${run.state}` as Key)}>{run.reason === 'employment-ended' ? t('endedReason') : (run.reason ?? '')}</Banner>}
        <Progress value={run.total ? Math.round((run.finished * 100) / run.total) : 100} label={`${run.finished}/${run.total}`} />
        {hr && <GuestInvite run={run} />}
        <Section title={t('people')} description={t('peopleHint')} actions={<Help terms={['buddy']} />}>
          <Stack gap="sm">
            {mayName ? (
              <>
                <PersonSelect app={app} label={t('buddy')} value={run.buddy} disabled={run.state !== 'open'} onChange={(p) => void attempt(t, () => setPeople.run({ run: run.id, buddy: p || null, mentor: run.mentor }))} />
                <PersonSelect app={app} label={t('mentor')} value={run.mentor} disabled={run.state !== 'open'} onChange={(p) => void attempt(t, () => setPeople.run({ run: run.id, buddy: run.buddy, mentor: p || null }))} />
              </>
            ) : (
              <Properties>
                <Property label={t('buddy')} type="person" value={run.buddy ?? ''} placeholder={t('nobodyYet')} readOnly />
                <Property label={t('mentor')} type="person" value={run.mentor ?? ''} placeholder={t('nobodyYet')} readOnly />
              </Properties>
            )}
          </Stack>
        </Section>
        <Section title={t('steps', { count: d.steps.length })} description={t('runStepsHint')}>
          <StepsTable steps={d.steps} />
        </Section>
        {hr && run.history.length > 0 && <HistorySection run={run} steps={d.steps} />}
        {hr && run.state === 'open' && <PreviousEmployer run={run.id} country={run.country} />}
        {hr && run.state === 'open' && (
          <Stack direction="horizontal" gap="sm">
            <Button variant="secondary" onPress={() => setClosing(true)}>{t('closeRun')}</Button>
          </Stack>
        )}
        <Dialog
          open={closing}
          title={t('closeRun')}
          onClose={() => setClosing(false)}
          actions={<Button variant="primary" onPress={() => void attempt(t, async () => { await close.run({ run: run.id, reason: reason || null }); setClosing(false) })}>{t('closeRun')}</Button>}
        >
          <Stack gap="sm">
            <Text>{t('closeRunHint')}</Text>
            {d.legal.length > 0 && <Text>{t('legalOpenHint', { count: d.legal.length })}</Text>}
            <TextField label={t('reason')} multiline value={reason} onChange={setReason} />
          </Stack>
        </Dialog>
      </Stack>
    </Page>
  )
}

/**
 * The previous employer's leave for Leave (OD16, PL6, PL13): HR types the certificate's figures. The on-demand days and
 * the childcare days (art. 188 KP) exist only in Polish law, so only a Polish onboarding asks for them.
 */
function PreviousEmployer({ run, country }: { run: string; country: string | null }) {
  const { t } = useT()
  const send = useAction(app, 'recordPreviousLeave')
  const [v, setV] = useState({ leaveGranted: '', onDemandUsed: '', childcare188Used: '' })
  const num = (x: string) => (x.trim() ? Number(x.replace(',', '.')) : undefined)
  const poland = country === 'PL'
  return (
    <Section title={t('sendToLeave')} description={t('sendToLeaveHint')} actions={<Help terms={['previousLeave']} />}>
      <Stack direction="horizontal" gap="sm" align="end" wrap>
        <TextField label={t('previousLeave')} type="number" value={v.leaveGranted} onChange={(leaveGranted) => setV({ ...v, leaveGranted })} />
        {poland && <TextField label={t('onDemandUsed')} description={t('onDemandUsedHint')} type="number" value={v.onDemandUsed} onChange={(onDemandUsed) => setV({ ...v, onDemandUsed })} />}
        {poland && <TextField label={t('childcareUsed')} description={t('childcareUsedHint')} type="number" value={v.childcare188Used} onChange={(childcare188Used) => setV({ ...v, childcare188Used })} />}
        <Button variant="secondary" onPress={() => void attempt(t, () => send.run({ run, leaveGranted: num(v.leaveGranted), ...(poland ? { onDemandUsed: num(v.onDemandUsed), childcare188Used: num(v.childcare188Used) } : {}) }))}>{t('sendToLeave')}</Button>
      </Stack>
    </Section>
  )
}

/** The reader's open steps and their own onboarding (§2.2, §12.3). */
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
          <Section key={r.id} title={t('yourOnboarding')} description={t('yourOnboardingHint')}>
            <Progress value={r.total ? Math.round((r.finished * 100) / r.total) : 100} label={`${r.finished}/${r.total}`} />
            <Button variant="secondary" onPress={() => navigate(`/runs/${r.id}`)}>{t('open')}</Button>
          </Section>
        ))}
        {steps.length ? <StepsTable steps={steps} person /> : <EmptyState icon="check" title={t('noTasks')} description={t('noTasksHint')} />}
      </Stack>
    </Page>
  )
}

export function HomePage() {
  const { hr, loading } = useAccess()
  if (loading) return null
  return hr ? <RunsPage /> : <TasksPage />
}
