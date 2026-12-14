import { useReadAction } from '@openbase/app-sdk/react'
import { ImportFlow } from '@openbase/app-sdk/import/ui'
import { EmptyState, Page, Section, Stack, Text, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { Help } from '../help'
import { useAccess, useT } from '../i18n'
import { ImportWaiting } from './import-waiting'

type Status = { state: string; columns: string[]; mapping: Record<string, number> }

/** The columns of the file no field takes, so HR sees what stays behind (a custom field of the earlier tool). */
function LeftColumns({ run }: { run: string }) {
  const { t } = useT()
  const status = useReadAction<Status>(app, 'importStatus', { run, limit: 1 }, { collections: ['importRuns'] })
  const s = status.data
  if (!s || !['ready', 'checked', 'stopped'].includes(s.state)) return null
  const used = new Set(Object.values(s.mapping))
  const left = s.columns.filter((c, i) => c && !used.has(i))
  return (
    <Section title={t('importLeft')} description={t('importLeftHint')}>
      <Text>{left.length ? left.join(' · ') : t('importLeftNone')}</Text>
    </Section>
  )
}

/** HR Time's import at go-live (T11, ADR 0014): the opening overtime balances the earlier tool shows. HR Time payroll. */
export function ImportPage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const { payroll, loading } = useAccess()
  const navigate = useNavigate()
  const run = params.run ?? null
  if (!loading && !payroll) return <Page title={t('import')} icon="upload"><EmptyState icon="lock" title={t('hrOnly')} description={t('hrOnlyHint')} /></Page>
  return (
    <Page title={t('import')} subtitle={t('importPageHint')} icon="upload" width="wide" actions={<Help label="importWhen" texts={['importWhenText', 'importWhenSkip']} />}>
      <Stack gap="lg">
        {run ? <LeftColumns run={run} /> : <Text tone="muted">{t('importBalancesHint')}</Text>}
        <ImportWaiting run={run} />
        <ImportFlow key={run ?? ''} app={app} target="balances" run={run} onRunChange={(id) => navigate(id ? `/import/${id}` : '/import')} />
      </Stack>
    </Page>
  )
}
