import type { DatabaseProperty, DatabaseSchema, PropertyType, Rollup, RollupAggregate } from '../openbase.app'
import type { FormulaErrorCode, FormulaParams } from '../shared/formula-words'
import { evaluate, FORMULA_STEPS, FORMULA_TEXT, FormulaError, formulaRefs, output, parseFormula, type Node, type PageValue, type Value } from './formula'

export const COMPUTED: PropertyType[] = ['formula', 'rollup', 'created', 'createdBy', 'edited', 'editedBy']
export const COMPUTED_MAX = 20
export const ROLLUP_LINKS = 2_000
export const ORIGINAL_MAX = 10

export const isComputed = (p: { type: PropertyType }) => COMPUTED.includes(p.type)

export type CellError = { error: string; code?: FormulaErrorCode; params?: FormulaParams }
export type Computed = string | number | boolean | null | CellError
export const isCellError = (v: unknown): v is CellError => !!v && typeof v === 'object' && !Array.isArray(v) && typeof (v as CellError).error === 'string'

const cellError = (err: FormulaError): CellError => ({ error: err.message, code: err.code, params: err.params })

export const cellFormulaError = (cell: CellError): FormulaError | Error => (cell.code ? new FormulaError(cell.code, cell.params) : new Error(cell.error))

export function formulaReads(schema: DatabaseSchema): Set<string> {
  const byName = new Map(schema.properties.map((p) => [p.name.toLowerCase(), p.id]))
  const out = new Set<string>()
  for (const p of schema.properties) {
    if (p.type !== 'formula') continue
    try {
      for (const name of formulaRefs(parseFormula(p.formula ?? ''))) {
        const id = byName.get(name.toLowerCase())
        if (id) out.add(id)
      }
    } catch {
      continue
    }
  }
  return out
}

export type RollupTarget = DatabaseProperty | 'title'
export type Linked = { schema: DatabaseSchema; rows: Map<string, { title: string; values: Record<string, unknown> }>; unread: Set<string> } | null

const NUMERIC: RollupAggregate[] = ['sum', 'average', 'median', 'min', 'max', 'range']
const DATED: RollupAggregate[] = ['earliest', 'latest', 'dateRange']
const CHECKED: RollupAggregate[] = ['checked', 'unchecked', 'percentChecked', 'percentUnchecked']
const DAY = 86_400_000
export const ROLLUP_TARGETS: PropertyType[] = ['text', 'number', 'date', 'select', 'multi', 'checkbox', 'url', 'person', 'status']

export function rollupFits(target: RollupTarget, aggregate: RollupAggregate): boolean {
  const type = target === 'title' ? 'text' : target.type
  if (NUMERIC.includes(aggregate)) return type === 'number'
  if (DATED.includes(aggregate)) return type === 'date'
  if (CHECKED.includes(aggregate)) return type === 'checkbox'
  if (aggregate === 'original' || aggregate === 'unique') return type !== 'person'
  return true
}

export function checkFormula(schema: DatabaseSchema, self: { id: string; name: string }, src: string): string {
  parseFormula(src)
  const mine: DatabaseProperty = { ...(schema.properties.find((p) => p.id === self.id) ?? { id: self.id, type: 'formula' as const, slot: '' }), name: self.name, formula: src }
  const all = [...schema.properties.filter((p) => p.id !== self.id), mine]
  const byName = new Map(all.map((p) => [p.name.toLowerCase(), p]))
  const refsOf = (p: DatabaseProperty): string[] => {
    try {
      return [...formulaRefs(parseFormula(p.formula ?? ''))]
    } catch {
      return []
    }
  }
  for (const name of refsOf(mine)) if (name.toLowerCase() !== 'title' && !byName.has(name.toLowerCase())) throw new FormulaError('noProperty', { name })
  const seen = new Set<string>()
  const stack = [mine]
  while (stack.length) {
    const p = stack.pop()!
    for (const name of refsOf(p)) {
      const next = byName.get(name.toLowerCase())
      if (!next || next.type !== 'formula') continue
      if (next.id === mine.id) throw new FormulaError('selfReference', { name: p.name })
      if (!seen.has(next.id)) {
        seen.add(next.id)
        stack.push(next)
      }
    }
  }
  return src
}

export function renameInFormula(src: string, from: string, to: string): string {
  const quote = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
  const escaped = quote(from).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const named = `prop(${quote(to)})`
  return src.replace(new RegExp(`prop\\(\\s*${escaped}\\s*\\)`, 'gi'), () => named)
}

function plain(p: DatabaseProperty, v: unknown): Value {
  if (v === null || v === undefined) return null
  if (isCellError(v)) throw new FormulaError('propertyError', { name: p.name })
  switch (p.type) {
    case 'select':
    case 'status':
      return (p.options ?? []).find((o) => o.id === v)?.label ?? null
    case 'multi':
      return (v as string[]).map((id) => (p.options ?? []).find((o) => o.id === id)?.label).filter(Boolean).join(', ')
    case 'person':
    case 'relation':
    case 'files':
      return Array.isArray(v) ? v.length : 0
    case 'verification':
      return !!v && typeof v === 'object' && (v as { expired?: unknown }).expired === false
    case 'createdBy':
    case 'editedBy':
      return typeof v === 'string' ? 1 : 0
    case 'created':
    case 'edited':
      return typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? { date: Date.parse(v), time: true } : null
    case 'checkbox':
      return v === true
    case 'date': {
      const start = typeof v === 'object' && !Array.isArray(v) ? (v as { start: string }).start : null
      return start ? { date: Date.parse(`${start}T00:00:00Z`), time: false } : null
    }
    default:
      return v as Value
  }
}

