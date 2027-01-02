import { useEffect, useState } from 'react'
import type { FileRef } from '@openbase/app-sdk'
import { useAction } from '@openbase/app-sdk/react'
import { Button, Dialog, FileField, Stack, Switch, Text, TextField, notify, openFileDialog, useNavigate, useShellContext } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { useStrings } from '../i18n'
import { DOCX, LOCALES, type Locale } from '../../shared/types'
import { problem } from '../model'
import { blankSigner, signerReady, toInput, type SignerDraft } from '../signer-draft'
import { SignerList } from './signers'

const titleFromFile = (name: string) => name.replace(/\.(pdf|docx)$/i, '')

/**
 * A new document or template from a PDF or Word file, uploaded here or chosen from the person's files, and then
 * who signs it: fields belong to a signer, so the editor that follows needs them.
 */
export function CreateDialog({
  kind,
  subject,
  initialUpload,
  onClose,
}: {
  kind: 'document' | 'template' | null
  subject?: string
  initialUpload?: FileRef | null
  onClose: () => void
}) {
  const t = useStrings()
  const navigate = useNavigate()
  const create = useAction<{ id: string }>(app, 'createDocument')
  // Mails, the signing page and a Word template's dates start in the creator's language; it can be changed later.
  const base = (useShellContext().locale ?? '').toLowerCase().split('-')[0] as Locale
  const language: Locale | undefined = LOCALES.includes(base) ? base : undefined
  const [step, setStep] = useState<'file' | 'signers'>('file')
  const [upload, setUpload] = useState<FileRef | null>(null)
  const [drive, setDrive] = useState<{ id: string; name: string } | null>(null)
  const [title, setTitle] = useState('')
  const [selfSign, setSelfSign] = useState(false)
  const [signers, setSigners] = useState<SignerDraft[]>(() => [blankSigner()])
  const template = kind === 'template'
  const askSigners = !(kind === 'document' && selfSign)
  const ready = signers.length > 0 && signers.every((s) => signerReady(s, template))

  useEffect(() => {
    if (!kind || !initialUpload) return
    setStep('file')
    setUpload(initialUpload)
    setDrive(null)
    setTitle(titleFromFile(initialUpload.name))
  }, [kind, initialUpload])

  const close = () => {
    setStep('file')
    setUpload(null)
    setDrive(null)
    setTitle('')
    setSelfSign(false)
    setSigners([blankSigner()])
    onClose()
  }

  const pick = async () => {
    const [file] = (await openFileDialog({ title: t.create.fromDrive, accept: ['application/pdf', '.pdf', DOCX, '.docx'] })) ?? []
    if (!file) return
    const prev = drive ? titleFromFile(drive.name) : upload ? titleFromFile(upload.name) : ''
    setDrive({ id: file.id, name: file.name })
    setUpload(null)
    if (!title || title === prev) setTitle(titleFromFile(file.name))
  }

  const submit = async () => {
    if (!upload && !drive) return void notify(t.create.needFile)
    if (askSigners && !ready) return void notify(template ? t.create.needRoles : t.create.needSigners)
    try {
      const { id } = await create.run({
        ...(upload ? { source: upload } : { drive: drive!.id }),
        title: title.trim() || undefined,
        kind: kind ?? 'document',
        ...(language ? { language } : {}),
        ...(subject && kind !== 'template' ? { subject } : {}),
        ...(askSigners ? { signers: signers.map((s) => toInput(s, template)) } : { selfSign: true }),
      })
      close()
      navigate(`/documents/${id}/prepare`)
    } catch (err) {
      void notify(problem(err, t.common.error))
    }
  }

  const actions =
    step === 'file' ? (
      <>
        <Button variant="secondary" onPress={close}>
          {t.common.cancel}
        </Button>
        {askSigners ? (
          <Button variant="primary" disabled={!upload && !drive} onPress={() => setStep('signers')}>
            {t.create.next}
          </Button>
        ) : (
          <Button variant="primary" loading={create.loading} disabled={!upload && !drive} onPress={() => void submit()}>
            {t.create.submit}
          </Button>
        )}
      </>
    ) : (
      <>
        <Button variant="secondary" onPress={() => setStep('file')}>
          {t.create.back}
        </Button>
        <Button variant="primary" loading={create.loading} disabled={!ready} onPress={() => void submit()}>
          {t.create.submit}
        </Button>
      </>
    )

  return (
    <Dialog
      open={kind !== null}
      title={step === 'signers' ? t.create.signers : template ? t.create.titleTemplate : t.create.title}
      size={step === 'signers' ? 'lg' : undefined}
      onClose={close}
      actions={actions}
    >
      {step === 'file' ? (
        <Stack gap="md">
          <FileField
            label={t.create.file}
            description={template ? t.create.wordHint : undefined}
            collection="documents"
            field="source"
            accept={['application/pdf', '.pdf', DOCX, '.docx']}
            value={upload}
            onChange={(f) => {
              const prev = upload ? titleFromFile(upload.name) : drive ? titleFromFile(drive.name) : ''
              setUpload(f)
              if (f) {
                setDrive(null)
                if (!title || title === prev) setTitle(titleFromFile(f.name))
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
      ) : (
        <Stack gap="md">
          <Text tone="muted">{template ? t.create.rolesHint : t.create.signersHint}</Text>
          <SignerList rows={signers} onChange={setSigners} template={template} />
        </Stack>
      )}
    </Dialog>
  )
}
