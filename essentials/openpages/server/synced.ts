import { OpenBaseError } from '@openbase/app-sdk/server'
import { parseEnvelope } from '../shared/blocks/envelope'
import { digestOf } from '../shared/digest'
import type { Block, Envelope } from '../shared/blocks/types'
import { readEnvelope } from './content'
import { canWrite, commit, hydrate, isConflict, pageById, refused, requireChange, requireUnlocked, type Ctx, type PageState } from './engine'
import { relinked } from './look'
import { copyFiles, filesIn } from './move'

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

const TARGET_MAX = 80
const COPIES_READ = 500
const UNSYNC_PAGES = 50
const ATTEMPTS = 3

const targetOf = (page: string, block: string) => `#${page}:${block}`

export function syncedTargets(body: string): string[] {
  return syncedRefs(body)
    .map((r) => targetOf(r.page, r.block))
    .filter((t) => t.length <= TARGET_MAX)
}

export type SyncedCopies = { block: string; pages: number }

async function copyingPages(ctx: Ctx, page: string): Promise<Map<string, Set<string>>> {
  const prefix = `#${page}:`
  const rows = await ctx.db.collection('links').list({ where: { target: { contains: prefix } }, limit: COPIES_READ })
  const out = new Map<string, Set<string>>()
  for (const row of rows) {
    if (!row.target.startsWith(prefix) || row.page === page) continue
    const block = row.target.slice(prefix.length)
    out.set(block, (out.get(block) ?? new Set()).add(row.page))
  }
  return out
}

export async function syncedCopies(ctx: Ctx, page: PageState): Promise<SyncedCopies[]> {
  return [...(await copyingPages(ctx, page.id))].map(([block, pages]) => ({ block, pages: pages.size }))
}

function fresh(blocks: Block[]): Block[] {
  return blocks.map((b) => ({ ...b, id: crypto.randomUUID(), children: fresh(b.children) }))
}

function unsynced(blocks: Block[], page: string, block: string, copy: () => Block[]): { blocks: Block[]; changed: boolean } {
  let changed = false
  const walk = (list: Block[]): Block[] =>
    list.flatMap((b) => {
      if (b.type === 'synced' && b.props.page === page && b.props.block === block) {
        changed = true
        return copy()
      }
      return [{ ...b, children: walk(b.children) }]
    })
  return { blocks: walk(blocks), changed }
}

export async function unsyncAll(ctx: Ctx, source: PageState, block: string): Promise<{ unsynced: number; skipped: number }> {
  await requireChange(ctx, source)
  const original = find((await readEnvelope(ctx.files, source.content?.id))?.blocks ?? [], block)
  if (!original || original.type === 'synced') throw refused('no_block', 'The block is not on this page')
  const pages = [...((await copyingPages(ctx, source.id)).get(block) ?? [])].slice(0, UNSYNC_PAGES)
  let done = 0
  let skipped = 0
  for (const id of pages) {
    let page = await pageById(ctx, id)
    if (!page || page.status !== 'active' || page.locked || !(await canWrite(ctx, id))) {
      skipped += 1
      continue
    }
    const files = await copyFiles(ctx, source.id, page.id, filesIn([original]))
    for (let attempt = 1; ; attempt++) {
      const envelope: Envelope | null = await readEnvelope(ctx.files, page.content?.id)
      const next = envelope ? unsynced(envelope.blocks, source.id, block, () => fresh(relinked([original], files))) : null
      if (!envelope || !next?.changed) break
      try {
        await commit(ctx, page, { envelope: { ...envelope, blocks: next.blocks } }, { kind: 'manual_edit', actorKind: 'user', actor: ctx.user.id, changeSummary: `Unsynced a block from "${source.title}"` })
        done += 1
        break
      } catch (err) {
        if (!isConflict(err) || attempt >= ATTEMPTS) throw err
        page = (await pageById(ctx, id)) ?? page
      }
    }
  }
  return { unsynced: done, skipped }
}

export async function unsyncCopy(ctx: Ctx, host: PageState, source: string, block: string): Promise<{ blocks: Block[] }> {
  await requireChange(ctx, host)
  requireUnlocked(host)
  const from = source === host.id ? null : await pageById(ctx, source)
  const original = from?.status === 'active' ? find((await readEnvelope(ctx.files, from.content?.id))?.blocks ?? [], block) : null
  if (!from || !original || original.type === 'synced') throw refused('no_block', 'The block is not on this page')
  const files = await copyFiles(ctx, from.id, host.id, filesIn([original]))
  return { blocks: fresh(relinked([original], files)) }
}

function replaced(blocks: Block[], id: string, next: Block): Block[] {
  return blocks.map((b) => (b.id === id ? next : { ...b, children: replaced(b.children, id, next) }))
}

const holdsSynced = (b: Block): boolean => b.type === 'synced' || b.children.some(holdsSynced)

export async function editSynced(ctx: Ctx, host: PageState, input: { source: string; block: string; blocks: unknown; base?: string | null }): Promise<{ blocks: Block[] }> {
  let source = input.source === host.id ? null : await pageById(ctx, input.source)
  if (!source || source.status !== 'active') throw refused('no_block', 'The block is not on this page')
  await requireChange(ctx, source)
  requireUnlocked(source)
  const read = Array.isArray(input.blocks) && input.blocks.length === 1 ? parseEnvelope(JSON.stringify({ v: 1, blocks: input.blocks, provenance: {} })) : null
  const next = read?.blocks.length === 1 ? read.blocks[0]! : null
  if (!next || next.id !== input.block) throw new OpenBaseError(422, 'invalid', 'Send the one block as it should read, with its id', ['blocks'])
  if (holdsSynced(next)) throw new OpenBaseError(422, 'invalid', 'A synced block cannot hold another synced block', ['blocks'])
  for (let attempt = 1; ; attempt++) {
    const envelope: Envelope | null = await readEnvelope(ctx.files, source.content?.id)
    const original = envelope ? find(envelope.blocks, input.block) : null
    if (!envelope || !original || original.type === 'synced') throw refused('no_block', 'The block is not on this page')
    if (input.base && digestOf(JSON.stringify(original)) !== input.base) throw refused('stale', 'The block changed since you opened it; look at it again')
    if (JSON.stringify(original) === JSON.stringify(next)) return { blocks: [original] }
    try {
      await commit(ctx, source, { envelope: { ...envelope, blocks: replaced(envelope.blocks, input.block, next) } }, { kind: 'manual_edit', actorKind: 'user', actor: ctx.user.id, changeSummary: `Edited a synced block where "${host.title}" shows it` })
      return { blocks: [next] }
    } catch (err) {
      if (!isConflict(err) || attempt >= ATTEMPTS) throw err
      source = (await pageById(ctx, source.id)) ?? source
    }
  }
}

export async function syncedOf(ctx: Ctx, host: PageState, extra: { page: string; block: string }[] = []): Promise<SyncedSource[]> {
  const refs = [...syncedRefs((await hydrate(ctx, host)).body), ...extra].filter((r, i, all) => all.findIndex((o) => o.page === r.page && o.block === r.block) === i).slice(0, SYNCED_MAX)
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
