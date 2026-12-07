import { useEffect, useState, type ReactNode } from 'react'
import { usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, Properties, Property, Select, Stack, Switch, Text, TextField, type SelectOption } from '@openbase/app-sdk/ui'
import app, { BUTTON_VARIABLE_KINDS, type AutomationValue, type ButtonSpec, type ButtonStep, type ButtonVariable, type DatabaseProperty, type PropertyType, type ViewFilter } from '../../openbase.app'
import { useStrings, type Strings } from '../i18n'
import { addressList } from '../../shared/mail'

const ME = '@me'
const TODAY = '@today'
const STEP_KINDS = ['addRow', 'editRows', 'icon', 'notify', 'mail'] as const
type StepKind = (typeof STEP_KINDS)[number]
type Choice = { property: string; value: string }
export type StepDraft = { kind: StepKind; database: string; title: string; values: Choice[]; filter: Choice; icon: string; people: string[]; property: string; message: string; to: string; subject: string; known: TargetProperty[] }
export type ExtrasDraft = { steps: StepDraft[]; confirm: boolean; confirmText: string; variables: ButtonVariable[] }
type TargetProperty = { id: string; name: string; type: PropertyType; options?: { id: string; label: string }[] }

const SETTABLE: PropertyType[] = ['text', 'number', 'date', 'select', 'multi', 'status', 'checkbox', 'url', 'email', 'phone', 'person']
const blankStep = (kind: StepKind): StepDraft => ({ kind, database: '', title: '', values: [], filter: { property: '', value: '' }, icon: '', people: [], property: '', message: '', to: '', subject: '', known: [] })

function pickOf(v: AutomationValue): Choice {
  if (v.mode === 'clear') return { property: v.property, value: '' }
  if (v.mode === 'now') return { property: v.property, value: TODAY }
  if (v.mode === 'me') return { property: v.property, value: ME }
  if (v.mode === 'formula') return { property: v.property, value: `${FORMULA}${String(v.value ?? '')}` }
  const raw = v.value
  return { property: v.property, value: raw === true ? 'yes' : raw === false ? 'no' : Array.isArray(raw) ? String(raw[0] ?? '') : raw === null || raw === undefined ? '' : String(raw) }
}

const FORMULA = '='

function valueOf(p: TargetProperty | undefined, pick: Choice): AutomationValue | null {
  if (!p) return null
  if (pick.value === '') return { property: p.id, mode: 'clear' }
  if (pick.value === TODAY && p.type === 'date') return { property: p.id, mode: 'now' }
  if (pick.value === ME && p.type === 'person') return { property: p.id, mode: 'me' }
  if (pick.value.startsWith(FORMULA) && p.type !== 'person') return pick.value.length > 1 ? { property: p.id, mode: 'formula', value: pick.value.slice(1) } : null
  if (p.type === 'checkbox') return { property: p.id, mode: 'set', value: pick.value === 'yes' }
  if (p.type === 'number') return Number.isFinite(Number(pick.value)) ? { property: p.id, mode: 'set', value: Number(pick.value) } : null
  if (p.type === 'multi') return { property: p.id, mode: 'set', value: [pick.value] }
  return { property: p.id, mode: 'set', value: pick.value }
}

function filterOf(p: TargetProperty | undefined, pick: Choice): ViewFilter[] {
  if (!p || pick.value === '') return []
  if (p.type === 'checkbox') return [{ property: p.id, op: 'is', value: pick.value === 'yes' }]
  if (p.type === 'multi' || p.type === 'person') return [{ property: p.id, op: 'has', value: pick.value }]
  if (p.type === 'number') return [{ property: p.id, op: 'is', value: Number(pick.value) }]
  return [{ property: p.id, op: 'is', value: pick.value }]
}

export function extrasDraft(spec: ButtonSpec | undefined): ExtrasDraft {
  const steps = (spec?.steps ?? []).map((s): StepDraft => {
    const base = blankStep(s.kind)
    if (s.kind === 'addRow') return { ...base, database: s.database, title: s.title, values: s.values.map(pickOf) }
    if (s.kind === 'editRows') {
      const f = s.filters[0]
      return { ...base, database: s.database, values: s.values.map(pickOf), filter: f ? { property: f.property, value: f.value === true ? 'yes' : f.value === false ? 'no' : String(f.value ?? '') } : base.filter }
    }
    if (s.kind === 'icon') return { ...base, icon: s.icon }
    if (s.kind === 'mail') return { ...base, to: s.to.join(', '), property: s.property ?? '', subject: s.subject, message: s.message }
    return { ...base, people: s.people, property: s.property ?? '', message: s.message }
  })
  return { steps, confirm: !!spec?.confirm, confirmText: spec?.confirm ?? '', variables: spec?.variables ?? [] }
}

