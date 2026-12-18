import { useEffect, useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Button, Card, EmptyState, Form, Heading, Page, Section, Skeleton, Stack, Switch, Text, TextField, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { CRITERIA, DEFAULT_CATEGORY_WIDTH, type Criterion } from '../../shared/pay'
import type { Key } from '../../shared/strings'
import { Help, HowButton } from '../help'
import { attempt, useAccess, useT } from '../i18n'
import type { EvaluationData } from '../views'
import { LetterSettings } from './letter-settings'
import { RangeApps, type Transparency } from './transparency'

type SetupState = { people: boolean; catalog: boolean; payVisible: boolean; bands: boolean; evaluated: boolean; weights: boolean; categories: boolean; done: boolean }
type Step = { id: string; title: Key; need: Key; skip: Key; done: boolean; path: string | null; where?: Key; how?: { label: Key; text: Key } }

/** Settings: the setup checklist first, the app's own settings next, the connection to HR Core last (ui-rules 4, 7). */
export function SettingsPage() {
  const { t } = useT()
  const access = useAccess()
  const setup = useReadAction<SetupState>(app, 'setupState', access.hr ? {} : null, { collections: ['bands', 'evaluations', 'categories', 'settings', 'setup'] })
  const finish = useAction(app, 'finishSetup')
  if (access.loading) return <Page title={t('settings')}><Skeleton lines={6} /></Page>
  if (!access.hr) return <Page title={t('settings')}><EmptyState icon="lock" title={t('forHrTitle')} description={t('forHrHint')} /></Page>
  const s = setup.data
  return (
    <Page
      title={t('settings')}
      actions={s?.done ? <Button variant="secondary" icon="list" onPress={() => void attempt(t, () => finish.run({ done: false }))}>{t('setupShowAgain')}</Button> : undefined}
    >
      <Stack gap="lg">
        {s && !s.done ? <SetupChecklist state={s} /> : null}
        <WeightsSection />
        <Section title={t('payReadTitle')} description={t('payReadHint')} actions={<Help terms={['payRead']} />}>
          <Stack direction="horizontal" gap="sm" align="center">
            <Badge tone={s?.payVisible ? 'success' : 'warning'}>{t(s?.payVisible ? 'payReadYes' : 'payReadNo')}</Badge>
            <Text tone="muted">{t(s?.payVisible ? 'payReadYesHint' : 'payReadNoHint')}</Text>
          </Stack>
        </Section>
        <LetterSettings />
        <AnsweringSection />
        <RangeApps />
      </Stack>
    </Page>
  )
}

/**
 * What HR sets up in HR Compensation, in order, each with when it is needed and when to skip it, as HR Time has it.
 * Shown until HR marks the setup done; `finishSetup` keeps that for everyone. People in HR Core come first: without
 * them HR sets up bands and then sees nobody (HR Leave's first tester, 2026-12-18).
 */
function SetupChecklist({ state }: { state: SetupState }) {
  const { t } = useT()
  const navigate = useNavigate()
  const finish = useAction(app, 'finishSetup')
  const steps: Step[] = [
    { id: 'people', title: 'setup_people', need: 'setup_people_need', skip: 'setup_people_skip', done: state.people, path: null, how: { label: 'noPeopleHow', text: 'setup_people_where' } },
    { id: 'catalog', title: 'setup_catalog', need: 'setup_catalog_need', skip: 'setup_catalog_skip', done: state.catalog, path: null, where: 'setupInHrCore' },
    { id: 'pay', title: 'setup_pay', need: 'setup_pay_need', skip: 'setup_pay_skip', done: state.payVisible, path: null, where: 'setupInHrCore' },
    { id: 'bands', title: 'setup_bands', need: 'setup_bands_need', skip: 'setup_bands_skip', done: state.bands, path: '/bands' },
    { id: 'weights', title: 'setup_weights', need: 'setup_weights_need', skip: 'setup_weights_skip', done: state.weights, path: '/settings' },
    { id: 'evaluate', title: 'setup_evaluate', need: 'setup_evaluate_need', skip: 'setup_evaluate_skip', done: state.evaluated, path: '/evaluation' },
    { id: 'categories', title: 'setup_categories', need: 'setup_categories_need', skip: 'setup_categories_skip', done: state.categories, path: '/evaluation' },
  ]
  const count = steps.filter((s) => s.done).length
  return (
    <Card padding="lg">
      <Stack gap="md">
        <Stack direction="horizontal" align="center" justify="between" wrap>
          <Heading level={3}>{t('setupTitle')}</Heading>
          <Text tone="muted">{t('setupCount', { done: count, total: steps.length })}</Text>
        </Stack>
        <Text>{t('setupIntro')}</Text>
        {steps.map((s, i) => (
          <Stack key={s.id} direction="horizontal" align="start" justify="between" gap="md" wrap>
            <Stack gap="xs" grow>
              <Stack direction="horizontal" gap="sm" align="center" wrap>
                <Badge tone={s.done ? 'success' : 'neutral'}>{t(s.done ? 'setupDone' : 'setupToDo')}</Badge>
                <Text weight="medium">{`${i + 1}. ${t(s.title)}`}</Text>
              </Stack>
              <Text tone="muted" size="sm">{t(s.need)}</Text>
              <Text tone="muted" size="sm">{t(s.skip)}</Text>
            </Stack>
            {s.path ? (
              <Button variant="secondary" onPress={() => navigate(s.path!)}>{t('open')}</Button>
            ) : s.how ? (
              <HowButton variant="secondary" title={s.title} label={s.how.label} text={s.how.text} />
            ) : s.where ? (
              <Text tone="muted" size="sm">{t(s.where)}</Text>
            ) : null}
          </Stack>
        ))}
        <Stack direction="horizontal" justify="end">
          <Button variant="primary" icon="check" loading={finish.loading} onPress={() => void attempt(t, () => finish.run({ done: true }))}>{t('setupFinish')}</Button>
        </Stack>
      </Stack>
    </Card>
  )
}

/** The weights of the four criteria and how wide a suggested group of jobs is. */
function WeightsSection() {
  const { t } = useT()
  const data = useReadAction<EvaluationData>(app, 'evaluationData', {}, { collections: ['settings'] })
  const save = useAction(app, 'saveWeights')
  const [form, setForm] = useState<Record<Criterion | 'width', string>>({ skills: '25', effort: '25', responsibility: '25', conditions: '25', width: String(DEFAULT_CATEGORY_WIDTH) })
  useEffect(() => {
    const d = data.data
    if (d) setForm({ skills: String(d.weights.skills), effort: String(d.weights.effort), responsibility: String(d.weights.responsibility), conditions: String(d.weights.conditions), width: String(d.categoryWidth) })
  }, [data.data?.weights.skills, data.data?.weights.effort, data.data?.weights.responsibility, data.data?.weights.conditions, data.data?.categoryWidth])
  const sum = CRITERIA.reduce((s, c) => s + (Number(form[c]) || 0), 0)
  return (
    <Section title={t('weightsTitle')} description={t('weightsHint')} actions={<Help terms={['weights']} />}>
      <Form onSubmit={() => void attempt(t, () => save.run({ weights: Object.fromEntries(CRITERIA.map((c) => [c, Number(form[c])])), categoryWidth: Number(form.width) }))}>
        <Stack gap="md">
          {CRITERIA.map((c) => (
            <TextField key={c} label={t(`criterion_${c}` as Key)} description={t(`criterionHint_${c}` as Key)} type="number" min="0" max="100" step="5" suffix="%" value={form[c]} onChange={(v) => setForm((f) => ({ ...f, [c]: v }))} />
          ))}
          <Text tone={sum === 100 ? 'muted' : 'danger'}>{t('weightsSum', { sum })}</Text>
          <TextField label={t('groupWidth')} description={t('groupWidthHint')} type="number" min="2" max="50" step="1" value={form.width} onChange={(v) => setForm((f) => ({ ...f, width: v }))} />
          <Stack direction="horizontal" justify="end">
            <Button variant="primary" type="submit" disabled={sum !== 100} loading={save.loading}>{t('save')}</Button>
          </Stack>
        </Stack>
      </Form>
    </Section>
  )
}

/**
 * Who answers pay information requests per legal entity (§ 14(2) EntgTranspG): only German employers bound by or
 * applying a collective agreement may take answering over from the works council.
 */
function AnsweringSection() {
  const { t } = useT()
  const data = useReadAction<Transparency & { employerAnswers?: string[] }>(app, 'transparencyData', {}, { collections: ['answering'] })
  const save = useAction(app, 'saveAnswering')
  const entities = (data.data?.entities ?? []).filter((e) => e.country === 'DE' && e.collectiveBinding !== 'none')
  if (!entities.length) return null
  const on = new Set(data.data?.employerAnswers ?? [])
  return (
    <Section title={t('answeringTitle')} description={t('employerAnswersHint')}>
      <Stack gap="sm">
        {entities.map((e) => (
          <Switch key={e.ref} label={t('employerAnswersFor', { name: e.name })} checked={on.has(e.ref)} onChange={(v) => void attempt(t, () => save.run({ legalEntity: e.ref, employerAnswers: v }))} />
        ))}
      </Stack>
    </Section>
  )
}
