import { OpenBaseError } from '@openbase/app-sdk/server'
import type { AutomationValue, AutomationVariable, DatabaseProperty, DatabaseSchema } from '../openbase.app'
import { cellFormulaError, computeRows, isCellError, isComputed } from './computed'
import { FormulaError, formulaRefs, parseFormula, type Output } from './formula'

export type Source = { schema: DatabaseSchema; row: { id: string; title: string; values: Record<string, unknown> } | null; vars: Record<string, Output> }

const VARIABLES_MAX = 10
const NAME = /^[A-Za-z][A-Za-z0-9_ ]{0,29}$/
const PLACEHOLDER = /\{\{\s*([^{}]{1,60}?)\s*\}\}/g
const TEXTLIKE = ['text', 'url', 'email', 'phone', 'place']
const CHOICES = ['select', 'status']

const invalid = (message: string, issues: string[] = []) => new OpenBaseError(422, 'invalid', message, issues)
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

export function checkSourceFormula(schema: DatabaseSchema | null, vars: string[], src: unknown, issue: string): string {
  const text = typeof src === 'string' ? src.trim().slice(0, 1_000) : ''
  if (!text) throw invalid('Write the formula', [issue])
  let refs: Set<string>
  try {
    refs = formulaRefs(parseFormula(text))
  } catch (err) {
    const problem = err instanceof FormulaError ? err : new FormulaError('unreadable')
    throw invalid(problem.message, [issue, problem.key()])
  }
  const known = new Set(['title', ...vars.map((v) => v.toLowerCase()), ...(schema?.properties ?? []).map((p) => p.name.toLowerCase())])
  for (const name of refs) {
    if (known.has(name.toLowerCase())) continue
    const problem = new FormulaError(schema ? 'noPropertyOrVariable' : 'noPageHere', { name })
    throw invalid(problem.message, [issue, problem.key()])
  }
  return text
}

export function cleanVariables(schema: DatabaseSchema | null, raw: unknown, before: string[]): AutomationVariable[] {
  if (!Array.isArray(raw) || !raw.length || raw.length > VARIABLES_MAX) throw invalid(`Define 1 to ${VARIABLES_MAX} variables`, ['variables'])
  const out: AutomationVariable[] = []
  for (const v of raw) {
    if (!isObject(v) || typeof v.name !== 'string' || !NAME.test(v.name.trim())) throw invalid('A variable is named with letters, digits, spaces and _', ['variables'])
    const name = v.name.trim()
    if ([...before, ...out.map((o) => o.name)].some((n) => n.toLowerCase() === name.toLowerCase())) throw invalid(`${name} is defined twice`, ['variables'])
    out.push({ name, formula: checkSourceFormula(schema, [...before, ...out.map((o) => o.name)], v.formula, 'variables') })
  }
  return out
}

export function checkSourced(source: DatabaseSchema | null, sameDatabase: boolean, prop: DatabaseProperty, mode: 'formula' | 'copy', value: unknown, vars: string[]): string {
  if (mode === 'formula') {
    if (['person', 'relation'].includes(prop.type)) throw invalid(`${prop.name} takes people or pages, which a formula does not give`, [prop.id])
    return checkSourceFormula(source, vars, value, prop.id)
  }
  const from = source?.properties.find((p) => p.id === value)
  if (!from) throw invalid('Copy a property of the page that set the automation off', [prop.id])
  const fits = TEXTLIKE.includes(prop.type) || (from.type === prop.type && (sameDatabase || ![...CHOICES, 'multi', 'relation'].includes(prop.type))) || (isComputed(from) && ['number', 'checkbox', 'date'].includes(prop.type))
  if (!fits || ['files', 'button', 'uniqueId', 'verification'].includes(from.type)) throw invalid(`${from.name} cannot be copied into ${prop.name}`, [prop.id])
  return from.id
}

function evaluated(source: Source, src: string): Output {
  const extra: DatabaseProperty[] = Object.keys(source.vars).map((name, i) => ({ id: `__var${i}`, name, type: 'text', slot: '' }))
  const properties: DatabaseProperty[] = [...(source.schema.properties ?? []).map((p): DatabaseProperty => (p.type === 'rollup' ? { ...p, type: 'text' } : p)), ...extra, { id: '__out', name: '\u0000out', type: 'formula', slot: '', formula: src }]
  const row = { id: source.row?.id ?? '', title: source.row?.title ?? '', values: { ...(source.row?.values ?? {}), ...Object.fromEntries(extra.map((p) => [p.id, source.vars[p.name] ?? null])) } }
  if (!source.row) {
    const refs = formulaRefs(parseFormula(src))
    const known = new Set(Object.keys(source.vars).map((n) => n.toLowerCase()))
    for (const name of refs) if (!known.has(name.toLowerCase())) throw new FormulaError('noPageSetOff', { name })
  }
  computeRows({ properties }, [row], new Map())
  const out = row.values.__out
  if (isCellError(out)) throw cellFormulaError(out)
  return (out ?? null) as Output
}

