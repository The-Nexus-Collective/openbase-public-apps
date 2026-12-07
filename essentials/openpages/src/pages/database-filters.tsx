import { useEffect, useState } from 'react'
import { useReadAction } from '@openbase/app-sdk/react'
import { Button, Card, Dialog, Filter, PeopleField, Select, Stack, Text, TextField, type FilterOperator, type FilterProps, type FilterValue, type SelectOption } from '@openbase/app-sdk/ui'
import app, { FILTER_EACH, STATUS_GROUPS, TEXTLIKE_TYPES, type DatabaseProperty, type FilterGroup, type FilterMatch, type ViewFilter, type ViewSort } from '../../openbase.app'
import { fill, useStrings, type Strings } from '../i18n'
import { aboutDatabases } from '../live-touches'
import { useDebounced } from '../debounced'

const WATCHED = ['pages', 'cells', 'views', 'cellFiles'] as const
const ME = '@me'
const THIS_PAGE = '@thisPage'
const DATE_TOKENS = ['@today', '@tomorrow', '@yesterday', '@weekAgo', '@weekAhead', '@monthAgo', '@monthAhead'] as const
const WITHIN_PRESETS = ['this:week', 'this:month', 'this:year', 'past:7:day', 'past:1:month', 'past:1:year', 'next:7:day', 'next:1:month', 'next:1:year'] as const
const UNSORTABLE = ['multi', 'person', 'relation', 'files', 'button', 'verification']

export type Op = ViewFilter['op'] | 'checked' | 'unchecked' | 'me' | 'notMe'
export type Rules = { match: FilterMatch; filters: ViewFilter[]; groups: FilterGroup[] }
export const BARE: Op[] = ['empty', 'filled', 'checked', 'unchecked', 'me', 'notMe']

const stamped = (p: DatabaseProperty) => p.type === 'created' || p.type === 'edited'
const worked = (p: DatabaseProperty) => p.type === 'formula' || p.type === 'rollup'
const typed = (p: DatabaseProperty) => TEXTLIKE_TYPES.includes(p.type as (typeof TEXTLIKE_TYPES)[number]) || p.type === 'url'
const dated = (p: DatabaseProperty) => p.type === 'date' || stamped(p)
const peopleLike = (p: DatabaseProperty) => p.type === 'person' || p.type === 'createdBy' || p.type === 'editedBy'
const isToken = (v: unknown) => typeof v === 'string' && (DATE_TOKENS as readonly string[]).includes(v)

export const titleProperty = (t: Strings): DatabaseProperty => ({ id: 'title', name: t.title, type: 'text', slot: 'title' })
export const sortable = (p: DatabaseProperty) => !UNSORTABLE.includes(p.type)

const tokenLabel = (t: Strings, token: string) => t[`dateToken_${token.slice(1)}` as keyof Strings] as string
const withinLabel = (t: Strings, spec: string) => t[`within_${spec.replace(/:/g, '_')}` as keyof Strings] as string

