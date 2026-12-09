import { useState } from 'react'
import { Button, Dialog, Form, Property, TextField } from '@openbase/app-sdk/ui'
import { formatDate } from '../hr'
import { useT } from '../i18n'

type Props = {
  label: string
  value: string | null | undefined
  editable: boolean
  required?: boolean
  placeholder?: string
  onSave: (value: string | null) => void
}

/**
 * A day as a property row, always in the reader's language (15.02.2027, 15 lut 2027). The shell shows a `date`
 * row's value as stored (2027-02-15), so a row the reader edits opens a date field instead of editing in place
 * (OPEN-229). TODO: a plain `date` row once the shell formats it.
 */
export function DayProperty({ label, value, editable, required = false, placeholder, onSave }: Props) {
  const { t, locale } = useT()
  const [draft, setDraft] = useState<string | null>(null)
  const shown = formatDate(value, locale)
  if (!editable) return <Property label={label} value={shown} placeholder={placeholder} readOnly />
  const close = () => setDraft(null)
  const save = (next: string | null) => {
    close()
    if ((next || null) !== (value ?? null)) onSave(next || null)
  }
  return (
    <>
      <Property label={label} type="link" icon="calendar" value={shown} placeholder={placeholder} onPress={() => setDraft(value ?? '')} />
      {draft !== null ? (
        <Dialog
          open
          title={label}
          onClose={close}
          actions={
            <>
              <Button onPress={close}>{t('cancel')}</Button>
              {!required && value ? <Button onPress={() => save(null)}>{t('clearDate')}</Button> : null}
              <Button variant="primary" type="submit" disabled={required && !draft}>
                {t('save')}
              </Button>
            </>
          }
        >
          <Form onSubmit={() => save(draft)}>
            <TextField label={label} type="date" value={draft} onChange={setDraft} required={required} />
          </Form>
        </Dialog>
      ) : null}
    </>
  )
}
