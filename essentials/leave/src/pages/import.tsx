import { useState } from 'react'
import { ImportFlow, type ImportMappingShown } from '@openbase/app-sdk/import/ui'
import { EmptyState, Page, SegmentedControl, Stack, Text, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { useAccess, useT } from '../i18n'
import { EzlaImport } from './ezla'
import { ImportLeft } from './import-left'
import { ImportWaiting } from './import-waiting'

const TARGETS = ['absences', 'balances', 'ezla'] as const
type Target = (typeof TARGETS)[number]
const isTarget = (v: string | undefined): v is Target => (TARGETS as readonly string[]).includes(v ?? '')

/**
 * Leave's import at go-live (ADR 0014, L23): the absences, then the balances the earlier tool shows. HR for leave.
 * Besides, the e-ZLA of PUE ZUS (PL63) whenever new sick notes came in: HR (leave) with the health role.
 */
export function ImportPage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const { hr, health } = useAccess()
  const navigate = useNavigate()
  const target: Target = isTarget(params.target) ? params.target : 'absences'
  const run = params.run
  const [shown, setShown] = useState<ImportMappingShown | null>(null)
  if (!hr) return <Page title={t('import')} icon="upload"><EmptyState icon="lock" title={t('errorForbidden')} description={t('hrOnlyHint')} /></Page>
  return (
    <Page title={t('import')} subtitle={t('importPageHint')} icon="upload" width="wide">
      {!run ? (
        <Stack gap="sm">
          <SegmentedControl
            value={target}
            options={TARGETS.filter((x) => x !== 'ezla' || health).map((x) => ({ value: x, label: t(x === 'absences' ? 'importAbsences' : x === 'balances' ? 'importBalances' : 'ezla') }))}
            onChange={(v) => navigate(`/import/${v}`)}
          />
          {target !== 'ezla' ? <Text tone="muted">{t('importHint')}</Text> : null}
          {target !== 'ezla' ? <ImportWaiting /> : null}
        </Stack>
      ) : null}
      {target === 'ezla' ? (
        health ? <EzlaImport /> : <EmptyState icon="lock" title={t('errorForbidden')} description={t('ezlaHealthOnly')} />
      ) : (
        <>
          {run ? <ImportLeft run={run} shown={shown} /> : null}
          {run ? <ImportWaiting run={run} /> : null}
          <ImportFlow key={`${target}:${run ?? ''}`} app={app} target={target} run={run} onRunChange={(id) => navigate(id ? `/import/${target}/${id}` : `/import/${target}`)} onMappingChange={setShown} />
        </>
      )}
    </Page>
  )
}
