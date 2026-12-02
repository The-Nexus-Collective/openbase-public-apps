import type { ShareLink } from '@openbase/app-sdk/server'
import { continueLater, spend, stepBudget, type Ctx, type Step } from './engine'
import { noteRevoked } from './library'
import { unpublishPage } from './publish'

const LISTED = 50

type Kind = 'sites' | 'forms' | 'links'
export type TakingDown = { kinds: Kind[]; after: string | null; seen: string[] }
type Listed = { id: string; createdAt: string; createdBy?: string | null; page?: string; root?: string; publisher?: string; opener?: string | null }
type Member = (id: string | null | undefined) => Promise<boolean>

export const BY_ADMIN: TakingDown = { kinds: ['sites', 'links'], after: null, seen: [] }
export const BY_APP: TakingDown = { kinds: ['forms'], after: null, seen: [] }
const refusedHere = (err: unknown) => [403, 404].includes((err as { status?: number }).status ?? 0)

async function listed(ctx: Ctx, kind: Exclude<Kind, 'links'>, after: string | null, limit: number): Promise<Listed[]> {
  const at = after ? { createdAt: { gte: after } } : {}
  const order = { orderBy: { field: 'createdAt' as const, direction: 'asc' as const }, limit }
  if (kind === 'sites') return (await ctx.db.collection('publications').list({ where: at as never, ...order })) as Listed[]
  return (await ctx.db.collection('forms').list({ where: { audience: 'anyone', ...at } as never, ...order })) as Listed[]
}

async function endLink(ctx: Ctx, link: ShareLink, member: Member): Promise<number> {
  if (link.revokedAt || (link.expiresAt && link.expiresAt <= new Date().toISOString()) || !(await member(link.createdBy))) return 0
  const ended = await ctx.links.revoke(link.id).catch((err: unknown) => (refusedHere(err) ? null : Promise.reject(err)))
  if (!ended) return 0
  await noteRevoked(ctx, link.id)
  return 1
}

async function endLinks(ctx: Ctx, work: TakingDown, step: Step, member: Member): Promise<string | null | false> {
  const page = await ctx.links.list({ all: true, ...(work.after ? { after: work.after } : {}) })
  for (const link of page.items) {
    if (!(await endLink(ctx, link, member))) continue
    if (!spend(step)) {
      await takeDownLater(ctx, work)
      return false
    }
  }
  return page.next
}

async function takeDown(ctx: Ctx, kind: Exclude<Kind, 'links'>, r: Listed, member: Member): Promise<number> {
  if (kind === 'sites') {
    if (!r.page || r.root !== r.page || !(await member(r.publisher))) return 0
    return (await unpublishPage(ctx, r.page).catch((err: unknown) => (refusedHere(err) ? { unpublished: 0 } : Promise.reject(err)))).unpublished
  }
  if (!(await member(r.opener ?? r.createdBy))) return 0
  await ctx.db.collection('forms').update(r.id, { audience: 'workspace', members: true })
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
    if (kind === 'links') {
      const next = await endLinks(ctx, { kinds, after, seen: [] }, step, member)
      if (next === false) return false
      if (next) after = next
      else {
        kinds = kinds.slice(1)
        after = null
      }
      seen = []
      continue
    }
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