function display(target: RollupTarget, v: unknown): string {
  if (target === 'title') return String(v ?? '')
  const value = plain(target, v)
  if (value === null || value === '' || value === false) return ''
  if (value === true) return '✓'
  if (typeof value === 'object' && !Array.isArray(value) && 'date' in value) return new Date(value.date).toISOString().slice(0, 10)
  return String(value)
}

const percent = (part: number, all: number) => (all ? Math.round((part / all) * 10_000) / 100 : 0)

function median(ns: number[]): number {
  const s = [...ns].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2
}

function distinct(target: RollupTarget, values: unknown[]): string[] {
  if (target !== 'title' && target.type === 'person') return [...new Set(values.flatMap((v) => (Array.isArray(v) ? (v as unknown[]).map(String) : [])))]
  return [...new Set(rollupItems(target, values))]
}

function aggregate(rollup: Rollup, target: RollupTarget, values: unknown[]): Computed {
  const read = (v: unknown) => (target === 'title' ? v : plain(target, v))
  const filled = values.filter((v) => {
    const x = read(v)
    return x !== null && x !== '' && x !== false
  })
  switch (rollup.aggregate) {
    case 'count':
      return values.length
    case 'countValues':
    case 'countNotEmpty':
      return filled.length
    case 'countEmpty':
      return values.length - filled.length
    case 'percentEmpty':
      return percent(values.length - filled.length, values.length)
    case 'percentNotEmpty':
      return percent(filled.length, values.length)
    case 'countUnique':
      return distinct(target, values).length
    case 'checked':
      return values.filter((v) => read(v) === true).length
    case 'unchecked':
      return values.filter((v) => read(v) !== true).length
    case 'percentChecked':
      return percent(values.filter((v) => read(v) === true).length, values.length)
    case 'percentUnchecked':
      return percent(values.filter((v) => read(v) !== true).length, values.length)
    case 'sum':
    case 'average':
    case 'median':
    case 'min':
    case 'max':
    case 'range': {
      const ns = filled.map((v) => read(v)).filter((x): x is number => typeof x === 'number')
      if (!ns.length) return null
      if (rollup.aggregate === 'sum') return ns.reduce((a, b) => a + b, 0)
      if (rollup.aggregate === 'average') return Math.round((ns.reduce((a, b) => a + b, 0) / ns.length) * 1e6) / 1e6
      if (rollup.aggregate === 'median') return median(ns)
      if (rollup.aggregate === 'range') return Math.max(...ns) - Math.min(...ns)
      return rollup.aggregate === 'min' ? Math.min(...ns) : Math.max(...ns)
    }
    case 'earliest':
    case 'latest':
    case 'dateRange': {
      const ds = filled.map((v) => read(v)).filter((x): x is { date: number; time: boolean } => !!x && typeof x === 'object' && !Array.isArray(x)).map((d) => d.date)
      if (!ds.length) return null
      if (rollup.aggregate === 'dateRange') return Math.round((Math.max(...ds) - Math.min(...ds)) / DAY)
      return new Date(rollup.aggregate === 'earliest' ? Math.min(...ds) : Math.max(...ds)).toISOString().slice(0, 10)
    }
    case 'original':
      return filled.slice(0, ORIGINAL_MAX).map((v) => display(target, v)).filter(Boolean).join(', ').slice(0, FORMULA_TEXT) || null
    case 'unique':
      return distinct(target, values).slice(0, ORIGINAL_MAX).join(', ').slice(0, FORMULA_TEXT) || null
  }
}

export type ComputeRow = { id: string; title: string; values: Record<string, unknown> }

const ROLLED_UP = new WeakMap<object, Map<string, string[]>>()

export const rolledUp = (values: object, prop: string): string[] => ROLLED_UP.get(values)?.get(prop) ?? []

function rollupItems(target: RollupTarget, values: unknown[]): string[] {
  if (target !== 'title' && target.type === 'multi') return values.flatMap((v) => (Array.isArray(v) ? v.map((id) => (target.options ?? []).find((o) => o.id === id)?.label ?? '') : [])).filter(Boolean)
  return values.map((v) => display(target, v)).filter(Boolean)
}

