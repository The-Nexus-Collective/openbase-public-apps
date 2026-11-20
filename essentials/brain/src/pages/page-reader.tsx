import { useEffect, useState } from 'react'
import type { RecordOf } from '@openbase/app-sdk'
import { useClient } from '@openbase/app-sdk/react'
import { Breadcrumbs, EmptyState, List, ListItem, Page, RichText, Section, Text, useNavigate } from '@openbase/app-sdk/ui'
import app, { type pages } from '../../openbase.app'
import { useStrings } from '../i18n'
import { readableMarkdown } from '../shared'

type PageRecord = RecordOf<typeof pages>
type Read = { page: PageRecord; path: PageRecord[]; children: PageRecord[] } | 'missing'

const CHILDREN_SHOWN = 200

export function PageReader({ id }: { id: string }) {
  const t = useStrings()
  const navigate = useNavigate()
  const client = useClient(app)
  const [read, setRead] = useState<Read | null>(null)

  useEffect(() => {
    let live = true
    setRead(null)
    const col = client.collection('pages')
    void Promise.all([
      col.get(id),
      col.path(id).catch(() => []),
      col.list({ where: { parent: id, status: 'active' }, orderBy: { field: 'position', direction: 'asc' }, limit: CHILDREN_SHOWN }).catch(() => []),
    ]).then(
      ([page, path, children]) => live && setRead(page && page.status === 'active' ? { page, path, children } : 'missing'),
      () => live && setRead('missing'),
    )
    return () => {
      live = false
    }
  }, [client, id])

  if (read === null) return <Page title={t.page} />
  if (read === 'missing') {
    return (
      <Page title={t.page}>
        <EmptyState icon="lock" title={t.readerMissing} description={t.readerMissingHint} />
      </Page>
    )
  }
  const { page, path, children } = read
  return (
    <Page title={page.title} icon={page.kind === 'space' ? 'folder' : 'document'}>
      {path.length ? (
        <Breadcrumbs items={[...path.map((p) => ({ id: p.id, label: p.title })), { id: page.id, label: page.title }]} onSelect={(to) => navigate(`/pages/${to}`)} />
      ) : null}
      {page.summary ? (
        <Section>
          <Text tone="muted">{page.summary}</Text>
        </Section>
      ) : null}
      {page.body ? (
        <Section>
          <RichText value={readableMarkdown(page.body)} />
        </Section>
      ) : null}
      {children.length ? (
        <Section title={t.inside}>
          <List>
            {children.map((c) => (
              <ListItem key={c.id} icon="document" title={c.title} subtitle={c.summary || undefined} onPress={() => navigate(`/pages/${c.id}`)} />
            ))}
          </List>
        </Section>
      ) : null}
      <Text tone="muted">{t.readerShared}</Text>
    </Page>
  )
}
