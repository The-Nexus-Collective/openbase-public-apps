import { useState } from 'react'
import { useAction, useCollection, usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Button, Checkbox, Dialog, EmptyState, Form, Page, PersonSelect, Section, Select, Stack, Table, Text, TextField, notify, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { CATEGORIES } from '../../rules/leave'
import { COLOURS, type TypeDef } from '../../shared/catalog'
import { localDay } from '../../shared/day'
import type { Key } from '../../shared/strings'
import { Help, SetupChecklist, usePeopleReady, type SetupStep } from '../help'
import { attempt, countryName, formatDate, formatNumber, typeName, useAccess, useT, useZones } from '../i18n'

type Entity = { ref: string; name: string }

function useEntities(on = true): Entity[] {
  return useReadAction<{ entities: Entity[] }>(app, 'legalEntities', on ? {} : null, { collections: [] }).data?.entities ?? []
}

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
      description={t('newTypeHint')}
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
        <Select
          label={t('takes')}
          value={counts}
          options={(['annual', 'own', 'none'] as const).map((c) => ({ value: c, label: t(`takes_${c}`), description: t(`takes_${c}_hint`) }))}
          onChange={setCounts}
        />
        {counts === 'own' && <TextField label={t('limitDays')} type="number" value={limit} onChange={setLimit} />}
        <Select
          label={t('approvalMode')}
          value={approval}
          options={(['request', 'grant', 'none'] as const).map((c) => ({ value: c, label: t(`approval_${c}`), description: t(`approval_${c}_hint`) }))}
          onChange={setApproval}
        />
      </Form>
    </Dialog>
  )
}

