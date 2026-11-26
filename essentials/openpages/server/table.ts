import { OpenBaseError } from '@openbase/app-sdk/server'
import { addRow, databaseById } from './database'
import type { Ctx } from './engine'
import { createWithSetup } from './setup'

const MOST_COLUMNS = 20
const MOST_ROWS = 100
const NAME_MAX = 100
const CELL_MAX = 2_000

const invalid = (message: string, issues: string[]) => new OpenBaseError(422, 'invalid', message, issues)

const cell = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')

export async function tableToDatabase(ctx: Ctx, input: { parent: string; title: string; columns?: unknown; rows?: unknown }): Promise<{ id: string; title: string }> {
  const columns = Array.isArray(input.columns) ? input.columns.slice(0, MOST_COLUMNS).map((c) => cell(c, NAME_MAX)) : []
  if (!columns.length || columns.some((c) => !c) || new Set(columns.map((c) => c.toLowerCase())).size !== columns.length) throw invalid('Name every column once', ['columns'])
  const rows = Array.isArray(input.rows) ? input.rows.slice(0, MOST_ROWS).map((r) => (Array.isArray(r) ? r.slice(0, columns.length).map((v) => cell(v, CELL_MAX)) : [])) : []
  const title = cell(input.title, 300)
  if (!title) throw invalid('The database needs a title', ['title'])
  const made = await createWithSetup(ctx, { parent: input.parent, title, setup: { properties: columns.slice(1).map((name) => ({ name, type: 'text' })) } })
  const { schema } = await databaseById(ctx, made.id)
  const ids = columns.slice(1).map((name) => schema.properties.find((p) => p.name === name)?.id ?? null)
  for (const row of rows) {
    const values = Object.fromEntries(ids.flatMap((id, i) => (id && row[i + 1] ? [[id, row[i + 1]]] : [])))
    await addRow(ctx, { database: made.id, title: row[0] ?? '', values, blank: true })
  }
  return { id: made.id, title }
}