export function operatorsOf(p: DatabaseProperty, t: Strings): FilterOperator[] | undefined {
  const numeric = p.type === 'number' || p.type === 'uniqueId'
  const words: Partial<Record<Op, string>> = {
    contains: t.filterContains,
    notContains: t.filterNotContains,
    has: t.filterContains,
    hasNot: t.filterNotContains,
    is: numeric ? '=' : t.filterIs,
    isNot: numeric ? '≠' : t.filterIsNot,
    startsWith: t.filterStartsWith,
    endsWith: t.filterEndsWith,
    empty: t.filterEmpty,
    filled: t.filterFilled,
    group: t.filterInGroup,
    checked: t.filterChecked,
    unchecked: t.filterUnchecked,
    me: t.filterMe,
    notMe: t.filterNotMe,
    before: t.filterBefore,
    after: t.filterAfter,
    gt: '>',
    lt: '<',
    gte: dated(p) ? t.filterOnOrAfter : '≥',
    lte: dated(p) ? t.filterOnOrBefore : '≤',
    between: t.filterBetween,
    within: t.filterWithin,
  }
  const of = (ops: Op[]) => ops.map((value) => ({ value, label: words[value] ?? value, ...(BARE.includes(value) ? { noValue: true } : {}) }))
  if (typed(p)) return of(['contains', 'notContains', 'is', 'isNot', 'startsWith', 'endsWith', 'empty', 'filled'])
  if (p.type === 'number') return of(['is', 'isNot', 'gt', 'gte', 'lt', 'lte', 'empty', 'filled'])
  if (p.type === 'uniqueId') return of(['is', 'isNot', 'gt', 'gte', 'lt', 'lte'])
  if (p.type === 'relation' || p.type === 'multi') return of(['has', 'hasNot', 'empty', 'filled'])
  if (p.type === 'select') return of(['is', 'isNot', 'empty', 'filled'])
  if (p.type === 'status') return of(['is', 'isNot', 'group', 'empty', 'filled'])
  if (p.type === 'person') return of(['has', 'hasNot', 'me', 'notMe', 'empty', 'filled'])
  if (p.type === 'createdBy' || p.type === 'editedBy') return of(['is', 'isNot', 'me', 'notMe'])
  if (p.type === 'date') return of(['between', 'is', 'before', 'after', 'gte', 'lte', 'within', 'empty', 'filled'])
  if (stamped(p)) return of(['between', 'is', 'before', 'after', 'gte', 'lte', 'within'])
  if (worked(p)) return of(['contains', 'notContains', 'is', 'gt', 'gte', 'lt', 'lte', 'checked', 'unchecked', 'empty', 'filled'])
  return undefined
}

function ruleOp(p: DatabaseProperty, f: ViewFilter): Op {
  if ((worked(p) || p.type === 'checkbox') && f.op === 'is' && typeof f.value === 'boolean') return f.value ? 'checked' : 'unchecked'
  if (peopleLike(p) && f.value === ME) return f.op === 'has' || f.op === 'is' ? 'me' : 'notMe'
  return f.op
}

export function savedOperator(p: DatabaseProperty, filters: ViewFilter[]): Op | undefined {
  const mine = filters.filter((x) => x.property === p.id)
  if (!mine.length) return undefined
  if (dated(p) && mine.some((f) => f.op === 'gte') && mine.some((f) => f.op === 'lte')) return 'between'
  return ruleOp(p, mine[0]!)
}

export function filterKind(p: DatabaseProperty, op?: Op): FilterProps['kind'] {
  if (peopleLike(p)) return 'person'
  if (dated(p)) return op === undefined || op === 'between' ? 'date-range' : 'select'
  if (p.type === 'number' || p.type === 'uniqueId') return 'number'
  if (typed(p) || worked(p)) return 'text'
  return 'select'
}

export function filterOptions(p: DatabaseProperty, op: Op | undefined, t: Strings, filters: ViewFilter[] = []): FilterProps['options'] {
  if (p.type === 'checkbox') return [{ value: 'yes', label: t.yes }, { value: 'no', label: t.no }]
  if (p.type === 'files') return [{ value: 'filled', label: t.filterFilled }, { value: 'empty', label: t.filterEmpty }]
  if (p.type === 'verification') return [{ value: 'verified', label: t.verified }, { value: 'expired', label: t.verificationExpired }, { value: 'none', label: t.notVerified }]
  if (p.type === 'status' && op === 'group') return STATUS_GROUPS.map((g) => ({ value: g, label: t[`statusGroup_${g}`] }))
  if (dated(p) && op === 'within') return WITHIN_PRESETS.map((v) => ({ value: v, label: withinLabel(t, v) }))
  if (dated(p)) {
    const exact = filters.filter((f) => f.property === p.id && typeof f.value === 'string' && !isToken(f.value)).map((f) => f.value as string)
    return [...DATE_TOKENS.map((v) => ({ value: v, label: tokenLabel(t, v) })), ...exact.map((v) => ({ value: v, label: v }))]
  }
  return (p.options ?? []).map((o) => ({ value: o.id, label: o.label }))
}

export function bareFilter(p: DatabaseProperty, op: Op): ViewFilter {
  if (op === 'checked' || op === 'unchecked') return { property: p.id, op: 'is', value: op === 'checked' }
  if (op === 'me' || op === 'notMe') return { property: p.id, op: p.type === 'person' ? (op === 'me' ? 'has' : 'hasNot') : op === 'me' ? 'is' : 'isNot', value: ME }
  return { property: p.id, op: op as ViewFilter['op'] }
}

