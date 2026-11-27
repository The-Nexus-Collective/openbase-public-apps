import type { Ctx } from './engine'
import { schemaOf, seqOf } from './database'

const ADDRESS = /^([A-Za-z0-9]{1,10})-(\d{1,9})$/
const BATCH = 50
const SCAN_MAX = 1_000

export const addressOf = (text: string): { prefix: string; n: number } | null => {
  const found = ADDRESS.exec(text.trim())
  return found ? { prefix: found[1]!.toUpperCase(), n: Number(found[2]) } : null
}

export async function rowAtAddress(ctx: Ctx, address: string): Promise<string | null> {
  const parsed = addressOf(address)
  if (!parsed || parsed.n < 1) return null
  const prefixed = new Map<string, boolean>()
  for (let offset = 0; offset < SCAN_MAX; offset += BATCH) {
    const cells = await ctx.db.collection('cells').list({ where: { seq: seqOf(parsed.n), status: 'active', template: null } as never, orderBy: { field: 'createdAt', direction: 'asc' }, limit: BATCH, offset })
    const unknown = [...new Set(cells.map((c) => c.database))].filter((id) => !prefixed.has(id))
    const dbs = await Promise.all(unknown.map((id) => ctx.db.collection('pages').get(id)))
    unknown.forEach((id, i) => {
      const db = dbs[i]
      prefixed.set(id, !!db && db.kind === 'database' && db.status === 'active' && schemaOf(db).properties.some((p) => p.type === 'uniqueId' && p.prefix?.toUpperCase() === parsed.prefix))
    })
    const hit = cells.find((c) => prefixed.get(c.database))
    if (hit) return hit.page
    if (cells.length < BATCH) return null
  }
  return null
}
