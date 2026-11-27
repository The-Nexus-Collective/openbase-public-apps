import type { DatabaseProperty } from '../../openbase.app'
import { checkFormula, computeRows, isCellError } from '../../server/computed'
import { FormulaError, type Output } from '../../server/formula'
import type { FormulaProblem } from '../../shared/formula-words'

export type PreviewRow = { id: string; title: string; values: Record<string, unknown> }
export type Preview = { error: string; problem: FormulaProblem | null } | { value: Output; row: string } | { row: null }

const DRAFT = '_draft'

export function previewFormula(properties: DatabaseProperty[], self: { id: string | null; name: string }, src: string, row: PreviewRow | null, now: Date = new Date()): Preview | null {
  if (!src.trim()) return null
  const id = self.id ?? DRAFT
  const held = properties.find((p) => p.id === id)
  const mine: DatabaseProperty = { ...(held ?? { slot: '' }), id, name: self.name.trim() || held?.name || DRAFT, type: 'formula', formula: src.trim() }
  const schema = { properties: [...properties.filter((p) => p.id !== id).map((p) => (p.type === 'rollup' ? { ...p, type: 'text' as const } : p)), mine] }
  try {
    checkFormula(schema, mine, mine.formula!)
  } catch (err) {
    if (!(err instanceof FormulaError)) throw err
    return { error: err.message, problem: err.problem() }
  }
  if (!row) return { row: null }
  const copy = { id: row.id, title: row.title, values: { ...row.values } }
  computeRows(schema, [copy], new Map(), now)
  const value = copy.values[id]
  return isCellError(value) ? { error: value.error, problem: value.code ? { code: value.code, params: value.params ?? {} } : null } : { value: (value ?? null) as Output, row: row.title }
}
