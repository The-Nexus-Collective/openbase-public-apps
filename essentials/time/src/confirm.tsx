import { useState, type ReactNode } from 'react'
import { Button, Dialog, Form, TextField } from '@openbase/app-sdk/ui'
import type { Key } from '../shared/strings'
import { useT } from './i18n'

/**
 * A dialog that says what a step does before it is taken: who notices, whether it can be undone. With `note`, a text
 * field the step sends along (required when `noteRequired`).
 */
export function Confirm({
  title,
  text,
  action,
  tone = 'primary',
  note,
  noteRequired = false,
  loading,
  onConfirm,
  onClose,
  children,
}: {
  title: string
  text: string
  action: string
  tone?: 'primary' | 'danger'
  note?: { label: Key; hint?: Key }
  noteRequired?: boolean
  loading: boolean
  onConfirm: (note: string) => Promise<boolean>
  onClose: () => void
  children?: ReactNode
}) {
  const { t } = useT()
  const [value, setValue] = useState('')
  async function submit() {
    if (await onConfirm(value.trim())) onClose()
  }
  return (
    <Dialog
      open
      title={title}
      description={text}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onPress={onClose}>
            {t('cancel')}
          </Button>
          <Button variant={tone} type="submit" loading={loading} disabled={noteRequired && !value.trim()}>
            {action}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        {children}
        {note && <TextField label={t(note.label)} description={note.hint ? t(note.hint) : undefined} multiline value={value} onChange={setValue} />}
      </Form>
    </Dialog>
  )
}
