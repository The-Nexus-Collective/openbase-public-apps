import { useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Button, EmptyState, Page, Section, Skeleton, Stack, Table, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Key } from '../../shared/strings'
import { Help } from '../help'
import { attempt, useT } from '../i18n'
import { CycleDialog } from './cycle-dialog'

type CycleRow = { id: string; name: string; kind: 'review' | 'bonus'; state: string; currency: string; budgetPercent: number; budgetAmount: string | null; effectiveDate: string | null; snapshotOn: string | null; writtenAt: string | null }

const STATE_TONES = { draft: 'neutral', open: 'info', closed: 'warning', inApproval: 'warning', completed: 'success', archived: 'neutral' } as const

/** The review cycles: HR prepares and runs them; supervisors find the open ones with people of theirs. */
export function CyclesPage() {
  const { t, percent, money } = useT()
  const navigate = useNavigate()
  const list = useReadAction<{ hr: boolean; cycles: CycleRow[] }>(app, 'cycleList', {}, { collections: ['cycles'] })
  const [adding, setAdding] = useState(false)
  const remove = useAction(app, 'deleteCycle')
  const hr = Boolean(list.data?.hr)
  const rows = list.data?.cycles ?? []
  const state = (s: string) => t(`cycleState_${s}` as Key)
  return (
    <Page title={t('cycles')} width="wide">
      <Section
        title={t('cyclesTitle')}
        description={t(hr ? 'cyclesHint' : 'cyclesHintSupervisor')}
        actions={
          <Stack direction="horizontal" gap="sm" align="center">
            <Help terms={['cycle', 'budget']} />
            {hr ? <Button icon="add" onPress={() => setAdding(true)}>{t('newCycle')}</Button> : null}
          </Stack>
        }
      >
        {list.loading && !list.data ? (
          <Skeleton lines={5} />
        ) : rows.length ? (
          <Table
            columns={[
              { key: 'name', label: t('name') },
              { key: 'kind', label: t('cycleKind'), type: 'subtitle' },
              { key: 'state', label: t('state'), type: 'badge', tones: Object.fromEntries(Object.entries(STATE_TONES).map(([k, tone]) => [state(k), tone])) },
              { key: 'budget', label: t('budget'), type: 'number', width: 'sm' },
              { key: 'effective', label: t('effectiveFrom'), type: 'date', width: 'sm' },
            ]}
            rows={rows.map((c) => ({ id: c.id, name: c.name, kind: t(`cycleKind_${c.kind}` as Key), state: state(c.state), budget: c.budgetAmount ? money({ amount: c.budgetAmount, currency: c.currency }) : percent(c.budgetPercent), effective: c.effectiveDate ?? '' }))}
            rowPath="/cycles/{id}"
            onRowPress={(id) => navigate(`/cycles/${id}`)}
            rowMenu={hr ? [{ id: 'delete', label: t('deleteOrArchive'), icon: 'archive', tone: 'danger' }] : undefined}
            onRowAction={({ rowId }) => void attempt(t, () => remove.run({ cycle: rowId }))}
          />
        ) : (
          <EmptyState icon="calendar" title={t('noCyclesTitle')} description={t(hr ? 'noCyclesHint' : 'noCyclesSupervisor')} />
        )}
      </Section>
      {hr ? <CycleDialog open={adding} cycle={null} onClose={() => setAdding(false)} onSaved={(id) => navigate(`/cycles/${id}`)} /> : null}
    </Page>
  )
}
