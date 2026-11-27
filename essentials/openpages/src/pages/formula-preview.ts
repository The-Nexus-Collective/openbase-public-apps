import type { DatabaseProperty } from '../../openbase.app'
import { checkFormula, computeRows, isCellError } from '../../server/computed'
import { FormulaError, type Output } from '../../server/formula'

export type PreviewRow = { id: string; title: string; values: Record<string, unknown> }
export type Preview = { error: string } | { value: Output; row: string } | { row: null }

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
    return { error: err.message }
  }
  if (!row) return { row: null }
  const copy = { id: row.id, title: row.title, values: { ...row.values } }
  computeRows(schema, [copy], new Map(), now)
  const value = copy.values[id]
  return isCellError(value) ? { error: value.error } : { value: (value ?? null) as Output, row: row.title }
}
