import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Grid, List, ListItem, notify, Page, Section, Stat, Text, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { JobsResult, UpdatesResult } from '../../server/index'
import { useDate, useStrings } from '../i18n'
import { errorText } from '../shared'

export function JobsPage() {
  const t = useStrings()
  const date = useDate()
  const jobs = useReadAction<JobsResult>(app, 'jobs', {}, { collections: ['contributions', 'pages'] })
  const changes = useReadAction<UpdatesResult>(app, 'updates', { limit: 25 }, { collections: ['revisions', 'pages'] })
  const reprocess = useAction(app, 'reprocess')
  const navigate = useNavigate()
  const data = jobs.data

  const again = async (id: string) => {
    try {
      await reprocess.run({ id })
      await jobs.refresh()
    } catch (err) {
      void notify(errorText(err, t))
    }
  }

  return (
    <Page title={t.jobs} subtitle={t.jobsSubtitle} icon="clock" onRefresh={jobs.refresh}>
      {jobs.error ? <Banner tone="danger">{errorText(jobs.error, t)}</Banner> : null}
      <Grid columns={4}>
        <Stat label={t.pages} value={String(data?.pages.active ?? 0)} hint={`${data?.pages.archived ?? 0} ${t.archived}`} />
        <Stat label={t.status_pending} value={String(data?.counts.pending ?? 0)} tone={data?.counts.pending ? 'info' : 'neutral'} />
        <Stat label={t.status_processed} value={String((data?.counts.processed ?? 0) + (data?.counts.redundant ?? 0))} tone="success" />
        <Stat label={t.status_failed} value={String(data?.counts.failed ?? 0)} tone={data?.counts.failed ? 'danger' : 'neutral'} />
      </Grid>
      <Section title={t.waitingList}>
        {data?.pending.length ? (
          <List>
            {data.pending.map((c) => (
              <ListItem key={c.id} icon="clock" title={c.title} subtitle={t[`source_${c.sourceKind}`]} meta={date(c.at)} />
            ))}
          </List>
        ) : (
          <Text tone="muted">{t.nothingWaiting}</Text>
        )}
      </Section>
      <Section title={t.failedList}>
        {data?.failed.length ? (
          <List>
            {data.failed.map((c) => (
              <ListItem
                key={c.id}
                icon="x"
                title={c.title}
                subtitle={c.error ?? t[`source_${c.sourceKind}`]}
                meta={date(c.at)}
                menu={[{ id: 'reprocess', label: t.reprocess, icon: 'refresh' }]}
                onMenuSelect={() => void again(c.id)}
              />
            ))}
          </List>
        ) : (
          <Text tone="muted">{t.nothingFailed}</Text>
        )}
      </Section>
      <Section title={t.recentChanges}>
        {changes.data?.updates.length ? (
          <List>
            {changes.data.updates.map((u) => (
              <ListItem
                key={u.revision.id}
                icon="document"
                title={u.page.title}
                subtitle={u.revision.changeSummary ?? t[`kind_${u.revision.kind}`]}
                meta={date(u.revision.at)}
                onPress={() => navigate(`/pages/${u.page.id}`)}
              />
            ))}
          </List>
        ) : (
          <Text tone="muted">{t.noChanges}</Text>
        )}
      </Section>
    </Page>
  )
}
