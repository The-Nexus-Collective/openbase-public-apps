import type { Block } from '../shared/blocks/types'
import { readEnvelope } from './content'
import { pageById, type Ctx, type PageState } from './engine'

export const SYNCED_LINK = /\]\(\/pages\/([0-9A-Za-z-]{1,64})#([A-Za-z0-9_-]{1,64}) "synced"\)/g
const SYNCED_MAX = 20
const SOURCE_BYTES = 200_000

export type SyncedSource = { page: string; block: string; title: string; icon: string | null; blocks: Block[]; writable: boolean } | { page: string; block: string; missing: true }

function find(blocks: Block[], id: string): Block | null {
  for (const b of blocks) {
    if (b.id === id) return b
    const inside = find(b.children, id)
    if (inside) return inside
  }
  return null
}

export function syncedRefs(body: string): { page: string; block: string }[] {
  const seen = new Set<string>()
  const out: { page: string; block: string }[] = []
  for (const m of body.matchAll(SYNCED_LINK)) {
    const key = `${m[1]}#${m[2]}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ page: m[1]!, block: m[2]! })
    if (out.length === SYNCED_MAX) break
  }
  return out
}

export async function syncedOf(ctx: Ctx, host: PageState, extra: { page: string; block: string }[] = []): Promise<SyncedSource[]> {
  const refs = [...syncedRefs(host.body), ...extra].filter((r, i, all) => all.findIndex((o) => o.page === r.page && o.block === r.block) === i).slice(0, SYNCED_MAX)
  const pages = new Map<string, Promise<{ page: PageState; blocks: Block[]; writable: boolean } | null>>()
  const load = (id: string) => {
    if (!pages.has(id))
      pages.set(
        id,
        (async () => {
          const page = await pageById(ctx, id)
          if (!page || page.status !== 'active' || page.id === host.id) return null
          const envelope = await readEnvelope(ctx.files, page.content?.id)
          const can = await ctx.db.collection('pages').can(page.id)
          return { page, blocks: envelope?.blocks ?? [], writable: can.write && !page.locked }
        })(),
      )
    return pages.get(id)!
  }
  return Promise.all(
    refs.map(async (ref): Promise<SyncedSource> => {
      const source = await load(ref.page)
      const block = source ? find(source.blocks, ref.block) : null
      if (!source || !block || JSON.stringify(block).length > SOURCE_BYTES) return { ...ref, missing: true }
      return { ...ref, title: source.page.title, icon: source.page.icon, blocks: [block], writable: source.writable }
    }),
  )
}

export async function expandSynced(ctx: Ctx, blocks: Block[], host: string): Promise<Block[]> {
  const sources = new Map<string, Promise<Block[] | null>>()
  const load = (id: string) => {
    if (!sources.has(id))
      sources.set(
        id,
        (async () => {
          if (id === host) return null
          const page = await pageById(ctx, id)
          if (!page || page.status !== 'active') return null
          return (await readEnvelope(ctx.files, page.content?.id))?.blocks ?? null
        })(),
      )
    return sources.get(id)!
  }
  const walk = async (list: Block[]): Promise<Block[]> => {
    const out: Block[] = []
    for (const b of list) {
      if (b.type !== 'synced') {
        out.push({ ...b, children: await walk(b.children) })
        continue
      }
      const page = String(b.props.page ?? '')
      const id = String(b.props.block ?? '')
      const source = /^[0-9A-Za-z-]{1,64}$/.test(page) && id ? await load(page) : null
      const found = source ? find(source, id) : null
      if (found && found.type !== 'synced') out.push(found)
    }
    return out
  }
  return walk(blocks)
}
