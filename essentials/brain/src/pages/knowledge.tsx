import { useState } from 'react'
import { useCollection, useSearch } from '@openbase/app-sdk/react'
import { Button, EmptyState, List, ListItem, Page, TextField, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { useDate, useStrings } from '../i18n'

type Status = 'active' | 'archived'

export function KnowledgePage() {
  const t = useStrings()
  const date = useDate()
  const navigate = useNavigate()
  const [status, setStatus] = useState<Status>('active')
  const [query, setQuery] = useState('')
  const pages = useCollection(app, 'topics', { where: { status }, orderBy: { field: 'updatedAt', direction: 'desc' }, limit: 200 })
  const search = useSearch(app, 'topics', query.trim() ? { semantic: query.trim(), where: { status }, limit: 30 } : null)
  const searching = query.trim().length > 0
  const items = searching ? search.hits.map((h) => h.record) : pages.items
  const loading = searching ? search.loading : pages.loading

  return (
    <Page
      title={t.knowledge}
      subtitle={t.knowledgeSubtitle}
      icon="layers"
      onRefresh={pages.refresh}
      views={[
        { value: 'active', label: t.active },
        { value: 'archived', label: t.archived },
      ]}
      view={status}
      onViewChange={(v) => setStatus(v === 'archived' ? 'archived' : 'active')}
      actions={
        <Button variant="primary" icon="add" onPress={() => navigate('/upload')}>
          {t.upload}
        </Button>
      }
    >
      <TextField label={t.searchPages} description={t.searchHint} value={query} onChange={setQuery} placeholder={t.searchPages} />
      {!loading && items.length === 0 ? (
        searching ? (
          <EmptyState icon="search" title={t.noResults} />
        ) : (
          <EmptyState icon="layers" title={t.noPages} description={t.noPagesHint} />
        )
      ) : (
        <List>
          {items.map((p) => (
            <ListItem
              key={p.id}
              icon={p.shared ? 'document' : 'lock'}
              title={p.title}
              subtitle={p.summary ?? undefined}
              meta={date(p.updatedAt)}
              quiet={p.status === 'archived'}
              onPress={() => navigate(`/topics/${p.id}`)}
            />
          ))}
        </List>
      )}
    </Page>
  )
}
