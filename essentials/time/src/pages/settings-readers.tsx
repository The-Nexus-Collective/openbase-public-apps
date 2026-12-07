import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Checkbox, Stack, Text } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { attempt, useT } from '../i18n'

type ReaderApp = { id: string; name: string; asks: boolean; allowed: boolean }

/** The apps HR lets ask the working-time values (time-settings@1), on the Settings page for Time admins; only those asking for it or already named. */
export function SettingsReaders() {
  const { t } = useT()
  const allow = useAction(app, 'allowSettingsReader')
  const readers = useReadAction<{ items: ReaderApp[] }>(app, 'settingsReaderApps', {}, { collections: ['connections'] })
  const offered = (readers.data?.items ?? []).filter((a) => a.asks || a.allowed)
  if (!offered.length) return null
  return (
    <Stack gap="sm">
      <Text weight="medium">{t('settingsReaders')}</Text>
      <Text tone="muted">{t('settingsReadersHint')}</Text>
      {offered.map((a) => (
        <Checkbox key={a.id} label={a.name} checked={a.allowed} onChange={(on) => void attempt(t, () => allow.run({ app: a.id, allowed: on }))} />
      ))}
    </Stack>
  )
}