/** The types people ask for: built-in, statutory from the country pack and the company's own, archived ones behind a tick. */
function Types() {
  const { t, locale } = useT()
  const [open, setOpen] = useState(false)
  const [showArchived, setShowArchived] = useState(false)
  const save = useAction(app, 'saveType')
  const listed = useReadAction<{ types: TypeDef[]; rules: { country: string; asOf: string }[] }>(app, 'listTypes', {}, { collections: ['types'] })
  const entityOptions = useEntities().map((e) => ({ value: e.ref, label: e.name }))
  const all = listed.data?.types ?? []
  const types = all.filter((x) => showArchived || !x.archived)
  const set = (key: string, patch: Record<string, unknown>) => void attempt(t, () => save.run({ key, ...patch }))
  const colours = [{ value: NONE, label: t('colourNone') }, ...COLOURS.map((c) => ({ value: c, label: t(`colour_${c}`) }))]
  return (
    <Section
      title={t('types')}
      description={t('typesHint')}
      actions={
        <>
          <Help
            topic={t('types')}
            terms={[
              { term: 'types', text: 'term_types' },
              { term: 'part_statutory', text: 'term_statutoryType' },
              { term: 'takes', text: 'term_takes' },
              { term: 'approvalMode', text: 'term_approvalMode' },
              { term: 'shown', text: 'term_shown' },
              { term: 'halfDays', text: 'term_halfDays' },
              { term: 'category', text: 'term_category' },
            ]}
          />
          <Button variant="secondary" size="sm" icon="add" onPress={() => setOpen(true)}>
            {t('newType')}
          </Button>
        </>
      }
    >
      {all.some((x) => x.archived) && <Checkbox label={t('showArchived')} checked={showArchived} onChange={setShowArchived} />}
      <Table
        columns={[
          { key: 'name', label: t('name') },
          { key: 'takes', label: t('takes') },
          { key: 'approval', label: t('approvalMode') },
          { key: 'on', label: t('on'), width: 'sm', type: 'checkbox', editor: { type: 'checkbox' } },
          { key: 'shown', label: t('shown'), width: 'sm', type: 'checkbox', editor: { type: 'checkbox' } },
          { key: 'half', label: t('halfDays'), width: 'sm', type: 'checkbox', editor: { type: 'checkbox' } },
          { key: 'color', label: t('colour'), width: 'sm', editor: { type: 'select', options: colours } },
          ...(entityOptions.length > 1 ? [{ key: 'entities', label: t('legalEntities'), editor: { type: 'multi-select' as const, options: entityOptions } }] : []),
        ]}
        rows={types.map((x) => ({
          id: x.key,
          name: `${typeName(t, x.key, x.name)}${x.archived ? ` (${t('archived')})` : ''}`,
          takes: t(`takes_${x.counts}`),
          approval: t(`approval_${x.approval}`),
          on: x.active,
          shown: x.shown,
          half: x.halfDays,
          color: x.color ?? NONE,
          entities: x.legalEntities ? [...x.legalEntities] : [],
        }))}
        rowActions={[
          { id: 'archive', label: t('archive'), icon: 'archive' },
          // Archived rows show only with the tick; only they can be restored.
          ...(showArchived ? [{ id: 'restore', label: t('restore'), icon: 'undo' as const }] : []),
        ]}
        onRowAction={(d) => {
          const row = all.find((x) => x.key === d.rowId)
          if (!row) return
          if (d.actionId === 'restore') return row.archived ? set(row.key, { archived: false }) : void notify({ message: t('notArchived') })
          if (row.archived) return void notify({ message: t('archivedAlready') })
          if (row.source === 'company') set(row.key, { archived: true })
          else set(row.key, { active: false })
        }}
        onCellChange={(c) => {
          const row = all.find((x) => x.key === c.rowId)
          if (!row) return
          if (c.key === 'color') return set(row.key, { color: typeof c.value === 'string' && c.value && c.value !== NONE ? c.value : null })
          if (c.key === 'entities') return set(row.key, { legalEntities: Array.isArray(c.value) ? c.value : [] })
          if (typeof c.value !== 'boolean' || (c.key === 'shown' && row.health)) return
          set(row.key, c.key === 'on' ? { active: c.value } : c.key === 'half' ? { halfDays: c.value } : { shown: c.value })
        }}
      />
      {(listed.data?.rules.length ?? 0) > 0 && (
        <Stack gap="xs">
          <Text size="sm" tone="muted">
            {listed.data!.rules.map((r) => t('rulesAsOf', { country: countryName(r.country, locale), date: formatDate(r.asOf, locale) })).join(' · ')}
          </Text>
          <Text size="sm" tone="muted">
            {t('rulesNotAdvice')}
          </Text>
        </Stack>
      )}
      <NewType open={open} onClose={() => setOpen(false)} />
    </Section>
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
  defaultDays?: number | null
  negativeDays?: number | null
  rounding?: 'up-half' | 'nearest-half' | 'none' | null
  contractualExpires?: string | null
  carryCap?: number | null
  drawOrder?: 'statutory' | 'contractual' | null
  limitDays?: number | null
  archived?: boolean | null
}

const num = (v: string) => (v.trim() === '' ? undefined : Number(v))
const SAME = 'same'
const MONTHS = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'] as const
const monthName = (m: string, locale: string) => new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2001, Number(m) - 1, 1)))
// 29 February never: the day must exist every year.
const daysOf = (m: string) => Array.from({ length: new Date(Date.UTC(2001, Number(m), 0)).getUTCDate() }, (_, i) => String(i + 1).padStart(2, '0'))
/** A day of the year (MM-DD) as the reader's language writes it: "31 March", "31. März". */
const dayOfYear = (mmdd: string, locale: string) => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2001, Number(mmdd.slice(0, 2)) - 1, Number(mmdd.slice(3, 5)))))
const ROUNDINGS = ['up-half', 'nearest-half', 'none'] as const
/** The shell's plain Select shows "Choose…" for the value '', so "none" and "all" options get a value of their own. */
const INHERIT = 'inherit'
const NONE = 'none'

