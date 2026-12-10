import { useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, EmptyState, Progress, Section, Select, Stack, useNavigate, type SurfaceObject } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Key } from '../../shared/strings'
import { attempt, useT } from '../i18n'
import type { RunDetail } from '../views'
import { StepsTable } from './runs'

/** HR starts an offboarding for an employment with a recorded exit and no run, with a template or the one its rules pick (§7.2). */
function Start({ employment, exitDate }: { employment: string; exitDate: string | null }) {
  const { t, tx, date } = useT()
  const templates = useCollection(app, 'templates', { limit: 200 })
  const start = useAction(app, 'startOffboarding')
  const [template, setTemplate] = useState('')
  return (
    <Stack direction="horizontal" gap="sm" align="end" wrap>
      <Select
        label={exitDate ? t('leavesOn', { date: date(exitDate) }) : t('offboarding')}
        value={template}
        options={[{ value: '', label: t('byRules') }, ...templates.items.filter((x) => !x.archived).map((x) => ({ value: x.id, label: tx(x.name) }))]}
        onChange={setTemplate}
      />
      <Button variant="primary" onPress={() => void attempt(t, () => start.run({ employment, ...(template ? { template } : {}) }))}>{t('startOffboarding')}</Button>
    </Stack>
  )
}

/** The Offboarding tab on HR Core's person page (ADR 0010): the person's runs the reader may see, which is only HR (offboarding) and the released leaver (O19). */
export function PersonTab({ object }: { object: SurfaceObject }) {
  const { t, date } = useT()
  const navigate = useNavigate()
  const res = useReadAction<{ items: RunDetail[]; startable: { ref: string; exitDate: string | null }[] }>(app, 'runsOf', object.ref ? { employee: object.ref } : null, { collections: ['runs', 'steps'] })
  const items = res.data?.items ?? []
  const startable = res.data?.startable ?? []
  if (!res.loading && !items.length && !startable.length) return <EmptyState icon="briefcase" title={t('noOffboarding')} description={t('noOffboardingHint')} />
  return (
    <Stack gap="md">
      {startable.map((e) => <Start key={e.ref} employment={e.ref} exitDate={e.exitDate} />)}
      {items.map(({ run, steps, dismissalReady }) => (
        <Section key={run.id} title={run.exit ? t('leavesOn', { date: date(run.exit) }) : t('offboarding')} description={t('tabRunHint')} actions={<Button variant="ghost" onPress={() => navigate(`/runs/${run.id}`)}>{t('open')}</Button>}>
          <Stack gap="sm">
            {run.state === 'open' ? (!dismissalReady && <Banner tone="warning" title={t('dismissalNotReady')} />) : <Banner tone="info" title={t(`run_${run.state}` as Key)} />}
            <Progress value={run.total ? Math.round((run.finished * 100) / run.total) : 100} label={`${run.finished}/${run.total}`} />
            <StepsTable steps={steps} />
          </Stack>
        </Section>
      ))}
    </Stack>
  )
}
