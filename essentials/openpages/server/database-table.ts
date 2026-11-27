import { OpenBaseError } from '@openbase/app-sdk/server'
import { archivePage, refused, requireUnlocked, type Ctx } from './engine'
import { databaseById, previewText, queryView } from './database'

const ROWS_MAX = 200
const COLUMNS_MAX = 20

const tooBig = (message: string) => new OpenBaseError(422, 'invalid', message, ['database'])

export async function databaseToTable(ctx: Ctx, input: { database: string; name: string }): Promise<{ columns: string[]; rows: string[][] }> {
  const { page } = await databaseById(ctx, input.database)
  if (page.status !== 'active') throw refused('page_archived', 'The database is deleted')
  requireUnlocked(page)
  const view = await queryView(ctx, { database: page.id })
  if (view.truncated || view.more || view.total > ROWS_MAX) throw tooBig(`A simple table holds up to ${ROWS_MAX} rows`)
  const shown = (view.view.shown.length ? view.view.shown.map((id) => view.properties.find((p) => p.id === id)).filter((p) => p !== undefined) : view.properties).filter((p) => p.type !== 'button').slice(0, COLUMNS_MAX - 1)
  const people = [...new Set(view.rows.flatMap((r) => shown.filter((p) => p.type === 'person' || p.type === 'createdBy' || p.type === 'editedBy').flatMap((p) => [r.values[p.id]].flat().filter((v): v is string => typeof v === 'string'))))]
  const names = new Map((people.length ? await ctx.people.list({ ids: people }) : []).map((p) => [p.id, p.name]))
  const columns = [input.name, ...shown.map((p) => p.name)]
  const rows = view.rows.map((r) => [r.title, ...shown.map((p) => previewText(p, r.values[p.id] ?? null, view.linked, names))])
  await archivePage(ctx, page)
  return { columns, rows }
}
