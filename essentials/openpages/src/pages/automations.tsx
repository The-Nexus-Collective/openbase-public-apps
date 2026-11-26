import { useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Card, Dialog, EmptyState, FilterBar, List, ListItem, Menu, PeopleField, Properties, Property, Select, Stack, Switch, Text, TextField, useShellContext, type MenuEntry } from '@openbase/app-sdk/ui'
import app, { type AutomationStep, type AutomationTrigger, type AutomationValue, type DatabaseProperty, type ViewFilter } from '../../openbase.app'
import type { AutomationsResult, TreeResult } from '../../server/index'
import { fill, useDate, useStrings, type Strings } from '../i18n'
import { optionsOf, RelationProperty } from './database-view'
import { FilterChip } from './database-filters'
import { addressList } from '../../shared/mail'

type Run = (call: () => Promise<unknown>, done?: string) => Promise<void>
type Mode = AutomationValue['mode']
type StepKind = AutomationStep['kind']
type When = AutomationTrigger['kind']
type ValueDraft = { property: string; mode: Mode; value: unknown }
type StepDraft = { kind: StepKind; values: ValueDraft[]; filters: ViewFilter[]; database: string; title: string; people: string[]; property: string; message: string; relation: string; url: string; to: string; subject: string; template: string }
type Draft = { id: string | null; name: string; when: When; property: string; to: string; at: string; weekday: string; day: string; month: string; every: string; from: string; until: string; conditions: ViewFilter[]; steps: StepDraft[]; approvals: Record<string, string>; secret: string | null }
type Automation = AutomationsResult['automations'][number]
type Fields = { properties: DatabaseProperty[] }

const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone
const WORKED = ['formula', 'rollup', 'created', 'createdBy', 'edited', 'editedBy']
const stored = (p: DatabaseProperty) => !WORKED.includes(p.type)
const STEP_KINDS: StepKind[] = ['edit', 'addRow', 'editRows', 'notify', 'editRelated', 'webhook', 'slack', 'mail']
const LISTED = ['multi', 'person', 'relation']
const WHENS: When[] = ['added', 'edited', 'pressed', 'daily', 'weekly', 'monthly', 'yearly']
const sends = (kind: StepKind) => kind === 'webhook' || kind === 'slack' || kind === 'mail'
const originOf = (url: string) => {
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}
const atTime = (when: When) => when === 'daily' || when === 'weekly' || when === 'monthly' || when === 'yearly'

const blankStep = (kind: StepKind, database: string): StepDraft => ({ kind, values: [], filters: [], database, title: '', people: [], property: '', message: '', relation: '', url: '', to: '', subject: '', template: '' })

function draftOf(a: Automation | null, database: string): Draft {
  if (!a) return { id: null, name: '', when: 'added', property: '', to: '', at: '09:00', weekday: '1', day: '1', month: '1', every: '1', from: '', until: '', conditions: [], steps: [blankStep('edit', database)], approvals: {}, secret: null }
  const tr = a.trigger
  return {
    id: a.id,
    name: a.name,
    when: tr.kind,
    property: tr.kind === 'edited' ? (tr.property ?? '') : '',
    to: tr.kind === 'edited' && tr.value !== undefined && tr.value !== null ? String(tr.value) : '',
    at: 'at' in tr ? tr.at : '09:00',
    weekday: tr.kind === 'weekly' ? String(tr.weekday) : '1',
    day: tr.kind === 'monthly' || tr.kind === 'yearly' ? String(tr.day) : '1',
    month: tr.kind === 'yearly' ? String(tr.month) : '1',
    every: 'at' in tr ? String(tr.every ?? 1) : '1',
    from: 'at' in tr ? (tr.from ?? '') : '',
    until: 'at' in tr ? (tr.until ?? '') : '',
    conditions: a.conditions,
    approvals: a.approvals,
    secret: a.secret,
    steps: a.steps.map((s) => ({
      ...blankStep(s.kind, database),
      ...(s.kind === 'addRow' ? { database: s.database, title: s.title, template: s.template ?? '' } : {}),
      ...(s.kind === 'notify' ? { people: s.people, property: s.property ?? '', message: s.message } : {}),
      ...(s.kind === 'editRelated' ? { relation: s.relation } : {}),
      ...(s.kind === 'editRows' ? { database: s.database, filters: s.filters } : {}),
      ...(s.kind === 'webhook' ? { url: s.url } : {}),
      ...(s.kind === 'slack' ? { url: s.url, message: s.message } : {}),
      ...(s.kind === 'mail' ? { to: s.to.join(', '), property: s.property ?? '', subject: s.subject, message: s.message } : {}),
      values: 'values' in s ? s.values.map((v) => ({ property: v.property, mode: v.mode, value: v.value ?? null })) : [],
    })),
  }
}

