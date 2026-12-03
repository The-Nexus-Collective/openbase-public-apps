import { useState } from 'react'
import { Button, Dialog, Stack, Text, TextField } from '@openbase/app-sdk/ui'
import type { T } from './i18n'

// Only the replacement goes into this form. Never preload the saved secret.
export function SecretReplacement({ label, hasValue, close, apply, t }: {
  label: string; hasValue: boolean; close: () => void; apply: (replacement: string) => void; t: T
}) {
  const [replacement, setReplacement] = useState('')
  return <Dialog open title={label} onClose={close} actions={<>
    <Button onPress={close}>{t('cancel')}</Button>
    {hasValue && <Button onPress={() => apply('')}>{t('clearHiddenValue')}</Button>}
    <Button variant="primary" disabled={!replacement.trim()} onPress={() => apply(replacement)}>{t('useReplacement')}</Button>
  </>}>
    <Stack>
      <Text tone="muted">{t('replaceHiddenText')}</Text>
      <TextField label={t('replacementValue')} multiline value={replacement} onChange={setReplacement} />
    </Stack>
  </Dialog>
}
