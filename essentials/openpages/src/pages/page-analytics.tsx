import { useState } from 'react'
import { usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Chart, List, ListItem, notify, Section, SegmentedControl, Select, Stack, Stat, Switch, Text } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { useCall } from '../call'
import type { Analytics, Span } from '../../server/analytics'
import { fill, useDate, useStrings } from '../i18n'
import { errorText } from '../shared'
import { aboutPages } from '../live-touches'

export function PageAnalytics({ page }: { page: string }) {
  const t = useStrings()
  const date = useDate()
  const [span, setSpan] = useState<Span>(30)
  const analytics = useReadAction<Analytics>(app, 'pageAnalytics', { page, days: span }, { collections: ['pageViews', 'pages', 'settings'], touches: (c) => c.collection === 'settings' || aboutPages([page])(c) })
  const setPage = useCall('setViewHistory')
  const setWorkspace = useCall('setWorkspaceViewHistory')
  const data = analytics.data
  const people = usePeople(app, { ids: [...(data?.people ?? []).map((p) => p.person), ...(data?.editors.recent ?? []).map((e) => e.person), ...(data?.editors.createdBy ? [data.editors.createdBy] : [])] })
  const run = async (call: () => Promise<unknown>) => {
    try {
      await call()
      await analytics.refresh()
    } catch (err) {
      void notify(errorText(err, t))
    }
  }
  if (!data) return analytics.error ? null : <Section title={t.pageViews}><Text tone="muted">{t.loading}</Text></Section>
  const shown = data.history.page && data.history.workspace
  return (
    <Section title={t.pageViews}>
      <Stack>
        <SegmentedControl
          label={t.pageViews}
          value={String(span)}
          options={[
            { value: '30', label: t.last30Days },
            { value: '90', label: t.last90Days },
          ]}
          onChange={(value) => setSpan(value === '90' ? 90 : 30)}
        />
        <Stack direction="horizontal">
          <Stat label={t.viewsCount} value={String(data.views)} />
          <Stat label={t.viewersCount} value={String(data.viewers)} />
        </Stack>
        <Chart
          type="bar"
          height={140}
          label={t.viewsPerDay}
          x={data.days.map((d) => d.day.slice(5))}
          series={[{ name: t.viewersCount, values: data.days.map((d) => d.viewers) }]}
        />
        {shown ? (
          data.people.length ? (
            <List>
              {data.people.map((p) => (
                <ListItem key={p.person} person={p.person} title={people.name(p.person)} subtitle={fill(t.viewedTimes, { n: p.days })} meta={date(p.at)} />
              ))}
            </List>
          ) : (
            <Text tone="muted">{t.noViews}</Text>
          )
        ) : (
          <Banner>{t.viewHistoryOff}</Banner>
        )}
        {shown && data.hidden ? <Text tone="muted" size="sm">{fill(data.hidden === 1 ? t.viewerHidden : t.viewersHidden, { n: data.hidden })}</Text> : null}
        <MyViewHistory />
        <Switch label={t.viewHistoryPage} description={t.viewHistoryPageHint} checked={data.history.page} disabled={!data.history.workspace} onChange={(on) => void run(() => setPage.run({ page, on }))} />
        {data.history.admin ? (
          <Switch label={t.viewHistoryWorkspace} description={t.viewHistoryWorkspaceHint} checked={data.history.workspace} onChange={(on) => void run(() => setWorkspace.run({ on }))} />
        ) : null}
      </Stack>
      <Section title={t.editorsSection}>
        <List>
          {data.editors.createdBy ? <ListItem person={data.editors.createdBy} title={people.name(data.editors.createdBy)} subtitle={t.createdByLabel} meta={data.editors.createdAt ? date(data.editors.createdAt) : undefined} /> : null}
          {data.editors.recent.map((e) => (
            <ListItem key={e.person} person={e.person} title={people.name(e.person)} subtitle={t.recentlyEditedBy} meta={date(e.at)} />
          ))}
        </List>
      </Section>
    </Section>
  )
}

export function MyViewHistory() {
  const t = useStrings()
  const mine = useReadAction<{ shown: boolean }>(app, 'myViewHistory', {}, { collections: ['viewerSettings'] })
  const set = useCall('setMyViewHistory')
  if (!mine.data) return null
  return (
    <Stack gap="xs">
    <Select
      label={t.myViewHistory}
      value={mine.data.shown ? 'allow' : 'deny'}
      options={[
        { value: 'allow', label: t.allowViewHistory },
        { value: 'deny', label: t.denyViewHistory },
      ]}
      onChange={(v) => void set.run({ shown: v === 'allow' }).then(() => mine.refresh(), (err: unknown) => void notify(errorText(err, t)))}
    />
    <Text tone="muted" size="sm">{t.myViewHistoryHint}</Text>
    </Stack>
  )
}