function triggerOf(d: Draft, properties: DatabaseProperty[]): AutomationTrigger {
  const repeat = { ...(Number(d.every) > 1 ? { every: Number(d.every) } : {}), ...(d.from ? { from: d.from } : {}), ...(d.until ? { until: d.until } : {}) }
  if (d.when === 'daily') return { kind: 'daily', at: d.at, ...repeat }
  if (d.when === 'weekly') return { kind: 'weekly', at: d.at, weekday: Number(d.weekday), ...repeat }
  if (d.when === 'monthly') return { kind: 'monthly', at: d.at, day: Number(d.day), ...repeat }
  if (d.when === 'yearly') return { kind: 'yearly', at: d.at, month: Number(d.month), day: Number(d.day), ...repeat }
  if (d.when === 'added') return { kind: 'added' }
  if (d.when === 'pressed') return { kind: 'pressed' }
  const p = properties.find((x) => x.id === d.property)
  if (!p || d.to === '') return { kind: 'edited', property: p?.id ?? null }
  return { kind: 'edited', property: p.id, value: p.type === 'checkbox' ? d.to === 'true' : p.type === 'number' ? Number(d.to) : d.to }
}

const valuesOut = (values: ValueDraft[]) => values.filter((v) => v.property).map((v) => (v.mode === 'set' || v.mode === 'add' || v.mode === 'remove' ? { property: v.property, mode: v.mode, value: v.value } : { property: v.property, mode: v.mode }))

function stepsOf(d: Draft) {
  return d.steps.map((s) => {
    if (s.kind === 'addRow') return { kind: s.kind, database: s.database, title: s.title.trim(), values: valuesOut(s.values), ...(s.template ? { template: s.template } : {}) }
    if (s.kind === 'notify') return { kind: s.kind, people: s.people, property: s.property || null, message: s.message.trim() }
    if (s.kind === 'editRelated') return { kind: s.kind, relation: s.relation, values: valuesOut(s.values) }
    if (s.kind === 'editRows') return { kind: s.kind, database: s.database, filters: s.filters, values: valuesOut(s.values) }
    if (s.kind === 'webhook') return { kind: s.kind, url: s.url.trim() }
    if (s.kind === 'slack') return { kind: s.kind, url: s.url.trim(), message: s.message.trim() }
    if (s.kind === 'mail') return { kind: s.kind, to: addressList(s.to), property: s.property || null, subject: s.subject.trim(), message: s.message.trim() }
    return { kind: s.kind, values: valuesOut(s.values) }
  })
}

const whenLabel = (t: Strings, when: When) => ({ added: t.whenAdded, edited: t.whenEdited, pressed: t.whenPressed, daily: t.whenDaily, weekly: t.whenWeekly, monthly: t.whenMonthly, yearly: t.whenYearly })[when]
const stepLabel = (t: Strings, kind: StepKind, scheduled: boolean) => ({ edit: scheduled ? t.stepEditMatching : t.stepEdit, addRow: t.stepAddRow, editRows: t.stepEditRows, notify: t.stepNotify, editRelated: t.stepEditRelated, webhook: t.stepWebhook, slack: t.stepSlack, mail: t.stepMail })[kind]
const modeLabel = (t: Strings, mode: Mode) => ({ set: t.modeSet, clear: t.modeClear, now: t.modeNow, me: t.modeMe, add: t.modeAdd, remove: t.modeRemove })[mode]

