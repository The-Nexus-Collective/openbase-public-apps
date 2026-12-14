import { useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Button, Dialog, Form, Stack, TextField, notify } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { linkLabels } from '../../shared/buttons'
import type { PageDoc } from '../../shared/doc'
import { publicStrings } from '../../shared/strings'
import { useStrings } from '../i18n'
import type { EventRow } from './event'

type Props = { event: EventRow; version: number; doc: PageDoc; onClose: () => void; onSaved: () => void }

export function ButtonDialog({ event, version, doc, onClose, onSaved }: Props) {
  const t = useStrings()
  const edit = useAction(app, 'editButtons')
  const labels = linkLabels(doc)
  const originalLink = labels.length === 1 ? labels[0]! : ''
  const originalSubmit = doc.form.submit ?? publicStrings(event.language).submit
  const [link, setLink] = useState(originalLink)
  const [submit, setSubmit] = useState(originalSubmit)
  const changedLink = link.trim() !== originalLink
  const changedSubmit = submit.trim() !== originalSubmit
  const linkTooLong = changedLink && link.trim().length > 60
  const submitTooLong = submit.trim().length > 60
  const valid = (changedLink || changedSubmit) && !linkTooLong && !submitTooLong && (!changedLink || !!link.trim()) && !!submit.trim()

  const save = async () => {
    if (!valid || edit.loading) return
    try {
      await edit.run({ event: event.id, version, ...(changedLink ? { link: link.trim() } : {}), ...(changedSubmit ? { submit: submit.trim() } : {}) })
      onSaved()
    } catch {
      void notify(t.common.error)
    }
  }

  return (
    <Dialog
      open
      title={t.design.editButtons}
      description={t.design.buttonHint}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onPress={onClose}>{t.common.cancel}</Button>
          <Button variant="primary" loading={edit.loading} disabled={!valid} onPress={() => void save()}>{t.design.saveVersion}</Button>
        </>
      }
    >
      <Form onSubmit={() => void save()}>
        <Stack gap="md">
          {labels.length ? (
            <TextField
              label={t.design.linkLabel}
              value={link}
              placeholder={labels.length > 1 ? t.design.mixedLabels : undefined}
              onChange={setLink}
              required={!!originalLink}
              error={linkTooLong ? t.design.labelLimit : undefined}
            />
          ) : null}
          <TextField label={t.design.submitLabel} value={submit} onChange={setSubmit} required error={submitTooLong ? t.design.labelLimit : undefined} />
        </Stack>
      </Form>
    </Dialog>
  )
}
