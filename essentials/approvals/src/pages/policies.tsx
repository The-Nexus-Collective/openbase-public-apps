import { useEffect, useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Card, Dialog, EmptyState, Form, Properties, Property, Section, SegmentedControl, Select, Stack, Switch, Table, Text, TextField, useNavigate } from '@openbase/app-sdk/ui'
import type { RecordOf } from '@openbase/app-sdk'
import app from '../../openbase.app'
import { EVERY_KIND, nameIn, readAttributes, type KindAttribute } from '../../shared/kinds'
import { CONTRACT_SOURCES, DEFAULT_ESCALATE_AFTER, DEFAULT_REMIND_AFTER, MAX_STEPS, OPERATORS, readSources, readSteps, type ContractSource, type Mode, type Operator, type PolicyStep, type Source } from '../../shared/rules'
import { Confirm } from '../confirm'
import { Help } from '../help'
import { attempt, useT, type T } from '../i18n'

type Policy = RecordOf<(typeof app)['collections']['policies']>
type Role = RecordOf<(typeof app)['collections']['roles']>
type CallingApp = { id: string; name: string; allowed: boolean; asks: boolean }
type Kind = RecordOf<(typeof app)['collections']['kinds']>

/** A kind as approval admins read it: the app's name for it in their language, else its word; every kind by that name. */
export function kindName(kinds: readonly Kind[], callerApp: string, kind: string, t: T, locale: string): string {
  if (kind === EVERY_KIND) return t('everyKind')
  const found = kinds.find((k) => k.callerApp === callerApp && k.kind === kind)
  return found ? nameIn({ names: (found.names ?? {}) as Record<string, string> }, kind, locale) : kind
}

/** What a condition can compare for a kind: its attributes; for every kind, those of all the app's kinds. */
function attributesFor(kinds: readonly Kind[], kind: string): KindAttribute[] {
  const own = kinds.filter((k) => kind === EVERY_KIND || k.kind === kind).flatMap((k) => readAttributes(k.attributes))
  const seen = new Set<string>()
  return own.filter((a) => !seen.has(a.key) && seen.add(a.key))
}

/** A step as the form edits it. */
type Draft = {
  mode: Mode
  contract: ContractSource[]
  roles: string[]
  people: string[]
  escalationRoles: string[]
  escalationPeople: string[]
  remindAfter: string
  escalateAfter: string
  attribute: string
  op: Operator
  value: string
}

const emptyDraft = (): Draft => ({ mode: 'any', contract: ['manager'], roles: [], people: [], escalationRoles: [], escalationPeople: [], remindAfter: String(DEFAULT_REMIND_AFTER), escalateAfter: String(DEFAULT_ESCALATE_AFTER), attribute: '', op: 'equals', value: '' })

const split = (sources: Source[]) => ({
  contract: sources.flatMap((s) => (s.type !== 'person' && s.type !== 'role' ? [s.type] : [])),
  roles: sources.flatMap((s) => (s.type === 'role' ? [s.role] : [])),
  people: sources.flatMap((s) => (s.type === 'person' ? [s.person] : [])),
})

function toDraft(s: PolicyStep): Draft {
  const own = split(s.sources)
  const esc = split(s.escalation)
  return {
    mode: s.mode,
    ...own,
    escalationRoles: esc.roles,
    escalationPeople: esc.people,
    remindAfter: String(s.remindAfter),
    escalateAfter: String(s.escalateAfter),
    attribute: s.when?.attribute ?? '',
    op: s.when?.op ?? 'equals',
    value: s.when ? String(s.when.value) : '',
  }
}

const sourcesOf = (contract: ContractSource[], roles: string[], people: string[]): Source[] => [
  ...contract.map((type) => ({ type })),
  ...roles.map((role) => ({ type: 'role' as const, role })),
  ...people.map((person) => ({ type: 'person' as const, person })),
]

function fromDraft(d: Draft): Record<string, unknown> {
  const value = d.op === 'equals' ? d.value : Number(d.value)
  return {
    mode: d.mode,
    sources: sourcesOf(d.contract, d.roles, d.people),
    escalation: sourcesOf([], d.escalationRoles, d.escalationPeople),
    remindAfter: Number(d.remindAfter),
    escalateAfter: Number(d.escalateAfter),
    ...(d.attribute.trim() ? { when: { attribute: d.attribute.trim(), op: d.op, value } } : {}),
  }
}

const NUMBER = /^\d{0,2}$/