function ValueField({ p, value, onChange }: { p: DatabaseProperty; value: unknown; onChange: (v: unknown) => void }) {
  if (p.type === 'select' || p.type === 'status') return <Property label={p.name} type="select" options={optionsOf(p)} value={(value as string | null) ?? undefined} onChange={(x) => onChange(x || null)} />
  if (p.type === 'multi') return <Property label={p.name} type="multi-select" options={optionsOf(p)} value={Array.isArray(value) ? (value as string[]) : []} onChange={onChange} />
  if (p.type === 'person') return <Property label={p.name} type="people" value={Array.isArray(value) ? (value as string[]) : []} onChange={onChange} />
  if (p.type === 'date') return <Property label={p.name} type="date" value={typeof value === 'string' ? value : undefined} onChange={(x) => onChange(x || null)} />
  if (p.type === 'checkbox') return <Property label={p.name} type="checkbox" value={value === true ? 'true' : 'false'} onChange={(x) => onChange(x === 'true')} />
  if (p.type === 'number') return <Property label={p.name} type="number" value={typeof value === 'number' ? String(value) : undefined} onChange={(x) => onChange(x === '' ? null : Number(x))} />
  if (p.type === 'relation') return <RelationProperty p={p} value={Array.isArray(value) ? (value as string[]) : []} onChange={onChange} />
  return <Property label={p.name} type={p.type === 'url' ? 'url' : 'text'} value={typeof value === 'string' ? value : undefined} onChange={(x) => onChange(x || null)} />
}

function Values({ properties, values, scheduled, onChange }: { properties: DatabaseProperty[]; values: ValueDraft[]; scheduled: boolean; onChange: (values: ValueDraft[]) => void }) {
  const t = useStrings()
  const writable = properties.filter(stored)
  const modes = (p: DatabaseProperty | undefined): Mode[] => ['set', 'clear', ...(p?.type === 'date' ? (['now'] as const) : []), ...(p?.type === 'person' && !scheduled ? (['me'] as const) : []), ...(p && LISTED.includes(p.type) ? (['add', 'remove'] as const) : [])]
  const put = (i: number, patch: Partial<ValueDraft>) => onChange(values.map((v, j) => (j === i ? { ...v, ...patch } : v)))
  return (
    <Stack gap="xs">
      {values.map((v, i) => {
        const p = properties.find((x) => x.id === v.property)
        return (
          <Stack key={i} gap="xs">
            <Stack direction="horizontal" gap="xs" align="end">
              <Stack grow>
                <Select label={t.automationProperty} value={v.property || undefined} options={writable.map((x) => ({ value: x.id, label: x.name }))} onChange={(property) => put(i, { property, mode: 'set', value: null })} />
              </Stack>
              <Select label={t.automationHow} value={v.mode} options={modes(p).map((m) => ({ value: m, label: modeLabel(t, m) }))} onChange={(mode) => put(i, { mode: mode as Mode })} />
              <Button variant="ghost" icon="trash" label={t.automationRemove} onPress={() => onChange(values.filter((_, j) => j !== i))} />
            </Stack>
            {p && (v.mode === 'set' || v.mode === 'add' || v.mode === 'remove') ? (
              <Properties>
                <ValueField p={p} value={v.value} onChange={(value) => put(i, { value })} />
              </Properties>
            ) : null}
          </Stack>
        )
      })}
      <Button variant="ghost" icon="add" onPress={() => onChange([...values, { property: '', mode: 'set', value: null }])}>
        {t.automationAddValue}
      </Button>
    </Stack>
  )
}

function Conditions({ properties, filters, onChange }: { properties: DatabaseProperty[]; filters: ViewFilter[]; onChange: (filters: ViewFilter[]) => void }) {
  return <FilterBar onClear={() => onChange([])}>{properties.map((p) => <FilterChip key={p.id} p={p} properties={properties} filters={filters} onChange={onChange} />)}</FilterBar>
}

