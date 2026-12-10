import { useState } from 'react'
import { useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Chart, EmptyState, Grid, Page, Section, Skeleton, Stat, Table, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Filter, overview } from '../../shared/analytics'
import { isDate } from '../../shared/dates'
import { Filters, filterInput } from '../filters'
import { numbers, relationshipLabel, valueLabel } from '../format'
import { useHrNames } from '../hr-names'
import { Help } from '../help'
import { useT } from '../i18n'
import { useToday } from '../today'

type Overview = ReturnType<typeof overview> & { readable: number; onlySelf: boolean }

export function OverviewPage() {
  const named = useHrNames()
  const { t, locale } = useT()
  const f = numbers(locale)
  const today = useToday()
  // Empty means today: the server counts it in the company's zone.
  const [date, setDate] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>({})
  const { data, loading, error, refresh } = useReadAction<Overview>(app, 'analyticsOverview', { ...(date ? { date } : {}), ...filterInput(filter) }, { collections: [] })
  const day = <TextField type="date" size="sm" label={t('asOf')} value={date ?? today} onChange={(v) => isDate(v) && setDate(v)} />
  const refreshButton = <Button variant="ghost" icon="refresh" label={t('refresh')} onPress={() => void refresh()} />
  const actions = (
    <>
      <Help terms={['asOf', 'headcount', 'fte', 'withoutFte', 'hires', 'exits', 'turnover', 'tenure', 'joiningLeaving']} />
      {refreshButton}
    </>
  )

  if (loading && !data) {
    return (
      <Page title={t('overview')} actions={refreshButton}>
        <Skeleton lines={8} />
      </Page>
    )
  }
  if (error && !data) {
    return (
      <Page title={t('overview')} actions={refreshButton}>
        <Banner tone="danger">{t('loadFailed')}</Banner>
      </Page>
    )
  }
  if (!data || data.readable === 0 || data.onlySelf) {
    return (
      <Page title={t('overview')}>
        <EmptyState icon="chart" title={t('nothingToSee')} description={t(data?.onlySelf ? 'onlySelfHint' : 'nothingToSeeHint')} />
      </Page>
    )
  }
  const months = data.months.map((m) => f.month(m.month))
  return (
    <Page title={t('overview')} subtitle={t('overviewHint')} actions={actions} onRefresh={refresh}>
      <Filters value={filter} onChange={setFilter} actions={day} />
      <Grid columns={4} phoneColumns={2}>
        <Stat label={t('headcount')} value={f.n(data.headcount)} />
        <Stat label={t('fte')} value={f.n(data.fte)} />
        <Stat label={t('hires12')} value={f.n(data.hires)} />
        <Stat label={t('exits12')} value={f.n(data.exits)} />
        <Stat label={t('turnover12')} value={f.percent(data.turnover)} />
        <Stat label={t('tenure')} value={f.years(data.averageTenureYears)} />
        <Stat label={t('joiningSoon')} value={f.n(data.joining)} />
        <Stat label={t('leavingSoon')} value={f.n(data.leaving)} />
      </Grid>
      {data.withoutFte ? <Text tone="muted">{t('withoutFte', { n: data.withoutFte })}</Text> : null}
      <Section title={t('overTime')} description={t('overTimeHint')}>
        <Chart
          type="line"
          x={months}
          series={[
            { name: t('headcount'), values: data.months.map((m) => m.headcount) },
            { name: t('fte'), values: data.months.map((m) => m.fte) },
          ]}
          label={t('overTime')}
          xLabel={t('axisMonthEnd')}
          yLabel={t('axisPeopleFte')}
        />
      </Section>
      <Section title={t('movesOverTime')} description={t('movesOverTimeHint')}>
        <Chart
          type="bar"
          x={months}
          series={[
            { name: t('hires'), values: data.months.map((m) => m.hires) },
            { name: t('exits'), values: data.months.map((m) => m.exits) },
          ]}
          label={t('movesOverTime')}
          xLabel={t('month')}
          yLabel={t('axisPeople')}
        />
      </Section>
      <Grid columns={2}>
        <Section title={t('byTeam')} description={t('byTeamHint')}>
          <Table
            columns={[
              { key: 'group', label: t('team') },
              { key: 'headcount', label: t('headcount'), align: 'end' },
              { key: 'fte', label: t('fte'), align: 'end' },
            ]}
            rows={data.byTeam.map((g) => ({ id: g.key || 'none', group: valueLabel(t, 'team', g.key, g.label, named), headcount: f.n(g.headcount), fte: f.n(g.fte) }))}
          />
        </Section>
        <Section title={t('byRelationship')} description={t('byRelationshipHint')}>
          <Table
            columns={[
              { key: 'group', label: t('relationship') },
              { key: 'headcount', label: t('headcount'), align: 'end' },
            ]}
            rows={data.byRelationship.map((g) => ({ id: g.key || 'none', group: relationshipLabel(t, g.key, named), headcount: f.n(g.headcount) }))}
          />
        </Section>
      </Grid>
    </Page>
  )
}
