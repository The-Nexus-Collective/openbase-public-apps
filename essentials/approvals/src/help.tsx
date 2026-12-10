import { useState } from 'react'
import { Button, Dialog, Stack, Text } from '@openbase/app-sdk/ui'
import type { Key } from '../shared/strings'
import { useT } from './i18n'

/** A term and what it means to an HR person: what it is, when one needs it, when not, and an example. */
export type Term = { term: Key; text: Key }

/**
 * The terms of one section, behind an info button at its heading. A dialog, not a tooltip or popover: it opens on a
 * tap, scrolls when the terms are many, and is a sheet on a phone.
 */
export function Help({ topic, terms }: { topic: string; terms: Term[] }) {
  const { t } = useT()
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant="ghost" size="sm" icon="info" label={t('helpAbout', { topic })} onPress={() => setOpen(true)} />
      <Dialog
        open={open}
        title={topic}
        onClose={() => setOpen(false)}
        actions={
          <Button variant="secondary" onPress={() => setOpen(false)}>
            {t('close')}
          </Button>
        }
      >
        <Stack gap="md">
          {terms.map((x) => (
            <Stack key={x.term} gap="xs">
              <Text weight="semibold">{t(x.term)}</Text>
              <Text>{t(x.text)}</Text>
            </Stack>
          ))}
        </Stack>
      </Dialog>
    </>
  )
}