export function viewFilters(properties: DatabaseProperty[], filters: ViewFilter[], id: string, value: FilterValue, op?: Op): ViewFilter[] {
  const rest = filters.filter((f) => f.property !== id)
  const p = properties.find((x) => x.id === id)
  const empty = value === '' || (Array.isArray(value) && value.length === 0) || (typeof value === 'object' && !Array.isArray(value) && !value.from && !value.to)
  if (!p || empty) return rest
  if (op && BARE.includes(op)) return [...rest, bareFilter(p, op)]
  if (p.type === 'files') return [...rest, { property: id, op: value === 'empty' ? 'empty' : 'filled' }]
  if (p.type === 'verification') return [...rest, { property: id, op: 'is', value: value as string }]
  if (dated(p)) {
    if (typeof value === 'object' && !Array.isArray(value)) {
      const { from, to } = value
      if (from && to) return [...rest, { property: id, op: 'between', value: from <= to ? [from, to] : [to, from] }]
      return [...rest, from ? { property: id, op: 'gte', value: from } : { property: id, op: 'lte', value: to ?? null }]
    }
    return typeof value === 'string' && op ? [...rest, { property: id, op: op as ViewFilter['op'], value }] : rest
  }
  if (p.type === 'number' || p.type === 'uniqueId' || (worked(p) && op !== 'is' && op !== 'contains' && op !== 'notContains')) {
    const n = Number(p.type === 'uniqueId' ? String(value).replace(/^\D+/, '') : value)
    if (Number.isFinite(n) && String(value).trim()) return [...rest, { property: id, op: op as ViewFilter['op'], value: p.type === 'uniqueId' ? Math.trunc(n) : n }]
    return p.type === 'number' || p.type === 'uniqueId' ? filters : [...rest, { property: id, op: op as ViewFilter['op'], value: String(value) }]
  }
  if (op) return [...rest, { property: id, op: op as ViewFilter['op'], value: value as string | string[] }]
  if (p.type === 'checkbox') return [...rest, { property: id, op: 'is', value: value === 'yes' }]
  return rest
}

export function filterValue(p: DatabaseProperty, filters: ViewFilter[]): FilterValue | undefined {
  const mine = filters.filter((f) => f.property === p.id)
  if (!mine.length) return undefined
  if (dated(p)) {
    const between = mine.find((f) => f.op === 'between')
    if (between && Array.isArray(between.value)) return { from: between.value[0], to: between.value[1] }
    const from = mine.find((f) => f.op === 'gte')?.value
    const to = mine.find((f) => f.op === 'lte')?.value
    if (from && to) return { from: from as string, to: to as string }
    return typeof mine[0]!.value === 'string' ? mine[0]!.value : undefined
  }
  if (p.type === 'checkbox') return mine[0]!.value === true ? 'yes' : 'no'
  if (p.type === 'files') return mine[0]!.op
  if (p.type === 'verification') return typeof mine[0]!.value === 'string' ? mine[0]!.value : undefined
  const v = mine[0]!.value
  if (typeof v === 'number') return String(v)
  return typeof v === 'boolean' || v === null ? undefined : v
}

type Choices = { rows: { id: string; title: string; icon: string | null }[]; more: boolean }

export function RelationFilter({ relation, ...props }: FilterProps & { relation: string }) {
  const t = useStrings()
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const asked = useDebounced(search.trim())
  const picked = typeof props.value === 'string' && props.value ? [props.value] : []
  const found = useReadAction<Choices>(app, 'relationChoices', open || picked.length ? { database: relation, browse: open, ...(picked.length ? { ids: picked } : {}), ...(open && asked ? { search: asked } : {}) } : null, { collections: WATCHED, touches: aboutDatabases([relation]) })
  return (
    <Filter
      {...props}
      options={(found.data?.rows ?? []).map((r) => ({ value: r.id, label: `${r.icon ? `${r.icon} ` : ''}${r.title || t.untitled}` }))}
      onOpenChange={setOpen}
      onSearch={setSearch}
      note={found.data?.more ? t.relationChoicesMore : undefined}
    />
  )
}