export function extrasSpec(draft: ExtrasDraft): { steps?: ButtonStep[]; confirm?: string; variables?: ButtonVariable[] } {
  const steps = draft.steps.flatMap((s): ButtonStep[] => {
    const props = s.known
    const values = s.values.map((v) => valueOf(props.find((p) => p.id === v.property), v)).filter((v): v is AutomationValue => !!v)
    if (s.kind === 'addRow') return s.database && s.title.trim() ? [{ kind: 'addRow', database: s.database, title: s.title.trim(), values }] : []
    if (s.kind === 'editRows') return s.database && values.length ? [{ kind: 'editRows', database: s.database, filters: filterOf(props.find((p) => p.id === s.filter.property), s.filter), values }] : []
    if (s.kind === 'icon') return s.icon.trim() ? [{ kind: 'icon', icon: s.icon.trim() }] : []
    if (s.kind === 'mail') return (addressList(s.to).length || s.property) && s.subject.trim() ? [{ kind: 'mail', to: addressList(s.to), property: s.property || null, subject: s.subject.trim(), message: s.message.trim() }] : []
    return s.people.length || s.property || MENTION.test(s.message) ? [{ kind: 'notify', people: s.people, property: s.property || null, message: s.message.trim() }] : []
  })
  const variables = draft.variables.filter((v) => v.name.trim())
  return { ...(steps.length ? { steps } : {}), ...(draft.confirm && draft.confirmText.trim() ? { confirm: draft.confirmText.trim() } : {}), ...(variables.length ? { variables } : {}) }
}

const STEP_LABEL = (t: Strings, kind: StepKind) => ({ addRow: t.btnAddRow, editRows: t.btnEditRows, icon: t.btnIcon, notify: t.btnNotify, mail: t.btnMail })[kind]
const KIND_LABEL = (t: Strings, kind: ButtonVariable['kind']) => ({ ask: t.variableAsk, today: t.variableToday, me: t.variableMe, title: t.variableTitle, property: t.variableProperty, formula: t.variableFormula })[kind]
const MENTION = /@\[[^\]]+\]\(person:[^)]+\)/

function choicesFor(t: Strings, p: TargetProperty | undefined): SelectOption[] | null {
  if (!p) return null
  if (p.type === 'select' || p.type === 'status' || p.type === 'multi') return [{ value: '', label: t.clearValue }, ...(p.options ?? []).map((o) => ({ value: o.id, label: o.label }))]
  if (p.type === 'checkbox') return [{ value: 'yes', label: t.yes }, { value: 'no', label: t.no }]
  if (p.type === 'person') return [{ value: ME, label: t.buttonMe }, { value: '', label: t.clearValue }]
  if (p.type === 'date') return [{ value: TODAY, label: t.buttonToday }, { value: '', label: t.clearValue }]
  return null
}

function PickRow({ label, pick, props, onChange, onRemove }: { label?: string; pick: Choice; props: TargetProperty[]; onChange: (next: Choice) => void; onRemove?: () => void }) {
  const t = useStrings()
  const p = props.find((x) => x.id === pick.property)
  const options = choicesFor(t, p)
  return (
    <Stack direction="horizontal" gap="xs" align="end">
      <Select label={label} value={pick.property || undefined} options={props.map((x) => ({ value: x.id, label: x.name }))} onChange={(property) => onChange({ property, value: '' })} />
      {options ? <Select label={label ? t.buttonValue : undefined} value={pick.value} options={options} onChange={(value) => onChange({ ...pick, value })} /> : <TextField label={label ? t.buttonValue : undefined} value={pick.value} onChange={(value) => onChange({ ...pick, value })} />}
      {onRemove ? <Button variant="ghost" icon="trash" label={t.removeSet} onPress={onRemove} /> : null}
    </Stack>
  )
}

