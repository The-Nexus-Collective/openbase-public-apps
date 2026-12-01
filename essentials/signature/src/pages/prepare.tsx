import { useMemo, useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Button, Canvas, Card, EmptyState, Page, Progress, Skeleton, Stack, notify, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { useStrings } from '../i18n'
import { DOC_COLLECTIONS, problem, type DocumentView } from '../model'
import { FIXED } from '../../shared/types'
import type { EditorField, PrepareMessage, PrepareProps } from '../canvas/types'
import { SignersDialog } from './signers'

/** Places the fields of a draft or template on its pages, in the editor canvas. */
export function PreparePage({ params }: { params: Record<string, string> }) {
  const t = useStrings()
  const navigate = useNavigate()
  const id = params.id!
  const { data, error, refresh } = useReadAction<DocumentView>(app, 'readDocument', { document: id }, { collections: DOC_COLLECTIONS })
  const save = useAction<{ saved: number }>(app, 'saveFields')
  const [savedAt, setSavedAt] = useState(0)
  const [dirty, setDirty] = useState(false)
  const [editing, setEditing] = useState(false)

  const props = useMemo<PrepareProps | null>(() => {
    if (!data) return null
    return {
      source: { file: data.document.file },
      signers: data.signers.map((s) => ({ id: s.id, label: s.role ? `${s.role}${data.document.kind === 'document' ? ` – ${s.name}` : ''}` : s.name })),
      fields: data.fields.map((f) => ({ key: f.id, id: f.id, signer: f.signer, type: f.type, page: f.page, x: f.x, y: f.y, w: f.w, h: f.h, required: f.required, label: f.label, options: f.options, value: f.value, valueKey: f.key })),
      saving: save.loading,
      savedAt,
      template: data.document.kind === 'template',
    }
    // Only a save brings the server's fields back into the editor, so typing is never overwritten.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.document.file.id, data?.signers.map((s) => s.id + s.name).join(), savedAt, save.loading])

  if (error) return <Page title={t.titles.prepare}><EmptyState title={t.common.error} icon="document" /></Page>
  if (!data || !props) return <Page title={t.titles.prepare} width="full" />

  const onMessage = async (m: PrepareMessage) => {
    if (m.type === 'dirty') return setDirty(m.dirty)
    try {
      await save.run({ document: id, fields: m.fields.map(({ key: _key, valueKey, ...f }: EditorField) => ({ ...f, signer: FIXED.includes(f.type) ? null : f.signer, key: valueKey })) })
      await refresh()
      setSavedAt(Date.now())
      void notify(t.prepare.saved)
    } catch (err) {
      void notify(problem(err, t.common.error))
    }
  }

  const doc = data.document
  return (
    <Page
      title={doc.title}
      subtitle={dirty ? t.prepare.unsaved : t.titles.prepare}
      width="full"
      actions={
        <Stack direction="horizontal" gap="sm">
          <Button variant="secondary" icon="arrow-left" onPress={() => navigate(`/documents/${id}`)} disabled={dirty}>
            {t.titles.document}
          </Button>
          <Button variant={data.signers.length ? 'secondary' : 'primary'} icon="users" onPress={() => setEditing(true)} disabled={dirty}>
            {t.doc.editSigners}
          </Button>
        </Stack>
      }
    >
      {doc.converting ? (
        // Where the pages will show: work under way, and the page's text taking shape.
        <Card padding="lg">
          <Stack gap="lg">
            <Progress label={t.create.converting} />
            <Skeleton lines={12} />
          </Stack>
        </Card>
      ) : (
        <Canvas<PrepareProps, PrepareMessage> entry="prepare" fill label={t.titles.prepare} files={[data.document.file]} props={props} onMessage={(m) => void onMessage(m)} />
      )}
      <SignersDialog open={editing} document={id} template={doc.kind === 'template'} signers={data.signers} onClose={() => (setEditing(false), void refresh())} />
    </Page>
  )
}