export function FilterChip({ p, properties, filters, onChange }: { p: DatabaseProperty; properties: DatabaseProperty[]; filters: ViewFilter[]; onChange: (filters: ViewFilter[]) => void }) {
  const t = useStrings()
  const [chosen, setChosen] = useState<Op | undefined>(undefined)
  const operators = operatorsOf(p, t)
  const operator = operators ? (savedOperator(p, filters) ?? chosen ?? (operators[0]!.value as Op)) : undefined
  const pick = (next: string) => {
    const op = next as Op
    setChosen(op)
    const rest = filters.filter((f) => f.property !== p.id)
    if (BARE.includes(op)) return onChange([...rest, bareFilter(p, op)])
    const was = savedOperator(p, filters)
    if (!was) return
    const value = filterValue(p, filters)
    const keeps = !BARE.includes(was) && value !== undefined && filterKind(p, was) === filterKind(p, op) && (was === 'group') === (op === 'group') && (was === 'within') === (op === 'within')
    onChange(keeps ? viewFilters(properties, filters, p.id, value, op) : rest)
  }
  const props: FilterProps = {
    id: p.id,
    label: p.name,
    kind: filterKind(p, operator),
    multiple: (p.type === 'select' || p.type === 'status') && (operator === 'is' || operator === 'isNot'),
    options: filterOptions(p, operator, t, filters),
    value: filterValue(p, filters),
    ...(operators ? { operators, operator, onOperatorChange: pick } : {}),
    onChange: (value) => {
      const next = viewFilters(properties, filters, p.id, value, operator)
      if (!next.some((f) => f.property === p.id)) setChosen(undefined)
      onChange(next)
    },
  }
  return p.type === 'relation' && p.relation ? <RelationFilter relation={p.relation} {...props} /> : <Filter {...props} />
}

function ruleOperators(p: DatabaseProperty, t: Strings): SelectOption[] {
  const ops = operatorsOf(p, t)
  if (ops) return ops.map((o) => ({ value: o.value, label: o.label }))
  if (p.type === 'checkbox') return [{ value: 'checked', label: t.filterChecked }, { value: 'unchecked', label: t.filterUnchecked }]
  if (p.type === 'files') return [{ value: 'filled', label: t.filterFilled }, { value: 'empty', label: t.filterEmpty }]
  return [{ value: 'is', label: t.filterIs }]
}

const valueShape = (op: Op) => (op === 'between' ? 'span' : op === 'within' ? 'within' : op === 'group' ? 'group' : 'value')

function ruleFor(p: DatabaseProperty, op: Op, value: ViewFilter['value']): ViewFilter {
  if (BARE.includes(op)) return bareFilter(p, op)
  return { property: p.id, op: op as ViewFilter['op'], value }
}

const complete = (f: ViewFilter) => BARE.includes(f.op as Op) || f.value === ME || typeof f.value === 'boolean' || typeof f.value === 'number' || (typeof f.value === 'string' && f.value !== '') || (Array.isArray(f.value) && f.value.length > 0 && f.value.every((v) => v !== ''))

function RelationPick({ relation, value, onChange }: { relation: string; value: string; onChange: (id: string) => void }) {
  const t = useStrings()
  const found = useReadAction<Choices>(app, 'relationChoices', { database: relation, browse: true, ...(value && value !== THIS_PAGE ? { ids: [value] } : {}) }, { collections: WATCHED, touches: aboutDatabases([relation]) })
  return <Select searchable label={t.filterValueLabel} value={value || undefined} options={[{ value: THIS_PAGE, label: t.filterThisPage }, ...(found.data?.rows ?? []).map((r) => ({ value: r.id, label: `${r.icon ? `${r.icon} ` : ''}${r.title || t.untitled}` }))]} onChange={onChange} />
}

