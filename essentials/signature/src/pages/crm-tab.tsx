import { useEffect, useState } from 'react'
import type { FileRef } from '@openbase/app-sdk'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Button, DropTarget, EmptyState, Stack, Table, notify, useNavigate, type DropDetail, type SurfaceObject } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { fill, useFormat, useStrings } from '../i18n'
import { problem, type SubjectRequestRow, type SubjectRequestsPage } from '../model'
import { CreateDialog } from './create'

/** Minimal record surface for OpenCRM deals (`deal@2`) and organizations (`organization@1`). */
export function SubjectTab({ object }: { object: SurfaceObject }) {
  const t = useStrings()
  const f = useFormat()
  const navigate = useNavigate()
  const subject = object.ref ?? (object.type === 'record' ? object.id : null)
  const firstPage = useReadAction<SubjectRequestsPage>(
    app,
    'requestsForSubject',
    subject ? { subject } : null,
    { collections: ['documents', 'signers'] },
  )
  const fetchMore = useAction<SubjectRequestsPage>(app, 'requestsForSubject')
  const [extra, setExtra] = useState<SubjectRequestRow[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [dropped, setDropped] = useState<FileRef | null>(null)

  const closeCreate = () => {
    setCreating(false)
    setDropped(null)
  }

  const onDrop = (detail: DropDetail) => {
    if (!subject || detail.kind !== 'files' || !detail.files[0]) return
    setDropped(detail.files[0])
    setCreating(true)
  }

  useEffect(() => {
    setExtra([])
    setNextCursor(firstPage.data?.next ?? null)
  }, [subject, firstPage.data])

  const items = [...(firstPage.data?.items ?? []), ...extra]
  const loadMore = async () => {
    if (!subject || !nextCursor) return
    try {
      const page = await fetchMore.run({ subject, cursor: nextCursor })
      setExtra((prev) => [...prev, ...page.items])
      setNextCursor(page.next)
    } catch (err) {
      void notify(problem(err, t.common.error))
    }
  }

  const dialog = subject ? <CreateDialog kind={creating ? 'document' : null} subject={subject} initialUpload={dropped} onClose={closeCreate} /> : null

  if (!firstPage.loading && items.length === 0) {
    return (
      <>
        <DropTarget accept={['files']} collection="documents" field="source" multiple={false} disabled={!subject || creating} label={t.home.drop} onDrop={onDrop}>
          <EmptyState icon="pen" title={t.crm.empty} description={t.crm.emptyText}>
            {subject ? (
              <Button variant="primary" icon="pen" onPress={() => setCreating(true)}>
                {t.crm.create}
              </Button>
            ) : null}
          </EmptyState>
        </DropTarget>
        {dialog}
      </>
    )
  }

  return (
    <>
      <DropTarget accept={['files']} collection="documents" field="source" multiple={false} disabled={!subject || creating} label={t.home.drop} onDrop={onDrop}>
        <Stack gap="md">
          <Stack direction="horizontal" justify="end">
            <Button variant="primary" icon="pen" onPress={() => setCreating(true)}>
              {t.crm.create}
            </Button>
          </Stack>
          <Table
            columns={[
              { key: 'title', label: t.crm.columns.title, width: 'lg' },
              {
                key: 'status',
                label: t.crm.columns.status,
                type: 'badge',
                width: 'sm',
                tones: {
                  [t.status.completed]: 'success',
                  [t.status.sent]: 'info',
                  [t.status.declined]: 'danger',
                  [t.status.expired]: 'danger',
                  [t.status.cancelled]: 'warning',
                  [t.status.draft]: 'neutral',
                },
              },
              { key: 'signers', label: t.crm.columns.signers, width: 'sm' },
              { key: 'sentAt', label: t.crm.columns.sentAt, width: 'sm' },
              { key: 'completedAt', label: t.crm.columns.completedAt, width: 'sm' },
            ]}
            rows={items.map((r) => ({
              id: r.id,
              title: r.title,
              status: t.status[r.state],
              signers: fill(t.home.progress, { signed: r.signedCount, total: r.signerCount }),
              sentAt: f.date(r.sentAt),
              completedAt: f.date(r.completedAt),
            }))}
            rowPath="/documents/{id}"
            onRowPress={(id) => navigate(`/documents/${id}`)}
          />
          {nextCursor ? (
            <Button variant="secondary" loading={fetchMore.loading} onPress={() => void loadMore()}>
              {t.crm.loadMore}
            </Button>
          ) : null}
        </Stack>
      </DropTarget>
      {dialog}
    </>
  )
}