function TriggerValue({ p, value, onChange }: { p: DatabaseProperty; value: string; onChange: (v: string) => void }) {
  const t = useStrings()
  const any = { value: '', label: t.automationAnyValue }
  if (p.type === 'select' || p.type === 'status' || p.type === 'multi') return <Select label={t.automationEditedTo} value={value} options={[any, ...(p.options ?? []).map((o) => ({ value: o.id, label: o.label }))]} onChange={onChange} />
  if (p.type === 'checkbox') return <Select label={t.automationEditedTo} value={value} options={[any, { value: 'true', label: t.yes }, { value: 'false', label: t.no }]} onChange={onChange} />
  if (p.type === 'person' || p.type === 'relation') return null
  return <TextField label={t.automationEditedTo} description={t.automationAnyValueHint} type={p.type === 'number' ? 'number' : p.type === 'date' ? 'date' : 'text'} value={value} onChange={onChange} />
}

function Approval({ url, approvals }: { url: string; approvals: Record<string, string> }) {
  const t = useStrings()
  const origin = originOf(url)
  const status = origin ? approvals[origin] : undefined
  if (!origin || !status || status === 'approved') return null
  return <Banner tone={status === 'rejected' ? 'danger' : 'warning'}>{fill(status === 'rejected' ? t.hookRejected : t.hookPending, { origin })}</Banner>
}

