import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Section, Stack, Switch, Text } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { attempt } from '../hr'
import { useT, type Key } from '../i18n'

type Readers = { granted: string[]; payGranted: string[]; healthGranted?: string[]; apps: { id: string; name: string; asks: string[] }[] }

/** Contracts that carry people; an app asking for one of them wants to read people. */
const PEOPLE_CONTRACTS = ['employee@1', 'employment@1', 'team@1']

/** Contracts that carry pay; an app asking for one of them wants to read pay. */
const PAY_CONTRACTS = ['compensation@1', 'pay-component@1']

type Grant = { title: Key; hint: Key; wants: Key; contracts: readonly string[]; granted: (r: Readers) => string[]; action: 'saveReaderApps' | 'savePayApps' | 'saveHealthApps' }

const GRANTS: Grant[] = [
  { title: 'readerApps', hint: 'readerAppsHint', wants: 'wantsPeople', contracts: PEOPLE_CONTRACTS, granted: (r) => r.granted, action: 'saveReaderApps' },
  { title: 'payApps', hint: 'payAppsHint', wants: 'wantsPay', contracts: PAY_CONTRACTS, granted: (r) => r.payGranted ?? [], action: 'savePayApps' },
  // No contract says an app wants these facts; HR turns an app on when its guide asks for it (Leave for extra leave).
  { title: 'healthApps', hint: 'healthAppsHint', wants: 'wantsPeople', contracts: [], granted: (r) => r.healthGranted ?? [], action: 'saveHealthApps' },
]

/** Which other apps read people, employments and teams as themselves (e.g. Approvals finding a person's manager), and which read pay (e.g. Payroll data). */
export function ReaderApps() {
  const { data } = useReadAction<Readers>(app, 'readerApps', {}, { collections: ['readerGrants'] })
  return (
    <>
      {GRANTS.map((g) => (
        <GrantSection key={g.action} grant={g} data={data ?? null} />
      ))}
    </>
  )
}

function GrantSection({ grant, data }: { grant: Grant; data: Readers | null }) {
  const { t } = useT()
  const save = useAction(app, grant.action)
  const granted = new Set(data ? grant.granted(data) : [])
  const wants = (a: Readers['apps'][number]) => a.asks.some((x) => grant.contracts.includes(x))
  const apps = [...(data?.apps ?? [])].sort((a, b) => Number(wants(b)) - Number(wants(a)) || a.name.localeCompare(b.name))
  const toggle = (id: string, on: boolean) => void attempt(() => save.run({ apps: on ? [...granted, id] : [...granted].filter((x) => x !== id) }))
  return (
    <Section title={t(grant.title)} description={t(grant.hint)}>
      {apps.length ? (
        <Stack gap="sm">
          {apps.map((a) => (
            <Switch key={a.id} label={a.name} description={wants(a) ? t(grant.wants) : undefined} checked={granted.has(a.id)} onChange={(on) => toggle(a.id, on)} />
          ))}
        </Stack>
      ) : (
        <Text tone="muted">{t('noOtherApps')}</Text>
      )}
    </Section>
  )
}