function RuleValue({ p, op, value, onChange }: { p: DatabaseProperty; op: Op; value: ViewFilter['value']; onChange: (v: ViewFilter['value']) => void }) {
  const t = useStrings()
  const text = typeof value === 'string' ? value : typeof value === 'number' ? String(value) : ''
  if (dated(p)) {
    if (op === 'between') {
      const [from, to] = Array.isArray(value) ? value : ['', '']
      return (
        <Stack direction="horizontal" gap="xs">
          <TextField label={t.from} type="date" value={from ?? ''} onChange={(v) => onChange([v, to ?? ''])} />
          <TextField label={t.to} type="date" value={to ?? ''} onChange={(v) => onChange([from ?? '', v])} />
        </Stack>
      )
    }
    if (op === 'within') return <Select label={t.filterValueLabel} value={text || undefined} options={WITHIN_PRESETS.map((v) => ({ value: v, label: withinLabel(t, v) }))} onChange={onChange} />
    return (
      <Stack direction="horizontal" gap="xs">
        <Select label={t.filterValueLabel} value={isToken(value) ? text : 'exact'} options={[...DATE_TOKENS.map((v) => ({ value: v, label: tokenLabel(t, v) })), { value: 'exact', label: t.exactDate }]} onChange={(v) => onChange(v === 'exact' ? '' : v)} />
        {isToken(value) ? null : <TextField label={t.exactDate} type="date" value={text} onChange={onChange} />}
      </Stack>
    )
  }
  if (op === 'group') return <Select label={t.filterValueLabel} value={text || undefined} options={STATUS_GROUPS.map((g) => ({ value: g, label: t[`statusGroup_${g}`] }))} onChange={onChange} />
  if (p.type === 'select' || p.type === 'status' || p.type === 'multi') {
    const picked = Array.isArray(value) ? (value[0] ?? '') : text
    return <Select label={t.filterValueLabel} value={picked || undefined} options={(p.options ?? []).map((o) => ({ value: o.id, label: o.label }))} onChange={onChange} />
  }
  if (p.type === 'verification') return <Select label={t.filterValueLabel} value={text || undefined} options={[{ value: 'verified', label: t.verified }, { value: 'expired', label: t.verificationExpired }, { value: 'none', label: t.notVerified }]} onChange={onChange} />
  if (peopleLike(p)) return <PeopleField label={t.filterValueLabel} value={text ? [text] : []} onChange={(ids) => onChange(ids.at(-1) ?? '')} />
  if (p.type === 'relation' && p.relation) return <RelationPick relation={p.relation} value={text} onChange={onChange} />
  const numberish = p.type === 'number' || p.type === 'uniqueId' || (worked(p) && op !== 'is' && op !== 'contains' && op !== 'notContains')
  return (
    <TextField
      label={t.filterValueLabel}
      type={numberish ? 'number' : 'text'}
      value={text}
      onChange={(v) => onChange(numberish && v.trim() !== '' && Number.isFinite(Number(v)) ? (p.type === 'uniqueId' ? Math.trunc(Number(v)) : Number(v)) : v)}
    />
  )
}

function RuleRow({ properties, rule, onChange, onRemove }: { properties: DatabaseProperty[]; rule: ViewFilter; onChange: (f: ViewFilter) => void; onRemove: () => void }) {
  const t = useStrings()
  const p = properties.find((x) => x.id === rule.property) ?? properties[0]!
  const ops = ruleOperators(p, t)
  const op = ruleOp(p, rule)
  return (
    <Stack direction="horizontal" gap="xs" align="end">
      <Select label={t.filterProperty} value={p.id} options={properties.map((x) => ({ value: x.id, label: x.name }))} onChange={(id) => {
        const next = properties.find((x) => x.id === id)
        if (next) onChange(ruleFor(next, (ruleOperators(next, t)[0]?.value ?? 'is') as Op, null))
      }} />
      <Select label={t.filterOperator} value={op} options={ops} onChange={(next) => onChange(ruleFor(p, next as Op, valueShape(next as Op) === valueShape(op) && !BARE.includes(op) ? (rule.value ?? null) : null))} />
      {p.type === 'rollup' && p.rollup?.aggregate === 'original' ? (
        <Select label={t.filterEach} value={rule.each ?? ''} options={[{ value: '', label: t.filterEach_whole }, ...FILTER_EACH.map((e) => ({ value: e, label: t[`filterEach_${e}`] }))]} onChange={(each) => onChange({ ...rule, ...(each ? { each: each as ViewFilter['each'] } : { each: undefined }) })} />
      ) : null}
      {BARE.includes(op) ? null : <RuleValue p={p} op={op} value={rule.value ?? null} onChange={(value) => onChange({ property: p.id, op: rule.op, value, ...(rule.each ? { each: rule.each } : {}) })} />}
      <Button variant="ghost" icon="trash" label={t.removeFilterRule} onPress={onRemove} />
    </Stack>
  )
}

