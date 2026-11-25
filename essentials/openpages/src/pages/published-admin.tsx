import { useAction, usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Banner, EmptyState, Grid, List, ListItem, Page, Section, Stat, Switch, Text, useNavigate } from '@openbase/app-sdk/ui'
import { useState } from 'react'
import app from '../../openbase.app'
import type { PublicPagesResult } from '../../server/index'
import { fill, useDate, useStrings } from '../i18n'

export function PublishedAdminPage() {
  const t = useStrings()
  const navigate = useNavigate()
  const date = useDate()
  const people = usePeople(app)
  const overview = useReadAction<PublicPagesResult>(app, 'publicPages', {}, { collections: ['publications', 'published', 'forms', 'linkShares'] })
  const rules = useReadAction<{ membersPublish: boolean; admin: boolean }>(app, 'publishSettings', {}, { collections: ['settings'] })
  const unpublish = useAction(app, 'unpublishPage')
  const save = useAction(app, 'setPublishSettings')
  const [error, setError] = useState<string | null>(null)
  const run = async (call: () => Promise<unknown>) => {
    setError(null)
    try {
      await call()
      await Promise.all([overview.refresh(), rules.refresh()])
    } catch (err) {
      setError(err instanceof Error ? err.message : t.actionFailed)
    }
  }
  return (
    <Page title={t.publicPages} subtitle={t.publicPagesHint} onRefresh={overview.refresh}>
      {error ? <Banner tone="danger">{error}</Banner> : null}
      {overview.error ? <Banner tone="danger">{t.adminsOnly}</Banner> : null}
      {rules.data?.admin ? (
        <Section>
          <Switch label={t.membersPublish} description={t.membersPublishHint} checked={rules.data.membersPublish} onChange={(on) => void run(() => save.run({ membersPublish: on }))} />
        </Section>
      ) : null}
      {overview.data ? (
        <Grid columns={3}>
          <Stat label={t.onTheWeb} value={String(overview.data.published.length)} />
          <Stat label={t.publicForms} value={String(overview.data.forms.length)} />
          <Stat label={t.withShareLink} value={String(overview.data.links.length)} />
        </Grid>
      ) : null}
      <Section title={t.onTheWeb}>
        {overview.data?.published.length ? (
          <List>
            {overview.data.published.map((p) => (
              <ListItem
                key={p.page}
                icon="globe"
                title={p.title}
                subtitle={`/p/${p.slug}`}
                meta={p.pages > 1 ? `${p.pages}` : undefined}
                menu={[
                  { id: 'open', label: t.openPublished, icon: 'external' },
                  { id: 'unpublish', label: t.unpublish, icon: 'trash', tone: 'danger' },
                ]}
                onMenuSelect={(id) => (id === 'open' ? navigate(`/p/${p.slug}`) : void run(() => unpublish.run({ page: p.page })))}
              />
            ))}
          </List>
        ) : overview.data ? (
          <EmptyState icon="globe" title={t.nothingPublished} />
        ) : (
          <Text tone="muted">{t.loading}</Text>
        )}
      </Section>
      <Section title={t.publicForms}>
        {overview.data?.forms.length ? (
          <List>
            {overview.data.forms.map((f) => (
              <ListItem
                key={f.view}
                icon="edit"
                title={f.title}
                subtitle={f.open ? undefined : t.formNotTaking}
                menu={[
                  { id: 'open', label: t.openPublished, icon: 'external' },
                  { id: 'manage', label: t.manage, icon: 'settings' },
                ]}
                onMenuSelect={(id) => navigate(id === 'open' ? `/f/${f.view}` : `/pages/${f.database}`)}
                onPress={() => navigate(`/pages/${f.database}`)}
              />
            ))}
          </List>
        ) : overview.data ? (
          <EmptyState icon="edit" title={t.noPublicForms} />
        ) : null}
      </Section>
      <Section title={t.withShareLink} description={t.shareLinksSince}>
        {overview.data?.links.length ? (
          <List>
            {overview.data.links.map((l) => (
              <ListItem
                key={l.page}
                icon="link"
                title={l.title ?? t.pageNotShared}
                subtitle={[fill(t.linkCount, { n: l.links }), l.ends ? fill(t.linkUntil, { date: date(l.ends) }) : t.linkNoEnd, ...l.by.map((p) => people.name(p))].join(' · ')}
                {...(l.title ? { onPress: () => navigate(`/pages/${l.page}`), menu: [{ id: 'manage', label: t.manage, icon: 'settings' as const }], onMenuSelect: () => navigate(`/pages/${l.page}`) } : {})}
              />
            ))}
          </List>
        ) : overview.data ? (
          <EmptyState icon="link" title={t.noShareLinks} />
        ) : null}
      </Section>
    </Page>
  )
}
