import { useState } from 'react'
import { useAction, useCollection, usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Button, Checkbox, Dialog, EmptyState, Form, Page, PersonSelect, Section, Select, Stack, Table, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { CATEGORIES } from '../../rules/leave'
import { COLOURS, type TypeDef } from '../../shared/catalog'
import { localDay } from '../../shared/day'
import type { Key } from '../../shared/strings'
import { attempt, formatNumber, typeName, useAccess, useT, useZones } from '../i18n'

function NewType({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'saveType')
  const [name, setName] = useState('')
  const [category, setCategory] = useState('other')
  const [counts, setCounts] = useState('none')
  const [approval, setApproval] = useState('request')
  const [limit, setLimit] = useState('')
  async function submit() {
    const key = `c-${name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'type'}`
    const ok = await attempt(t, () => save.run({ key, name, category, counts, approval, ...(counts === 'own' ? { limitDays: Number(limit) } : {}) }))
    if (ok) {
      setName('')
      onClose()
    }
  }
  return (
    <Dialog
      open={open}
      title={t('newType')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onPress={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" type="submit" loading={save.loading} disabled={!name.trim()}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <TextField label={t('name')} value={name} onChange={setName} />
        <Select label={t('category')} value={category} options={CATEGORIES.map((c) => ({ value: c, label: t(`category-${c}` as Key) }))} onChange={setCategory} />
        <Select label={t('takes')} value={counts} options={(['annual', 'own', 'none'] as const).map((c) => ({ value: c, label: t(`takes_${c}`) }))} onChange={setCounts} />
        {counts === 'own' && <TextField label={t('limitDays')} type="number" value={limit} onChange={setLimit} />}
        <Select label={t('approvalMode')} value={approval} options={(['request', 'grant', 'none'] as const).map((c) => ({ value: c, label: t(`approval_${c}`) }))} onChange={setApproval} />
      </Form>
    </Dialog>
  )
}

type PolicyRow = {
  id: string
  type: string
  legalEntity: string
  employment?: string | null
  person?: string | null
  fromYear: number
  name?: string | null
  description?: string | null
  extraDays?: number | null
  negativeDays?: number | null
  contractualExpires?: string | null
  carryCap?: number | null
  drawOrder?: 'statutory' | 'contractual' | null
  limitDays?: number | null
  archived?: boolean | null
}

const num = (v: string) => (v.trim() === '' ? undefined : Number(v))

/** One policy: new, changed, or copied to another scope or year (L1, L7, L20). */
function PolicyDialog({ open, policy, copy, types, onClose }: { open: boolean; policy: PolicyRow | null; copy: boolean; types: TypeDef[]; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'savePolicy')
  const duplicate = useAction(app, 'copyPolicy')
  const entities = useReadAction<{ entities: { ref: string; name: string }[] }>(app, 'legalEntities', open ? {} : null, { collections: [] })
  const [name, setName] = useState(policy?.name ?? '')
  const [description, setDescription] = useState(policy?.description ?? '')
  const [type, setType] = useState(policy?.type ?? 'vacation')
  const [scope, setScope] = useState(policy?.employment ? 'person' : policy && policy.legalEntity !== '*' ? 'entity' : 'all')
  const [entity, setEntity] = useState(policy && policy.legalEntity !== '*' ? policy.legalEntity : '')
  const [person, setPerson] = useState(policy?.person ?? '')
  const { company } = useZones()
  const [chosenYear, setFromYear] = useState<string | null>(copy && policy ? String(policy.fromYear + 1) : policy ? String(policy.fromYear) : null)
  const fromYear = chosenYear ?? String(Number(localDay(company).slice(0, 4)) + 1)
  const [extra, setExtra] = useState(policy?.extraDays != null ? String(policy.extraDays) : '')
  const [negative, setNegative] = useState(policy?.negativeDays != null ? String(policy.negativeDays) : '')
  const [expires, setExpires] = useState(policy?.contractualExpires ?? '')
  const [cap, setCap] = useState(policy?.carryCap != null ? String(policy.carryCap) : '')
  const [order, setOrder] = useState<string>(policy?.drawOrder ?? 'statutory')
  const [limit, setLimit] = useState(policy?.limitDays != null ? String(policy.limitDays) : '')
  const [changeNote, setChangeNote] = useState('')
  const account = useReadAction<{ employment: string | null }>(app, 'account', open && scope === 'person' && person ? { person } : null, { collections: [] })
  const list = entities.data?.entities ?? []
  const where =
    scope === 'person' ? { employment: account.data?.employment ?? undefined } : scope === 'entity' ? { legalEntity: entity || list[0]?.ref } : { legalEntity: '*' }
  const own = types.filter((x) => x.source === 'company' && x.counts === 'own' && !x.archived)
  async function submit() {
    const ok = await attempt(t, () =>
      copy && policy
        ? duplicate.run({ policy: policy.id, ...where, fromYear: Number(fromYear), name })
        : save.run({
            ...(policy ? { policy: policy.id } : {}),
            type,
            ...where,
            fromYear: Number(fromYear),
            name,
            description,
            ...(policy ? { changeNote } : {}),
            ...(type === 'vacation'
              ? { extraDays: num(extra), negativeDays: num(negative), contractualExpires: expires || undefined, carryCap: num(cap), drawOrder: order === 'contractual' ? ('contractual' as const) : ('statutory' as const) }
              : { limitDays: num(limit) }),
          }),
    )
    if (ok) onClose()
  }
  const blocked = (scope === 'person' && !account.data?.employment) || (scope === 'entity' && !(entity || list[0])) || (Boolean(policy) && !copy && !changeNote.trim())
  return (
    <Dialog
      open={open}
      title={copy ? t('copy') : policy ? t('edit') : t('newPolicy')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onPress={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" type="submit" loading={save.loading || duplicate.loading} disabled={blocked}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <TextField label={t('name')} value={name} onChange={setName} />
        {!copy && (
          <Select
            label={t('type')}
            value={type}
            options={[{ value: 'vacation', label: typeName(t, 'vacation') }, ...own.map((x) => ({ value: x.key, label: typeName(t, x.key, x.name) }))]}
            onChange={setType}
          />
        )}
        <Select
          label={t('appliesTo')}
          value={scope}
          options={[
            { value: 'all', label: t('allEntities') },
            { value: 'entity', label: t('legalEntity') },
            { value: 'person', label: t('person') },
          ]}
          onChange={setScope}
        />
        {scope === 'entity' && <Select label={t('legalEntity')} value={entity || list[0]?.ref || ''} options={list.map((e) => ({ value: e.ref, label: e.name }))} onChange={setEntity} />}
        {scope === 'person' && <PersonSelect app={app} label={t('person')} value={person || null} onChange={setPerson} />}
        <TextField label={t('fromYear')} type="number" value={fromYear} onChange={setFromYear} />
        {!copy && type === 'vacation' && (
          <>
            <TextField label={t('extraDays')} type="number" value={extra} onChange={setExtra} />
            <TextField label={t('negativeDays')} type="number" value={negative} onChange={setNegative} />
            <TextField label={t('contractualExpires')} value={expires} placeholder="03-31" onChange={setExpires} />
            <TextField label={t('carryCap')} type="number" value={cap} onChange={setCap} />
            <Select
              label={t('drawOrder')}
              value={order}
              options={[
                { value: 'statutory', label: t('drawOrder_statutory') },
                { value: 'contractual', label: t('drawOrder_contractual') },
              ]}
              onChange={setOrder}
            />
          </>
        )}
        {!copy && type !== 'vacation' && <TextField label={t('limitDays')} type="number" value={limit} onChange={setLimit} />}
        {!copy && <TextField label={t('description')} value={description} multiline onChange={setDescription} />}
        {policy && !copy && <TextField label={t('changeNote')} value={changeNote} multiline onChange={setChangeNote} />}
      </Form>
    </Dialog>
  )
}

/** HR's policies: per legal entity, for every one, or for one person over theirs; archived instead of deleted once used. */
function Policies({ types }: { types: TypeDef[] }) {
  const { t, locale } = useT()
  const policies = useCollection(app, 'policies', { orderBy: { field: 'fromYear', direction: 'desc' }, limit: 300 })
  const entities = useReadAction<{ entities: { ref: string; name: string }[] }>(app, 'legalEntities', {}, { collections: [] })
  const archive = useAction(app, 'archivePolicy')
  const remove = useAction(app, 'deletePolicy')
  const [showArchived, setShowArchived] = useState(false)
  const [dialog, setDialog] = useState<{ policy: PolicyRow | null; copy: boolean } | null>(null)
  const rows = (policies.items as unknown as PolicyRow[]).filter((p) => showArchived || !p.archived)
  const { name: personName } = usePeople(app, { ids: [...new Set(rows.map((p) => p.person).filter((x): x is string => !!x))] })
  const entityName = new Map((entities.data?.entities ?? []).map((e) => [e.ref, e.name]))
  const scopeOf = (p: PolicyRow) => (p.employment ? personName(p.person ?? '') || t('person') : p.legalEntity === '*' ? t('allEntities') : (entityName.get(p.legalEntity) ?? t('legalEntity')))
  const what = (p: PolicyRow) =>
    p.type === 'vacation'
      ? [
          p.extraDays ? `${t('extraDays')}: ${formatNumber(p.extraDays, locale)}` : '',
          p.negativeDays ? `${t('negativeDays')}: ${formatNumber(p.negativeDays, locale)}` : '',
          p.carryCap != null ? `${t('carryCap')}: ${formatNumber(p.carryCap, locale)}` : '',
          p.contractualExpires ? `${t('contractualExpires')}: ${p.contractualExpires}` : '',
          p.drawOrder === 'contractual' ? t('drawOrder_contractual') : '',
        ]
          .filter(Boolean)
          .join(' · ')
      : `${t('limitDays')}: ${formatNumber(p.limitDays ?? 0, locale)}`
  const typeLabel = (key: string) => typeName(t, key, types.find((x) => x.key === key)?.name)
  return (
    <Section title={t('policies')}>
      <Text tone="muted">{t('policyHint')}</Text>
      <Stack direction="horizontal" gap="sm" wrap>
        <Button variant="secondary" icon="add" onPress={() => setDialog({ policy: null, copy: false })}>
          {t('newPolicy')}
        </Button>
        <Checkbox label={t('showArchived')} checked={showArchived} onChange={setShowArchived} />
      </Stack>
      {rows.length > 0 && (
        <Table
          columns={[
            { key: 'name', label: t('name') },
            { key: 'type', label: t('type') },
            { key: 'scope', label: t('appliesTo') },
            { key: 'from', label: t('fromYear'), width: 'sm' },
            { key: 'what', label: t('policies') },
          ]}
          rows={rows.map((p) => ({ id: p.id, name: `${p.name ?? ''}${p.archived ? ` (${t('archived')})` : ''}`, type: typeLabel(p.type), scope: scopeOf(p), from: String(p.fromYear), what: what(p) }))}
          rowActions={[
            { id: 'edit', label: t('edit'), icon: 'edit' },
            { id: 'copy', label: t('copy'), icon: 'copy' },
            { id: 'archive', label: t('archive'), icon: 'archive' },
            { id: 'restore', label: t('restore'), icon: 'undo' },
            { id: 'delete', label: t('delete'), icon: 'trash' },
          ]}
          onRowAction={(d) => {
            const p = rows.find((x) => x.id === d.rowId)
            if (!p) return
            if (d.actionId === 'edit' || d.actionId === 'copy') setDialog({ policy: p, copy: d.actionId === 'copy' })
            else if (d.actionId === 'delete') void attempt(t, () => remove.run({ policy: p.id }))
            else void attempt(t, () => archive.run({ policy: p.id, archived: d.actionId === 'archive' }))
          }}
        />
      )}
      {dialog && <PolicyDialog open policy={dialog.policy} copy={dialog.copy} types={types} onClose={() => setDialog(null)} />}
    </Section>
  )
}

type PayrollGrant = { id: string; app: string; name: string; legalEntity: string | null; sickDetails: boolean }

/** The apps HR names to read the absences for payroll (absence-payroll@1, L19); never any by default. */
function PayrollApps() {
  const { t } = useT()
  const listed = useReadAction<{ grants: PayrollGrant[]; apps: { id: string; name: string }[]; health: boolean }>(app, 'payrollApps', {}, { collections: ['payrollReaders'] })
  const entities = useReadAction<{ entities: { ref: string; name: string }[] }>(app, 'legalEntities', {}, { collections: [] })
  const allow = useAction(app, 'allowPayrollApp')
  const [open, setOpen] = useState(false)
  const [picked, setPicked] = useState('')
  const [entity, setEntity] = useState('')
  const [sickDetails, setSickDetails] = useState(false)
  const grants = listed.data?.grants ?? []
  const health = listed.data?.health ?? false
  const entityName = new Map((entities.data?.entities ?? []).map((e) => [e.ref, e.name]))
  const run = (g: Pick<PayrollGrant, 'app' | 'legalEntity'>, patch: { allowed: boolean; sickDetails?: boolean }) => attempt(t, () => allow.run({ app: g.app, ...(g.legalEntity ? { legalEntity: g.legalEntity } : {}), ...patch }))
  async function submit() {
    if (await run({ app: picked, legalEntity: entity || null }, { allowed: true, sickDetails })) {
      setPicked('')
      setEntity('')
      setSickDetails(false)
      setOpen(false)
    }
  }
  return (
    <Section title={t('payrollApps')}>
      <Text tone="muted">{t('payrollAppsHint')}</Text>
      <Stack direction="horizontal" gap="sm" wrap>
        <Button variant="secondary" icon="add" onPress={() => setOpen(true)}>
          {t('namePayrollApp')}
        </Button>
      </Stack>
      {grants.length > 0 && (
        <Table
          columns={[
            { key: 'name', label: t('payrollApp') },
            { key: 'scope', label: t('legalEntity') },
            { key: 'sick', label: t('sickDetails'), width: 'sm', type: 'checkbox', editor: health ? { type: 'checkbox' } : undefined },
          ]}
          rows={grants.map((g) => ({ id: g.id, name: g.name || g.app, scope: g.legalEntity ? (entityName.get(g.legalEntity) ?? t('legalEntity')) : t('allEntities'), sick: g.sickDetails }))}
          rowActions={[{ id: 'remove', label: t('delete'), icon: 'trash' }]}
          onRowAction={(d) => {
            const g = grants.find((x) => x.id === d.rowId)
            if (g) void run(g, { allowed: false })
          }}
          onCellChange={(c) => {
            const g = grants.find((x) => x.id === c.rowId)
            if (g && typeof c.value === 'boolean') void run(g, { allowed: true, sickDetails: c.value })
          }}
        />
      )}
      <Dialog
        open={open}
        title={t('namePayrollApp')}
        onClose={() => setOpen(false)}
        actions={
          <>
            <Button variant="secondary" onPress={() => setOpen(false)}>
              {t('cancel')}
            </Button>
            <Button variant="primary" type="submit" loading={allow.loading} disabled={!picked}>
              {t('save')}
            </Button>
          </>
        }
      >
        <Form onSubmit={() => void submit()}>
          <Select label={t('payrollApp')} value={picked} options={[{ value: '', label: '' }, ...(listed.data?.apps ?? []).map((x) => ({ value: x.id, label: x.name }))]} onChange={setPicked} />
          <Select label={t('legalEntity')} value={entity} options={[{ value: '', label: t('allEntities') }, ...(entities.data?.entities ?? []).map((e) => ({ value: e.ref, label: e.name }))]} onChange={setEntity} />
          {health && <Checkbox label={t('sickDetails')} checked={sickDetails} onChange={setSickDetails} />}
          <Text tone="muted">{t(health ? 'sickDetailsHint' : 'sickDetailsHealthOnly')}</Text>
        </Form>
      </Dialog>
    </Section>
  )
}

/** Holders of HR for leave limited to some legal entities (OPEN-242): Leave's notices about a person follow. */
function HrScopes() {
  const { t } = useT()
  const res = useReadAction<{ people: { id: string; name: string; legalEntities: string[] }[]; legalEntities: { ref: string; name: string }[] }>(app, 'listHrScopes', {}, { collections: ['hrScopes'] })
  const save = useAction(app, 'saveHrScope')
  const people = res.data?.people ?? []
  const entities = res.data?.legalEntities ?? []
  if (entities.length < 2 || !people.length) return null
  return (
    <Section title={t('hrScopes')} description={t('hrScopesHint')}>
      <Stack gap="md">
        {people.map((p) => (
          <Stack key={p.id} gap="xs">
            <Text>{p.legalEntities.length ? p.name : `${p.name} · ${t('allEntities')}`}</Text>
            <Stack direction="horizontal" gap="sm" wrap>
              {entities.map((e) => (
                <Checkbox key={e.ref} label={e.name} checked={p.legalEntities.includes(e.ref)} onChange={(on) => void attempt(t, () => save.run({ person: p.id, legalEntities: on ? [...p.legalEntities, e.ref] : p.legalEntities.filter((x) => x !== e.ref) }))} />
              ))}
            </Stack>
          </Stack>
        ))}
      </Stack>
    </Section>
  )
}

/** HR for leave: types, shown to colleagues, on or off, and the leave policy. */
export function SetupPage() {
  const { t } = useT()
  const { hr } = useAccess()
  const [open, setOpen] = useState(false)
  const save = useAction(app, 'saveType')
  const listed = useReadAction<{ types: TypeDef[] }>(app, 'listTypes', hr ? {} : null, { collections: ['types'] })
  const entities = useReadAction<{ entities: { ref: string; name: string }[] }>(app, 'legalEntities', hr ? {} : null, { collections: [] })
  if (!hr) return <Page title={t('setup')} icon="settings"><EmptyState icon="lock" title={t('errorForbidden')} /></Page>
  const all = listed.data?.types ?? []
  const types = all.filter((x) => !x.archived)
  const archived = all.filter((x) => x.archived)
  const set = (key: string, patch: Record<string, unknown>) => void attempt(t, () => save.run({ key, ...patch }))
  const colours = [{ value: '', label: t('colourNone') }, ...COLOURS.map((c) => ({ value: c, label: t(`colour_${c}`) }))]
  const entityOptions = (entities.data?.entities ?? []).map((e) => ({ value: e.ref, label: e.name }))
  return (
    <Page
      title={t('setup')}
      icon="settings"
      actions={
        <Button variant="primary" icon="add" onPress={() => setOpen(true)}>
          {t('newType')}
        </Button>
      }
    >
      <Section title={t('types')}>
        <Table
          columns={[
            { key: 'name', label: t('name') },
            { key: 'takes', label: t('takes') },
            { key: 'approval', label: t('approvalMode') },
            { key: 'on', label: t('on'), width: 'sm', type: 'checkbox', editor: { type: 'checkbox' } },
            { key: 'shown', label: t('shown'), width: 'sm', type: 'checkbox', editor: { type: 'checkbox' } },
            { key: 'color', label: t('colour'), width: 'sm', editor: { type: 'select', options: colours } },
            ...(entityOptions.length > 1 ? [{ key: 'entities', label: t('legalEntities'), editor: { type: 'multi-select' as const, options: entityOptions } }] : []),
          ]}
          rows={types.map((x) => ({
            id: x.key,
            name: typeName(t, x.key, x.name),
            takes: t(`takes_${x.counts}`),
            approval: t(`approval_${x.approval}`),
            on: x.active,
            shown: x.shown,
            color: x.color ?? '',
            entities: x.legalEntities ? [...x.legalEntities] : [],
          }))}
          rowActions={[{ id: 'archive', label: t('archive'), icon: 'archive' }]}
          onRowAction={(d) => {
            const row = types.find((x) => x.key === d.rowId)
            if (row?.source === 'company') set(row.key, { archived: true })
            else if (row) set(row.key, { active: false })
          }}
          onCellChange={(c) => {
            const row = types.find((x) => x.key === c.rowId)
            if (!row) return
            if (c.key === 'color') return set(row.key, { color: typeof c.value === 'string' && c.value ? c.value : null })
            if (c.key === 'entities') return set(row.key, { legalEntities: Array.isArray(c.value) ? c.value : [] })
            if (typeof c.value !== 'boolean' || (c.key === 'shown' && row.health)) return
            set(row.key, c.key === 'on' ? { active: c.value } : { shown: c.value })
          }}
        />
      </Section>
      {archived.length > 0 && (
        <Section title={t('archivedTypes')}>
          <Table
            columns={[{ key: 'name', label: t('name') }, { key: 'category', label: t('category') }]}
            rows={archived.map((x) => ({ id: x.key, name: typeName(t, x.key, x.name), category: t(`category-${x.category}` as Key) }))}
            rowActions={[{ id: 'restore', label: t('restore'), icon: 'undo' }]}
            onRowAction={(d) => set(d.rowId, { archived: false })}
          />
        </Section>
      )}
      <Policies types={all} />
      <Section title={t('hrCoreGrants')}>
        <Text tone="muted">{t('hrCoreGrantsHint')}</Text>
      </Section>
      <HrScopes />
      <PayrollApps />
      <NewType open={open} onClose={() => setOpen(false)} />
    </Page>
  )
}
