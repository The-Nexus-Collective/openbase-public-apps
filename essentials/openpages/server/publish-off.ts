import { continueLater, spend, stepBudget, type Ctx, type Step } from './engine'
import { unpublishPage } from './publish'

const LISTED = 50

type Kind = 'sites' | 'forms' | 'links'
export type TakingDown = { kinds: Kind[]; after: string | null; seen: string[] }
type Listed = { id: string; createdAt: string; createdBy?: string | null; page?: string; root?: string; publisher?: string; opener?: string | null; link?: string; expiresAt?: string | null }
type Member = (id: string | null | undefined) => Promise<boolean>

export const BY_ADMIN: TakingDown = { kinds: ['sites', 'links'], after: null, seen: [] }
export const BY_APP: TakingDown = { kinds: ['forms'], after: null, seen: [] }
const refusedHere = (err: unknown) => [403, 404].includes((err as { status?: number }).status ?? 0)

async function listed(ctx: Ctx, kind: Kind, after: string | null, limit: number): Promise<Listed[]> {
  const at = after ? { createdAt: { gte: after } } : {}
  const order = { orderBy: { field: 'createdAt' as const, direction: 'asc' as const }, limit }
  if (kind === 'sites') return (await ctx.db.collection('publications').list({ where: at as never, ...order })) as Listed[]
  if (kind === 'forms') return (await ctx.db.collection('forms').list({ where: { audience: 'anyone', ...at } as never, ...order })) as Listed[]
  return (await ctx.db.collection('linkShares').list({ where: { revokedAt: null, ...at } as never, ...order })) as Listed[]
}

async function takeDown(ctx: Ctx, kind: Kind, r: Listed, member: Member): Promise<number> {
  if (kind === 'sites') {
    if (!r.page || r.root !== r.page || !(await member(r.publisher))) return 0
    return (await unpublishPage(ctx, r.page).catch((err: unknown) => (refusedHere(err) ? { unpublished: 0 } : Promise.reject(err)))).unpublished
  }
  if (kind === 'forms') {
    if (!(await member(r.opener ?? r.createdBy))) return 0
    await ctx.db.collection('forms').update(r.id, { audience: 'workspace', members: true })
    return 1
  }
  const now = new Date().toISOString()
  if (!r.link || (r.expiresAt && r.expiresAt <= now) || !(await member(r.createdBy))) return 0
  const ended = await ctx.links.revoke(r.link).catch((err: unknown) => (refusedHere(err) ? null : Promise.reject(err)))
  if (!ended) return 0
  await ctx.db.collection('linkShares').update(r.id, { revokedAt: now })
  return 1
}

export async function takeDownLater(ctx: Ctx, work: TakingDown): Promise<void> {
  if (work.kinds[0] === 'forms') await ctx.timers.set({ trigger: 'dropPublished', key: 'dropPublished:takeDown', at: new Date(), data: { takingDown: work } })
  else await continueLater(ctx, 'takeDown', { takingDown: work })
}

export async function takeDownMembers(ctx: Ctx, work: TakingDown, step: Step = stepBudget(ctx)): Promise<boolean> {
  const [s] = await ctx.db.collection('settings').list({ limit: 1 })
  if (s?.membersPublish !== false) return true
  const roles = new Map<string, Promise<boolean>>()
  const member: Member = (id) => {
    if (!id) return Promise.resolve(true)
    if (!roles.has(id)) roles.set(id, ctx.people.get(id).then((p) => p?.role !== 'admin'))
    return roles.get(id)!
  }
  let { kinds, after, seen } = work
  for (;;) {
    const kind = kinds[0]
    if (!kind) return true
    const limit = LISTED + seen.length
    const batch = await listed(ctx, kind, after, limit)
    for (const r of batch) {
      if (r.createdAt === after && seen.includes(r.id)) continue
      const spent = await takeDown(ctx, kind, r, member)
      seen = r.createdAt === after ? [...seen, r.id] : [r.id]
      after = r.createdAt
      let left = true
      for (let i = 0; i < Math.max(1, spent); i++) left = spend(step) && left
      if (!left) {
        await takeDownLater(ctx, { kinds, after, seen })
        return false
      }
    }
    if (batch.length < limit) {
      kinds = kinds.slice(1)
      after = null
      seen = []
    }
  }
}
