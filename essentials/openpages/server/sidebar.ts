import { defineAction, OpenBaseError } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { MOST_SHORTCUTS } from '../shared/shortcuts'
import { leanView, loadDatabase, type LoadedDatabase } from './database'
import { isConflict, type Ctx } from './engine'

const MOST_VIEWS = 20
const MOST_ROWS = 50
const ID = /^[A-Za-z0-9-]{1,64}$/

export type SidebarView = { id: string; name: string; database: { id: string; title: string }; rows: { id: string; title: string; icon: string | null }[]; total: number }

async function sidebarViews(ctx: Ctx, ids: string[]): Promise<SidebarView[]> {
  const records = await Promise.all(ids.map((id) => ctx.db.collection('views').get(id)))
  const databases = new Map<string, Promise<LoadedDatabase>>()
  const found = await Promise.all(
    records.map(async (view): Promise<SidebarView | null> => {
      if (!view || view.holder) return null
      if (!databases.has(view.database)) databases.set(view.database, loadDatabase(ctx, view.database, null, false))
      try {
        const read = await leanView(ctx, databases.get(view.database)!, view.id, MOST_ROWS + 1)
        return { id: view.id, name: read.view.name, database: { id: read.database.id, title: read.database.title }, rows: read.rows.slice(0, MOST_ROWS).map((r) => ({ id: r.id, title: r.title, icon: r.icon })), total: read.total }
      } catch {
        return null
      }
    }),
  )
  return found.filter((v): v is SidebarView => v !== null)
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
    return { views: await sidebarViews(ctx, [...new Set(ids)]) }
  },
)

const SHORTCUT = /^(?:page|database|library|p:[A-Za-z0-9-]{1,64})$/
const STARTING = ['page', 'database']

async function shortcutsOf(ctx: Ctx) {
  const [found] = await ctx.db.collection('shortcuts').list({ where: { person: ctx.user.id }, limit: 1 })
  return found ?? null
}

export const shortcutsAction = defineAction(
  app,
  {
    description: "The shortcuts at the top of the person's sidebar, in order: page, database or library for New page, New database and Library, or p:<page id> for a page. New page and New database until the person changes them.",
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => ({ keys: (await shortcutsOf(ctx))?.entries?.keys ?? STARTING }),
)

export const setShortcutsAction = defineAction(
  app,
  {
    description: `Sets the shortcuts at the top of the person's sidebar, in order, as shortcuts answers them; at most ${MOST_SHORTCUTS}. An empty list leaves none; \`reset\` brings back New page and New database.`,
    effect: 'write',
    input: { keys: f.json<string[]>({ description: `Shortcuts in order, at most ${MOST_SHORTCUTS}` }), reset: f.boolean() },
  },
  async (input, ctx) => {
    const col = ctx.db.collection('shortcuts')
    const held = await shortcutsOf(ctx)
    if (input.reset) {
      if (held) await col.delete(held.id)
      return { keys: STARTING }
    }
    const keys = Array.isArray(input.keys) ? [...new Set(input.keys)] : null
    if (!keys || !keys.every((k): k is string => typeof k === 'string' && SHORTCUT.test(k))) throw new OpenBaseError(422, 'invalid', 'Give the shortcuts as shortcuts answers them', ['keys'])
    if (keys.length > MOST_SHORTCUTS) throw new OpenBaseError(422, 'invalid', `The sidebar holds at most ${MOST_SHORTCUTS} shortcuts`, ['too_many_shortcuts'])
    const entries = { keys }
    if (held) await col.update(held.id, { entries })
    else {
      try {
        await col.insert({ person: ctx.user.id, entries })
      } catch (err) {
        const raced = isConflict(err) ? await shortcutsOf(ctx) : null
        if (!raced) throw err
        await col.update(raced.id, { entries })
      }
    }
    return { keys }
  },
)
