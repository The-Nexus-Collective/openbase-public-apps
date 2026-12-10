import { useEffect, useState } from 'react'
import type { Money } from '@openbase/app-sdk'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Button, Checkbox, Dialog, EmptyState, Form, Heading, Link, Page, PeopleField, Section, Select, Skeleton, Stack, Switch, Table, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Applies, Duty } from '../../shared/duties'
import type { Key } from '../../shared/strings'
import { Help } from '../help'
import { attempt, useT } from '../i18n'
import { STANDING_TONES } from '../views'
import { RequestSections } from './requests'
import { StatementSections } from './statements'
import { standingKey } from './positions'

type Policy = { id: string; legalEntity: string; legalEntityName: string | null; criteria: string; published: boolean; publishedOn: string | null; showOwnBand: boolean; showRanges: boolean; tariff: 'none' | 'bound' | 'applying'; worksCouncil: boolean; councilMembers: string[] }
type Range = { id: string; jobName: string | null; locationName: string | null; min: Money; mid: Money; max: Money; validFrom: string }
type Mine = { legalEntity: string; legalEntityName: string; jobName: string | null; band: { min: Money; mid: Money; max: Money }; validFrom: string; position: number | null; standing: string }
type Ranges = { legalEntity: string; legalEntityName: string; bands: Range[] }
type Establishment = { id: string | null; name: string | null; locations: string[]; headcount: number }
type Entity = { ref: string; name: string; country: string | null; headcount: number; duties: Duty[]; establishments: Establishment[]; locations: { ref: string; name: string }[] }
export type Transparency = { hr: boolean; today: string | null; entities: Entity[]; policies: Policy[]; mine: Mine[]; ranges: Ranges[]; rangeApps: string[]; apps: { id: string; name: string; asks: boolean }[] }

const APPLIES_TONES: Record<Applies, 'success' | 'neutral' | 'warning' | 'info'> = { yes: 'warning', no: 'neutral', option: 'info', voluntary: 'neutral', onRequest: 'info' }

