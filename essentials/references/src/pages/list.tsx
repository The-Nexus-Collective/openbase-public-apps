import { useState } from 'react'
import { useReadAction } from '@openbase/app-sdk/react'
import { EmptyState, Page, SegmentedControl, Stack, Table, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Key } from '../../shared/strings'
import { useT } from '../i18n'
import { STATE_TONE, type ReferenceView } from '../views'

/** The references the reader may see: HR every one, a manager those they draft, the person their issued ones. */
export function ReferencesPage() {
  const { t, date } = useT()
  const navigate = useNavigate()
  const [state, setState] = useState<'open' | 'issued' | 'cancelled'>('open')
  const res = useReadAction<{ items: ReferenceView[]; hr: boolean }>(app, 'listReferences', {}, { collections: ['references'] })
  const items = (res.data?.items ?? []).filter((r) => (state === 'open' ? !['issued', 'cancelled', 'expired'].includes(r.state) : r.state === state))
  return (
    <Page title={t('appName')} icon="file-text">
      <Stack gap="md">
        <SegmentedControl value={state} onChange={(v) => setState(v as typeof state)} options={(['open', 'issued', 'cancelled'] as const).map((s) => ({ value: s, label: t(`filter_${s}` as Key) }))} />
        {items.length ? (
          <Table
            columns={[
              { key: 'name', label: t('person') },
              { key: 'kind', label: t('kind'), width: 'sm' },
              { key: 'due', label: t('due'), width: 'sm' },
              { key: 'state', label: t('state'), width: 'sm', type: 'badge', tones: Object.fromEntries(Object.entries(STATE_TONE).map(([k, v]) => [t(`state_${k}` as Key), v])) },
            ]}
            rows={items.map((r) => ({ id: r.id, name: r.name, kind: t(`kind_${r.kind}` as Key), due: r.due ? date(r.due) : '', state: t(`state_${r.state}` as Key) }))}
            rowPath="/references/{id}"
            onRowPress={(id) => navigate(`/references/${id}`)}
          />
        ) : (
          <EmptyState icon="file-text" title={t('noReferences')} description={res.data?.hr ? t('noReferencesHint') : undefined} />
        )}
      </Stack>
    </Page>
  )
}
