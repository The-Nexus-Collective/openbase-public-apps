import { canWrite, type Ctx } from './engine'

const LISTED = 200

export type DeletedPage = {
  id: string
  title: string
  icon: string | null
  kind: 'page' | 'space' | 'database' | 'row'
  trashedAt: string
  trashedBy: string | null
  space: { id: string; title: string; private: boolean } | null
  parent: { id: string; title: string } | null
  restorable: boolean
}

export type Deleted = { pages: DeletedPage[]; total: number; people: string[]; spaces: { id: string; title: string; private: boolean }[] }

export async function deletedPages(ctx: Ctx, filter: { query: string | null; by: string | null; space: string | null }): Promise<Deleted> {
  const col = ctx.db.collection('pages')
  const rows = await col.list({ where: { status: 'archived', trashedAt: { empty: false } }, orderBy: { field: 'trashedAt', direction: 'desc' }, limit: LISTED })
  const all: DeletedPage[] = []
  for (const r of rows) {
    const path = (await col.path(r.id)).filter((p) => p.id !== r.id)
    const top = path[0]
    const above = path.at(-1)
    all.push({
      id: r.id,
      title: r.title,
      icon: r.icon ?? null,
      kind: r.kind ?? 'page',
      trashedAt: r.trashedAt ?? r.updatedAt,
      trashedBy: r.trashedBy ?? null,
      space: top?.kind === 'space' ? { id: top.id, title: top.title, private: (top.privateOf ?? []).length > 0 } : r.kind === 'space' ? { id: r.id, title: r.title, private: false } : null,
      parent: above ? { id: above.id, title: above.title } : null,
      restorable: await canWrite(ctx, r.id),
    })
  }
  const words = filter.query?.trim().toLowerCase() ?? ''
  const pages = all.filter((p) => (!words || p.title.toLowerCase().includes(words)) && (!filter.by || p.trashedBy === filter.by) && (!filter.space || p.space?.id === filter.space))
  const people = [...new Set(all.map((p) => p.trashedBy).filter((p): p is string => p !== null))]
  const spaces = [...new Map(all.flatMap((p) => (p.space ? [[p.space.id, p.space] as const] : []))).values()]
  return { pages, total: all.length, people, spaces }
}