export function rollupValue(schema: DatabaseSchema, prop: DatabaseProperty, row: ComputeRow, linked: Linked, keep?: (items: string[]) => void): Computed {
  const spec = prop.rollup
  if (!spec) return cellError(new FormulaError('rollupNotSetUp'))
  const relation = schema.properties.find((p) => p.id === spec.relation && p.type === 'relation')
  if (!relation) return cellError(new FormulaError('rollupRelationGone'))
  if (!linked) return cellError(new FormulaError('rollupDatabaseGone'))
  const target: RollupTarget | undefined = spec.property === 'title' ? 'title' : linked.schema.properties.find((p) => p.id === spec.property && !isComputed(p))
  if (!target) return cellError(new FormulaError('rollupPropertyGone'))
  if (!rollupFits(target, spec.aggregate)) return cellError(new FormulaError('rollupMismatch'))
  const ids = Array.isArray(row.values[relation.id]) ? (row.values[relation.id] as string[]) : []
  if (ids.some((id) => linked.unread.has(id))) return cellError(new FormulaError('rollupTooMany'))
  const values: unknown[] = []
  for (const id of ids) {
    const r = linked.rows.get(id)
    if (r) values.push(target === 'title' ? r.title : (r.values[target.id] ?? null))
  }
  if (keep && spec.aggregate === 'original') keep(rollupItems(target, values))
  return aggregate(spec, target, values)
}

const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

function listed(p: DatabaseProperty, v: unknown, names: Map<string, string>, linked: Map<string, Linked>): Value {
  if (p.type === 'multi') return ids(v).map((id) => (p.options ?? []).find((o) => o.id === id)?.label).filter((l): l is string => !!l)
  if (p.type === 'person') return ids(v).map((id) => names.get(id) ?? '')
  if (p.type === 'relation') {
    const l = linked.get(p.id)
    return ids(v).map((id): PageValue => ({ page: id, title: l?.rows.get(id)?.title ?? '', via: l ? p.id : '' }))
  }
  return plain(p, v)
}

export function computeRows(schema: DatabaseSchema, rows: ComputeRow[], linked: Map<string, Linked>, now: Date = new Date(), names: Map<string, string> = new Map()): void {
  const computed = schema.properties.filter(isComputed)
  if (!computed.length) return
  const byName = new Map(schema.properties.map((p) => [p.name.toLowerCase(), p]))
  const trees = new Map<string, Node | FormulaError>()
  for (const p of computed) {
    if (p.type !== 'formula') continue
    try {
      trees.set(p.id, parseFormula(p.formula ?? ''))
    } catch (err) {
      trees.set(p.id, err instanceof FormulaError ? err : new FormulaError('unreadable'))
    }
  }
  const formulas = computed.filter((p) => p.type === 'formula').length
  const related = (page: PageValue, name: string): Value => {
    const l = linked.get(page.via)
    if (!page.via || !l) throw new FormulaError('relatedUnread')
    if (l.unread.has(page.page)) throw new FormulaError('relatedTooMany')
    const r = l.rows.get(page.page)
    if (name.toLowerCase() === 'title') return r?.title ?? page.title
    const p = l.schema.properties.find((x) => x.name.toLowerCase() === name.toLowerCase())
    if (!p) throw new FormulaError('noRelatedProperty', { name })
    if (p.type === 'formula' || p.type === 'rollup') throw new FormulaError('relatedComputed', { name: p.name })
    return r ? listed(p, r.values[p.id], names, new Map()) : null
  }
  for (const row of rows) {
    const rowLeft = { left: FORMULA_STEPS * formulas }
    for (const p of computed) {
      if (p.type !== 'rollup') continue
      row.values[p.id] = rollupValue(schema, p, row, linked.get(p.rollup?.relation ?? '') ?? null, (items) => {
        const kept = ROLLED_UP.get(row.values) ?? new Map<string, string[]>()
        ROLLED_UP.set(row.values, kept.set(p.id, items))
      })
    }
    const done = new Map<string, Value>()
    const busy = new Set<string>()
    const formulaOf = (p: DatabaseProperty): Value => {
      if (done.has(p.id)) return done.get(p.id)!
      if (busy.has(p.id)) throw new FormulaError('selfReference', { name: p.name })
      const tree = trees.get(p.id)
      if (!tree || tree instanceof FormulaError) throw tree ?? new FormulaError('unreadable')
      busy.add(p.id)
      try {
        const steps = { left: Math.min(FORMULA_STEPS, rowLeft.left) }
        const before = steps.left
        try {
          const v = evaluate(tree, { get, now, steps, related })
          done.set(p.id, v)
          return v
        } finally {
          const spent = before - Math.max(steps.left, 0)
          rowLeft.left -= spent
        }
      } finally {
        busy.delete(p.id)
      }
    }
    const get = (name: string): Value => {
      if (name.toLowerCase() === 'title') return row.title
      const p = byName.get(name.toLowerCase())
      if (!p) throw new FormulaError('noProperty', { name })
      if (p.type === 'formula') return formulaOf(p)
      if (p.type === 'rollup') {
        const v = row.values[p.id]
        if (isCellError(v)) throw new FormulaError('propertyError', { name: p.name })
        return (v as Value) ?? null
      }
      return listed(p, row.values[p.id], names, linked)
    }
    for (const p of computed) {
      if (p.type !== 'formula') continue
      try {
        row.values[p.id] = output(formulaOf(p))
      } catch (err) {
        row.values[p.id] = cellError(err instanceof FormulaError ? err : new FormulaError('failed'))
      }
    }
  }
}
