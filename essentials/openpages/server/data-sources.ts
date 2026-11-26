import { defineAction, OpenBaseError } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { canWrite, refused, type Ctx } from './engine'
import { changeableDatabase, createDatabase, databaseById, viewsOf, withSchema, type ViewType } from './database'

export const SOURCES_MAX = 5
const TITLE_MAX = 300

type SourceView = { id: string; name: string; type: ViewType; icon: string | null }
export type DataSource = { id: string; title: string; icon: string | null; views: SourceView[] }
export type DataSources = { main: DataSource; sources: DataSource[]; writable: boolean }

const invalid = (message: string, issues: string[] = []) => new OpenBaseError(422, 'invalid', message, issues)

async function sourceOf(ctx: Ctx, id: string): Promise<DataSource | null> {
  const r = await ctx.db.collection('pages').get(id)
  if (!r || r.kind !== 'database' || r.status !== 'active') return null
  const views = (await viewsOf(ctx, r.id)).filter((v) => v.type !== 'dashboard').map((v) => ({ id: v.id, name: v.name, type: v.type, icon: v.display.icon ?? null }))
  return { id: r.id, title: r.title, icon: r.icon ?? null, views }
}

export async function dataSources(ctx: Ctx, database: string): Promise<DataSources> {
  const { page, schema } = await databaseById(ctx, database)
  const main = (await sourceOf(ctx, page.id)) ?? { id: page.id, title: page.title, icon: page.icon ?? null, views: [] }
  const found = await Promise.all((schema.sources ?? []).map((id) => sourceOf(ctx, id)))
  return { main, sources: found.filter((s): s is DataSource => s !== null), writable: page.status === 'active' && !page.locked && (await canWrite(ctx, page.id)) }
}

export async function addDataSource(ctx: Ctx, input: { database: string; source?: string | null; title?: string | null }): Promise<DataSources> {
  const { page, schema } = await changeableDatabase(ctx, input.database)
  if ((schema.sources ?? []).length >= SOURCES_MAX) throw refused('too_many_sources', `A database has at most ${SOURCES_MAX} more data sources`)
  let id: string
  if (input.source) {
    const source = await databaseById(ctx, input.source)
    if (source.page.id === page.id) throw invalid('A database is already its own first data source', ['source'])
    if (source.page.status !== 'active') throw invalid('That database is deleted', ['source'])
    id = source.page.id
  } else {
    const title = input.title?.trim().slice(0, TITLE_MAX)
    if (!title) throw invalid('The new data source needs a name', ['title'])
    if (!page.parent) throw invalid('This database sits nowhere a data source could go', ['database'])
    id = (await createDatabase(ctx, { parent: page.parent, title })).id
  }
  await withSchema(ctx, page.id, ({ schema }) => ({ schema: { ...schema, sources: [...new Set([...(schema.sources ?? []), id])].slice(0, SOURCES_MAX) }, result: null }))
  return dataSources(ctx, page.id)
}

export async function removeDataSource(ctx: Ctx, input: { database: string; source: string }): Promise<DataSources> {
  const { page } = await changeableDatabase(ctx, input.database)
  await withSchema(ctx, page.id, ({ schema }) => ({ schema: { ...schema, sources: (schema.sources ?? []).filter((s) => s !== input.source) }, result: null }))
  return dataSources(ctx, page.id)
}

const dataSourcesAction = defineAction(
  app,
  {
    description: 'The data sources of a database, as Notion\'s Manage data sources: the database itself first, then the other databases added as its sources, each with its views, so a database shows the views of all of them as tabs. Only sources the person may read are listed.',
    effect: 'read',
    input: { database: f.ref('pages', { required: true }) },
  },
  async (input, ctx) => dataSources(ctx, input.database),
)

const addDataSourceAction = defineAction(
  app,
  {
    description: 'Adds a data source to a database: an existing database the person may read (`source`), or a new empty database named `title` made beside it. Its views then show as tabs of this database. Up to 5 more sources. Only someone who may change the database does.',
    effect: 'write',
    input: { database: f.ref('pages', { required: true }), source: f.ref('pages'), title: f.string({ maxLength: TITLE_MAX }) },
  },
  async (input, ctx) => addDataSource(ctx, { database: input.database, source: input.source ?? null, title: input.title ?? null }),
)

const removeDataSourceAction = defineAction(
  app,
  {
    description: 'Takes a data source away from a database: its views no longer show as tabs here. The source database itself and its rows stay. Only someone who may change the database does.',
    effect: 'write',
    input: { database: f.ref('pages', { required: true }), source: f.string({ required: true, maxLength: 64 }) },
  },
  async (input, ctx) => removeDataSource(ctx, input),
)

export const dataSourceActions = {
  dataSources: dataSourcesAction,
  addDataSource: addDataSourceAction,
  removeDataSource: removeDataSourceAction,
}

export type DataSourcesResult = DataSources
