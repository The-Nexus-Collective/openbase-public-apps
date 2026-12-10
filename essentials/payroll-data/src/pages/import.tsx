import { ImportFlow } from '@openbase/app-sdk/import/ui'
import { Page, Stack, Text, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { PayrollOnly } from '../help'
import { useRoles, useT } from '../i18n'

/** Payroll data's own master data at go-live (ADR 0014): one row per employment, every country's fields as columns. Payroll roles. */
export function ImportPage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const { payroll, loading } = useRoles()
  const navigate = useNavigate()
  if (!loading && !payroll)
    return (
      <Page title={t('import')} icon="upload">
        <PayrollOnly />
      </Page>
    )
  return (
    <Page title={t('import')} icon="upload" width="wide">
      {!params.run && (
        <Stack gap="sm">
          <Text tone="muted">{t('importHint')}</Text>
        </Stack>
      )}
      <ImportFlow app={app} target="masterData" run={params.run} onRunChange={(id) => navigate(id ? `/import/${id}` : '/import')} />
    </Page>
  )
}
