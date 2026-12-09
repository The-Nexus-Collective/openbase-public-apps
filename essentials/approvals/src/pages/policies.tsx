import { useEffect, useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Card, Dialog, EmptyState, Form, Properties, Property, Section, SegmentedControl, Select, Stack, Switch, Table, Text, TextField, useNavigate } from '@openbase/app-sdk/ui'
import type { RecordOf } from '@openbase/app-sdk'
import app from '../../openbase.app'
import { CONTRACT_SOURCES, DEFAULT_ESCALATE_AFTER, DEFAULT_REMIND_AFTER, MAX_STEPS, OPERATORS, readSources, readSteps, type ContractSource, type Mode, type Operator, type PolicyStep, type Source } from '../../shared/rules'
import { Help } from '../help'
import { attempt, useT, type T } from '../i18n'

type Policy = RecordOf<(typeof app)['collections']['policies']>
type Role = RecordOf<(typeof app)['collections']['roles']>
type CallingApp = { id: string; name: string; allowed: boolean }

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

function StepEditor({ n, draft, roles, t, onChange, onRemove }: { n: number; draft: Draft; roles: readonly Role[]; t: T; onChange: (d: Draft) => void; onRemove?: () => void }) {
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
          <Property label={t('remindAfter')} type="number" value={draft.remindAfter} onChange={(v) => typeof v === 'string' && NUMBER.test(v) && set('remindAfter')(v)} />
          <Property label={t('escalateAfter')} type="number" value={draft.escalateAfter} onChange={(v) => typeof v === 'string' && NUMBER.test(v) && set('escalateAfter')(v)} />
          {roles.length > 0 && <Property label={t('escalationRoles')} type="multi-select" value={draft.escalationRoles} options={roleOptions} placeholder={t('approvalAdmins')} onChange={(v) => set('escalationRoles')(list(v))} />}
          <Property label={t('escalationPeople')} type="people" value={draft.escalationPeople} placeholder={t('approvalAdmins')} onChange={(v) => set('escalationPeople')(list(v))} />
        </Properties>
        <Stack gap="xs">
          <Text weight="medium">{t('condition')}</Text>
          <Text tone="muted" size="sm">
            {t('conditionHint')}
          </Text>
        </Stack>
        <Stack direction="horizontal" gap="md" wrap>
          <TextField label={t('attribute')} placeholder={t('always')} value={draft.attribute} onChange={set('attribute')} />
          <Select label={t('operator')} value={draft.op} options={OPERATORS.map((o) => ({ value: o, label: t(`op_${o}`) }))} onChange={(v) => set('op')(v as Operator)} />
          <TextField label={t('value')} value={draft.value} onChange={set('value')} />
        </Stack>
      </Stack>
    </Card>
  )
}

function PolicyDialog({ policy, apps, roles, onClose }: { policy: Policy | 'new' | null; apps: CallingApp[]; roles: readonly Role[]; onClose: () => void }) {
  const { t } = useT()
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
    setCallerApp(existing?.callerApp ?? apps[0]?.id ?? '')
    setKind(existing?.kind ?? '')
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
    if (existing && (await attempt(t, () => remove.run({ policy: existing.id })))) onClose()
  }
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
            <Button variant="danger" onPress={() => void drop()}>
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
        <Select label={t('app')} value={callerApp} options={apps.map((a) => ({ value: a.id, label: a.name }))} onChange={setCallerApp} />
        <TextField label={t('kind')} value={kind} placeholder="absence" description={t('kindHint')} onChange={setKind} />
        <Text tone="muted" size="sm">
          {t('stepsHint')}
        </Text>
        {steps.map((d, i) => (
          <StepEditor
            key={i}
            n={i + 1}
            draft={d}
            roles={roles}
            t={t}
            onChange={(next) => setSteps((s) => s.map((x, j) => (j === i ? next : x)))}
            {...(steps.length > 1 ? { onRemove: () => setSteps((s) => s.filter((_, j) => j !== i)) } : {})}
          />
        ))}
        {steps.length < MAX_STEPS && (
          <Button variant="secondary" icon="add" onPress={() => setSteps((s) => [...s, emptyDraft()])}>
            {t('addStep')}
          </Button>
        )}
        <Switch label={t('noneNeeded')} description={t('noneNeededHint')} checked={noneNeeded} onChange={setNoneNeeded} />
        <Stack gap="xs">
          <Text weight="medium">{t('observers')}</Text>
          <Text tone="muted" size="sm">
            {t('observersHint')}
          </Text>
        </Stack>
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
      </Form>
    </Dialog>
  )
}

/** The policies: which steps a request of an app and kind goes through. Approval admins only. */
export function PoliciesSection() {
  const { t } = useT()
  const navigate = useNavigate()
  const { items } = useCollection(app, 'policies', { orderBy: { field: 'name', direction: 'asc' }, limit: 500 })
  const roles = useCollection(app, 'roles', { orderBy: { field: 'name', direction: 'asc' }, limit: 500 })
  const listed = useReadAction<{ items: CallingApp[] }>(app, 'callingApps', {}, { collections: ['connections', 'policies'] })
  const apps = listed.data?.items ?? []
  const [editing, setEditing] = useState<Policy | 'new' | null>(null)
  const rows = items.map((p) => ({ id: p.id, name: p.name, app: p.callerName ?? '', kind: p.kind === '*' ? t('everyKind') : p.kind, steps: readSteps(p.steps).length }))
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
      <PolicyDialog policy={editing} apps={apps} roles={roles.items} onClose={() => setEditing(null)} />
    </Section>
  )
}
