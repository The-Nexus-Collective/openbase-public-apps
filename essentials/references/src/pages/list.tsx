import { useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, EmptyState, notify, Page, Section, SegmentedControl, Select, Stack, Table, Text, TextField, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Key } from '../../shared/strings'
import { Help, NoPeople, usePeopleReady } from '../help'
import { attempt, useT } from '../i18n'
import type { ReferenceType } from '../../shared/references'
import { TypeChoice } from '../type-choice'
import { STATE_TONE, type ReferenceView } from '../views'

type Candidate = { employment: string; name: string; jobTitle: string | null; legalEntity: string | null; end: string | null }

/** HR starts a reference from the app (OPEN-268): whom it is for, interim or final, and lands in it. */
function NewReference({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, date } = useT()
  const navigate = useNavigate()
  const res = useReadAction<{ items: Candidate[] }>(app, 'referenceCandidates', open ? {} : null, { collections: [] })
  const ask = useAction<{ id: string }>(app, 'requestReference')
  const [employment, setEmployment] = useState('')
  const [kind, setKind] = useState<'interim' | 'final'>('interim')
  const [type, setType] = useState<ReferenceType>('simple')
  const [why, setWhy] = useState('')
  const [due, setDue] = useState('')
  const items = res.data?.items ?? []
  const picked = items.find((c) => c.employment === employment)
  const pick = (ref: string) => {
    setEmployment(ref)
    // Someone whose end HR Core records gets a final reference; everyone else an interim one (O26).
    setKind(items.find((c) => c.employment === ref)?.end ? 'final' : 'interim')
  }
  const start = () =>
    void attempt(t, async () => {
      const made = await ask.run({ employment, kind, type, ...(due ? { due } : {}), ...(kind === 'interim' && why.trim() ? { why: why.trim() } : {}) })
      if (made) {
        onClose()
        navigate(`/references/${made.id}`)
      }
    })
  return (
    <Dialog
      open={open}
      title={t('newReference')}
      onClose={onClose}
      actions={
        <Button variant="primary" disabled={!employment} loading={ask.loading} onPress={start}>
          {t('newReferenceStart')}
        </Button>
      }
    >
      <Stack gap="md">
        <Text tone="muted">{t('newReferenceHint')}</Text>
        <Select
          label={t('person')}
          searchable
          value={employment}
          placeholder={res.loading ? t('loading') : t('newReferencePick')}
          options={items.map((c) => ({
            value: c.employment,
            label: c.name,
            description: [c.jobTitle, c.legalEntity, c.end ? t('until', { date: date(c.end) }) : null].filter(Boolean).join(' · ') || undefined,
          }))}
          onChange={pick}
        />
        {!res.loading && items.length === 0 && <Text tone="muted">{t('newReferenceNobody')}</Text>}
        <Stack gap="xs">
          <Stack direction="horizontal" gap="xs" align="center">
            <Text weight="medium">{t('kind')}</Text>
            <Help terms={['kind']} />
          </Stack>
          <SegmentedControl value={kind} onChange={(v) => setKind(v as typeof kind)} options={(['interim', 'final'] as const).map((k) => ({ value: k, label: t(`kind_${k}` as Key) }))} />
          {picked && kind === 'final' && !picked.end && <Text tone="warning" size="sm">{t('newReferenceNoEnd')}</Text>}
        </Stack>
        <TypeChoice value={type} onChange={setType} />
        {kind === 'interim' && <TextField label={t('why')} description={t('whyHint')} value={why} onChange={setWhy} />}
        <TextField label={t('due')} type="date" value={due} onChange={setDue} />
      </Stack>
    </Dialog>
  )
}

/** The references the reader may see: HR every one, a manager those they draft, the person their issued ones. */
export function ReferencesPage() {
  const { t, date } = useT()
  const navigate = useNavigate()
  const [state, setState] = useState<'open' | 'issued' | 'cancelled'>('open')
  const [creating, setCreating] = useState(false)
  const [ownType, setOwnType] = useState<ReferenceType>('simple')
  const res = useReadAction<{ items: ReferenceView[]; hr: boolean; own: { ref: string; jobTitle: string | null; end: string | null }[] }>(app, 'listReferences', {}, { collections: ['references'] })
  const ask = useAction<{ id: string }>(app, 'requestReference')
  const hr = Boolean(res.data?.hr)
  const own = res.data?.own ?? []
  const all = res.data?.items ?? []
  const items = all.filter((r) => (state === 'open' ? !['issued', 'cancelled', 'expired'].includes(r.state) : r.state === state))
  // No reference yet is the usual empty list; for HR, an empty HR Core is the likelier reason, and it says so.
  const hrCoreEmpty = usePeopleReady(hr && !res.loading && all.length === 0) === false
  return (
    <Page
      title={t('appName')}
      subtitle={t('listHint')}
      icon="document"
      actions={
        <Stack direction="horizontal" gap="sm" align="center">
          <Help terms={['kind', 'sections']} />
          {hr && (
            <Button variant="secondary" icon="settings" onPress={() => navigate('/settings')}>
              {t('settings')}
            </Button>
          )}
          {hr && (
            <Button variant="primary" icon="add" onPress={() => setCreating(true)}>
              {t('newReference')}
            </Button>
          )}
        </Stack>
      }
    >
      <Stack gap="md">
        {own.length > 0 && (
          // The person's own way in, also once they left and no longer open HR Core (§ 109 GewO, OPEN-235).
          <Section title={t('yourReference')} description={t('yourReferenceHint')}>
            <Stack gap="sm">
              <TypeChoice value={ownType} onChange={setOwnType} />
              {own.map((e) => (
                <Stack key={e.ref} direction="horizontal" gap="sm" align="center" wrap>
                  {e.jobTitle && <Text>{e.end ? t('ownEmploymentUntil', { job: e.jobTitle, date: date(e.end) }) : e.jobTitle}</Text>}
                  <Button variant="secondary" onPress={() => void attempt(t, async () => { const r = await ask.run({ employment: e.ref, kind: e.end ? 'final' : 'interim', type: ownType }); if (r && hr) navigate(`/references/${r.id}`); else void notify({ message: t('askedHrTold'), tone: 'success' }) })}>{t(e.end ? 'askFinal' : 'askInterim')}</Button>
                </Stack>
              ))}
            </Stack>
          </Section>
        )}
        {all.length > 0 && <SegmentedControl value={state} onChange={(v) => setState(v as typeof state)} options={(['open', 'issued', 'cancelled'] as const).map((s) => ({ value: s, label: t(`filter_${s}` as Key) }))} />}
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
        ) : res.loading ? null : hrCoreEmpty ? (
          <NoPeople />
        ) : hr ? (
          <Stack gap="sm" align="center">
            <EmptyState icon="document" title={all.length ? t(`noReferences_${state}` as Key) : t('noReferencesYet')} description={t('noReferencesHint')} />
            {!all.length && (
              <Button variant="primary" icon="add" onPress={() => setCreating(true)}>
                {t('newReference')}
              </Button>
            )}
          </Stack>
        ) : (
          <EmptyState icon="document" title={t('noReferences')} description={t('noReferencesOwnHint')} />
        )}
      </Stack>
      {hr && <NewReference open={creating} onClose={() => setCreating(false)} />}
    </Page>
  )
}
