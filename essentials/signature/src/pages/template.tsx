import { useEffect, useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Button, Dialog, Stack, TextField, notify, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { fill, useStrings } from '../i18n'
import { problem, type SignerRow } from '../model'
import { blankSigner, SignerFields, toInput, type SignerDraft } from './signers'

/** A new document from a template: one signer for each of its roles. */
export function UseTemplateDialog({ open, template, roles, onClose }: { open: boolean; template: { id: string; title: string }; roles: SignerRow[]; onClose: () => void }) {
  const t = useStrings()
  const navigate = useNavigate()
  const create = useAction<{ id: string }>(app, 'createFromTemplate')
  const [title, setTitle] = useState(template.title)
  const [rows, setRows] = useState<SignerDraft[]>([])
  useEffect(() => {
    if (!open) return
    setTitle(template.title)
    setRows(roles.map((r) => ({ ...blankSigner(), role: r.role ?? '' })))
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async () => {
    try {
      const { id } = await create.run({ template: template.id, title: title.trim() || undefined, signers: rows.map((r) => toInput(r, false)) })
      onClose()
      navigate(`/documents/${id}`)
    } catch (err) {
      void notify(problem(err, t.common.error))
    }
  }

  return (
    <Dialog
      open={open}
      title={fill(t.doc.fromTemplate, { title: template.title })}
      size="lg"
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onPress={onClose}>
            {t.common.cancel}
          </Button>
          <Button variant="primary" loading={create.loading} onPress={() => void submit()}>
            {t.doc.create}
          </Button>
        </>
      }
    >
      <Stack gap="md">
        <TextField label={t.doc.title} value={title} onChange={setTitle} />
        {rows.map((r, i) => (
          <SignerFields key={r.key} value={r} template={false} roleLabel={r.role || `${i + 1}.`} onChange={(v) => setRows((all) => all.map((x, j) => (j === i ? v : x)))} />
        ))}
      </Stack>
    </Dialog>
  )
}
