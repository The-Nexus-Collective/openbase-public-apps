import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Checkbox, EmptyState, Section, Stack, Text } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Key } from '../../shared/strings'
import { attempt, useT } from '../i18n'
import { WeekConditions } from './conditions'

type ReaderApp = { id: string; name: string; asks: boolean; allowed: boolean }
type Allow = 'allowSettingsReader' | 'allowMonthReader' | 'allowApp'

function AppList({ title, hint, apps, allow }: { title: Key; hint: Key; apps: ReaderApp[]; allow: Allow }) {
  const { t } = useT()
  const run = useAction(app, allow)
  if (!apps.length) return null
  return (
    <Stack gap="sm">
      <Text weight="medium">{t(title)}</Text>
      <Text tone="muted">{t(hint)}</Text>
      {apps.map((a) => (
        <Checkbox key={a.id} label={a.name} checked={a.allowed} onChange={(on) => void attempt(t, () => run.run({ app: a.id, allowed: on }))} />
      ))}
    </Stack>
  )
}

/**
 * Everything that joins HR Time to other apps, last on Settings for Time admins (Till, 2026-12-09: an app's own
 * settings first, connections at the very bottom): the apps that may read the working-time values (time-settings@1),
 * the closed months (time-month@1) and draw time off in lieu (overtime-account@1), each listed only when it asks or is
 * already named, and what a policy in Approvals can check.
 */
export function Connections() {
  const { t } = useT()
  const asking = (a: ReaderApp) => a.asks || a.allowed
  const settings = useReadAction<{ items: ReaderApp[] }>(app, 'settingsReaderApps', {}, { collections: ['connections'] })
  const months = useReadAction<{ items: ReaderApp[] }>(app, 'monthReaderApps', {}, { collections: ['connections'] })
  const drawing = useReadAction<{ items: ReaderApp[] }>(app, 'drawingApps', {}, { collections: ['connections'] })
  const lists = { settings: (settings.data?.items ?? []).filter(asking), months: (months.data?.items ?? []).filter(asking), drawing: (drawing.data?.items ?? []).filter(asking) }
  const none = !lists.settings.length && !lists.months.length && !lists.drawing.length
  return (
    <Section title={t('connections')} description={t('connectionsHint')}>
      <Stack gap="lg">
        {none && <EmptyState icon="link" title={t('noConnections')} description={t('noConnectionsHint')} />}
        <AppList title="monthReaders" hint="monthReadersHint" apps={lists.months} allow="allowMonthReader" />
        <AppList title="drawingApps" hint="drawingAppsHint" apps={lists.drawing} allow="allowApp" />
        <AppList title="settingsReaders" hint="settingsReadersHint" apps={lists.settings} allow="allowSettingsReader" />
        <WeekConditions />
      </Stack>
    </Section>
  )
}
