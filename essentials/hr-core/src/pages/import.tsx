import { useCollection } from '@openbase/app-sdk/react'
import { ImportFlow } from '@openbase/app-sdk/import/ui'
import { List, ListItem, Page, Section, SegmentedControl, Stack, Text, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { useT, type Key } from '../i18n'

/** The imports of HR Core (ADR 0014), in the order a company moves in: places and teams first, then the people. */
const TARGETS = ['people', 'teams', 'locations'] as const
type Target = (typeof TARGETS)[number]
const isTarget = (v: string | undefined): v is Target => (TARGETS as readonly string[]).includes(v ?? '')

const TARGET_LABEL: Record<Target, Key> = { people: 'people', teams: 'teams', locations: 'locations' }
const TARGET_HINT: Record<Target, Key> = { people: 'importPeopleHint', teams: 'importTeamsHint', locations: 'importLocationsHint' }
const STATE_LABEL: Record<string, Key> = {
  ready: 'importStateReady',
  checking: 'importStateChecking',
  checked: 'importStateChecked',
  running: 'importStateRunning',
  stopped: 'importStateStopped',
  done: 'importStateDone',
  undoing: 'importStateUndoing',
  undone: 'importStateUndone',
}

export function ImportPage({ params }: { params: Record<string, string> }) {
  const { t, locale } = useT()
  const navigate = useNavigate()
  const target: Target = isTarget(params.target) ? params.target : 'people'
  const run = params.run ?? null
  const runs = useCollection(app, 'importRuns', { orderBy: { field: 'createdAt', direction: 'desc' }, limit: 10 })
  const when = (iso: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))

  return (
    <Page title={t('importTitle')} icon="upload" breadcrumbs={[{ label: t('people'), path: '/' }]} width="wide">
      <Stack gap="lg">
        {!run ? (
          <Stack gap="sm">
            <SegmentedControl value={target} options={TARGETS.map((v) => ({ value: v, label: t(TARGET_LABEL[v]) }))} onChange={(v) => navigate(`/import/${v}`)} />
            <Text tone="muted">{t(TARGET_HINT[target])}</Text>
          </Stack>
        ) : null}
        <ImportFlow key={`${target}:${run ?? ''}`} app={app} target={target} run={run} onRunChange={(id) => navigate(id ? `/import/${target}/${id}` : `/import/${target}`)} />
        {!run && runs.items.length ? (
          <Section title={t('importEarlier')}>
            <List>
              {runs.items.map((r) => (
                <ListItem
                  key={r.id}
                  title={r.fileName ?? r.source.name}
                  subtitle={`${isTarget(r.target) ? t(TARGET_LABEL[r.target]) : r.target} · ${when(r.createdAt)}`}
                  meta={t(STATE_LABEL[r.state] ?? 'importStateReady')}
                  onPress={() => navigate(`/import/${r.target}/${r.id}`)}
                />
              ))}
            </List>
          </Section>
        ) : null}
      </Stack>
    </Page>
  )
}
