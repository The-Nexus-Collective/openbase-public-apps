import { useState } from 'react'
import { useReadAction } from '@openbase/app-sdk/react'
import { Badge, Button, EmptyState, List, ListItem, Page, Stack, TextField, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { fill, useFormat, useStrings } from '../i18n'
import { statusTone, type Summary, type View } from '../model'
import { CreateDialog } from './create'

const VIEWS = ['toSign', 'all', 'drafts', 'sent', 'completed', 'ended'] as const

export function DocumentList({ view, query }: { view: View; query: string }) {
  const t = useStrings()
  const f = useFormat()
  const navigate = useNavigate()
  const { data, loading } = useReadAction<{ items: Summary[] }>(app, 'listDocuments', { view, ...(query.trim() ? { query: query.trim() } : {}) }, { collections: ['documents', 'signers'] })
  const items = data?.items ?? []
  if (!items.length && !loading) {
    if (view === 'templates') return <EmptyState title={t.home.templatesEmpty} description={t.home.templatesText} icon="copy" />
    return <EmptyState title={t.home.empty} description={view === 'toSign' ? t.home.emptyToSign : t.home.emptyText} icon="pen" />
  }
  return (
    <List>
      {items.map((d) => (
        <ListItem
          key={d.id}
          title={d.title}
          icon={d.kind === 'template' ? 'copy' : 'document'}
          subtitle={d.kind === 'template' ? t.status.template : [t.status[d.status], d.status === 'sent' ? fill(t.home.progress, { signed: d.signed, total: d.signers }) : null].filter(Boolean).join(' · ')}
          meta={f.day(d.completedAt ?? d.sentAt ?? d.updatedAt)}
          unread={!!d.myTurn}
          actions={d.myTurn ? <Badge tone="info">{t.home.yourTurn}</Badge> : d.kind === 'document' && d.status !== 'sent' && d.status !== 'draft' ? <Badge tone={statusTone(d.status)}>{t.status[d.status]}</Badge> : undefined}
          onPress={() => navigate(d.myTurn ? `/sign/${d.myTurn}` : `/documents/${d.id}`)}
        />
      ))}
    </List>
  )
}

export function HomePage() {
  const t = useStrings()
  const [view, setView] = useState<(typeof VIEWS)[number]>('all')
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState<'document' | null>(null)
  return (
    <Page
      title={t.titles.documents}
      views={VIEWS.map((v) => ({ value: v, label: t.home.views[v] }))}
      view={view}
      onViewChange={(v) => setView(v as (typeof VIEWS)[number])}
      actions={
        <Button variant="primary" icon="add" onPress={() => setCreating('document')}>
          {t.home.new}
        </Button>
      }
    >
      <Stack gap="md">
        <TextField placeholder={t.home.search} value={query} onChange={setQuery} size="sm" />
        <DocumentList view={view} query={query} />
      </Stack>
      <CreateDialog kind={creating} onClose={() => setCreating(null)} />
    </Page>
  )
}

export function TemplatesPage() {
  const t = useStrings()
  const [creating, setCreating] = useState<'template' | null>(null)
  return (
    <Page
      title={t.titles.templates}
      actions={
        <Button variant="primary" icon="add" onPress={() => setCreating('template')}>
          {t.home.newTemplate}
        </Button>
      }
    >
      <DocumentList view="templates" query="" />
      <CreateDialog kind={creating} onClose={() => setCreating(null)} />
    </Page>
  )
}