function StepEditor({ n, draft, roles, attributes, t, locale, onChange, onRemove }: { n: number; draft: Draft; roles: readonly Role[]; attributes: KindAttribute[]; t: T; locale: string; onChange: (d: Draft) => void; onRemove?: () => void }) {
  const set = <K extends keyof Draft>(k: K) => (v: Draft[K]) => onChange({ ...draft, [k]: v })
  const list = (v: string | string[]) => (Array.isArray(v) ? v : v ? [v] : [])
  const roleOptions = roles.map((r) => ({ value: r.id, label: r.name }))
  return (
    <Card padding="md">
      <Stack gap="md">
        <Stack direction="horizontal" justify="between" align="center">
          <Text weight="semibold">{t('stepN', { n })}</Text>
          {onRemove && (
            <Button variant="ghost" size="sm" icon="trash" onPress={onRemove}>
              {t('removeStep')}
            </Button>
          )}
        </Stack>
        <SegmentedControl label={t('stepMode')} value={draft.mode} options={[{ value: 'any', label: t('mode_any') }, { value: 'all', label: t('mode_all') }]} onChange={(v) => set('mode')(v as Mode)} />
        <Properties labelWidth="md">
          <Property
            label={t('fromHrCore')}
            type="multi-select"
            value={draft.contract}
            options={CONTRACT_SOURCES.map((s) => ({ value: s, label: t(`source_${s}`) }))}
            placeholder={t('nobody')}
            onChange={(v) => set('contract')(list(v).filter((x): x is ContractSource => (CONTRACT_SOURCES as readonly string[]).includes(x)))}
          />
          {roles.length > 0 && <Property label={t('roles')} type="multi-select" value={draft.roles} options={roleOptions} placeholder={t('nobody')} onChange={(v) => set('roles')(list(v))} />}
          <Property label={t('people')} type="people" value={draft.people} placeholder={t('nobody')} onChange={(v) => set('people')(list(v))} />
        </Properties>
        <Stack direction="horizontal" gap="md" wrap>
          <TextField label={t('remindAfter')} type="number" value={draft.remindAfter} onChange={(v) => NUMBER.test(v) && set('remindAfter')(v)} />
          <TextField label={t('escalateAfter')} type="number" value={draft.escalateAfter} onChange={(v) => NUMBER.test(v) && set('escalateAfter')(v)} />
        </Stack>
        <Stack gap="xs">
          <Text weight="medium">{t('escalation')}</Text>
          <Text tone="muted" size="sm">
            {t('escalationHint')}
          </Text>
        </Stack>
        <Properties labelWidth="md">
          {roles.length > 0 && <Property label={t('roles')} type="multi-select" value={draft.escalationRoles} options={roleOptions} placeholder={t('approvalAdmins')} onChange={(v) => set('escalationRoles')(list(v))} />}
          <Property label={t('people')} type="people" value={draft.escalationPeople} placeholder={t('approvalAdmins')} onChange={(v) => set('escalationPeople')(list(v))} />
        </Properties>
        <Stack gap="xs">
          <Text weight="medium">{t('condition')}</Text>
          <Text tone="muted" size="sm">
            {t('conditionHint')}
          </Text>
        </Stack>
        <Condition draft={draft} attributes={attributes} t={t} locale={locale} onChange={onChange} />
      </Stack>
    </Card>
  )
}

/**
 * A step's condition, chosen from what the calling app sends with the kind (OPEN-267 #23): the attribute by its name, a
 * number compared as equal, at least or above, a word only as equal, and a word the app named chosen by its name.
 */
/** The choice for a step without a condition; an empty value would read as nothing chosen. */
const ALWAYS = '*always'

function Condition({ draft, attributes, t, locale, onChange }: { draft: Draft; attributes: KindAttribute[]; t: T; locale: string; onChange: (d: Draft) => void }) {
  const known = attributes.find((a) => a.key === draft.attribute)
  // A condition saved before the app named its attributes, or on one it no longer sends, stays choosable by its word.
  const all = draft.attribute && !known ? [...attributes, { key: draft.attribute, names: {}, type: 'number' as const, values: [] }] : attributes
  const attribute = all.find((a) => a.key === draft.attribute)
  const ops = attribute?.type === 'word' ? (['equals'] as const) : OPERATORS
  const options = [{ value: ALWAYS, label: t('always') }, ...all.map((a) => ({ value: a.key, label: nameIn(a, a.key, locale) })).sort((a, b) => a.label.localeCompare(b.label, locale))]
  const choose = (key: string) => {
    const next = all.find((a) => a.key === key)
    onChange({ ...draft, attribute: key === ALWAYS ? '' : key, op: next?.type === 'word' ? 'equals' : draft.op, value: next?.values.length ? (next.values[0]?.value ?? '') : '' })
  }
  return (
    <Stack gap="md">
      <Select label={t('attribute')} value={draft.attribute || ALWAYS} options={options} searchable={options.length > 12} onChange={choose} />
      {attribute && (
        <Stack direction="horizontal" gap="md" wrap>
          <Select label={t('operator')} value={draft.op} options={ops.map((o) => ({ value: o, label: t(`op_${o}`) }))} onChange={(v) => onChange({ ...draft, op: v as Operator })} />
          {attribute.values.length > 0 ? (
            <Select label={t('value')} value={draft.value} options={attribute.values.map((v) => ({ value: v.value, label: nameIn(v, v.value, locale) }))} onChange={(v) => onChange({ ...draft, value: v })} />
          ) : (
            <TextField label={t('value')} type={attribute.type === 'number' ? 'number' : 'text'} required value={draft.value} onChange={(v) => onChange({ ...draft, value: v })} />
          )}
        </Stack>
      )}
    </Stack>
  )
}

