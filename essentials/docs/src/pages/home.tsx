import { useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, EmptyState, Form, Link, notify, openFileDialog, Page, Table, Text, TextField, useNavigate, useShellContext } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { errorText, sizeText, useStrings } from '../i18n'

type Listed = { id: string; name: string; folder: string | null; size: number; version: number; updatedAt: string }
type Created = { status: 'saved'; file: string } | { status: 'approval_required'; reason: string }

export function HomePage() {
  const t = useStrings()
  const { locale } = useShellContext()
  const navigate = useNavigate()
  const list = useReadAction<{ documents: Listed[] }>(app, 'listDocuments', {}, { collections: [] })
  const create = useAction<Created>(app, 'createDocument')
  const rename = useAction(app, 'renameDocument')
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  const documents = list.data?.documents ?? []

  const newDocument = async () => {
    try {
      const made = await create.run({ title: t.untitled, titleLine: false })
      if (made.status === 'saved') navigate(`/edit/${made.file}`)
      else void notify(made.reason)
    } catch (err) {
      void notify(errorText(err, t))
    }
  }

  const openFromDrive = async () => {
    const [picked] = (await openFileDialog({ accept: ['.docx'], title: t.openTitle })) ?? []
    if (picked) navigate(`/edit/${picked.id}`)
  }

  const saveName = async () => {
    if (!renaming?.name.trim()) return
    try {
      await rename.run({ file: renaming.id, name: renaming.name })
      void notify(t.renamed)
      setRenaming(null)
      await list.refresh()
    } catch (err) {
      void notify(errorText(err, t))
    }
  }

  return (
    <Page
      title={t.app}
      subtitle={t.subtitle}
      icon="document"
      width="wide"
      onRefresh={list.refresh}
      actions={
        <>
          <Button variant="primary" icon="add" loading={create.loading} onPress={() => void newDocument()}>
            {t.newDocument}
          </Button>
          <Button variant="secondary" icon="folder" onPress={() => void openFromDrive()}>
            {t.open}
          </Button>
        </>
      }
    >
      {!list.loading && documents.length === 0 ? (
        <EmptyState icon="document" title={t.noDocuments} description={t.noDocumentsHint} />
      ) : (
        <Table
          columns={[
            { key: 'name', label: t.name, width: 'lg' },
            { key: 'updatedAt', label: t.updated, type: 'relative' },
            { key: 'size', label: t.size, align: 'end', width: 'sm' },
          ]}
          rows={documents.map((d) => ({ id: d.id, name: d.name.replace(/\.docx$/i, ''), updatedAt: d.updatedAt, size: sizeText(d.size, locale) }))}
          onRowPress={(id) => navigate(`/edit/${id}`)}
          rowMenu={[{ id: 'rename', label: t.rename, icon: 'edit' }]}
          onRowAction={({ rowId }) => {
            const d = documents.find((x) => x.id === rowId)
            if (d) setRenaming({ id: d.id, name: d.name.replace(/\.docx$/i, '') })
          }}
        />
      )}
      <Text size="xs" tone="muted">
        {t.licensesFooter} <Link to="/licenses">{t.licenses}</Link>
      </Text>
      <Dialog
        open={renaming !== null}
        title={t.rename}
        size="sm"
        onClose={() => setRenaming(null)}
        actions={
          <>
            <Button variant="ghost" onPress={() => setRenaming(null)}>
              {t.cancel}
            </Button>
            <Button variant="primary" loading={rename.loading} onPress={() => void saveName()}>
              {t.rename}
            </Button>
          </>
        }
      >
        <Form onSubmit={() => void saveName()}>
          <TextField label={t.name} value={renaming?.name ?? ''} onChange={(name) => setRenaming((r) => (r ? { ...r, name } : r))} required />
        </Form>
      </Dialog>
    </Page>
  )
}
