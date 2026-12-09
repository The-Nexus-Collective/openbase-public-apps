import { useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, EmptyState, Progress, Section, Select, Stack, useNavigate, type SurfaceObject } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Key } from '../../shared/strings'
import { Help } from '../help'
import { attempt, useAccess, useT } from '../i18n'
import { ANY, picked } from '../select'
import type { RunDetail } from '../views'
import { GuestInvite, StepsTable } from './runs'

/** HR starts an onboarding for an employment without one, with a template or the one its rules pick (§7.2). */
function Start({ employment, startDate }: { employment: string; startDate: string | null }) {
  const { t, tx, date } = useT()
  const templates = useCollection(app, 'templates', { limit: 200 })
  const start = useAction(app, 'startOnboarding')
  const [template, setTemplate] = useState(ANY)
  return (
    <Section title={t('startOnboarding')} description={startDate ? t('startTabHint', { date: date(startDate) }) : t('startTabHintNoDate')} actions={<Help terms={['template', 'rules']} />}>
      <Stack direction="horizontal" gap="sm" align="end" wrap>
        <Select
          label={t('template')}
          value={template}
          options={[{ value: ANY, label: t('byRules') }, ...templates.items.filter((x) => !x.archived).map((x) => ({ value: x.id, label: tx(x.name) }))]}
          onChange={setTemplate}
        />
        <Button variant="primary" onPress={() => void attempt(t, () => start.run({ employment, ...(picked(template) ? { template } : {}) }))}>{t('startOnboarding')}</Button>
      </Stack>
    </Section>
  )
}

/** The Onboarding tab on HR Core's person page (ADR 0010): the person's runs the reader may see. */
export function PersonTab({ object }: { object: SurfaceObject }) {
  const { t, date } = useT()
  const { hr } = useAccess()
  const navigate = useNavigate()
  const res = useReadAction<{ items: RunDetail[]; startable: { ref: string; startDate: string | null }[] }>(app, 'runsOf', object.ref ? { employee: object.ref } : null, { collections: ['runs', 'steps'] })
  const items = res.data?.items ?? []
  const startable = res.data?.startable ?? []
  if (!res.loading && !items.length && !startable.length) return <EmptyState icon="briefcase" title={t('noOnboarding')} description={t('noOnboardingHint')} />
  return (
    <Stack gap="md">
      {startable.map((e) => <Start key={e.ref} employment={e.ref} startDate={e.startDate} />)}
      {items.map(({ run, steps, readyToStart }) => (
        <Section
          key={run.id}
          title={run.start ? t('startsOn', { date: date(run.start) }) : t('onboarding')}
          description={t('tabRunHint')}
          actions={
            <Stack direction="horizontal" gap="xs" align="center">
              {run.state === 'open' && !run.repeat && <Help terms={['readyToStart']} />}
              <Button variant="ghost" onPress={() => navigate(`/runs/${run.id}`)}>{t('open')}</Button>
            </Stack>
          }
        >
          <Stack gap="sm">
            {run.state === 'open' ? (!readyToStart && !run.repeat && <Banner tone="warning" title={t('notReadyToStart')}>{t('notReadyTabHint')}</Banner>) : <Banner tone="info" title={t(`run_${run.state}` as Key)} />}
            <Progress value={run.total ? Math.round((run.finished * 100) / run.total) : 100} label={`${run.finished}/${run.total}`} />
            {hr && <GuestInvite run={run} />}
            <StepsTable steps={steps} />
          </Stack>
        </Section>
      ))}
    </Stack>
  )
}
