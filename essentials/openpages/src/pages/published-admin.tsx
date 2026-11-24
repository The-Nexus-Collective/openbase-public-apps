import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Banner, EmptyState, List, ListItem, Page, Section, Switch, Text, useNavigate } from '@openbase/app-sdk/ui'
import { useState } from 'react'
import app from '../../openbase.app'
import { useStrings } from '../i18n'

type Listed = { page: string; slug: string; title: string; publisher: string; pages: number; indexed: boolean }

export function PublishedAdminPage() {
  const t = useStrings()
  const navigate = useNavigate()
  const list = useReadAction<{ pages: Listed[] }>(app, 'publishedPages', {}, { collections: ['publications', 'published'] })
  const rules = useReadAction<{ membersPublish: boolean; admin: boolean }>(app, 'publishSettings', {}, { collections: ['settings'] })
  const unpublish = useAction(app, 'unpublishPage')
  const save = useAction(app, 'setPublishSettings')
  const [error, setError] = useState<string | null>(null)
  const run = async (call: () => Promise<unknown>) => {
    setError(null)
    try {
      await call()
      await Promise.all([list.refresh(), rules.refresh()])
    } catch (err) {
      setError(err instanceof Error ? err.message : t.actionFailed)
    }
  }
  return (
    <Page title={t.managePublished} onRefresh={list.refresh}>
      {error ? <Banner tone="danger">{error}</Banner> : null}
      {list.error ? <Banner tone="danger">{t.adminsOnly}</Banner> : null}
      {rules.data?.admin ? (
        <Section>
          <Switch label={t.membersPublish} description={t.membersPublishHint} checked={rules.data.membersPublish} onChange={(on) => void run(() => save.run({ membersPublish: on }))} />
        </Section>
      ) : null}
      <Section title={t.onTheWeb}>
        {list.data?.pages.length ? (
          <List>
            {list.data.pages.map((p) => (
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
        ) : list.data ? (
          <EmptyState icon="globe" title={t.nothingPublished} />
        ) : (
          <Text tone="muted">{t.loading}</Text>
        )}
      </Section>
    </Page>
  )
}