function PolicyDialog({ policy, apps, roles, kinds, onClose }: { policy: Policy | 'new' | null; apps: CallingApp[]; roles: readonly Role[]; kinds: readonly Kind[]; onClose: () => void }) {
  const { t, locale } = useT()
  const [confirming, setConfirming] = useState(false)
  const save = useAction(app, 'savePolicy')
  const remove = useAction(app, 'deletePolicy')
  const existing = policy && policy !== 'new' ? policy : null
  const [name, setName] = useState('')
  const [callerApp, setCallerApp] = useState('')
  const [kind, setKind] = useState('')
  const [steps, setSteps] = useState<Draft[]>([emptyDraft()])
  const [observerRoles, setObserverRoles] = useState<string[]>([])
  const [observerPeople, setObserverPeople] = useState<string[]>([])
  const [noneNeeded, setNoneNeeded] = useState(false)
  useEffect(() => {
    setNoneNeeded(Boolean(existing?.noneNeeded))
    setName(existing?.name ?? '')
    setCallerApp(existing?.callerApp ?? (apps.find((a) => a.allowed) ?? apps[0])?.id ?? '')
    setKind(existing?.kind ?? EVERY_KIND)
    const own = existing ? readSteps(existing.steps) : []
    setSteps(own.length ? own.map(toDraft) : [emptyDraft()])
    const obs = split(existing ? readSources(existing.observers) : [])
    setObserverRoles(obs.roles)
    setObserverPeople(obs.people)
    // Filled when another policy is opened, not on every live update of the open one.
  }, [policy === null ? null : (existing?.id ?? 'new')])
  async function submit() {
    const ok = await attempt(t, () =>
      save.run({ ...(existing ? { policy: existing.id } : {}), name, callerApp, kind, steps: steps.map(fromDraft), observers: sourcesOf([], observerRoles, observerPeople), noneNeeded }),
    )
    if (ok) onClose()
  }
  async function drop() {
    const ok = Boolean(existing) && (await attempt(t, () => remove.run({ policy: existing!.id })))
    if (ok) onClose()
    return ok
  }
  const ofApp = kinds.filter((k) => k.callerApp === callerApp)
  const kindOptions = [
    { value: EVERY_KIND, label: t('everyKind') },
    ...[...ofApp.map((k) => k.kind), ...(kind && kind !== EVERY_KIND && !ofApp.some((k) => k.kind === kind) ? [kind] : [])]
      .map((k) => ({ value: k, label: kindName(kinds, callerApp, k, t, locale) }))
      .sort((a, b) => a.label.localeCompare(b.label, locale)),
  ]
  const attributes = attributesFor(ofApp, kind)
  return (
    <Dialog
      open={policy !== null}
      title={existing ? existing.name : t('newPolicy')}
      description={t('policyDialogHint')}
      size="lg"
      side="right"
      onClose={onClose}
      actions={
        <>
          {existing && (
            <Button variant="danger" onPress={() => setConfirming(true)}>
              {t('delete')}
            </Button>
          )}
          <Button variant="secondary" onPress={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" type="submit" loading={save.loading}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <TextField label={t('name')} value={name} required onChange={setName} />
        <Select label={t('app')} value={callerApp} options={apps.filter((a) => a.asks || a.allowed || a.id === callerApp).map((a) => ({ value: a.id, label: a.name }))} onChange={(v) => {
          setCallerApp(v)
          setKind(EVERY_KIND)
        }} />
        <Stack gap="xs">
          <Select label={t('kind')} value={kind} options={kindOptions} searchable={kindOptions.length > 12} onChange={setKind} />
          <Text tone="muted" size="sm">
            {t(ofApp.length ? 'kindHint' : 'kindNoneYet')}
          </Text>
        </Stack>
        <Section title={t('steps')} description={t('stepsHint')}>
          <Stack gap="md">
            {steps.map((d, i) => (
              <StepEditor
                key={i}
                n={i + 1}
                draft={d}
                roles={roles}
                attributes={attributes}
                t={t}
                locale={locale}
                onChange={(next) => setSteps((s) => s.map((x, j) => (j === i ? next : x)))}
                {...(steps.length > 1 ? { onRemove: () => setSteps((s) => s.filter((_, j) => j !== i)) } : {})}
              />
            ))}
            {steps.length < MAX_STEPS && (
              <Stack direction="horizontal">
                <Button variant="secondary" icon="add" onPress={() => setSteps((s) => [...s, emptyDraft()])}>
                  {t('addStep')}
                </Button>
              </Stack>
            )}
            <Switch label={t('noneNeeded')} description={t('noneNeededHint')} checked={noneNeeded} onChange={setNoneNeeded} />
          </Stack>
        </Section>
        <Section title={t('observers')} description={t('observersHint')}>
          <Properties labelWidth="md">
            {roles.length > 0 && (
              <Property
                label={t('roles')}
                type="multi-select"
                value={observerRoles}
                options={roles.map((r) => ({ value: r.id, label: r.name }))}
                placeholder={t('nobody')}
                onChange={(v) => setObserverRoles(Array.isArray(v) ? v : v ? [v] : [])}
              />
            )}
            <Property label={t('people')} type="people" value={observerPeople} placeholder={t('nobody')} onChange={(v) => setObserverPeople(Array.isArray(v) ? v : v ? [v] : [])} />
          </Properties>
        </Section>
      </Form>
      {confirming && existing && (
        <Confirm title={t('deletePolicyTitle', { name: existing.name })} text={t('deletePolicyText')} action={t('delete')} tone="danger" loading={remove.loading} onConfirm={() => drop()} onClose={() => setConfirming(false)} />
      )}
    </Dialog>
  )
}

/** The policies: which steps a request of an app and kind goes through. Approval admins only. */
export function PoliciesSection() {
  const { t, locale } = useT()
  const navigate = useNavigate()
  const { items } = useCollection(app, 'policies', { orderBy: { field: 'name', direction: 'asc' }, limit: 500 })
  const roles = useCollection(app, 'roles', { orderBy: { field: 'name', direction: 'asc' }, limit: 500 })
  const listed = useReadAction<{ items: CallingApp[] }>(app, 'callingApps', {}, { collections: ['connections', 'policies'] })
  const apps = listed.data?.items ?? []
  const kinds = useCollection(app, 'kinds', { limit: 500 })
  const [editing, setEditing] = useState<Policy | 'new' | null>(null)
  const rows = items.map((p) => ({ id: p.id, name: p.name, app: p.callerName ?? '', kind: kindName(kinds.items, p.callerApp, p.kind, t, locale), steps: readSteps(p.steps).length }))
  return (
    <Section
      title={t('policies')}
      description={t('policiesHint')}
      actions={
        <>
          <Help
            topic={t('policies')}
            terms={[
              { term: 'policy', text: 'term_policy' },
              { term: 'kind', text: 'term_kind' },
              { term: 'step', text: 'term_step' },
              { term: 'stepMode', text: 'term_mode' },
              { term: 'fromHrCore', text: 'term_fromHrCore' },
              { term: 'escalation', text: 'term_escalation' },
              { term: 'observers', text: 'term_observers' },
              { term: 'condition', text: 'term_condition' },
            ]}
          />
          <Button variant="secondary" size="sm" icon="add" disabled={!apps.length} onPress={() => setEditing('new')}>
            {t('newPolicy')}
          </Button>
        </>
      }
    >
      {apps.length > 0 && !apps.some((a) => a.allowed) && (
        <Banner tone="info" title={t('allowAppFirst')}>
          <Button variant="ghost" size="sm" onPress={() => navigate('/settings/apps')}>
            {t('apps')}
          </Button>
        </Banner>
      )}
      {rows.length ? (
        <Table
          columns={[
            { key: 'name', label: t('name') },
            { key: 'app', label: t('app') },
            { key: 'kind', label: t('kind') },
            { key: 'steps', label: t('steps'), type: 'number', width: 'sm' },
          ]}
          rows={rows}
          onRowPress={(id) => setEditing(items.find((p) => p.id === id) ?? null)}
        />
      ) : (
        <EmptyState icon="list" title={t('noPolicies')} description={t('noPoliciesHint')} />
      )}
      <PolicyDialog policy={editing} apps={apps} roles={roles.items} kinds={kinds.items} onClose={() => setEditing(null)} />
    </Section>
  )
}
