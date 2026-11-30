import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Section, Stack, Switch, Text } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { attempt } from '../hr'
import { useT } from '../i18n'

type Readers = { granted: string[]; apps: { id: string; name: string; asks: string[] }[] }

/** Contracts that carry people; an app asking for one of them wants to read people. */
const PEOPLE_CONTRACTS = ['employee@1', 'employment@1', 'team@1']

/** Which other apps read people, employments and teams as themselves, e.g. Approvals finding a person's manager. */
export function ReaderApps() {
  const { t } = useT()
  const { data } = useReadAction<Readers>(app, 'readerApps', {}, { collections: ['readerGrants'] })
  const save = useAction(app, 'saveReaderApps')
  const granted = new Set(data?.granted ?? [])
  const apps = [...(data?.apps ?? [])].sort((a, b) => Number(b.asks.some((x) => PEOPLE_CONTRACTS.includes(x))) - Number(a.asks.some((x) => PEOPLE_CONTRACTS.includes(x))) || a.name.localeCompare(b.name))
  const toggle = (id: string, on: boolean) => void attempt(() => save.run({ apps: on ? [...granted, id] : [...granted].filter((x) => x !== id) }))
  return (
    <Section title={t('readerApps')} description={t('readerAppsHint')}>
      {apps.length ? (
        <Stack gap="sm">
          {apps.map((a) => (
            <Switch key={a.id} label={a.name} description={a.asks.some((x) => PEOPLE_CONTRACTS.includes(x)) ? t('wantsPeople') : undefined} checked={granted.has(a.id)} onChange={(on) => toggle(a.id, on)} />
          ))}
        </Stack>
      ) : (
        <Text tone="muted">{t('noOtherApps')}</Text>
      )}
    </Section>
  )
}