const GROUPS_MAX = 5
const GROUP_DEPTH = 2

function cleaned(groups: FilterGroup[]): FilterGroup[] {
  return groups.map((g) => {
    const inner = cleaned(g.groups ?? [])
    return { match: g.match, filters: g.filters.filter(complete), ...(inner.length ? { groups: inner } : {}) }
  }).filter((g) => g.filters.length || g.groups?.length)
}

function GroupEditor({ group, depth, properties, blank, onChange, onRemove }: { group: FilterGroup; depth: number; properties: DatabaseProperty[]; blank: () => ViewFilter | null; onChange: (g: FilterGroup) => void; onRemove: () => void }) {
  const t = useStrings()
  const matchOptions = [{ value: 'and', label: t.matchAll }, { value: 'or', label: t.matchAny }]
  const inner = group.groups ?? []
  const setInner = (i: number, g: FilterGroup) => onChange({ ...group, groups: inner.map((x, j) => (j === i ? g : x)) })
  return (
    <Card padding="sm">
      <Stack gap="sm">
        <Stack direction="horizontal" gap="xs" align="end">
          <Select label={t.filterGroupMatch} value={group.match} options={matchOptions} onChange={(match) => onChange({ ...group, match: match as FilterMatch })} />
          <Button variant="ghost" icon="trash" label={t.removeFilterGroup} onPress={onRemove} />
        </Stack>
        {group.filters.map((f, i) => (
          <RuleRow key={`r${i}`} properties={properties} rule={f} onChange={(next) => onChange({ ...group, filters: group.filters.map((x, j) => (j === i ? next : x)) })} onRemove={() => onChange({ ...group, filters: group.filters.filter((_, j) => j !== i) })} />
        ))}
        {inner.map((g, i) => (
          <GroupEditor key={`g${i}`} group={g} depth={depth + 1} properties={properties} blank={blank} onChange={(next) => setInner(i, next)} onRemove={() => onChange({ ...group, groups: inner.filter((_, j) => j !== i) })} />
        ))}
        <Stack direction="horizontal" gap="xs">
          <Button variant="ghost" icon="add" onPress={() => {
            const rule = blank()
            if (rule) onChange({ ...group, filters: [...group.filters, rule] })
          }}>
            {t.addFilterRule}
          </Button>
          {depth < GROUP_DEPTH && inner.length < GROUPS_MAX ? (
            <Button variant="ghost" icon="add" onPress={() => {
              const rule = blank()
              if (rule) onChange({ ...group, groups: [...inner, { match: 'and', filters: [rule] }] })
            }}>
              {t.addNestedFilterGroup}
            </Button>
          ) : null}
        </Stack>
      </Stack>
    </Card>
  )
}