/** One policy: new, changed, or copied to another scope or year (L1, L7, L20). */
function PolicyDialog({ open, policy, copy, types, onClose }: { open: boolean; policy: PolicyRow | null; copy: boolean; types: TypeDef[]; onClose: () => void }) {
  const { t, locale } = useT()
  const save = useAction(app, 'savePolicy')
  const duplicate = useAction(app, 'copyPolicy')
  const list = useEntities(open)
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
  const [fallbackDays, setFallbackDays] = useState(policy?.defaultDays != null ? String(policy.defaultDays) : '')
  const [negative, setNegative] = useState(policy?.negativeDays != null ? String(policy.negativeDays) : '')
  // A person's policy takes the legal entity's rounding unless it names its own.
  const [rounding, setRounding] = useState<string>(policy ? (policy.rounding ?? INHERIT) : 'up-half')
  const [expires, setExpires] = useState(policy?.contractualExpires ?? '')
  const [cap, setCap] = useState(policy?.carryCap != null ? String(policy.carryCap) : '')
  const [order, setOrder] = useState<string>(policy?.drawOrder ?? 'statutory')
  const [limit, setLimit] = useState(policy?.limitDays != null ? String(policy.limitDays) : '')
  const [changeNote, setChangeNote] = useState('')
  const account = useReadAction<{ employment: string | null }>(app, 'account', open && scope === 'person' && person ? { person } : null, { collections: [] })
  const where =
    scope === 'person' ? { employment: account.data?.employment ?? undefined } : scope === 'entity' ? { legalEntity: entity || list[0]?.ref } : { legalEntity: '*' }
  const own = types.filter((x) => x.source === 'company' && x.counts === 'own' && !x.archived)
  const roundings = [...(scope === 'person' ? [{ value: INHERIT, label: t('roundingInherit') }] : []), ...ROUNDINGS.map((r) => ({ value: r, label: t(`rounding_${r}`) }))]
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
              ? {
                  extraDays: num(extra),
                  defaultDays: num(fallbackDays),
                  negativeDays: num(negative),
                  ...(rounding !== INHERIT ? { rounding: rounding as (typeof ROUNDINGS)[number] } : {}),
                  contractualExpires: expires || undefined,
                  carryCap: num(cap),
                  drawOrder: order === 'contractual' ? ('contractual' as const) : ('statutory' as const),
                }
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
      description={copy ? t('copyPolicyHint') : t('policyHint')}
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
            { value: 'person', label: t('person'), description: t('personPolicyHint') },
          ]}
          onChange={setScope}
        />
        {scope === 'entity' && <Select label={t('legalEntity')} value={entity || list[0]?.ref || ''} options={list.map((e) => ({ value: e.ref, label: e.name }))} onChange={setEntity} />}
        {scope === 'person' && <PersonSelect app={app} label={t('person')} value={person || null} onChange={setPerson} />}
        <TextField label={t('fromYear')} description={t('fromYearHint')} type="number" value={fromYear} onChange={setFromYear} />
        {!copy && type === 'vacation' && (
          <>
            <TextField label={t('extraDays')} description={t('extraDaysHint')} type="number" value={extra} onChange={setExtra} />
            <TextField label={t('defaultDays')} description={t('defaultDaysHint')} type="number" value={fallbackDays} onChange={setFallbackDays} />
            <TextField label={t('negativeDays')} description={t('negativeDaysHint')} type="number" value={negative} onChange={setNegative} />
            <Select
              label={t('rounding')}
              value={rounding}
              options={roundings.map((r) => (r.value !== INHERIT ? { ...r, description: t(`rounding_${r.value as (typeof ROUNDINGS)[number]}_hint`) } : r))}
              onChange={setRounding}
            />
            <Stack direction="horizontal" gap="sm" wrap>
              <Select
                label={t('contractualExpires')}
                value={expires ? expires.slice(0, 2) : SAME}
                options={[{ value: SAME, label: t('expiresLikeStatutory') }, ...MONTHS.map((m) => ({ value: m, label: monthName(m, locale) }))]}
                onChange={(m) => setExpires(m === SAME ? '' : `${m}-${expires.slice(3, 5) || '31'}`)}
              />
              {expires ? (
                <Select label={t('dayOfMonth')} value={expires.slice(3, 5)} options={daysOf(expires.slice(0, 2)).map((d) => ({ value: d, label: String(Number(d)) }))} onChange={(d) => setExpires(`${expires.slice(0, 2)}-${d}`)} />
              ) : null}
            </Stack>
            <Text tone="muted" size="sm">{t('contractualExpiresHint')}</Text>
            <TextField label={t('carryCap')} description={t('carryCapHint')} type="number" value={cap} onChange={setCap} />
            <Select
              label={t('drawOrder')}
              value={order}
              options={[
                { value: 'statutory', label: t('drawOrder_statutory'), description: t('drawOrder_statutory_hint') },
                { value: 'contractual', label: t('drawOrder_contractual'), description: t('drawOrder_contractual_hint') },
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
function Policies() {
  const { t, locale } = useT()
  const policies = useCollection(app, 'policies', { orderBy: { field: 'fromYear', direction: 'desc' }, limit: 300 })
  const types = useReadAction<{ types: TypeDef[] }>(app, 'listTypes', {}, { collections: ['types'] }).data?.types ?? []
  const entities = useEntities()
  const archive = useAction(app, 'archivePolicy')
  const remove = useAction(app, 'deletePolicy')
  const [showArchived, setShowArchived] = useState(false)
  const [dialog, setDialog] = useState<{ policy: PolicyRow | null; copy: boolean } | null>(null)
  const [deleting, setDeleting] = useState<PolicyRow | null>(null)
  const all = policies.items as unknown as PolicyRow[]
  const rows = all.filter((p) => showArchived || !p.archived)
  const { name: personName } = usePeople(app, { ids: [...new Set(rows.map((p) => p.person).filter((x): x is string => !!x))] })
  const entityName = new Map(entities.map((e) => [e.ref, e.name]))
  const scopeOf = (p: PolicyRow) => (p.employment ? personName(p.person ?? '') || t('person') : p.legalEntity === '*' ? t('allEntities') : (entityName.get(p.legalEntity) ?? t('legalEntity')))
  const what = (p: PolicyRow) =>
    p.type === 'vacation'
      ? [
          p.extraDays ? `${t('extraDays')}: ${formatNumber(p.extraDays, locale)}` : '',
          p.defaultDays ? `${t('defaultDays')}: ${formatNumber(p.defaultDays, locale)}` : '',
          p.negativeDays ? `${t('negativeDays')}: ${formatNumber(p.negativeDays, locale)}` : '',
          p.rounding ? `${t('rounding')}: ${t(`rounding_${p.rounding}`)}` : '',
          p.carryCap != null ? `${t('carryCap')}: ${formatNumber(p.carryCap, locale)}` : '',
          p.contractualExpires ? `${t('contractualExpires')}: ${dayOfYear(p.contractualExpires, locale)}` : '',
          p.drawOrder === 'contractual' ? t('drawOrder_contractual') : '',
        ]
          .filter(Boolean)
          .join(' · ')
      : `${t('limitDays')}: ${formatNumber(p.limitDays ?? 0, locale)}`
  const typeLabel = (key: string) => typeName(t, key, types.find((x) => x.key === key)?.name)
  return (
    <Section
      title={t('policiesTitle')}
      description={t('policiesHint')}
      actions={
        <>
          <Help
            topic={t('policiesTitle')}
            terms={[
              { term: 'policies', text: 'term_policy' },
              { term: 'leaveYear', text: 'term_leaveYear' },
              { term: 'part', text: 'term_parts' },
              { term: 'carryOver', text: 'term_carryOver' },
              { term: 'drawOrder', text: 'term_drawOrder' },
              { term: 'rounding', text: 'term_rounding' },
            ]}
          />
          <Button variant="secondary" size="sm" icon="add" onPress={() => setDialog({ policy: null, copy: false })}>
            {t('newPolicy')}
          </Button>
        </>
      }
    >
      {all.some((p) => p.archived) && <Checkbox label={t('showArchived')} checked={showArchived} onChange={setShowArchived} />}
      {rows.length > 0 ? (
        <Table
          columns={[
            { key: 'name', label: t('name') },
            { key: 'type', label: t('type') },
            { key: 'scope', label: t('appliesTo') },
            { key: 'from', label: t('fromYear'), width: 'sm' },
            { key: 'what', label: t('policyRules'), wrap: true },
          ]}
          rows={rows.map((p) => ({ id: p.id, name: `${p.name ?? ''}${p.archived ? ` (${t('archived')})` : ''}`, type: typeLabel(p.type), scope: scopeOf(p), from: String(p.fromYear), what: what(p) }))}
          rowActions={[
            { id: 'edit', label: t('edit'), icon: 'edit' },
            { id: 'copy', label: t('copy'), icon: 'copy' },
            { id: 'archive', label: t('archive'), icon: 'archive' },
            // Archived rows show only with the tick; only they can be restored.
            ...(showArchived ? [{ id: 'restore', label: t('restore'), icon: 'undo' as const }] : []),
            { id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' as const },
          ]}
          onRowAction={(d) => {
            const p = rows.find((x) => x.id === d.rowId)
            if (!p) return
            if (d.actionId === 'edit' || d.actionId === 'copy') setDialog({ policy: p, copy: d.actionId === 'copy' })
            else if (d.actionId === 'delete') setDeleting(p)
            else if ((d.actionId === 'archive') === Boolean(p.archived)) void notify({ message: t(p.archived ? 'archivedAlready' : 'notArchived') })
            else void attempt(t, () => archive.run({ policy: p.id, archived: d.actionId === 'archive' }))
          }}
        />
      ) : (
        <EmptyState icon="list" title={t('noPolicies')} description={t('noPoliciesHint')} />
      )}
      {dialog && <PolicyDialog open policy={dialog.policy} copy={dialog.copy} types={types} onClose={() => setDialog(null)} />}
      <Dialog
        open={deleting !== null}
        title={t('deletePolicy')}
        description={t('deletePolicyHint')}
        onClose={() => setDeleting(null)}
        actions={
          <>
            <Button variant="secondary" onPress={() => setDeleting(null)}>
              {t('cancel')}
            </Button>
            <Button variant="danger" loading={remove.loading} onPress={() => void attempt(t, () => remove.run({ policy: deleting!.id })).then((ok) => ok && setDeleting(null))}>
              {t('delete')}
            </Button>
          </>
        }
      >
        <Text>{deleting?.name || ''}</Text>
      </Dialog>
    </Section>
  )
}

type Scopes = { people: { id: string; name: string; legalEntities: string[] }[]; legalEntities: Entity[] }

/** Holders of HR for leave limited to some legal entities (OPEN-242): one row per person, one column per legal entity. */
function HrScopes({ scopes }: { scopes: Scopes }) {
  const { t } = useT()
  const save = useAction(app, 'saveHrScope')
  const { people, legalEntities: entities } = scopes
  return (
    <Section title={t('hrScopes')} description={t('hrScopesHint')} actions={<Help topic={t('hrScopes')} terms={[{ term: 'hrScopes', text: 'term_hrScopes' }]} />}>
      {people.length ? (
        <Table
          columns={[{ key: 'name', label: t('person') }, ...entities.map((e, i) => ({ key: `e${i}`, label: e.name, width: 'sm' as const, type: 'checkbox' as const, editor: { type: 'checkbox' as const } }))]}
          rows={people.map((p) => ({ id: p.id, name: p.legalEntities.length ? p.name : `${p.name} · ${t('allEntities')}`, ...Object.fromEntries(entities.map((e, i) => [`e${i}`, p.legalEntities.includes(e.ref)])) }))}
          onCellChange={(c) => {
            const p = people.find((x) => x.id === c.rowId)
            const e = entities[Number(c.key.slice(1))]
            if (!p || !e || typeof c.value !== 'boolean') return
            const next = c.value ? [...p.legalEntities, e.ref] : p.legalEntities.filter((x) => x !== e.ref)
            void attempt(t, () => save.run({ person: p.id, legalEntities: next }))
          }}
        />
      ) : (
        <EmptyState icon="users" title={t('noHrPeople')} description={t('noHrPeopleHint')} />
      )}
    </Section>
  )
}

type AbsenceApp = { id: string; name: string; asks: boolean; allowed: boolean }

/** The apps HR lets ask who is absent (absence@1): HR Time, Approvals, shift planning. Never why. */
function AbsenceApps() {
  const { t } = useT()
  const listed = useReadAction<{ apps: AbsenceApp[] }>(app, 'absenceApps', {}, { collections: ['connections'] })
  const allow = useAction(app, 'allowApp')
  const apps = (listed.data?.apps ?? []).filter((a) => a.asks || a.allowed)
  return (
    <Section title={t('absenceApps')} description={t('absenceAppsHint')}>
      {apps.length ? (
        <Table
          columns={[
            { key: 'name', label: t('payrollApp') },
            { key: 'allowed', label: t('allowed'), width: 'sm', type: 'checkbox', editor: { type: 'checkbox' } },
          ]}
          rows={apps.map((a) => ({ id: a.id, name: a.name, allowed: a.allowed }))}
          onCellChange={(c) => {
            if (typeof c.value === 'boolean') void attempt(t, () => allow.run({ app: c.rowId, allowed: c.value as boolean }))
          }}
        />
      ) : (
        <EmptyState icon="grid" title={t('noAbsenceApps')} description={t('noAbsenceAppsHint')} />
      )}
    </Section>
  )
}

type PayrollGrant = { id: string; app: string; name: string; legalEntity: string | null; sickDetails: boolean }

/** The apps HR names to read the absences for payroll (absence-payroll@1, L19); never any by default. */
function PayrollApps() {
  const { t } = useT()
  const listed = useReadAction<{ grants: PayrollGrant[]; apps: { id: string; name: string }[]; health: boolean }>(app, 'payrollApps', {}, { collections: ['payrollReaders'] })
  const entities = useEntities()
  const allow = useAction(app, 'allowPayrollApp')
  const [open, setOpen] = useState(false)
  const [picked, setPicked] = useState('')
  const [entity, setEntity] = useState('')
  const [sickDetails, setSickDetails] = useState(false)
  const grants = listed.data?.grants ?? []
  const health = listed.data?.health ?? false
  const entityName = new Map(entities.map((e) => [e.ref, e.name]))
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
    <Section
      title={t('payrollApps')}
      description={t('payrollAppsHint')}
      actions={
        <>
          <Help topic={t('payrollApps')} terms={[{ term: 'payrollView', text: 'term_payrollView' }, { term: 'sickDetails', text: 'term_sickDetails' }]} />
          <Button variant="secondary" size="sm" icon="add" onPress={() => setOpen(true)}>
            {t('namePayrollApp')}
          </Button>
        </>
      }
    >
      {grants.length > 0 ? (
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
      ) : (
        <EmptyState icon="grid" title={t('noPayrollApps')} description={t('noPayrollAppsHint')} />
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
          <Select label={t('payrollApp')} value={picked} placeholder={t('choosePayrollApp')} options={(listed.data?.apps ?? []).map((x) => ({ value: x.id, label: x.name }))} onChange={setPicked} />
          <Select label={t('legalEntity')} value={entity} options={[{ value: '', label: t('allEntities') }, ...entities.map((e) => ({ value: e.ref, label: e.name }))]} onChange={setEntity} />
          {health ? <Checkbox label={t('sickDetails')} description={t('sickDetailsHint')} checked={sickDetails} onChange={setSickDetails} /> : <Text tone="muted">{t('sickDetailsHealthOnly')}</Text>}
        </Form>
      </Dialog>
    </Section>
  )
}

/** What HR Leave needs from other apps, and which apps read from it: last in Settings. */
function Connections() {
  const { t } = useT()
  return (
    <>
      <Section title={t('hrCoreGrants')} description={t('hrCoreGrantsShort')}>
        <Text tone="muted">{t('hrCoreGrantsHint')}</Text>
      </Section>
      <AbsenceApps />
      <PayrollApps />
    </>
  )
}

type PlanEntity = { ref: string; name: string; country: string | null; plan?: boolean }

/**
 * Which legal entities keep a leave plan (Till, 2026-12-10): in Poland the law's plan (art. 163 KP), on until HR
 * switches it off; elsewhere the company's own practice, off until HR switches it on.
 */
function LeavePlans() {
  const { t, locale } = useT()
  const entities = useReadAction<{ entities: PlanEntity[] }>(app, 'legalEntities', {}, { collections: ['settings'] })
  const save = useAction(app, 'setLeavePlan')
  const list = entities.data?.entities ?? []
  return (
    <Section title={t('leavePlanSetting')} description={t('leavePlanSettingHint')} actions={<Help topic={t('plan')} terms={[{ term: 'plan', text: 'term_plan' }, { term: 'planned', text: 'term_planned' }]} />}>
      {list.length ? (
        <Table
          columns={[{ key: 'name', label: t('legalEntity') }, { key: 'country', label: t('country'), width: 'sm' }, { key: 'plan', label: t('leavePlanSetting'), width: 'sm', type: 'checkbox', editor: { type: 'checkbox' } }]}
          rows={list.map((e) => ({ id: e.ref, name: e.name, country: e.country ? countryName(e.country, locale) : '', plan: Boolean(e.plan) }))}
          onCellChange={(c) => {
            if (c.key !== 'plan' || typeof c.value !== 'boolean') return
            const on = c.value
            void attempt(t, () => save.run({ legalEntity: c.rowId, on }))
          }}
        />
      ) : (
        !entities.loading && <EmptyState icon="list" title={t('noLegalEntities')} description={t('noLegalEntitiesHint')} />
      )}
    </Section>
  )
}

const AREAS = ['types', 'policies', 'plan', 'hr', 'connections'] as const
type Area = (typeof AREAS)[number]
const isArea = (v: string | undefined): v is Area => (AREAS as readonly string[]).includes(v ?? '')

/**
 * What HR sets up, in order; read from what is already set, so a step shows done once it is. People in HR Core come
 * first: without them HR sets up types and policies and then sees nobody (the first tester, 2026-12-18). Letting
 * HR Leave read them is a second step HR takes in HR Core; it shows done once the nightly run, reading as HR Leave,
 * opened a leave account.
 */
function useSetupSteps(scopes: Scopes | undefined, hr: boolean): SetupStep[] {
  const entities = useEntities(hr)
  const people = usePeopleReady(hr)
  const synced = useCollection(app, 'accountSyncs', { limit: 1 })
  const choices = useCollection(app, 'types', { limit: 1 })
  const policies = useCollection(app, 'policies', { limit: 1 })
  const imports = useCollection(app, 'importRuns', { where: { state: 'done' }, limit: 1 })
  const asking = useReadAction<{ apps: AbsenceApp[] }>(app, 'absenceApps', hr ? {} : null, { collections: ['connections'] }).data?.apps ?? []
  const payroll = useReadAction<{ grants: unknown[] }>(app, 'payrollApps', hr ? {} : null, { collections: ['payrollReaders'] }).data?.grants ?? []
  const plans = useCollection(app, 'settings', { where: { key: { in: ['leave.plan', 'pl.leave.plan'] } }, limit: 1 })
  const several = entities.length > 1
  const step = (id: string, path: string, done: boolean, where?: Key): SetupStep => ({ id, title: `setup_${id}` as Key, need: `setup_${id}_need` as Key, skip: `setup_${id}_skip` as Key, done, path, ...(where ? { where } : {}) })
  return [
    step('people', '/settings/connections', people === true, 'setup_people_where'),
    step('hrCore', '/settings/connections', synced.items.length > 0),
    step('types', '/settings/types', choices.items.length > 0),
    step('policies', '/settings/policies', policies.items.length > 0),
    step('plan', '/settings/plan', plans.items.length > 0),
    ...(several ? [step('hr', '/settings/hr', Boolean(scopes?.people.some((p) => p.legalEntities.length)))] : []),
    step('import', '/import', imports.items.length > 0),
    step('apps', '/settings/connections', asking.some((a) => a.allowed)),
    step('payroll', '/settings/connections', payroll.length > 0),
  ]
}

/** HR for leave: the app's own settings first (types, policies, leave plan, HR per legal entity), the connections to other apps last. */
export function SettingsPage({ params }: { params?: Record<string, string> }) {
  const { t } = useT()
  const { hr } = useAccess()
  const navigate = useNavigate()
  const scopes = useReadAction<Scopes>(app, 'listHrScopes', hr ? {} : null, { collections: ['hrScopes'] }).data ?? undefined
  const steps = useSetupSteps(scopes, hr)
  const setup = useCollection(app, 'setup', { limit: 1 })
  if (!hr) return <Page title={t('settings')} icon="settings"><EmptyState icon="lock" title={t('errorForbidden')} description={t('hrOnlyHint')} /></Page>
  const several = (scopes?.legalEntities.length ?? 0) > 1
  const areas = AREAS.filter((a) => a !== 'hr' || several)
  const area: Area = isArea(params?.area) && areas.includes(params.area) ? params.area : 'types'
  const setupDone = Boolean(setup.items[0]?.doneAt)
  return (
    <Page
      title={t('settings')}
      icon="settings"
      width="wide"
      views={areas.map((a) => ({ value: a, label: t(`area_${a}`) }))}
      view={area}
      onViewChange={(v) => navigate(`/settings/${v}`)}
    >
      {!setup.loading && !setupDone && <SetupChecklist steps={steps} onOpen={navigate} />}
      {area === 'types' && <Types />}
      {area === 'policies' && <Policies />}
      {area === 'plan' && <LeavePlans />}
      {area === 'hr' && scopes && <HrScopes scopes={scopes} />}
      {area === 'connections' && <Connections />}
    </Page>
  )
}
