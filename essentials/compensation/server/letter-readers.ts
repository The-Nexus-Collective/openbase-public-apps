import { defineTrigger, pageSize } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { quietly } from './hr'
import { listAll, type Ctx } from './model'

type PayManagers = { call(format: 'employment@1', action: 'payManagers', input: { employments: string[] }): Promise<{ status: string; result?: { items?: { employment: string; managers: string[] }[] } }> }

const sorted = (xs: readonly string[] | null | undefined) => [...new Set(xs ?? [])].sort()
const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i])

/**
 * Who reads a reward letter (Till, 2026-12-11: "Einstellung folgen"): exactly the managers who read the person's pay
 * in HR Core, as its legal entity's payForManagers says, asked of HR Core itself (employment@1 payManagers) so the
 * rule lives in one place; nobody once the employment ended. Kept on the completed cycle's rows that have a letter
 * and, as their union, on the cycle. Where HR Core answers nothing for an employment (it ended, or HR does not let
 * the caller read it) its letter has no managers: closed rather than open. Where HR Core cannot be asked at all,
 * nothing changes.
 */
export async function keepLetterReaders(ctx: Ctx, only: { employment?: string; cycle?: string } = {}): Promise<void> {
  const cycles = (await listAll(ctx, 'cycles', { state: 'completed' })).filter((c) => !only.cycle || c.id === only.cycle)
  if (!cycles.length) return
  const ids = cycles.map((c) => c.id)
  const all = await listAll(ctx, 'participants', { cycle: { in: ids } })
  const rows = all.filter((r) => (!only.employment || r.employment === only.employment) && (r.letter || (r.letterReaders ?? []).length))
  const employments = [...new Set(rows.filter((r) => r.letter).map((r) => r.employment))]
  const want = new Map<string, string[]>()
  const size = pageSize(ctx, 100)
  for (let i = 0; i < employments.length; i += size) {
    const res = await quietly(() => (ctx.formats as unknown as PayManagers).call('employment@1', 'payManagers', { employments: employments.slice(i, i + size) }), null)
    if (!res || res.status !== 'ok' || !res.result) return
    for (const item of res.result.items ?? []) want.set(item.employment, sorted(item.managers))
  }
  const now = new Map<string, string[]>()
  for (const r of all) now.set(r.id, sorted(r.letterReaders))
  for (const r of rows) {
    const next = r.letter ? (want.get(r.employment) ?? []) : []
    if (same(next, now.get(r.id) ?? [])) continue
    await ctx.db.collection('participants').update(r.id, { letterReaders: next })
    now.set(r.id, next)
  }
  for (const c of cycles) {
    const union = sorted(all.filter((r) => r.cycle === c.id).flatMap((r) => now.get(r.id) ?? [])).slice(0, 500)
    if (!same(union, sorted(c.letterReaders))) await ctx.db.collection('cycles').update(c.id, { letterReaders: union })
  }
}

export const letterReadersOnEmployment = defineTrigger(app, { on: { contract: 'employment@1', event: 'changed' }, as: 'app', description: 'Gives a reward letter to the managers who read the person’s pay after their manager changed in HR Core' }, async (event, ctx) => {
  if (event.kind === 'contract') await keepLetterReaders(ctx, { employment: event.ref })
})

export const letterReadersOnEnd = defineTrigger(app, { on: { contract: 'employment@1', event: 'left' }, as: 'app', description: 'Takes a reward letter from the managers once the employment ended' }, async (event, ctx) => {
  if (event.kind === 'contract') await keepLetterReaders(ctx, { employment: event.ref })
})

export const letterReadersNightly = defineTrigger(app, { on: { schedule: 'daily', at: '01:45' }, as: 'app', description: 'Brings the readers of every reward letter in line with who reads the pay in HR Core' }, async (_event, ctx) => {
  await keepLetterReaders(ctx)
})