function StepFields({ step, onChange, onRemove, databases, properties }: { step: StepDraft; onChange: (next: StepDraft) => void; onRemove: () => void; databases: SelectOption[]; properties: DatabaseProperty[] }) {
  const t = useStrings()
  const directory = usePeople(app)
  const mention = (id: string | string[]) => {
    const who = Array.isArray(id) ? id[0] : id
    if (who) onChange({ ...step, message: `${step.message}${step.message && !step.message.endsWith(' ') ? ' ' : ''}@[${directory.name(who)}](person:${who}) ` })
  }
  const target = useReadAction<{ properties: TargetProperty[] }>(app, 'databaseProperties', (step.kind === 'addRow' || step.kind === 'editRows') && step.database ? { database: step.database } : null, { collections: ['pages'], touches: (c) => c.id === step.database })
  const props = (target.data?.properties ?? []).filter((p) => SETTABLE.includes(p.type))
  const knownKey = props.map((p) => p.id).join(',')
  useEffect(() => {
    if (target.data && knownKey !== step.known.map((p) => p.id).join(',')) onChange({ ...step, known: props })
  }, [knownKey, step.known])
  const setValue = (i: number, next: Choice) => onChange({ ...step, values: step.values.map((v, j) => (j === i ? next : v)) })
  const own = (types: PropertyType[]) => [{ value: '', label: t.stepNone }, ...properties.filter((p) => types.includes(p.type)).map((p) => ({ value: p.id, label: p.name }))]
  let body: ReactNode = null
  if (step.kind === 'addRow' || step.kind === 'editRows') {
    body = (
      <>
        <Select label={t.stepDatabase} searchable value={step.database || undefined} options={databases} onChange={(database) => onChange({ ...step, database, values: [], filter: { property: '', value: '' } })} />
        {step.kind === 'addRow' ? <TextField label={t.stepTitle} description={t.buttonVariablesHint} value={step.title} onChange={(title) => onChange({ ...step, title })} /> : null}
        {step.kind === 'editRows' && props.length ? <PickRow label={t.stepFilter} pick={step.filter} props={props} onChange={(filter) => onChange({ ...step, filter })} /> : null}
        {step.values.map((v, i) => (
          <PickRow key={i} label={i === 0 ? t.buttonSets : undefined} pick={v} props={props} onChange={(next) => setValue(i, next)} onRemove={() => onChange({ ...step, values: step.values.filter((_, j) => j !== i) })} />
        ))}
        {props.length ? (
          <Button variant="ghost" icon="add" onPress={() => onChange({ ...step, values: [...step.values, { property: props[0]!.id, value: '' }] })}>
            {t.buttonAddSet}
          </Button>
        ) : null}
      </>
    )
  } else if (step.kind === 'icon') body = <TextField label={t.stepIconLabel} value={step.icon} onChange={(icon) => onChange({ ...step, icon })} />
  else if (step.kind === 'mail') {
    body = (
      <>
        <TextField label={t.mailTo} description={t.mailToHint} value={step.to} onChange={(to) => onChange({ ...step, to })} />
        <Select label={t.mailToProperty} value={step.property} options={own(['email'])} onChange={(property) => onChange({ ...step, property })} />
        <TextField label={t.mailSubject} description={t.buttonVariablesHint} value={step.subject} onChange={(subject) => onChange({ ...step, subject })} />
        <TextField label={t.stepMessage} multiline value={step.message} onChange={(message) => onChange({ ...step, message })} />
        <Text tone="muted" size="sm">
          {t.mailFromPerson}
        </Text>
      </>
    )
  } else {
    body = (
      <>
        <Properties>
          <Property label={t.stepPeople} type="people" value={step.people} onChange={(people) => onChange({ ...step, people: Array.isArray(people) ? people : [] })} />
        </Properties>
        <Select label={t.stepPeopleProperty} value={step.property} options={own(['person'])} onChange={(property) => onChange({ ...step, property })} />
        <TextField label={t.stepMessage} description={t.stepMessageMentions} multiline value={step.message} onChange={(message) => onChange({ ...step, message })} />
        <Properties>
          <Property label={t.stepMention} type="person" onChange={mention} />
        </Properties>
      </>
    )
  }
  return (
    <Stack gap="xs">
      <Stack direction="horizontal" gap="xs" align="center">
        <Text weight="semibold">{STEP_LABEL(t, step.kind)}</Text>
        <Button variant="ghost" size="sm" icon="trash" label={t.removeStep} onPress={onRemove} />
      </Stack>
      {body}
    </Stack>
  )
}

