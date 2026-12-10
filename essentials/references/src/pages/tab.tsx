import { useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Button, EmptyState, Stack, Table, useNavigate, type SurfaceObject } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { ReferenceType } from '../../shared/references'
import type { Key } from '../../shared/strings'
import { attempt, useT } from '../i18n'
import { TypeChoice } from '../type-choice'
import type { ReferenceView } from '../views'

/** The References tab on HR Core's person page (ADR 0010): the person's references the reader may see, and asking for one. */
export function PersonTab({ object }: { object: SurfaceObject }) {
  const { t, date } = useT()
  const navigate = useNavigate()
  const res = useReadAction<{ items: ReferenceView[]; employments: { ref: string; jobTitle: string | null; exitDate: string | null }[] }>(app, 'referencesOf', object.ref ? { employee: object.ref } : null, { collections: ['references'] })
  const ask = useAction<{ id: string }>(app, 'requestReference')
  const [type, setType] = useState<ReferenceType>('simple')
  const items = res.data?.items ?? []
  const employments = res.data?.employments ?? []
  if (!res.loading && !items.length && !employments.length) return <EmptyState icon="document" title={t('noReferences')} description={t('noReferencesTabHint')} />
  return (
    <Stack gap="md">
      {employments.length > 0 && <TypeChoice value={type} onChange={setType} />}
      {employments.map((e) => (
        <Stack key={e.ref} direction="horizontal" gap="sm" wrap>
          {!e.exitDate && <Button variant="secondary" onPress={() => void attempt(t, async () => { const r = await ask.run({ employment: e.ref, kind: 'interim', type }); if (r) navigate(`/references/${r.id}`) })}>{t('askInterim')}</Button>}
          {e.exitDate && <Button variant="secondary" onPress={() => void attempt(t, async () => { const r = await ask.run({ employment: e.ref, kind: 'final', type }); if (r) navigate(`/references/${r.id}`) })}>{t('askFinal')}</Button>}
        </Stack>
      ))}
      {items.length > 0 && (
        <Table
          columns={[{ key: 'kind', label: t('kind') }, { key: 'state', label: t('state'), width: 'sm' }, { key: 'issued', label: t('issuedOn'), width: 'sm' }]}
          rows={items.map((r) => ({ id: r.id, kind: t(`kind_${r.kind}` as Key), state: t(`state_${r.state}` as Key), issued: r.issuedOn ? date(r.issuedOn) : '' }))}
          rowPath="/references/{id}"
          onRowPress={(id) => navigate(`/references/${id}`)}
        />
      )}
    </Stack>
  )
}