export const formulaValue = (source: Source, src: string): Output => evaluated(source, src)

export function variablesOf(source: Source, list: AutomationVariable[]): Record<string, Output> {
  const vars = { ...source.vars }
  for (const v of list) vars[v.name] = evaluated({ ...source, vars }, v.formula)
  return vars
}

function optionIds(prop: DatabaseProperty, labels: string[]): string[] {
  return labels.map((label) => {
    const found = (prop.options ?? []).find((o) => o.label.toLowerCase() === label.trim().toLowerCase())
    if (!found) throw new Error(`${prop.name} has no option "${label.trim()}"`)
    return found.id
  })
}

function converted(prop: DatabaseProperty, out: Output): unknown {
  if (out === null || out === '') return null
  if (TEXTLIKE.includes(prop.type)) return String(out)
  if (prop.type === 'number') {
    const n = typeof out === 'number' ? out : Number(out)
    if (!Number.isFinite(n)) throw new Error(`${prop.name} takes a number`)
    return n
  }
  if (prop.type === 'checkbox') return out === true || out === 'true' || (typeof out === 'number' && out !== 0)
  if (prop.type === 'date') {
    const text = String(out)
    if (Number.isNaN(Date.parse(text))) throw new Error(`${prop.name} takes a date`)
    return text.length > 10 ? text : text.slice(0, 10)
  }
  if (CHOICES.includes(prop.type)) return optionIds(prop, [String(out)])[0]
  if (prop.type === 'multi') return optionIds(prop, String(out).split(',').filter((x) => x.trim()))
  throw new Error(`${prop.name} cannot take a formula`)
}

function shown(p: DatabaseProperty, v: unknown): string {
  if (v === null || v === undefined || isCellError(v)) return ''
  if (CHOICES.includes(p.type)) return (p.options ?? []).find((o) => o.id === v)?.label ?? ''
  if (p.type === 'multi' && Array.isArray(v)) return v.map((id) => (p.options ?? []).find((o) => o.id === id)?.label).filter(Boolean).join(', ')
  if (p.type === 'date' && isObject(v)) return typeof v.start === 'string' ? v.start : ''
  if (Array.isArray(v)) return ''
  if (v === true) return '✓'
  if (v === false) return ''
  return String(v)
}

function copied(source: Source, from: string, prop: DatabaseProperty): unknown {
  const p = source.schema.properties.find((x) => x.id === from)
  if (!p || !source.row) throw new Error('No page set this automation off to copy from')
  const v = source.row.values[p.id] ?? null
  if (TEXTLIKE.includes(prop.type) && p.type !== prop.type) return shown(p, v) || null
  if (p.type === 'date' && isObject(v)) return v.start ?? null
  if (isCellError(v)) throw new FormulaError('propertyError', { name: p.name })
  return v
}

export function sourcedValues(values: AutomationValue[], target: DatabaseSchema, source: Source | null): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const v of values) {
    if (v.mode !== 'formula' && v.mode !== 'copy') continue
    const prop = target.properties.find((p) => p.id === v.property)
    if (!prop || !source) throw new Error('No page set this automation off')
    out[prop.id] = v.mode === 'formula' ? converted(prop, evaluated(source, String(v.value ?? ''))) : copied(source, String(v.value ?? ''), prop)
  }
  return out
}

export function filledText(text: string, source: Source | null): string {
  if (!source || !text.includes('{{')) return text
  return text.replace(PLACEHOLDER, (all, name: string) => {
    const key = name.toLowerCase()
    const v = Object.entries(source.vars).find(([k]) => k.toLowerCase() === key)
    if (v) return v[1] === null ? '' : String(v[1])
    if (key === 'title') return source.row?.title ?? all
    const p = source.schema.properties.find((x) => x.name.toLowerCase() === key)
    return p && source.row ? shown(p, source.row.values[p.id]) : all
  })
}
