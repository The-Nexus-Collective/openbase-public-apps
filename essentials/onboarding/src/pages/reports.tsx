import { useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Button, EmptyState, Grid, Page, Section, Select, Stack, Stat, Table, Text, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Texts } from '../../engine'
import { attempt, useT } from '../i18n'

type Overview = { open: number; late: number; onTrack: number; beforeStart: number; firstWeeks: number; startingSoon: number; closedRecently: number }

/** HR's start page at a glance (§8): the counts, each opening the list or page behind it. */
export function OverviewTiles() {
  const { t } = useT()
  const navigate = useNavigate()
  const res = useReadAction<Overview>(app, 'overview', {}, { collections: ['runs'] })
  const o = res.data
  if (!o) return null
  return (
    <Stack gap="sm">
      <Grid columns={4} gap="sm">
        <Stat label={t('statOpen')} value={String(o.open)} hint={t('statOnTrack', { n: o.onTrack })} />
        <Stat label={t('statLate')} value={String(o.late)} tone={o.late ? 'warning' : undefined} />
        <Stat label={t('statBeforeStart')} value={String(o.beforeStart)} hint={t('statStartingSoon', { n: o.startingSoon })} />
        <Stat label={t('statFirstWeeks')} value={String(o.firstWeeks)} hint={t('statClosedRecently', { n: o.closedRecently })} />
      </Grid>
      <Stack direction="horizontal" gap="sm" wrap>
        <Button variant="secondary" icon="play" onPress={() => navigate('/start')}>{t('startOnboardings')}</Button>
        <Button variant="secondary" icon="bar-chart" onPress={() => navigate('/reports')}>{t('reports')}</Button>
        <Button variant="ghost" icon="settings" onPress={() => navigate('/setup')}>{t('setup')}</Button>
      </Stack>
    </Stack>
  )
}

type Hire = { employment: string; name: string; startDate: string; problem: 'unread' | 'noTemplate' | null }

/** Bulk start (§7.2): HR Core's new hires without an onboarding, picked from a list, with a template or the first that matches. */
export function StartPage() {
  const { t, tx, date } = useT()
  const res = useReadAction<{ items: Hire[] }>(app, 'hiresWithoutRun', {}, { collections: ['runs'] })
  const templates = useCollection(app, 'templates', { limit: 200 })
  const start = useAction<{ started: string[]; skipped: string[] }>(app, 'startOnboardings')
  const [selected, setSelected] = useState<string[]>([])
  const [template, setTemplate] = useState('')
  const [result, setResult] = useState<{ started: number; skipped: number } | null>(null)
  const hires = res.data?.items ?? []
  return (
    <Page title={t('startOnboardings')} icon="play">
      <Stack gap="md">
        {result && <Text>{t('startedResult', { started: result.started, skipped: result.skipped })}</Text>}
        {hires.length ? (
          <>
            <Stack direction="horizontal" gap="sm" align="end" wrap>
              <Select label={t('template')} value={template} options={[{ value: '', label: t('templateFirstMatch') }, ...templates.items.filter((x) => !x.archived).map((x) => ({ value: x.id, label: tx(x.name) }))]} onChange={setTemplate} />
              <Button
                variant="primary"
                icon="play"
                disabled={!selected.length}
                onPress={() =>
                  void attempt(t, async () => {
                    const out = await start.run({ employments: selected, ...(template ? { template } : {}) })
                    setResult({ started: out.started.length, skipped: out.skipped.length })
                    setSelected([])
                  })
                }
              >
                {t('startSelected', { n: selected.length })}
              </Button>
            </Stack>
            <Table
              columns={[
                { key: 'name', label: t('person') },
                { key: 'start', label: t('startDate'), width: 'sm' },
                { key: 'why', label: t('notStartedBecause') },
              ]}
              rows={hires.map((h) => ({ id: h.employment, name: h.name, start: date(h.startDate), why: h.problem ? t(`missed_${h.problem}`) : '' }))}
              selectable
              selected={selected}
              onSelectionChange={setSelected}
            />
          </>
        ) : (
          !res.loading && <EmptyState icon="users" title={t('noHiresWithoutRun')} />
        )}
      </Stack>
    </Page>
  )
}

type StepRow = { template: string | null; key: string; name: Texts; total: number; done: number; skipped: number; open: number; late: number; doneLate: number; avgDays: number | null }
type Report = { steps: StepRow[]; groups: { group: string; late: number }[]; people: { person: string; late: number }[] }

/** Step reports (§8): which steps run late, by template, group and person. */
export function ReportsPage() {
  const { t, tx } = useT()
  const templates = useCollection(app, 'templates', { limit: 200 })
  const groups = useCollection(app, 'groups', { limit: 200 })
  const [template, setTemplate] = useState('')
  const res = useReadAction<Report>(app, 'stepReport', template ? { template } : {}, { collections: ['steps', 'runs'] })
  const names = new Map(templates.items.map((x) => [x.id, tx(x.name)]))
  const groupNames = new Map(groups.items.map((g) => [g.id, tx(g.name)]))
  const r = res.data
  const num = (n: number | null) => (n === null ? '—' : String(n))
  return (
    <Page title={t('reports')} icon="bar-chart">
      <Stack gap="md">
        <Select label={t('template')} value={template} options={[{ value: '', label: t('allTemplates') }, ...templates.items.map((x) => ({ value: x.id, label: tx(x.name) }))]} onChange={setTemplate} />
        <Section title={t('reportSteps')}>
          {r?.steps.length ? (
            <Table
              columns={[
                { key: 'step', label: t('step') },
                { key: 'template', label: t('template') },
                { key: 'total', label: t('reportTotal'), width: 'sm' },
                { key: 'done', label: t('reportDone'), width: 'sm' },
                { key: 'late', label: t('reportLate'), width: 'sm' },
                { key: 'doneLate', label: t('reportDoneLate'), width: 'sm' },
                { key: 'avgDays', label: t('reportAvgDays'), width: 'sm' },
              ]}
              rows={r.steps.map((s) => ({ id: `${s.template ?? ''}:${s.key}`, step: tx(s.name), template: s.template ? (names.get(s.template) ?? '') : t('noTemplate'), total: String(s.total), done: `${s.done} / ${s.skipped}`, late: String(s.late), doneLate: String(s.doneLate), avgDays: num(s.avgDays) }))}
            />
          ) : (
            <EmptyState icon="bar-chart" title={t('reportEmpty')} />
          )}
        </Section>
        <Section title={t('reportLateByGroup')}>
          {r?.groups.length ? <Table columns={[{ key: 'group', label: t('group') }, { key: 'late', label: t('reportLate'), width: 'sm' }]} rows={r.groups.map((g) => ({ id: g.group, group: groupNames.get(g.group) ?? '', late: String(g.late) }))} /> : <Text tone="muted">{t('reportNoneLate')}</Text>}
        </Section>
        <Section title={t('reportLateByPerson')}>
          {r?.people.length ? <Table columns={[{ key: 'person', label: t('person'), type: 'people' }, { key: 'late', label: t('reportLate'), width: 'sm' }]} rows={r.people.map((p) => ({ id: p.person, person: [p.person], late: String(p.late) }))} /> : <Text tone="muted">{t('reportNoneLate')}</Text>}
        </Section>
      </Stack>
    </Page>
  )
}
