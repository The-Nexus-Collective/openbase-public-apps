import { useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Button, EmptyState, notify, Page, Section, SegmentedControl, Stack, Table, Text, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Key } from '../../shared/strings'
import { Help } from '../help'
import { attempt, useT } from '../i18n'
import { STATE_TONE, type ReferenceView } from '../views'

/** The references the reader may see: HR every one, a manager those they draft, the person their issued ones. */
export function ReferencesPage() {
  const { t, date } = useT()
  const navigate = useNavigate()
  const [state, setState] = useState<'open' | 'issued' | 'cancelled'>('open')
  const res = useReadAction<{ items: ReferenceView[]; hr: boolean; own: { ref: string; jobTitle: string | null; end: string | null }[] }>(app, 'listReferences', {}, { collections: ['references'] })
  const ask = useAction<{ id: string }>(app, 'requestReference')
  const own = res.data?.own ?? []
  const items = (res.data?.items ?? []).filter((r) => (state === 'open' ? !['issued', 'cancelled', 'expired'].includes(r.state) : r.state === state))
  return (
    <Page title={t('appName')} subtitle={t('listHint')} icon="document" actions={<Help terms={['kind']} />}>
      <Stack gap="md">
        {own.length > 0 && (
          // The person's own way in, also once they left and no longer open HR Core (§ 109 GewO, OPEN-235).
          <Section title={t('yourReference')} description={t('yourReferenceHint')}>
            <Stack gap="sm">
              {own.map((e) => (
                <Stack key={e.ref} direction="horizontal" gap="sm" align="center" wrap>
                  {e.jobTitle && <Text>{e.end ? t('ownEmploymentUntil', { job: e.jobTitle, date: date(e.end) }) : e.jobTitle}</Text>}
                  <Button variant="secondary" onPress={() => void attempt(t, async () => { const r = await ask.run({ employment: e.ref, kind: e.end ? 'final' : 'interim' }); if (r && res.data?.hr) navigate(`/references/${r.id}`); else void notify({ message: t('askedHrTold'), tone: 'success' }) })}>{t(e.end ? 'askFinal' : 'askInterim')}</Button>
                </Stack>
              ))}
            </Stack>
          </Section>
        )}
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
          <EmptyState icon="document" title={t('noReferences')} description={res.data?.hr ? t('noReferencesHint') : t('noReferencesOwnHint')} />
        )}
      </Stack>
    </Page>
  )
}
