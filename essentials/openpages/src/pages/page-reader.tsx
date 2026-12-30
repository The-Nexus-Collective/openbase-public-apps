import { useEffect, useState } from 'react'
import type { FileRef, RecordOf } from '@openbase/app-sdk'
import { useClient } from '@openbase/app-sdk/react'
import { Breadcrumbs, Canvas, EmptyState, List, ListItem, Page, RichText, Section, Text, useNavigate } from '@openbase/app-sdk/ui'
import app, { type cells, type pages } from '../../openbase.app'
import type { ReaderMessage, ReaderProps } from '../canvas/reader'
import { useStrings } from '../i18n'
import { downloadFile } from './download'
import { readableMarkdown } from '../shared'

type PageRecord = RecordOf<typeof pages>
type Read = { page: PageRecord; path: PageRecord[]; children: PageRecord[]; rows: RecordOf<typeof cells>[]; files: FileRef[] } | 'missing'

const CHILDREN_SHOWN = 200
const ASSETS_SHOWN = 500

export function PageReader({ id, block = null }: { id: string; block?: string | null }) {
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
      col.list({ where: { parent: id, status: 'active', kind: { in: ['page', 'space', 'database', null] } }, orderBy: { field: 'position', direction: 'asc' }, limit: CHILDREN_SHOWN }).catch(() => []),
    ])
      .then(async ([page, path, children]) => [
        page,
        path,
        children,
        page?.kind === 'database' ? await client.collection('cells').list({ where: { database: id, status: 'active' }, orderBy: { field: 'position', direction: 'asc' }, limit: CHILDREN_SHOWN }).catch(() => []) : [],
        page?.content ? (await client.collection('assets').list({ where: { page: id }, limit: ASSETS_SHOWN }).catch(() => [])).map((a) => a.file) : [],
      ] as const)
      .then(
      ([page, path, children, rows, files]) => live && setRead(page && page.status === 'active' ? { page, path, children, rows, files } : 'missing'),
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
  const { page, path, children, rows, files } = read
  const content = page.kind !== 'database' && page.kind !== 'space' ? page.content ?? null : null
  return (
    <Page width={content ? 'full' : undefined} title={page.title} icon={page.kind === 'space' ? 'folder' : page.kind === 'database' ? 'sheet' : 'document'}>
      {path.length ? (
        <Breadcrumbs items={[...path.map((p) => ({ id: p.id, label: p.title })), { id: page.id, label: page.title }]} onSelect={(to) => navigate(`/pages/${to}`)} />
      ) : null}
      {page.summary ? (
        <Section>
          <Text tone="muted">{page.summary}</Text>
        </Section>
      ) : null}
      {content ? (
        <Canvas<ReaderProps, ReaderMessage>
          entry="reader"
          fill
          bare
          label={page.title}
          props={{ content, fullWidth: page.fullWidth ?? false, smallText: page.smallText ?? false, font: page.font ?? 'default', focus: block ? { block, at: 0 } : null }}
          files={[content, ...files]}
          onMessage={(message) => message.type === 'download' && void downloadFile(message.file, t)}
        />
      ) : page.body ? (
        <Section>
          <RichText value={readableMarkdown(page.body)} />
        </Section>
      ) : null}
      {rows.length ? (
        <Section title={t.rows}>
          <List>
            {rows.map((r) => (
              <ListItem key={r.id} icon="document" title={r.icon ? `${r.icon} ${r.title}` : r.title} onPress={() => navigate(`/pages/${r.page}`)} />
            ))}
          </List>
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