function StepEditor({ step, database, properties, scheduled, approvals, onChange, onRemove }: { step: StepDraft; database: string; properties: DatabaseProperty[]; scheduled: boolean; approvals: Record<string, string>; onChange: (s: StepDraft) => void; onRemove: () => void }) {
  const t = useStrings()
  const tree = useReadAction<TreeResult>(app, 'tree', (step.kind === 'addRow' && !scheduled) || step.kind === 'editRows' ? {} : null, { collections: ['pages'] })
  const relation = properties.find((p) => p.id === step.relation)
  const target = step.kind === 'addRow' || step.kind === 'editRows' ? step.database : step.kind === 'editRelated' ? (relation?.relation ?? null) : null
  const other = useReadAction<Fields>(app, 'databaseProperties', target && target !== database ? { database: target } : null, { collections: ['pages'] })
  const fields = target && target !== database ? (other.data?.properties ?? []) : properties
  const templates = useReadAction<{ templates: { id: string; title: string; icon: string | null }[] }>(app, 'rowTemplates', step.kind === 'addRow' && step.database ? { database: step.database } : null, { collections: ['pages'] })
  return (
    <Card padding="sm" menu={[{ id: 'remove', label: t.automationRemove, icon: 'trash', tone: 'danger' }]} onMenuSelect={onRemove}>
      <Stack gap="sm">
        <Text weight="medium">{stepLabel(t, step.kind, scheduled)}</Text>
        {step.kind === 'addRow' ? (
          <>
            {!scheduled ? (
              <Select
                label={t.automationInto}
                value={step.database}
                searchable
                options={(tree.data?.nodes ?? []).filter((n) => n.kind === 'database').map((n) => ({ value: n.id, label: n.id === database ? fill(t.thisDatabase, { title: n.title }) : n.title, icon: 'sheet' }))}
                onChange={(db) => onChange({ ...step, database: db, values: [] })}
              />
            ) : null}
            <TextField label={t.title} value={step.title} onChange={(title) => onChange({ ...step, title })} />
            {templates.data?.templates.length ? <Select label={t.automationTemplate} value={step.template} options={[{ value: '', label: t.automationNoTemplate }, ...templates.data.templates.map((tpl) => ({ value: tpl.id, label: `${tpl.icon ? `${tpl.icon} ` : ''}${tpl.title || t.untitled}` }))]} onChange={(template) => onChange({ ...step, template })} /> : null}
          </>
        ) : null}
        {step.kind === 'editRows' ? (
          <>
            <Select
              label={t.automationInto}
              value={step.database}
              searchable
              options={(tree.data?.nodes ?? []).filter((n) => n.kind === 'database').map((n) => ({ value: n.id, label: n.id === database ? fill(t.thisDatabase, { title: n.title }) : n.title, icon: 'sheet' }))}
              onChange={(db) => onChange({ ...step, database: db, values: [], filters: [] })}
            />
            <Text tone="muted">{t.automationEditRowsWhich}</Text>
            <Conditions properties={fields as DatabaseProperty[]} filters={step.filters} onChange={(filters) => onChange({ ...step, filters })} />
          </>
        ) : null}
        {step.kind === 'editRelated' ? (
          <Select label={t.automationThrough} value={step.relation || undefined} options={properties.filter((p) => p.type === 'relation').map((p) => ({ value: p.id, label: p.name }))} onChange={(rel) => onChange({ ...step, relation: rel, values: [] })} />
        ) : null}
        {step.kind === 'webhook' ? (
          <>
            <TextField label={t.webhookUrl} description={t.webhookUrlHint} type="url" value={step.url} onChange={(url) => onChange({ ...step, url })} />
            <Approval url={step.url} approvals={approvals} />
          </>
        ) : null}
        {step.kind === 'slack' ? (
          <>
            <TextField label={t.slackUrl} description={t.slackUrlHint} type="url" value={step.url} onChange={(url) => onChange({ ...step, url })} />
            <TextField label={t.automationMessage} multiline value={step.message} onChange={(message) => onChange({ ...step, message })} />
            <Approval url={step.url} approvals={approvals} />
          </>
        ) : null}
        {step.kind === 'mail' ? (
          <>
            <TextField label={t.mailTo} description={t.mailToHint} value={step.to} onChange={(to) => onChange({ ...step, to })} />
            <Select label={t.mailToProperty} value={step.property} options={[{ value: '', label: t.automationNoProperty }, ...properties.filter((p) => p.type === 'email').map((p) => ({ value: p.id, label: p.name }))]} onChange={(property) => onChange({ ...step, property })} />
            <TextField label={t.mailSubject} value={step.subject} onChange={(subject) => onChange({ ...step, subject })} />
            <TextField label={t.automationMessage} multiline value={step.message} onChange={(message) => onChange({ ...step, message })} />
            <Text tone="muted">{scheduled ? t.mailFromShared : t.mailFromPerson}</Text>
          </>
        ) : null}
        {sends(step.kind) ? null : step.kind === 'notify' ? (
          <>
            <PeopleField label={t.automationPeople} value={step.people} onChange={(people) => onChange({ ...step, people })} />
            <Select label={t.automationPeopleIn} value={step.property} options={[{ value: '', label: t.automationNoProperty }, ...properties.filter((p) => p.type === 'person').map((p) => ({ value: p.id, label: p.name }))]} onChange={(property) => onChange({ ...step, property })} />
            <TextField label={t.automationMessage} multiline value={step.message} onChange={(message) => onChange({ ...step, message })} />
          </>
        ) : step.kind !== 'editRelated' || relation ? (
          <Values properties={fields as DatabaseProperty[]} values={step.values} scheduled={scheduled} onChange={(values) => onChange({ ...step, values })} />
        ) : null}
      </Stack>
    </Card>
  )
}

export function mailFailureText(t: Strings, code: string): string | null {
  return ({ mail_off: t.mailOff, mail_no_sender: t.mailNoSender, mail_limit: t.mailLimit, mail_refused: t.mailRefused, mail_failed: t.mailFailed } as Record<string, string>)[code] ?? null
}

const shownError = (t: Strings, error: string) => error.split('; ').map((part) => mailFailureText(t, part) ?? part).join(' ')

function statusOf(a: Automation, t: Strings, when: (iso: string) => string): string {
  if (a.lastStatus === 'failed') return fill(t.automationFailed, { time: a.lastRun ? when(a.lastRun) : '', error: shownError(t, a.lastError ?? '') })
  const ran = a.lastRun ? fill(t.automationLastRan, { time: when(a.lastRun) }) : t.automationNeverRan
  return a.on && a.next ? `${ran} · ${fill(t.automationNext, { time: when(a.next) })}` : ran
}