export function ButtonExtras({ value, onChange, databases, properties }: { value: ExtrasDraft; onChange: (next: ExtrasDraft) => void; databases: SelectOption[]; properties: DatabaseProperty[] }) {
  const t = useStrings()
  const [adding, setAdding] = useState<string>('')
  const setStep = (i: number, next: StepDraft) => onChange({ ...value, steps: value.steps.map((s, j) => (j === i ? next : s)) })
  const setVariable = (i: number, next: ButtonVariable) => onChange({ ...value, variables: value.variables.map((v, j) => (j === i ? next : v)) })
  return (
    <Stack gap="sm">
      {value.steps.map((s, i) => (
        <StepFields key={i} step={s} databases={databases} properties={properties} onChange={(next) => setStep(i, next)} onRemove={() => onChange({ ...value, steps: value.steps.filter((_, j) => j !== i) })} />
      ))}
      {value.steps.length < 10 ? (
        <Select
          label={t.buttonAddStep}
          value={adding}
          options={[{ value: '', label: t.stepNone }, ...STEP_KINDS.map((k) => ({ value: k, label: STEP_LABEL(t, k) }))]}
          onChange={(kind) => {
            setAdding('')
            if (kind) onChange({ ...value, steps: [...value.steps, blankStep(kind as StepKind)] })
          }}
        />
      ) : null}
      <Switch label={t.buttonConfirm} checked={value.confirm} onChange={(confirm) => onChange({ ...value, confirm })} />
      {value.confirm ? <TextField label={t.buttonConfirmText} value={value.confirmText} onChange={(confirmText) => onChange({ ...value, confirmText })} /> : null}
      <Text weight="semibold">{t.buttonVariables}</Text>
      <Text tone="muted" size="sm">
        {t.buttonVariablesHint}
      </Text>
      {properties.length ? (
        <Text tone="muted" size="sm">
          {t.buttonFormulaHint}
        </Text>
      ) : null}
      {value.variables.map((v, i) => (
        <Stack key={i} direction="horizontal" gap="xs" align="end">
          <TextField label={t.variableName} value={v.name} onChange={(name) => setVariable(i, { ...v, name: name.replace(/[^A-Za-z0-9_]/g, '').slice(0, 30) })} />
          <Select label={t.variableKind} value={v.kind} options={BUTTON_VARIABLE_KINDS.map((k) => ({ value: k, label: KIND_LABEL(t, k) }))} onChange={(kind) => setVariable(i, { name: v.name, kind: kind as ButtonVariable['kind'], ...(kind === 'property' && properties[0] ? { property: properties[0].id } : {}) })} />
          {v.kind === 'property' ? <Select label={t.variableProperty} value={v.property} options={properties.filter((p) => p.type !== 'button').map((p) => ({ value: p.id, label: p.name }))} onChange={(property) => setVariable(i, { ...v, property })} /> : null}
          {v.kind === 'formula' ? <TextField label={t.variableFormula} description={t.variableFormulaHint} value={v.formula ?? ''} onChange={(formula) => setVariable(i, { ...v, formula })} /> : null}
          <Button variant="ghost" icon="trash" label={t.removeVariable} onPress={() => onChange({ ...value, variables: value.variables.filter((_, j) => j !== i) })} />
        </Stack>
      ))}
      {value.variables.length < 10 ? (
        <Button variant="ghost" icon="add" onPress={() => onChange({ ...value, variables: [...value.variables, { name: `var${value.variables.length + 1}`, kind: 'ask' }] })}>
          {t.buttonAddVariable}
        </Button>
      ) : null}
    </Stack>
  )
}

export type PressExtra = { confirmed?: boolean; answers?: Record<string, string> }

export function usePressFlow(press: (row: string, p: DatabaseProperty, extra: PressExtra) => void): { start: (row: string, p: DatabaseProperty) => void; dialog: ReactNode } {
  const t = useStrings()
  const [asking, setAsking] = useState<{ row: string; p: DatabaseProperty; answers: Record<string, string> } | null>(null)
  const asks = (p: DatabaseProperty) => (p.button?.variables ?? []).filter((v) => v.kind === 'ask')
  const start = (row: string, p: DatabaseProperty) => {
    if (!p.button?.confirm && !asks(p).length) press(row, p, {})
    else setAsking({ row, p, answers: {} })
  }
  const go = () => {
    if (!asking) return
    press(asking.row, asking.p, { confirmed: true, answers: asking.answers })
    setAsking(null)
  }
  const dialog = (
    <Dialog
      open={asking !== null}
      title={asking?.p.name ?? ''}
      size="sm"
      onClose={() => setAsking(null)}
      actions={
        <>
          <Button variant="ghost" onPress={() => setAsking(null)}>
            {t.cancel}
          </Button>
          <Button variant="primary" onPress={go}>
            {t.buttonRun}
          </Button>
        </>
      }
    >
      <Stack gap="sm">
        {asking?.p.button?.confirm ? <Text>{asking.p.button.confirm}</Text> : null}
        {asking
          ? asks(asking.p).map((v) => <TextField key={v.name} label={v.name} value={asking.answers[v.name] ?? ''} onChange={(answer) => setAsking({ ...asking, answers: { ...asking.answers, [v.name]: answer } })} />)
          : null}
      </Stack>
    </Dialog>
  )
  return { start, dialog }
}
