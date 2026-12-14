import { defineTrigger } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { formats, quietly, workOf, writesFor } from './hr'
import { discard, listAll, type Ctx } from './model'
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
    await rows.insert({ employment: work.employment, employee: work.employee, manager: work.managerRef })
    return
  }
  const same = (seen.manager ?? null) === (work.managerRef ?? null)
  // A row from before OPEN-295 learns whose it is, so an erasure finds it.
  if (same && seen.employee) return
  await rows.update(seen.id, { manager: work.managerRef, employee: work.employee }, { expectedVersion: seen.version })
  if (same || !seen.manager) return
  // The suggestion is an interim reference HR drafts or cancels; an open one is kept.
  await openReference(ctx, { employment: work.employment, kind: 'interim', reference: SUGGESTED })
})

/**
 * Removes everything References keeps about a person for good (O20): their references, a final one expired first,
 * and the managers seen for their employments (OPEN-295). The issued scan is in HR Core's file. A managers row from
 * before OPEN-295 names no employee and HR Core deleted the employments already, so such rows go once their
 * employment is no longer one HR Core shares.
 */
export async function forgetEmployee(ctx: Ctx, employee: string): Promise<number> {
  const rows = ctx.db.collection('references')
  const [mine, seen] = await Promise.all([listAll(ctx, 'references', { employee }), listAll(ctx, 'managers', {})])
  for (const r of mine) {
    if (r.state === 'issued' || r.state === 'cancelled') await rows.transition(r.id, 'expire', { expectedVersion: r.version })
    await discard(ctx, 'references', r.id)
  }
  const employments = new Set(mine.map((r) => r.employment))
  const legacy = seen.some((m) => !m.employee && !employments.has(m.employment))
  for (const m of staleManagers(seen, employee, employments, legacy ? await sharedEmployments(ctx) : null)) await discard(ctx, 'managers', m.id)
  return mine.length
}

type Seen = { id: string; employment: string; employee?: string | null }

/**
 * The managers rows that go with a person (OPEN-295): theirs, those of the employments their references named, and
 * rows from before OPEN-295 whose employment HR Core no longer shares (`live`; null when that is not known).
 */
export function staleManagers<T extends Seen>(seen: readonly T[], employee: string, employments: ReadonlySet<string>, live: ReadonlySet<string> | null): T[] {
  return seen.filter((m) => m.employee === employee || employments.has(m.employment) || (!m.employee && live !== null && !live.has(m.employment)))
}

/** The employments HR Core shares with the app, in pages of 100; null when it shares none, so nothing is taken for gone. */
async function sharedEmployments(ctx: Ctx): Promise<Set<string> | null> {
  const refs = new Set<string>()
  let cursor: string | undefined
  for (let page = 0; page < 50; page++) {
    const res = await quietly(() => formats(ctx).list('employment@1', { limit: 100, ...(cursor ? { cursor } : {}) }), null)
    if (!res) return null
    for (const e of res.items) refs.add(e.ref)
    if (!res.next) return refs.size ? refs : null
    cursor = res.next
  }
  return null
}

export const onEmployeeReduced = defineTrigger(app, { on: { contract: 'employee@1', event: 'reduced' }, as: 'app', description: 'Removes a person’s references when HR Core’s retention ends' }, async (event, ctx) => {
  if (event.kind !== 'contract' || !event.ref) return
  await forgetEmployee(ctx, event.ref)
})

export const onEmployeeErased = defineTrigger(app, { on: { contract: 'employee@1', event: 'erased' }, as: 'app', description: 'Removes a person’s references when HR Core erases the person' }, async (event, ctx) => {
  if (event.kind !== 'contract' || !event.ref) return
  await forgetEmployee(ctx, event.ref)
})
