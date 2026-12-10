import { useEffect, useState } from 'react'
import { useAction, usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Button, Checkbox, Dialog, EmptyState, Form, PeopleField, Section, Select, Stack, Table, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { attempt, formatDate } from '../hr'
import { picked, shown } from '../select'
import { Help, needOf } from '../help'
import { useT, type Key } from '../i18n'
import { DialogActions } from './legal-entity-dialog'

type Binding = 'none' | 'bound' | 'applying'
type Establishment = { id: string; name: string; validFrom: string | null; validTo: string | null }
type Council = { id: string; establishment: string | null; validFrom: string; validTo: string | null; members: string[]; current: boolean }
type Entity = {
  id: string
  name: string
  country: string | null
  collectiveBinding: Binding
  collectiveAgreement: string | null
  worksCouncil: boolean
  locations: { id: string; name: string; establishment: string | null }[]
  establishments: Establishment[]
  councils: Council[]
}
type Data = { entities: Entity[] }

const BINDINGS: readonly Binding[] = ['none', 'bound', 'applying']

/**
 * Establishments, collective agreements and works councils: organisation facts HR keeps once for every app
 * (establishment@1, works-council@1, legal-entity@1). Everyone on the HR side reads them; HR changes them.
 */
export function Representation({ hr }: { hr: boolean }) {
  const { t, locale } = useT()
  const data = useReadAction<Data>(app, 'representationData', {}, { collections: ['legalEntities', 'locations', 'establishments', 'worksCouncils'] })
  const entities = data.data?.entities ?? []
  const { name } = usePeople(app, { ids: entities.flatMap((e) => e.councils.flatMap((c) => c.members)) })
  const [binding, setBinding] = useState<Entity | null>(null)
  const [group, setGroup] = useState<{ entity: Entity; establishment: Establishment | null } | null>(null)
  const [council, setCouncil] = useState<{ entity: Entity; council: Council | null } | null>(null)
  const removeGroup = useAction(app, 'deleteEstablishment')
  const removeCouncil = useAction(app, 'deleteWorksCouncil')
  const del = [{ id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' as const }]
  const period = (from: string | null, to: string | null) => (from || to ? `${from ? formatDate(from, locale) : '…'} – ${to ? formatDate(to, locale) : '…'}` : t('rep_always'))
  const groupName = (e: Entity, id: string | null) => (id ? (e.establishments.find((g) => g.id === id)?.name ?? '') : t('rep_wholeEntity'))
  const groups = entities.flatMap((e) => e.establishments.map((g) => ({ e, g })))
  const councils = entities.flatMap((e) => e.councils.map((c) => ({ e, c })))
  const first = entities[0]
  return (
    <>
      <Section title={t('rep_bindingTitle')} description={t('rep_bindingHint')} actions={<Help area="representation" />}>
        <Table
          columns={[
            { key: 'entity', label: t('legalEntity') },
            { key: 'binding', label: t('rep_binding') },
            { key: 'agreement', label: t('rep_agreement') },
            { key: 'council', label: t('rep_worksCouncil'), type: 'badge', tones: { [t('yes')]: 'success', [t('no')]: 'neutral' } },
          ]}
          rows={entities.map((e) => ({ id: e.id, entity: e.name, binding: t(`rep_binding_${e.collectiveBinding}` as Key), agreement: e.collectiveAgreement ?? '', council: t(e.worksCouncil ? 'yes' : 'no') }))}
          onRowPress={hr ? (id) => setBinding(entities.find((e) => e.id === id) ?? null) : undefined}
        />
      </Section>
      <Section
        title={t('rep_establishmentsTitle')}
        description={t('rep_establishmentsHint')}
        actions={
          <Stack direction="horizontal" gap="sm" align="center">
            <Help area="representation" />
            {hr && first ? <Button icon="add" onPress={() => setGroup({ entity: first, establishment: null })}>{t('rep_newEstablishment')}</Button> : null}
          </Stack>
        }
      >
        {groups.length ? (
          <Table
            columns={[
              { key: 'entity', label: t('legalEntity') },
              { key: 'name', label: t('rep_establishment') },
              { key: 'locations', label: t('locations') },
              { key: 'period', label: t('rep_period') },
            ]}
            rows={groups.map(({ e, g }) => ({ id: g.id, entity: e.name, name: g.name, locations: e.locations.filter((l) => l.establishment === g.id).map((l) => l.name).join(', '), period: period(g.validFrom, g.validTo) }))}
            onRowPress={hr ? (id) => { const hit = groups.find((x) => x.g.id === id); if (hit) setGroup({ entity: hit.e, establishment: hit.g }) } : undefined}
            rowMenu={hr ? del : undefined}
            onRowAction={({ rowId }) => void attempt(() => removeGroup.run({ establishment: rowId }))}
          />
        ) : (
          <EmptyState icon="building" title={t('rep_noEstablishments')} description={t('rep_noEstablishmentsHint')} />
        )}
      </Section>
      <Section
        title={t('rep_councilsTitle')}
        description={t('rep_councilsHint')}
        actions={
          <Stack direction="horizontal" gap="sm" align="center">
            <Help area="representation" />
            {hr && first ? <Button icon="add" onPress={() => setCouncil({ entity: first, council: null })}>{t('rep_newCouncil')}</Button> : null}
          </Stack>
        }
      >
        {councils.length ? (
          <Table
            columns={[
              { key: 'entity', label: t('legalEntity') },
              { key: 'establishment', label: t('rep_establishment') },
              { key: 'term', label: t('rep_term') },
              { key: 'members', label: t('rep_members') },
              { key: 'state', label: t('state'), type: 'badge', tones: { [t('rep_current')]: 'success', [t('rep_notCurrent')]: 'neutral' } },
            ]}
            rows={councils.map(({ e, c }) => ({ id: c.id, entity: e.name, establishment: groupName(e, c.establishment), term: period(c.validFrom, c.validTo), members: c.members.map(name).join(', '), state: t(c.current ? 'rep_current' : 'rep_notCurrent') }))}
            onRowPress={hr ? (id) => { const hit = councils.find((x) => x.c.id === id); if (hit) setCouncil({ entity: hit.e, council: hit.c }) } : undefined}
            rowMenu={hr ? del : undefined}
            onRowAction={({ rowId }) => void attempt(() => removeCouncil.run({ worksCouncil: rowId }))}
          />
        ) : (
          <EmptyState icon="users" title={t('rep_noCouncils')} description={t(needOf('representation'))} />
        )}
      </Section>
      <BindingDialog entity={binding} onClose={() => setBinding(null)} />
      <EstablishmentDialog editing={group} entities={entities} onClose={() => setGroup(null)} />
      <CouncilDialog editing={council} entities={entities} onClose={() => setCouncil(null)} />
    </>
  )
}

function BindingDialog({ entity, onClose }: { entity: Entity | null; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'saveLegalEntity')
  const [form, setForm] = useState({ binding: 'none' as Binding, agreement: '' })
  useEffect(() => {
    if (entity) setForm({ binding: entity.collectiveBinding, agreement: entity.collectiveAgreement ?? '' })
    // Filled when another legal entity is opened.
  }, [entity?.id ?? null])
  if (!entity) return null
  async function submit() {
    if (await attempt(() => save.run({ legalEntity: entity!.id, collectiveBinding: form.binding, collectiveAgreement: form.binding === 'none' ? null : form.agreement.trim() || null }))) onClose()
  }
  return (
    <Dialog open size="md" title={entity.name} description={t('rep_bindingHint')} onClose={onClose} actions={<DialogActions onClose={onClose} ready loading={save.loading} />}>
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
        <Select label={t('rep_binding')} value={form.binding} options={BINDINGS.map((b) => ({ value: b, label: t(`rep_binding_${b}` as Key) }))} onChange={(v) => setForm((f) => ({ ...f, binding: v as Binding }))} />
        {form.binding !== 'none' ? <TextField label={t('rep_agreement')} placeholder={t('rep_agreementExample')} value={form.agreement} onChange={(v) => setForm((f) => ({ ...f, agreement: v }))} /> : null}
        </Stack>
      </Form>
    </Dialog>
  )
}

function EstablishmentDialog({ editing, entities, onClose }: { editing: { entity: Entity; establishment: Establishment | null } | null; entities: Entity[]; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'saveEstablishment')
  const [form, setForm] = useState({ entity: '', name: '', validFrom: '', validTo: '', locations: [] as string[] })
  useEffect(() => {
    if (!editing) return
    const g = editing.establishment
    setForm({ entity: editing.entity.id, name: g?.name ?? '', validFrom: g?.validFrom ?? '', validTo: g?.validTo ?? '', locations: g ? editing.entity.locations.filter((l) => l.establishment === g.id).map((l) => l.id) : [] })
    // Filled when another establishment is opened.
  }, [editing?.establishment?.id ?? null, editing?.entity.id ?? null])
  if (!editing) return null
  const entity = entities.find((e) => e.id === form.entity) ?? editing.entity
  const id = editing.establishment?.id
  const toggle = (ref: string, on: boolean) => setForm((f) => ({ ...f, locations: on ? [...f.locations, ref] : f.locations.filter((x) => x !== ref) }))
  async function submit() {
    if (await attempt(() => save.run({ ...(id ? { establishment: id } : {}), legalEntity: entity.id, name: form.name.trim(), validFrom: form.validFrom || null, validTo: form.validTo || null, locations: form.locations }))) onClose()
  }
  return (
    <Dialog open size="md" title={t(id ? 'rep_establishment' : 'rep_newEstablishment')} description={t('rep_establishmentDialogHint')} onClose={onClose} actions={<DialogActions onClose={onClose} ready={Boolean(form.name.trim())} loading={save.loading} />}>
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
        <Select label={t('legalEntity')} value={entity.id} disabled={Boolean(id)} options={entities.map((e) => ({ value: e.id, label: e.name }))} onChange={(v) => setForm((f) => ({ ...f, entity: v, locations: [] }))} />
        <TextField label={t('name')} placeholder={t('rep_establishmentExample')} value={form.name} onChange={(v) => setForm((f) => ({ ...f, name: v }))} required />
        <Stack direction="horizontal" gap="md">
          <TextField label={t('rep_from')} type="date" value={form.validFrom} onChange={(v) => setForm((f) => ({ ...f, validFrom: v }))} />
          <TextField label={t('rep_until')} type="date" value={form.validTo} onChange={(v) => setForm((f) => ({ ...f, validTo: v }))} />
        </Stack>
        <Text size="sm" tone="muted">{t('locations')}</Text>
        {entity.locations.length ? entity.locations.map((l) => <Checkbox key={l.id} label={l.name} checked={form.locations.includes(l.id)} onChange={(v) => toggle(l.id, v)} />) : <Text tone="muted">{t('rep_noLocations')}</Text>}
        </Stack>
      </Form>
    </Dialog>
  )
}

function CouncilDialog({ editing, entities, onClose }: { editing: { entity: Entity; council: Council | null } | null; entities: Entity[]; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'saveWorksCouncil')
  const [form, setForm] = useState({ entity: '', establishment: '', validFrom: '', validTo: '', members: [] as string[] })
  useEffect(() => {
    if (!editing) return
    const c = editing.council
    setForm({ entity: editing.entity.id, establishment: c?.establishment ?? '', validFrom: c?.validFrom ?? '', validTo: c?.validTo ?? '', members: c?.members ?? [] })
    // Filled when another works council is opened.
  }, [editing?.council?.id ?? null, editing?.entity.id ?? null])
  if (!editing) return null
  const entity = entities.find((e) => e.id === form.entity) ?? editing.entity
  const id = editing.council?.id
  async function submit() {
    if (await attempt(() => save.run({ ...(id ? { worksCouncil: id } : {}), legalEntity: entity.id, establishment: form.establishment || null, validFrom: form.validFrom, validTo: form.validTo || null, members: form.members }))) onClose()
  }
  return (
    <Dialog open size="md" title={t(id ? 'rep_worksCouncil' : 'rep_newCouncil')} description={t('rep_councilDialogHint')} onClose={onClose} actions={<DialogActions onClose={onClose} ready={Boolean(form.validFrom)} loading={save.loading} />}>
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
        <Select label={t('legalEntity')} value={entity.id} disabled={Boolean(id)} options={entities.map((e) => ({ value: e.id, label: e.name }))} onChange={(v) => setForm((f) => ({ ...f, entity: v, establishment: '' }))} />
        <Select
          label={t('rep_establishment')}
          value={shown(form.establishment)}
          options={[{ value: shown(''), label: t('rep_wholeEntity') }, ...entity.establishments.map((g) => ({ value: g.id, label: g.name }))]}
          onChange={(v) => setForm((f) => ({ ...f, establishment: picked(v) }))}
        />
        <Stack direction="horizontal" gap="md">
          <TextField label={t('rep_termFrom')} type="date" value={form.validFrom} onChange={(v) => setForm((f) => ({ ...f, validFrom: v }))} required />
          <TextField label={t('rep_termUntil')} type="date" value={form.validTo} onChange={(v) => setForm((f) => ({ ...f, validTo: v }))} />
        </Stack>
        <PeopleField label={t('rep_members')} description={t('rep_membersHint')} value={form.members} onChange={(v) => setForm((f) => ({ ...f, members: v }))} />
        {editing.council && !editing.council.current ? <Badge tone="neutral">{t('rep_notCurrent')}</Badge> : null}
        </Stack>
      </Form>
    </Dialog>
  )
}
