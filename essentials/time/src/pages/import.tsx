import { useState } from 'react'
import { ImportFlow, type ImportMappingShown } from '@openbase/app-sdk/import/ui'
import { EmptyState, Page, Section, Stack, Text, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { Help } from '../help'
import { useAccess, useT } from '../i18n'
import { ImportWaiting } from './import-waiting'

/**
 * The columns of the file no field takes, so HR sees what stays behind (a custom field of the earlier tool). It reads
 * the mapping the import screen shows, so it follows HR's changes before the dry run saves them (OPEN-384).
 */
function LeftColumns({ run, shown }: { run: string; shown: ImportMappingShown | null }) {
  const { t } = useT()
  if (!shown || shown.run !== run || !['ready', 'checked', 'stopped'].includes(shown.state)) return null
  return (
    <Section title={t('importLeft')} description={t('importLeftHint')}>
      <Text>{shown.unused.length ? shown.unused.join(' · ') : t('importLeftNone')}</Text>
    </Section>
  )
}

/** HR Time's import at go-live (T11, ADR 0014): the opening overtime balances the earlier tool shows. HR Time payroll. */
export function ImportPage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const { payroll, loading } = useAccess()
  const navigate = useNavigate()
  const run = params.run ?? null
  const [shown, setShown] = useState<ImportMappingShown | null>(null)
  if (!loading && !payroll) return <Page title={t('import')} icon="upload"><EmptyState icon="lock" title={t('hrOnly')} description={t('hrOnlyHint')} /></Page>
  return (
    <Page title={t('import')} subtitle={t('importPageHint')} icon="upload" width="wide" actions={<Help label="importWhen" texts={['importWhenText', 'importWhenSkip']} />}>
      <Stack gap="lg">
        {run ? <LeftColumns run={run} shown={shown} /> : <Text tone="muted">{t('importBalancesHint')}</Text>}
        <ImportWaiting run={run} />
        <ImportFlow key={run ?? ''} app={app} target="balances" run={run} onRunChange={(id) => navigate(id ? `/import/${id}` : '/import')} onMappingChange={setShown} />
      </Stack>
    </Page>
  )
}
