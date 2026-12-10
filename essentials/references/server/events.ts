import { defineTrigger } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { workOf, writesFor } from './hr'
import { listAll, type Ctx } from './model'
import { openReference, SUGGESTED } from './references'
import { todayOfEmployment } from './zones'

/**
 * A new manager is a legitimate reason for an interim reference (O26, Z5): when HR Core names another manager for
 * an employment, References opens a suggested interim reference and tells HR, who drafts or cancels it. The first time it hears of an employment it only remembers it.
 */
export const onEmploymentChanged = defineTrigger(app, { on: { contract: 'employment@1', event: 'changed' }, as: 'app', description: 'Suggests an interim reference when the manager changes' }, async (event, ctx) => {
  if (event.kind !== 'contract' || !event.ref) return
  const work = await workOf(ctx, event.ref)
  // Only German legal entities get a reference here (OD23, OP31).
  if (!work || !writesFor(work.country) || (work.end && work.end < (await todayOfEmployment(ctx, work)))) return
  const rows = ctx.db.collection('managers')
  const [seen] = await rows.list({ where: { employment: work.employment }, limit: 1 })
  if (!seen) {
    await rows.insert({ employment: work.employment, manager: work.managerRef })
    return
  }
  if ((seen.manager ?? null) === (work.managerRef ?? null)) return
  await rows.update(seen.id, { manager: work.managerRef }, { expectedVersion: seen.version })
  if (!seen.manager) return
  // The suggestion is an interim reference HR drafts or cancels; an open one is kept.
  await openReference(ctx, { employment: work.employment, kind: 'interim', reference: SUGGESTED })
})

/** Removes everything References keeps about a person for good (O20); a final reference expires first. The issued scan is in HR Core's file. */
export async function forgetEmployee(ctx: Ctx, employee: string): Promise<number> {
  const rows = ctx.db.collection('references')
  const mine = await listAll(ctx, 'references', { employee })
  for (const r of mine) {
    const current = r.state === 'issued' || r.state === 'cancelled' ? await rows.transition(r.id, 'expire', { expectedVersion: r.version }) : r
    await rows.delete(current.id)
    await rows.purge(current.id)
  }
  const employments = new Set(mine.map((r) => r.employment))
  for (const m of await listAll(ctx, 'managers', {})) if (employments.has(m.employment)) await ctx.db.collection('managers').delete(m.id)
  return mine.length
}

export const onEmployeeReduced = defineTrigger(app, { on: { contract: 'employee@1', event: 'reduced' }, as: 'app', description: 'Removes a person’s references when HR Core’s retention ends' }, async (event, ctx) => {
  if (event.kind !== 'contract' || !event.ref) return
  await forgetEmployee(ctx, event.ref)
})

export const onEmployeeErased = defineTrigger(app, { on: { contract: 'employee@1', event: 'erased' }, as: 'app', description: 'Removes a person’s references when HR Core erases the person' }, async (event, ctx) => {
  if (event.kind !== 'contract' || !event.ref) return
  await forgetEmployee(ctx, event.ref)
})
