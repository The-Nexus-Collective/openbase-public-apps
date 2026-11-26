import type { DiffPart, UpdateKind } from '../openbase.app'
import { aroundChanges, changesIn, decodeDiff, diffText, encodeDiff } from '../shared/diff'
import type { Ctx, PageState } from './engine'

const LISTED = 50
const NOTED_MAX = 300

export type PageUpdate = { id: string; kind: UpdateKind; by: string | null; at: string; before: string | null; after: string | null; diff: DiffPart[]; file: string | null }

const cut = (text: string | null) => (text === null ? null : text.slice(0, NOTED_MAX))

export async function noteUpdate(ctx: Ctx, page: PageState, change: { by: string | null; kind: UpdateKind; before?: string | null; after?: string | null; file?: string | null }): Promise<void> {
  if (change.kind !== 'text') {
    if ((change.before ?? null) === (change.after ?? null)) return
    await ctx.db.collection('updates').insert({ page: page.id, by: change.by, kind: change.kind, before: cut(change.before ?? null), after: cut(change.after ?? null), file: change.file ?? null })
    return
  }
  const parts = diffText(change.before ?? '', change.after ?? '')
  if (!changesIn(parts)) return
  await ctx.db.collection('updates').insert({ page: page.id, by: change.by, kind: 'text', diff: encodeDiff(aroundChanges(parts)), file: change.file ?? null })
}

export async function noteChanges(ctx: Ctx, before: PageState, after: PageState, by: string | null): Promise<void> {
  if (before.title !== after.title) await noteUpdate(ctx, after, { by, kind: 'title', before: before.title, after: after.title })
  if (before.body !== after.body) await noteUpdate(ctx, after, { by, kind: 'text', before: before.body, after: after.body, file: after.content?.id ?? null })
}

export async function updatesOfPage(ctx: Ctx, page: PageState): Promise<{ updates: PageUpdate[] }> {
  const rows = await ctx.db.collection('updates').list({ where: { page: page.id }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: LISTED })
  return {
    updates: rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      by: r.by ?? null,
      at: r.createdAt,
      before: r.before ?? null,
      after: r.after ?? null,
      diff: decodeDiff(r.diff ?? ''),
      file: r.file ?? null,
    })),
  }
}
