import { useState } from 'react'
import type { FileRef } from '@openbase/app-sdk'
import { useAction } from '@openbase/app-sdk/react'
import { Button, Dialog, FileField, Stack, Switch, Text, TextField, notify, openFileDialog, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { useStrings } from '../i18n'
import { problem } from '../model'

/** A new document or template from a PDF: uploaded here or chosen from the person's files. */
export function CreateDialog({ kind, onClose }: { kind: 'document' | 'template' | null; onClose: () => void }) {
  const t = useStrings()
  const navigate = useNavigate()
  const create = useAction<{ id: string }>(app, 'createDocument')
  const [upload, setUpload] = useState<FileRef | null>(null)
  const [drive, setDrive] = useState<{ id: string; name: string } | null>(null)
  const [title, setTitle] = useState('')
  const [selfSign, setSelfSign] = useState(false)

  const close = () => {
    setUpload(null)
    setDrive(null)
    setTitle('')
    setSelfSign(false)
    onClose()
  }

  const pick = async () => {
    const [file] = (await openFileDialog({ title: t.create.fromDrive, accept: ['application/pdf', '.pdf'] })) ?? []
    if (!file) return
    setDrive({ id: file.id, name: file.name })
    setUpload(null)
    if (!title) setTitle(file.name.replace(/\.pdf$/i, ''))
  }

  const submit = async () => {
    if (!upload && !drive) return void notify(t.create.needFile)
    try {
      const { id } = await create.run({ ...(upload ? { upload } : { drive: drive!.id }), title: title.trim() || undefined, kind: kind ?? 'document', selfSign: kind === 'document' && selfSign })
      close()
      navigate(`/documents/${id}/prepare`)
    } catch (err) {
      void notify(problem(err, t.common.error))
    }
  }

  return (
    <Dialog
      open={kind !== null}
      title={kind === 'template' ? t.create.titleTemplate : t.create.title}
      onClose={close}
      actions={
        <>
          <Button variant="secondary" onPress={close}>
            {t.common.cancel}
          </Button>
          <Button variant="primary" loading={create.loading} disabled={!upload && !drive} onPress={() => void submit()}>
            {t.create.submit}
          </Button>
        </>
      }
    >
      <Stack gap="md">
        <FileField
          label={t.create.file}
          collection="documents"
          field="file"
          accept={['application/pdf']}
          value={upload}
          onChange={(f) => {
            setUpload(f)
            if (f) {
              setDrive(null)
              if (!title) setTitle(f.name.replace(/\.pdf$/i, ''))
            }
          }}
        />
        <Stack direction="horizontal" gap="sm" align="center" wrap>
          <Button variant="secondary" size="sm" icon="folder" onPress={() => void pick()}>
            {t.create.fromDrive}
          </Button>
          {drive ? <Text tone="muted">{drive.name}</Text> : null}
        </Stack>
        <TextField label={t.create.name} value={title} onChange={setTitle} />
        {kind === 'document' ? <Switch label={t.create.selfSign} checked={selfSign} onChange={setSelfSign} /> : null}
      </Stack>
    </Dialog>
  )
}