/** Pay transparency: the published pay criteria for everyone; for HR also which duties each legal entity has and why (C12, C16). */
export function TransparencyPage() {
  const { t, date, money } = useT()
  const data = useReadAction<Transparency>(app, 'transparencyData', {}, { collections: ['policies', 'settings'] })
  const [duty, setDuty] = useState<{ entity: Entity; duty: Duty } | null>(null)
  const [editing, setEditing] = useState<Entity | null>(null)
  const d = data.data
  if (!d) return <Page title={t('transparency')}><Skeleton lines={8} /></Page>
  const published = d.policies.filter((p) => p.published)
  const dutyText = (x: Duty) => t(`dutyDetail_${x.key}_${x.applies}` as Key, Object.fromEntries(Object.entries(x.params).map(([k, v]) => [k, typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? date(v) : v])))
  return (
    <Page title={t('transparency')} width="wide">
      <Stack gap="lg">
        <Section title={t('criteriaTitle')} description={t('criteriaHint')}>
          {published.length ? (
            <Stack gap="lg">
              {published.map((p) => (
                <Stack key={p.id} gap="xs">
                  <Heading level={3}>{p.legalEntityName ?? ''}</Heading>
                  {p.publishedOn ? <Text tone="muted" size="sm">{t('publishedOn', { date: date(p.publishedOn) })}</Text> : null}
                  <Text>{p.criteria}</Text>
                </Stack>
              ))}
            </Stack>
          ) : (
            <EmptyState icon="file-text" title={t('noCriteriaTitle')} description={t(d.hr ? 'noCriteriaHintHr' : 'noCriteriaHint')} />
          )}
        </Section>
        {d.mine.map((m) => (
          <Section key={m.legalEntity} title={t('yourBandTitle')} description={t('yourBandHint', { entity: m.legalEntityName })}>
            <Stack direction="horizontal" gap="md" align="center" wrap>
              <Text weight="semibold">{m.jobName ?? ''}</Text>
              <Text>{t('bandRange', { min: money(m.band.min), mid: money(m.band.mid), max: money(m.band.max) })}</Text>
              {m.standing === 'noPay' ? null : <Badge tone={STANDING_TONES[m.standing as keyof typeof STANDING_TONES] ?? 'neutral'}>{t(standingKey(m.standing))}</Badge>}
              <Text tone="muted" size="sm">{t('bandSince', { date: date(m.validFrom) })}</Text>
            </Stack>
          </Section>
        ))}
        {d.ranges.map((r) => (
          <Section key={r.legalEntity} title={t('rangesOf', { entity: r.legalEntityName })} description={t('rangesHint')}>
            <Table
              columns={[
                { key: 'job', label: t('job') },
                { key: 'place', label: t('location'), type: 'subtitle' },
                { key: 'min', label: t('minimum'), align: 'end', width: 'sm' },
                { key: 'max', label: t('maximum'), align: 'end', width: 'sm' },
                { key: 'from', label: t('from'), type: 'date', width: 'sm' },
              ]}
              rows={r.bands.map((b) => ({ id: b.id, job: b.jobName ?? '', place: b.locationName ?? '', min: money(b.min), max: money(b.max), from: b.validFrom }))}
            />
          </Section>
        ))}
        <RequestSections />
        <StatementSections />
        {d.hr ? <EstablishmentsSection entities={d.entities} /> : null}
        {d.hr ? (
          <Section title={t('criteriaManageTitle')} description={t('criteriaManageHint')}>
            <Table
              columns={[
                { key: 'entity', label: t('legalEntity') },
                { key: 'state', label: t('state'), type: 'badge', tones: { [t('criteriaPublished')]: 'success', [t('criteriaDraft')]: 'warning', [t('criteriaNone')]: 'neutral' } },
                { key: 'on', label: t('publishedOnColumn'), type: 'date', width: 'sm' },
                { key: 'own', label: t('ownBandShown'), type: 'badge', tones: { [t('bandsShownYes')]: 'info', [t('bandsShownNo')]: 'neutral' } },
                { key: 'ranges', label: t('rangesShown'), type: 'badge', tones: { [t('bandsShownYes')]: 'info', [t('bandsShownNo')]: 'neutral' } },
              ]}
              rows={d.entities.map((e) => {
                const p = d.policies.find((x) => x.legalEntity === e.ref)
                return { id: e.ref, entity: e.name, state: t(p ? (p.published ? 'criteriaPublished' : 'criteriaDraft') : 'criteriaNone'), on: p?.publishedOn ?? '', own: t(p?.showOwnBand ? 'bandsShownYes' : 'bandsShownNo'), ranges: t(p?.showRanges ? 'bandsShownYes' : 'bandsShownNo') }
              })}
              onRowPress={(id) => setEditing(d.entities.find((e) => e.ref === id) ?? null)}
            />
          </Section>
        ) : null}
        {d.hr ? (
          <Section title={t('dutiesTitle')} description={t('dutiesHint')} actions={<Help terms={['duties']} />}>
            <Table
              columns={[
                { key: 'entity', label: t('legalEntity') },
                { key: 'duty', label: t('duty') },
                { key: 'applies', label: t('applies'), type: 'badge', tones: Object.fromEntries(Object.entries(APPLIES_TONES).map(([k, tone]) => [t(`applies_${k}` as Key), tone])) },
                { key: 'detail', label: t('dutyDetail') },
                { key: 'basis', label: t('dutyBasis'), type: 'badge', tones: { [t('basis_law')]: 'success', [t('basis_directive')]: 'info' } },
              ]}
              rows={d.entities.flatMap((e) =>
                e.duties.map((x) => ({ id: `${e.ref}|${x.key}`, entity: `${e.name} (${t('headcountShort', { n: e.headcount })})`, duty: t(`duty_${x.key}` as Key), applies: t(`applies_${x.applies}` as Key), detail: dutyText(x), basis: t(x.basis === 'directive' ? 'basis_directive' : 'basis_law') })),
              )}
              onRowPress={(id) => {
                const [ref, key] = id.split('|')
                const e = d.entities.find((x) => x.ref === ref)
                const x = e?.duties.find((y) => y.key === key)
                if (e && x) setDuty({ entity: e, duty: x })
              }}
            />
            <Text tone="muted" size="sm">{t('notLegalAdvice')}</Text>
          </Section>
        ) : null}
      </Stack>
      <Dialog open={duty !== null} size="md" title={duty ? t(`duty_${duty.duty.key}` as Key) : ''} onClose={() => setDuty(null)} actions={<Button variant="secondary" onPress={() => setDuty(null)}>{t('close')}</Button>}>
        {duty ? (
          <Stack gap="sm">
            <Text>{dutyText(duty.duty)}</Text>
            <Text tone="muted">{duty.duty.source}</Text>
            {duty.duty.note ? <Text tone="muted" size="sm">{duty.duty.note}</Text> : null}
            {duty.duty.basis === 'directive' ? <Badge tone="info">{t('basis_directive')}</Badge> : null}
            {duty.duty.url ? <Link href={duty.duty.url}>{t('readTheLaw')}</Link> : null}
          </Stack>
        ) : null}
      </Dialog>
      <PolicyDialog entity={editing} policy={editing ? (d.policies.find((p) => p.legalEntity === editing.ref) ?? null) : null} onClose={() => setEditing(null)} />
    </Page>
  )
}

