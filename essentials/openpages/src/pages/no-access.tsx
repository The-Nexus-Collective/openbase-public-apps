import { OpenBaseError } from '@openbase/app-sdk'
import { useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, EmptyState, Stack, TextField } from '@openbase/app-sdk/ui'
import { useState } from 'react'
import app from '../../openbase.app'
import { useCall } from '../call'
import { useStrings } from '../i18n'
import { errorText } from '../shared'

export function isNoAccess(err: unknown): boolean {
  return err instanceof OpenBaseError && (err.status === 404 || err.status === 403)
}

export function NoAccess({ page }: { page: string }) {
  const t = useStrings()
  const settings = useReadAction<{ accessRequests: boolean; mayRequest: boolean }>(app, 'exportSettings', {}, { collections: ['settings'] })
  const ask = useCall('requestPageAccess')
  const [note, setNote] = useState('')
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const off = settings.data?.accessRequests === false
  const request = async () => {
    setError(null)
    try {
      await ask.run({ page, ...(note.trim() ? { note: note.trim() } : {}) })
      setSent(true)
    } catch (err) {
      if (err instanceof OpenBaseError && err.issues?.includes('requests_off')) await settings.refresh()
      else setError(errorText(err, t))
    }
  }
  return (
    <Stack gap="md">
      <EmptyState icon="lock" title={t.noAccessTitle} description={off ? t.noAccessOff : settings.data?.mayRequest ? t.noAccessHint : undefined} />
      {error ? <Banner tone="danger">{error}</Banner> : null}
      {sent ? (
        <Banner tone="success">{t.noAccessSent}</Banner>
      ) : !settings.data?.mayRequest ? null : (
        <Stack gap="sm">
          <TextField label={t.noAccessNote} multiline value={note} onChange={setNote} />
          <Button variant="primary" loading={ask.loading} onPress={() => void request()}>
            {t.noAccessAsk}
          </Button>
        </Stack>
      )}
    </Stack>
  )
}
