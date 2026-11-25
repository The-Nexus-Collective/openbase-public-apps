import { useState } from 'react'
import { useAction, usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Chart, List, ListItem, notify, Section, SegmentedControl, Stack, Stat, Switch, Text } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Analytics, Span } from '../../server/analytics'
import { fill, useDate, useStrings } from '../i18n'
import { errorText } from '../shared'

export function PageAnalytics({ page }: { page: string }) {
  const t = useStrings()
  const date = useDate()
  const [span, setSpan] = useState<Span>(30)
  const analytics = useReadAction<Analytics>(app, 'pageAnalytics', { page, days: span }, { collections: ['pageViews', 'pages', 'settings'] })
  const setPage = useAction(app, 'setViewHistory')
  const setWorkspace = useAction(app, 'setWorkspaceViewHistory')
  const data = analytics.data
  const people = usePeople(app, { ids: (data?.people ?? []).map((p) => p.person) })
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
        <Switch label={t.viewHistoryPage} description={t.viewHistoryPageHint} checked={data.history.page} disabled={!data.history.workspace} onChange={(on) => void run(() => setPage.run({ page, on }))} />
        {data.history.admin ? (
          <Switch label={t.viewHistoryWorkspace} description={t.viewHistoryWorkspaceHint} checked={data.history.workspace} onChange={(on) => void run(() => setWorkspace.run({ on }))} />
        ) : null}
      </Stack>
    </Section>
  )
}