function PolicyDialog({ entity, policy, onClose }: { entity: Entity | null; policy: Policy | null; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'savePolicy')
  const [form, setForm] = useState({ criteria: '', published: false, showOwnBand: false, showRanges: false, tariff: 'none', worksCouncil: false, councilMembers: [] as string[] })
  useEffect(() => {
    if (entity) setForm({ criteria: policy?.criteria ?? '', published: policy?.published ?? false, showOwnBand: policy?.showOwnBand ?? false, showRanges: policy?.showRanges ?? false, tariff: policy?.tariff ?? 'none', worksCouncil: policy?.worksCouncil ?? false, councilMembers: policy?.councilMembers ?? [] })
    // Filled when another legal entity is opened.
  }, [entity?.ref ?? null])
  async function submit() {
    if (!entity) return
    if (await attempt(t, () => save.run({ legalEntity: entity.ref, criteria: form.criteria, published: form.published, showOwnBand: form.showOwnBand, showRanges: form.showRanges, tariff: form.tariff, worksCouncil: form.worksCouncil, councilMembers: form.councilMembers }))) onClose()
  }
  return (
    <Dialog
      open={entity !== null}
      size="lg"
      title={entity ? t('criteriaFor', { name: entity.name }) : ''}
      description={t('criteriaDialogHint')}
      onClose={onClose}
      actions={
        <Stack direction="horizontal" gap="sm" justify="end">
          <Button variant="secondary" onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" disabled={form.published && !form.criteria.trim()} loading={save.loading} onPress={() => void submit()}>{t('save')}</Button>
        </Stack>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <TextField label={t('criteriaTitle')} multiline placeholder={t('criteriaExample')} value={form.criteria} onChange={(v) => setForm((f) => ({ ...f, criteria: v }))} />
          <Switch label={t('criteriaPublish')} description={t('criteriaPublishHint')} checked={form.published} onChange={(v) => setForm((f) => ({ ...f, published: v }))} />
          <Switch label={t('showOwnBand')} description={t('showOwnBandHint')} checked={form.showOwnBand} onChange={(v) => setForm((f) => ({ ...f, showOwnBand: v }))} />
          <Switch label={t('showRanges')} description={t('showRangesHint')} checked={form.showRanges} onChange={(v) => setForm((f) => ({ ...f, showRanges: v }))} />
          <Select label={t('tariff')} value={form.tariff} options={(['none', 'bound', 'applying'] as const).map((x) => ({ value: x, label: t(`tariff_${x}` as Key) }))} onChange={(v) => setForm((f) => ({ ...f, tariff: v }))} />
          <Text tone="muted" size="sm">{t('tariffHint')}</Text>
          <Switch label={t('worksCouncil')} description={t('worksCouncilHint')} checked={form.worksCouncil} onChange={(v) => setForm((f) => ({ ...f, worksCouncil: v }))} />
          {form.worksCouncil ? <PeopleField label={t('councilMembers')} description={t('councilMembersHint')} value={form.councilMembers} onChange={(v) => setForm((f) => ({ ...f, councilMembers: v }))} /> : null}
        </Stack>
      </Form>
    </Dialog>
  )
}

/** Settings: which other apps read pay ranges as themselves (connections, shown last). */
export function RangeApps() {
  const { t } = useT()
  const data = useReadAction<Transparency>(app, 'transparencyData', {}, { collections: ['settings'] })
  const save = useAction(app, 'saveRangeApps')
  const d = data.data
  const granted = new Set(d?.rangeApps ?? [])
  const apps = (d?.apps ?? []).filter((a) => a.asks || granted.has(a.id))
  const toggle = (id: string) => {
    const next = new Set(granted)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    void attempt(t, () => save.run({ apps: [...next] }))
  }
  return (
    <Section title={t('rangeAppsTitle')} description={t('rangeAppsHint')} actions={<Help terms={['payRange']} />}>
      {apps.length ? (
        <Table
          columns={[
            { key: 'name', label: t('app') },
            { key: 'allowed', label: t('readsRanges'), type: 'checkbox', width: 'sm' },
          ]}
          rows={apps.map((a) => ({ id: a.id, name: a.name, allowed: granted.has(a.id) }))}
          onRowPress={toggle}
        />
      ) : (
        <EmptyState icon="link" title={t('noRangeAppsTitle')} description={t('noRangeAppsHint')} />
      )}
    </Section>
  )
}


/** Establishments (§ 12(1) EntgTranspG): HR groups a legal entity's locations; the rest counts as one more. */
function EstablishmentsSection({ entities }: { entities: Entity[] }) {
  const { t } = useT()
  const [editing, setEditing] = useState<{ entity: Entity; establishment: Establishment | null } | null>(null)
  const rows = entities.flatMap((e) => e.establishments.map((g) => ({ id: `${e.ref}|${g.id ?? ''}`, entity: e.name, name: g.name ?? t('restEstablishment'), locations: g.id ? g.locations.map((l) => e.locations.find((x) => x.ref === l)?.name ?? '').join(', ') : t('otherLocations'), people: String(g.headcount) })))
  return (
    <Section
      title={t('establishmentsTitle')}
      description={t('establishmentsHint')}
      actions={<Button icon="add" onPress={() => entities[0] && setEditing({ entity: entities[0], establishment: null })}>{t('addEstablishment')}</Button>}
    >
      <Table
        columns={[
          { key: 'entity', label: t('legalEntity') },
          { key: 'name', label: t('establishment') },
          { key: 'locations', label: t('locationsLabel') },
          { key: 'people', label: t('headcount'), type: 'number', width: 'sm' },
        ]}
        rows={rows}
        onRowPress={(id) => {
          const [ref, gid] = id.split('|')
          const e = entities.find((x) => x.ref === ref)
          const g = e?.establishments.find((x) => x.id === gid)
          if (e && g) setEditing({ entity: e, establishment: g })
        }}
      />
      <EstablishmentDialog editing={editing} entities={entities} onClose={() => setEditing(null)} />
    </Section>
  )
}

function EstablishmentDialog({ editing, entities, onClose }: { editing: { entity: Entity; establishment: Establishment | null } | null; entities: Entity[]; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'saveEstablishment')
  const remove = useAction(app, 'deleteEstablishment')
  const [form, setForm] = useState({ entity: '', name: '', locations: [] as string[] })
  useEffect(() => {
    if (editing) setForm({ entity: editing.entity.ref, name: editing.establishment?.name ?? '', locations: editing.establishment?.locations ?? [] })
    // Filled when another establishment is opened.
  }, [editing?.establishment?.id ?? null, editing?.entity.ref ?? null])
  if (!editing) return null
  const entity = entities.find((e) => e.ref === form.entity) ?? editing.entity
  const id = editing.establishment?.id ?? null
  const toggle = (ref: string, on: boolean) => setForm((f) => ({ ...f, locations: on ? [...f.locations, ref] : f.locations.filter((x) => x !== ref) }))
  async function submit() {
    if (await attempt(t, () => save.run({ establishment: id, legalEntity: entity.ref, name: form.name, locations: form.locations }))) onClose()
  }
  return (
    <Dialog
      open
      size="md"
      title={t(id ? 'editEstablishment' : 'addEstablishment')}
      description={t('establishmentDialogHint')}
      onClose={onClose}
      actions={
        <Stack direction="horizontal" gap="sm" justify="end">
          {id ? <Button variant="danger" loading={remove.loading} onPress={() => void attempt(t, () => remove.run({ establishment: id })).then((ok) => ok && onClose())}>{t('delete')}</Button> : null}
          <Button variant="secondary" onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" loading={save.loading} onPress={() => void submit()}>{t('save')}</Button>
        </Stack>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <Select label={t('legalEntity')} value={entity.ref} disabled={Boolean(id)} options={entities.map((e) => ({ value: e.ref, label: e.name }))} onChange={(v) => setForm((f) => ({ ...f, entity: v, locations: [] }))} />
          <TextField label={t('name')} value={form.name} placeholder={t('establishmentExample')} onChange={(v) => setForm((f) => ({ ...f, name: v }))} />
          {entity.locations.length ? entity.locations.map((l) => <Checkbox key={l.ref} label={l.name} checked={form.locations.includes(l.ref)} onChange={(v) => toggle(l.ref, v)} />) : <Text tone="muted">{t('noLocations')}</Text>}
        </Stack>
      </Form>
    </Dialog>
  )
}
