import { dayOf, monthOf, roundUsd, type Provider } from '../shared/trends'
import { isConflict, refuse, type Ctx } from './util'

export const DEFAULT_APIFY_MONTHLY_USD = 20
export const DEFAULT_YOUTUBE_DAILY_UNITS = 2_000

export function periodOf(provider: Provider, at = new Date()): string {
  return provider === 'apify' ? monthOf(at) : dayOf(at)
}

const plus = (a: number, b: number) => Math.max(0, roundUsd(a + b))

export function fitsLimit(used: number, amount: number, limit: number): boolean {
  return plus(used, amount) <= limit + 1e-9
}

export type Reserved = 'reserved' | 'exists' | 'limit'

async function budgetOf(ctx: Ctx, provider: Provider, period: string) {
  const [row] = await ctx.db.collection('budgets').list({ where: { provider, period }, limit: 1 })
  if (row) return row
  try {
    return await ctx.db.collection('budgets').insert({ provider, period, used: 0 })
  } catch (err) {
    if (!isConflict(err)) throw err
    const [again] = await ctx.db.collection('budgets').list({ where: { provider, period }, limit: 1 })
    if (!again) throw err
    return again
  }
}

async function chargeOf(ctx: Ctx, key: string) {
  const [row] = await ctx.db.collection('charges').list({ where: { key }, limit: 1 })
  return row ?? null
}

/**
 * Reserves `amount` against the provider's limit before a paid request. The counter of the
 * period moves only with the version it was read at, together with a reservation record
 * named by `key`, so two requests at once never both pass a limit only one fits under, and a
 * retried step finds its reservation instead of making a second one. A reservation that is
 * never settled keeps counting as spent.
 */
export async function reserve(ctx: Ctx, input: { provider: Provider; key: string; amount: number; limit: number; run?: string }): Promise<Reserved> {
  const period = periodOf(input.provider)
  for (let attempt = 0; attempt < 6; attempt++) {
    const charge = await chargeOf(ctx, input.key)
    // A reservation given back (the request certainly did not run) may be taken again; any other one stands.
    if (charge && charge.state !== 'released') return 'exists'
    const budget = await budgetOf(ctx, input.provider, charge?.period ?? period)
    if (!fitsLimit(budget.used, input.amount, input.limit)) return 'limit'
    const book = charge
      ? { op: 'update' as const, collection: 'charges' as const, id: charge.id, patch: { state: 'reserved' as const, amount: input.amount, actual: null }, expectedVersion: charge.version }
      : { op: 'insert' as const, collection: 'charges' as const, data: { key: input.key, provider: input.provider, period, amount: input.amount, state: 'reserved' as const, ...(input.run ? { run: input.run } : {}) } }
    try {
      await ctx.db.atomic({
        operations: [{ op: 'update', collection: 'budgets', id: budget.id, patch: { used: plus(budget.used, input.amount) }, expectedVersion: budget.version }, book],
      })
      return 'reserved'
    } catch (err) {
      if (!isConflict(err)) throw err
    }
  }
  throw refuse('spend_busy')
}

async function close(ctx: Ctx, key: string, actual: number, state: 'settled' | 'released'): Promise<void> {
  for (let attempt = 0; attempt < 6; attempt++) {
    const charge = await chargeOf(ctx, key)
    if (!charge || charge.state !== 'reserved') return
    const budget = await budgetOf(ctx, charge.provider, charge.period)
    try {
      await ctx.db.atomic({
        operations: [
          { op: 'update', collection: 'budgets', id: budget.id, patch: { used: plus(budget.used, actual - charge.amount) }, expectedVersion: budget.version },
          { op: 'update', collection: 'charges', id: charge.id, patch: { state, actual }, expectedVersion: charge.version },
        ],
      })
      return
    } catch (err) {
      if (!isConflict(err)) throw err
    }
  }
  throw refuse('spend_busy')
}

/** Books what the provider actually charged in place of the reservation. */
export function settle(ctx: Ctx, key: string, actual: number): Promise<void> {
  return close(ctx, key, Math.max(0, actual), 'settled')
}

/** Gives the reservation back: only when the request certainly did not run. */
export function release(ctx: Ctx, key: string): Promise<void> {
  return close(ctx, key, 0, 'released')
}

export async function usedIn(ctx: Ctx, provider: Provider, at = new Date()): Promise<number> {
  const [row] = await ctx.db.collection('budgets').list({ where: { provider, period: periodOf(provider, at) }, limit: 1 })
  return row?.used ?? 0
}