export function AdvancedFilter({ open, properties, value, onClose, onSave }: { open: boolean; properties: DatabaseProperty[]; value: Rules; onClose: () => void; onSave: (rules: Rules) => void }) {
  const t = useStrings()
  const [draft, setDraft] = useState<Rules>(value)
  useEffect(() => {
    if (open) setDraft(value)
  }, [open])
  const first = properties[0]
  const blank = (): ViewFilter | null => (first ? ruleFor(first, (ruleOperators(first, t)[0]?.value ?? 'is') as Op, null) : null)
  const matchOptions = [{ value: 'and', label: t.matchAll }, { value: 'or', label: t.matchAny }]
  const save = () => onSave({ match: draft.match, filters: draft.filters.filter(complete), groups: cleaned(draft.groups) })
  const setGroup = (i: number, g: FilterGroup) => setDraft({ ...draft, groups: draft.groups.map((x, j) => (j === i ? g : x)) })
  return (
    <Dialog
      open={open}
      title={t.advancedFilter}
      size="lg"
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t.cancel}</Button>
          <Button variant="primary" onPress={save}>
            {t.save}
          </Button>
        </>
      }
    >
      <Stack gap="sm">
        <Select label={t.filterMatch} value={draft.match} options={matchOptions} onChange={(match) => setDraft({ ...draft, match: match as FilterMatch })} />
        {draft.filters.map((f, i) => (
          <RuleRow key={`r${i}`} properties={properties} rule={f} onChange={(next) => setDraft({ ...draft, filters: draft.filters.map((x, j) => (j === i ? next : x)) })} onRemove={() => setDraft({ ...draft, filters: draft.filters.filter((_, j) => j !== i) })} />
        ))}
        {draft.groups.map((g, gi) => (
          <GroupEditor key={`g${gi}`} group={g} depth={1} properties={properties} blank={blank} onChange={(next) => setGroup(gi, next)} onRemove={() => setDraft({ ...draft, groups: draft.groups.filter((_, j) => j !== gi) })} />
        ))}
        {!draft.filters.length && !draft.groups.length ? <Text tone="muted">{t.noFilterRules}</Text> : null}
        <Stack direction="horizontal" gap="xs">
          <Button variant="ghost" icon="add" onPress={() => {
            const rule = blank()
            if (rule) setDraft({ ...draft, filters: [...draft.filters, rule] })
          }}>
            {t.addFilterRule}
          </Button>
          {draft.groups.length < GROUPS_MAX ? (
            <Button variant="ghost" icon="add" onPress={() => {
              const rule = blank()
              if (rule) setDraft({ ...draft, groups: [...draft.groups, { match: 'and', filters: [rule] }] })
            }}>
              {t.addFilterGroup}
            </Button>
          ) : null}
        </Stack>
      </Stack>
    </Dialog>
  )
}

export function SortsDialog({ open, properties, sorts, onClose, onChange }: { open: boolean; properties: DatabaseProperty[]; sorts: ViewSort[]; onClose: () => void; onChange: (sorts: ViewSort[]) => void }) {
  const t = useStrings()
  const choices = properties.filter(sortable)
  const unused = choices.find((p) => !sorts.some((s) => s.property === p.id))
  const move = (i: number, by: number) => {
    const next = [...sorts]
    const [taken] = next.splice(i, 1)
    if (taken) next.splice(i + by, 0, taken)
    onChange(next)
  }
  const directions = [{ value: 'asc', label: t.sortAscending }, { value: 'desc', label: t.sortDescending }]
  return (
    <Dialog open={open} title={t.sorts} onClose={onClose} actions={<Button onPress={onClose}>{t.close}</Button>}>
      <Stack gap="sm">
        {sorts.map((s, i) => (
          <Stack key={`${s.property}${i}`} direction="horizontal" gap="xs" align="end">
            <Select label={i === 0 ? t.filterProperty : undefined} value={s.property} options={choices.filter((p) => p.id === s.property || !sorts.some((x) => x.property === p.id)).map((p) => ({ value: p.id, label: p.name }))} onChange={(property) => onChange(sorts.map((x, j) => (j === i ? { ...x, property } : x)))} />
            <Select label={i === 0 ? t.sortDirection : undefined} value={s.direction} options={directions} onChange={(direction) => onChange(sorts.map((x, j) => (j === i ? { ...x, direction: direction as ViewSort['direction'] } : x)))} />
            <Button variant="ghost" icon="chevron-up" label={t.moveUp} disabled={i === 0} onPress={() => move(i, -1)} />
            <Button variant="ghost" icon="chevron-down" label={t.moveDown} disabled={i === sorts.length - 1} onPress={() => move(i, 1)} />
            <Button variant="ghost" icon="trash" label={t.removeSort} onPress={() => onChange(sorts.filter((_, j) => j !== i))} />
          </Stack>
        ))}
        {!sorts.length ? <Text tone="muted">{t.noSorts}</Text> : null}
        {unused && sorts.length < 5 ? (
          <Button variant="ghost" icon="add" onPress={() => onChange([...sorts, { property: unused.id, direction: 'asc' }])}>
            {t.addSort}
          </Button>
        ) : null}
      </Stack>
    </Dialog>
  )
}

const nestedCount = (groups: FilterGroup[] | undefined): number => (groups ?? []).reduce((n, g) => n + g.filters.length + nestedCount(g.groups), 0)
export const rulesCount = (r: Rules) => r.filters.length + nestedCount(r.groups)
export const sortsLabel = (t: Strings, n: number) => (n ? fill(t.sortsCount, { n }) : t.sort)
