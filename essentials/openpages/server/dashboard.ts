import { defineAction, OpenBaseError } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app, { type DashboardTile, type DatabaseSchema } from '../openbase.app'
import { cleanChart } from './chart'
import { changeableDatabase, databaseById, TILE_SOURCES, viewsOf, type ViewState } from './database'
import { notFound, type Ctx } from './engine'

export const TILES_MAX = 12
export const TILE_COLUMNS = 4
export const TILE_ROWS = 4
const NAME_MAX = 100
const ID = /^[A-Za-z0-9_-]{1,40}$/

const invalid = (message: string, issues: string[] = []) => new OpenBaseError(422, 'invalid', message, issues)
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const whole = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max

export type Elsewhere = Map<string, { schema: DatabaseSchema; views: ViewState[] }>

export function cleanTiles(schema: DatabaseSchema, sources: ViewState[], raw: unknown, before: DashboardTile[], elsewhere: Elsewhere = new Map()): DashboardTile[] {
  if (!Array.isArray(raw) || raw.length > TILES_MAX) throw invalid(`A dashboard holds up to ${TILES_MAX} tiles`, ['tiles'])
  const out: DashboardTile[] = []
  for (const t of raw) {
    if (!isObject(t)) throw invalid('A tile names the view it draws from', ['tiles'])
    const id = typeof t.id === 'string' && ID.test(t.id) ? t.id : crypto.randomUUID().slice(0, 8)
    if (out.some((o) => o.id === id)) throw invalid('Two tiles have the same id', ['tiles'])
    const other = typeof t.database === 'string' ? elsewhere.get(t.database) : undefined
    const source = (other?.views ?? sources).find((v) => v.id === t.view)
    if (!source || !TILE_SOURCES.includes(source.type)) throw invalid('A tile draws from a table, board, list, gallery, calendar, timeline, chart or feed view of a database the person may read', ['view'])
    const width = t.width === undefined ? 2 : t.width
    const height = t.height === undefined ? 2 : t.height
    if (!whole(width, 1, TILE_COLUMNS)) throw invalid(`A tile is 1 to ${TILE_COLUMNS} columns wide`, ['width'])
    if (!whole(height, 1, TILE_ROWS)) throw invalid(`A tile is 1 to ${TILE_ROWS} rows high`, ['height'])
    const name = typeof t.name === 'string' ? t.name.trim().slice(0, NAME_MAX) : ''
    const prior = before.find((b) => b.id === id)?.chart ?? null
    const chart = cleanChart(other?.schema ?? schema, t.chart === undefined || t.chart === null ? {} : t.chart, prior)
    out.push({ id, view: source.id, ...(other ? { database: t.database as string } : {}), ...(name ? { name } : {}), chart, width, height })
  }
  return out
}

export async function setDashboard(ctx: Ctx, input: { view: string; tiles: unknown }): Promise<{ id: string; tiles: DashboardTile[] }> {
  const view = await ctx.db.collection('views').get(input.view)
  if (!view) throw notFound('View')
  if (view.type !== 'dashboard') throw invalid('Only a dashboard view has tiles', ['view'])
  const { schema } = await changeableDatabase(ctx, view.database)
  const sources = await viewsOf(ctx, view.database, view.holder ?? null)
  const elsewhere: Elsewhere = new Map()
  const others = Array.isArray(input.tiles) ? [...new Set(input.tiles.flatMap((t: unknown) => (isObject(t) && typeof t.database === 'string' && t.database !== view.database ? [t.database] : [])))] : []
  if (others.length > TILES_MAX) throw invalid(`A dashboard holds up to ${TILES_MAX} tiles`, ['tiles'])
  for (const id of others) {
    const other = await databaseById(ctx, id).catch(() => null)
    if (!other || other.page.status !== 'active') throw invalid('A tile draws from a database the person may read', ['database'])
    elsewhere.set(id, { schema: other.schema, views: await viewsOf(ctx, id) })
  }
  const tiles = cleanTiles(schema, sources, input.tiles, view.tiles?.list ?? [], elsewhere)
  await ctx.db.collection('views').update(view.id, { tiles: { list: tiles } })
  return { id: view.id, tiles }
}

const setDashboardAction = defineAction(
  app,
  {
    description:
      'Sets the tiles of a dashboard view, in order: `tiles` [{ id?, view, database?, name?, chart, width, height }], up to 12. Each tile draws a chart or a number (chart kind `number`) of the rows another view keeps (table, board, list, gallery, calendar, timeline, chart or feed), of this database or of another one the person may read (`database`), with that view\'s filters; the dashboard\'s own filters apply to other databases by properties of the same name and type; `chart` as in createView, also `stackBy`, `palette` and `byValue`. `width` is 1 to 4 columns of four, `height` 1 to 4 rows. Keep a tile\'s `id` to change it. Only someone who may change the database does.',
    effect: 'write',
    input: { view: f.string({ required: true, maxLength: 64 }), tiles: f.json({ required: true, description: '[{ id?, view, database?, name?, chart, width: 1-4, height: 1-4 }], up to 12, in order.' }) },
  },
  async (input, ctx) => setDashboard(ctx, input),
)

export const dashboardActions = {
  setDashboard: setDashboardAction,
}
