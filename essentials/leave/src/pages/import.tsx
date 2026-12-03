import { ImportFlow } from '@openbase/app-sdk/import/ui'
import { EmptyState, Page, SegmentedControl, Stack, Text, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { useAccess, useT } from '../i18n'

const TARGETS = ['absences', 'balances'] as const
type Target = (typeof TARGETS)[number]
const isTarget = (v: string | undefined): v is Target => (TARGETS as readonly string[]).includes(v ?? '')

/** Leave's import at go-live (ADR 0014, L23): the absences, then the balances the earlier tool shows. HR for leave. */
export function ImportPage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const { hr } = useAccess()
  const navigate = useNavigate()
  const target: Target = isTarget(params.target) ? params.target : 'absences'
  const run = params.run
  if (!hr) return <Page title={t('import')} icon="upload"><EmptyState icon="lock" title={t('errorForbidden')} /></Page>
  return (
    <Page title={t('import')} icon="upload" width="wide">
      {!run ? (
        <Stack gap="sm">
          <SegmentedControl value={target} options={TARGETS.map((x) => ({ value: x, label: t(x === 'absences' ? 'importAbsences' : 'importBalances') }))} onChange={(v) => navigate(`/import/${v}`)} />
          <Text tone="muted">{t('importHint')}</Text>
        </Stack>
      ) : null}
      <ImportFlow key={`${target}:${run ?? ''}`} app={app} target={target} run={run} onRunChange={(id) => navigate(id ? `/import/${target}/${id}` : `/import/${target}`)} />
    </Page>
  )
}