export function AutomationsPanel({ database, properties, open, onClose, run }: { database: string; properties: DatabaseProperty[]; open: boolean; onClose: () => void; run: Run }) {
  const t = useStrings()
  const when = useDate()
  const { locale } = useShellContext()
  const listed = useReadAction<AutomationsResult>(app, 'automations', open ? { database } : null, { collections: ['automations', 'pages'] })
  const save = useAction(app, 'saveAutomation')
  const toggle = useAction(app, 'setAutomation')
  const remove = useAction(app, 'deleteAutomation')
  const [draft, setDraft] = useState<Draft | null>(null)
  const writable = listed.data?.writable === true
  const act = (call: () => Promise<unknown>, done?: string) => run(async () => {
    await call()
    await listed.refresh()
  }, done)
  const scheduled = draft ? atTime(draft.when) : false
  const weekdays = Array.from({ length: 7 }, (_, d) => ({ value: String(d), label: new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, 7 + d))) }))
  const months = Array.from({ length: 12 }, (_, m) => ({ value: String(m + 1), label: new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, m, 1))) }))
  const edited = draft ? properties.find((p) => p.id === draft.property) : undefined
  const addMenu: MenuEntry[] = STEP_KINDS.filter((k) => !(scheduled && k === 'editRelated')).map((k) => ({ id: k, label: stepLabel(t, k, scheduled) }))
  const submit = async () => {
    if (!draft || !draft.name.trim() || save.loading) return
    await act(() => save.run({ ...(draft.id ? { id: draft.id } : { database }), name: draft.name.trim(), trigger: triggerOf(draft, properties), conditions: draft.conditions, steps: stepsOf(draft), zone: ZONE }), t.automationSaved)
    setDraft(null)
  }
  return (
    <>
      <Dialog
        open={open}
        title={t.automations}
        side="right"
        modal={false}
        onClose={onClose}
        actions={
          writable ? (
            <Button variant="primary" icon="add" onPress={() => setDraft(draftOf(null, database))}>
              {t.newAutomation}
            </Button>
          ) : undefined
        }
      >
        {listed.data && !listed.data.automations.length ? (
          <EmptyState icon="refresh" title={t.noAutomations} description={t.noAutomationsHint} />
        ) : (
          <List>
            {(listed.data?.automations ?? []).map((a) => (
              <ListItem
                key={a.id}
                icon={a.lastStatus === 'failed' ? 'x' : 'refresh'}
                title={a.name}
                subtitle={whenLabel(t, a.trigger.kind)}
                preview={statusOf(a, t, when)}
                menu={writable ? [{ id: 'edit', label: t.edit, icon: 'edit' }, { id: 'delete', label: t.deleteAutomation, icon: 'trash', tone: 'danger' }] : undefined}
                onMenuSelect={(id) => {
                  if (id === 'edit') setDraft(draftOf(a, database))
                  if (id === 'delete') void act(() => remove.run({ id: a.id }), t.automationDeleted)
                }}
                onPress={writable ? () => setDraft(draftOf(a, database)) : undefined}
                actions={<Switch label={t.automationOn} checked={a.on} disabled={!writable} onChange={(on) => void act(() => toggle.run({ id: a.id, on }))} />}
              />
            ))}
          </List>
        )}
      </Dialog>

      <Dialog
        open={draft !== null}
        title={draft?.id ? t.editAutomation : t.newAutomation}
        size="lg"
        onClose={() => setDraft(null)}
        actions={
          <>
            <Button onPress={() => setDraft(null)}>{t.cancel}</Button>
            <Button variant="primary" loading={save.loading} onPress={() => void submit()}>
              {t.save}
            </Button>
          </>
        }
      >
        {draft ? (
          <Stack gap="md">
            <TextField label={t.automationName} value={draft.name} autoFocus onChange={(name) => setDraft({ ...draft, name })} />
            <Select label={t.automationWhen} value={draft.when} options={WHENS.map((w) => ({ value: w, label: whenLabel(t, w) }))} onChange={(w) => setDraft({ ...draft, when: w as When, steps: atTime(w as When) ? draft.steps.filter((s) => s.kind !== 'editRelated').map((s) => ({ ...s, database, values: s.values.filter((v) => v.mode !== 'me') })) : draft.steps })} />
            {draft.when === 'edited' ? (
              <Stack direction="horizontal" gap="xs" align="end">
                <Select label={t.automationProperty} value={draft.property} options={[{ value: '', label: t.automationAnyProperty }, ...properties.filter(stored).map((p) => ({ value: p.id, label: p.name }))]} onChange={(property) => setDraft({ ...draft, property, to: '' })} />
                {edited ? <TriggerValue p={edited} value={draft.to} onChange={(to) => setDraft({ ...draft, to })} /> : null}
              </Stack>
            ) : null}
            {scheduled ? (
              <>
                <Stack direction="horizontal" gap="xs" align="end" wrap>
                  <TextField label={t.automationEvery} type="number" value={draft.every} onChange={(every) => setDraft({ ...draft, every })} />
                  {draft.when === 'weekly' ? <Select label={t.automationOnDay} value={draft.weekday} options={weekdays} onChange={(weekday) => setDraft({ ...draft, weekday })} /> : null}
                  {draft.when === 'yearly' ? <Select label={t.automationMonth} value={draft.month} options={months} onChange={(month) => setDraft({ ...draft, month })} /> : null}
                  {draft.when === 'monthly' || draft.when === 'yearly' ? <Select label={t.automationDayOfMonth} value={draft.day} options={Array.from({ length: 31 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))} onChange={(day) => setDraft({ ...draft, day })} /> : null}
                  <TextField label={t.automationAt} type="time" value={draft.at} onChange={(at) => setDraft({ ...draft, at })} />
                </Stack>
                <Stack direction="horizontal" gap="xs" align="end" wrap>
                  <TextField label={t.automationFrom} type="date" value={draft.from} onChange={(from) => setDraft({ ...draft, from })} />
                  <TextField label={t.automationUntil} type="date" value={draft.until} onChange={(until) => setDraft({ ...draft, until })} />
                </Stack>
              </>
            ) : null}
            <Text tone="muted">{scheduled ? t.automationRunsAsApp : t.automationRunsAsPerson}</Text>
            <Stack gap="xs">
              <Text weight="medium">{t.automationOnly}</Text>
              <Conditions properties={properties} filters={draft.conditions} onChange={(conditions) => setDraft({ ...draft, conditions })} />
            </Stack>
            <Stack gap="xs">
              <Text weight="medium">{t.automationDo}</Text>
              {draft.steps.map((s, i) => (
                <StepEditor
                  key={i}
                  step={s}
                  database={database}
                  properties={properties}
                  scheduled={scheduled}
                  approvals={draft.approvals}
                  onChange={(next) => setDraft({ ...draft, steps: draft.steps.map((x, j) => (j === i ? next : x)) })}
                  onRemove={() => setDraft({ ...draft, steps: draft.steps.filter((_, j) => j !== i) })}
                />
              ))}
              {!draft.steps.length ? <Banner tone="warning">{t.automationNoSteps}</Banner> : null}
              <Menu label={t.automationAddStep} icon="add" items={addMenu} onSelect={(kind) => setDraft({ ...draft, steps: [...draft.steps, blankStep(kind as StepKind, database)] })} />
            </Stack>
            {draft.secret && draft.steps.some((s) => s.kind === 'webhook') ? (
              <Stack gap="xs">
                <Text weight="medium">{t.hookSecret}</Text>
                <Text>{draft.secret}</Text>
                <Text tone="muted">{t.hookSecretHint}</Text>
              </Stack>
            ) : null}
          </Stack>
        ) : null}
      </Dialog>
    </>
  )
}
