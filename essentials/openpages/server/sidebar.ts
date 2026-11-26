import { defineAction, OpenBaseError } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { queryView } from './database'
import type { Ctx } from './engine'

const MOST_VIEWS = 20
const MOST_ROWS = 50
const ID = /^[A-Za-z0-9-]{1,64}$/

export type SidebarView = { id: string; name: string; database: { id: string; title: string }; rows: { id: string; title: string; icon: string | null }[]; total: number }

async function sidebarView(ctx: Ctx, id: string): Promise<SidebarView | null> {
  const view = await ctx.db.collection('views').get(id)
  if (!view || view.holder) return null
  try {
    const read = await queryView(ctx, { database: view.database, view: id, mine: true })
    return { id, name: read.view.name, database: { id: read.database.id, title: read.database.title }, rows: read.rows.slice(0, MOST_ROWS).map((r) => ({ id: r.id, title: r.title, icon: r.icon })), total: read.total }
  } catch {
    return null
  }
}

export const sidebarViewsAction = defineAction(
  app,
  {
    description: `The rows of database views the person keeps in their sidebar, as each view filters and sorts them for the person: up to ${MOST_ROWS} rows of each of up to ${MOST_VIEWS} views. Views the person may no longer read, or that are gone, are left out.`,
    effect: 'read',
    input: { views: f.json<string[]>({ required: true, description: `View ids, at most ${MOST_VIEWS}` }) },
  },
  async (input, ctx) => {
    const ids = Array.isArray(input.views) ? input.views : null
    if (!ids || ids.length > MOST_VIEWS || !ids.every((id): id is string => typeof id === 'string' && ID.test(id))) throw new OpenBaseError(422, 'invalid', `Give up to ${MOST_VIEWS} view ids`, ['views'])
    const found = await Promise.all([...new Set(ids)].map((id) => sidebarView(ctx, id)))
    return { views: found.filter((v): v is SidebarView => v !== null) }
  },
)
