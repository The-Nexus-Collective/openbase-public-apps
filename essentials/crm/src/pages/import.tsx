import { useCollection } from '@openbase/app-sdk/react'
import { ImportFlow } from '@openbase/app-sdk/import/ui'
import { EmptyState, List, ListItem, Page, Section, SegmentedControl, Stack, Text, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Key } from '../../shared/strings'
import { useCrm } from '../lib'

/** The imports of OpenCRM (ADR 0014): organizations first, then people (linked to them), then deals. */
const TARGETS = ['organizations', 'people', 'deals'] as const
type Target = (typeof TARGETS)[number]
const isTarget = (v: string | undefined): v is Target => (TARGETS as readonly string[]).includes(v ?? '')

const TARGET_LABEL: Record<Target, Key> = { organizations: 'organizations', people: 'people', deals: 'deals' }
const TARGET_HINT: Record<Target, Key> = { organizations: 'importOrganizationsHint', people: 'importPeopleHint', deals: 'importDealsHint' }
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
  const { t, admin, dateTime } = useCrm()
  const navigate = useNavigate()
  const target: Target = isTarget(params.target) ? params.target : 'organizations'
  const run = params.run ?? null
  const runs = useCollection(app, 'importRuns', { orderBy: { field: 'createdAt', direction: 'desc' }, limit: 10 })
  const crumbs = [{ label: t('settings'), path: '/settings' }]
  if (!admin) {
    return (
      <Page title={t('import')} icon="upload" breadcrumbs={crumbs}>
        <EmptyState icon="lock" title={t('importAdminOnly')} description={t('settingsAdminOnlyHint')} />
      </Page>
    )
  }
  return (
    <Page title={t('import')} icon="upload" breadcrumbs={crumbs} width="wide">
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
                  icon="upload"
                  title={r.fileName ?? r.source.name}
                  subtitle={`${isTarget(r.target) ? t(TARGET_LABEL[r.target]) : r.target} · ${dateTime(r.createdAt)}`}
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
