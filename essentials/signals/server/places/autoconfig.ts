import type { ActionContext } from '@openbase/app-sdk/server'
import type app from '../../openbase.app'
import { FAST_MODEL } from '../../openbase.app'
import {
  estimateAiCallUpperBoundCents,
  reserveMarketBudget,
  settleGatewayFailure,
  settleMarketBudget,
} from '../budget'
import { contracts, textOf, type ContractItem } from '../contracts'
import { MAX_CACHED_LOCALITIES, MAX_PLACES_QUERIES, normalizeStringList } from './plan'

type Ctx = ActionContext<typeof app.collections>

export type AutoconfigResult =
  | { ok: true; values: string[]; calledModel: boolean }
  | { ok: false; reason: 'daily_cap' | 'monthly_cap'; remainingDailyCents: number; remainingMonthlyCents: number }

const LOCALITIES_SCHEMA = {
  type: 'object',
  properties: {
    localities: {
      type: 'array',
      items: { type: 'string' },
      minItems: 1,
      maxItems: MAX_CACHED_LOCALITIES,
    },
  },
  required: ['localities'],
}

const QUERIES_SCHEMA = {
  type: 'object',
  properties: {
    queries: {
      type: 'array',
      items: { type: 'string' },
      minItems: 1,
      maxItems: MAX_PLACES_QUERIES,
    },
  },
  required: ['queries'],
}

export const LOCALITIES_SYSTEM_PROMPT = [
  'You return population-ordered lists of real cities or towns for geographic local-business coverage.',
  'Return approximately 25 of the largest cities or towns in the specified market, ordered from largest to smallest by population.',
  'Spell each locality name in the specified market language. Return only bare city or town names without regions, postal codes, or commentary.',
].join('\n')

export const QUERIES_SYSTEM_PROMPT = [
  'You derive concise business-category search terms for a local business directory text search from a messaging angle and ideal customer profile.',
  'Return 1 to 3 short category terms in the target market language representing how target businesses list themselves in a directory.',
  'Never return job titles, audience descriptions, pain points, or marketing slogans.',
].join('\n')

/**
 * Loads cached major localities for a market, deriving ~25 largest cities/towns once via AI
 * (at most 1 model call) and persisting them in `marketLocalities` when absent.
 */
export async function ensureMarketLocalities(
  ctx: Ctx,
  market: ContractItem,
  runId?: string | null,
): Promise<AutoconfigResult> {
  const [cached] = await ctx.db.collection('marketLocalities').list({ where: { marketRef: market.ref }, limit: 1 })
  if (cached) {
    const list = normalizeStringList(cached.localities, MAX_CACHED_LOCALITIES)
    if (list.length > 0) return { ok: true, values: list, calledModel: false }
  }

  const marketName = textOf(market.name) ?? textOf(market.code) ?? 'Market'
  const language = textOf(market.language) ?? 'en'
  const prompt = JSON.stringify({
    market: marketName,
    marketCode: textOf(market.code),
    language,
    targetCount: 25,
  })
  const upperBound = await estimateAiCallUpperBoundCents(ctx, {
    model: FAST_MODEL,
    stepKind: 'ai_fast',
    system: LOCALITIES_SYSTEM_PROMPT,
    prompt,
    maxTokens: 600,
  })

  const reserved = await reserveMarketBudget(ctx, {
    marketRef: market.ref,
    marketName,
    stepKind: 'ai_fast',
    gatewayPriceCents: upperBound,
    runRef: runId,
  })
  if (!reserved.ok) {
    return {
      ok: false,
      reason: reserved.reason,
      remainingDailyCents: reserved.remainingDailyCents,
      remainingMonthlyCents: reserved.remainingMonthlyCents,
    }
  }

  let localities: string[] = []
  try {
    const res = await ctx.ai.text({
      model: FAST_MODEL,
      system: LOCALITIES_SYSTEM_PROMPT,
      prompt,
      output: { schema: LOCALITIES_SCHEMA },
      maxTokens: 600,
    })
    await settleMarketBudget(ctx, reserved.reservation, { kind: 'settled', actualCents: res.costCents })
    const payload = res.json && typeof res.json === 'object' ? (res.json as Record<string, unknown>) : {}
    localities = normalizeStringList(payload.localities, MAX_CACHED_LOCALITIES)
  } catch (err) {
    await settleGatewayFailure(ctx, reserved.reservation, err)
    return { ok: true, values: [], calledModel: true }
  }
  if (localities.length === 0) return { ok: true, values: [], calledModel: true }

  try {
    if (cached) {
      await ctx.db.collection('marketLocalities').update(cached.id, {
        countryName: marketName.slice(0, 160),
        language: language.slice(0, 16),
        localities,
        cachedAt: new Date().toISOString(),
      })
    } else {
      await ctx.db.collection('marketLocalities').insert({
        marketRef: market.ref,
        countryName: marketName.slice(0, 160),
        language: language.slice(0, 16),
        localities,
        cachedAt: new Date().toISOString(),
      })
    }
  } catch {
    // Another concurrent run may have populated the cache first; read the persisted row.
    const [persisted] = await ctx.db.collection('marketLocalities').list({ where: { marketRef: market.ref }, limit: 1 })
    if (persisted) return { ok: true, values: normalizeStringList(persisted.localities, MAX_CACHED_LOCALITIES), calledModel: true }
  }
  return { ok: true, values: localities, calledModel: true }
}

/**
 * Resolves 1-3 Google Places search terms for a plan (at most 1 model call):
 * 1. Explicit/cached `plan.placesQueries`
 * 2. W0 `message@1.getSourcingHints` (Playbooks)
 * 3. AI derivation from the angle + market ICP (cached onto `plan.placesQueries`)
 */
export async function resolvePlacesQueries(
  ctx: Ctx,
  plan: { id: string; placesQueries?: unknown; messageRef?: string | null },
  market: ContractItem,
  angle: ContractItem,
  runId?: string | null,
): Promise<AutoconfigResult> {
  const existing = normalizeStringList(plan.placesQueries, MAX_PLACES_QUERIES)
  if (existing.length > 0) return { ok: true, values: existing, calledModel: false }

  if (plan.messageRef) {
    try {
      const hints = await contracts(ctx.formats).call('message@1', 'getSourcingHints', { message: plan.messageRef })
      if (hints.status === 'ok') {
        const fromHints = normalizeStringList(hints.result.placesTerms, MAX_PLACES_QUERIES)
        if (fromHints.length > 0) {
          await ctx.db.collection('sourcingPlans').update(plan.id, { placesQueries: fromHints }).catch(() => null)
          return { ok: true, values: fromHints, calledModel: false }
        }
      }
    } catch {
      // Optional action unavailable; fall through to AI derivation.
    }
  }

  const language = textOf(market.language) ?? 'en'
  const marketName = textOf(market.name) ?? textOf(market.code) ?? 'Market'
  const prompt = JSON.stringify({
    market: marketName,
    language,
    marketIcp: textOf(market.icpSummary)?.slice(0, 2_000) ?? null,
    angleName: textOf(angle.name),
    angleHypothesis: textOf(angle.hypothesis)?.slice(0, 1_500) ?? null,
    angleIcp: textOf(angle.icp)?.slice(0, 1_500) ?? null,
  })
  const upperBound = await estimateAiCallUpperBoundCents(ctx, {
    model: FAST_MODEL,
    stepKind: 'ai_fast',
    system: QUERIES_SYSTEM_PROMPT,
    prompt,
    maxTokens: 300,
  })

  const reserved = await reserveMarketBudget(ctx, {
    marketRef: market.ref,
    marketName,
    stepKind: 'ai_fast',
    gatewayPriceCents: upperBound,
    runRef: runId,
  })
  if (!reserved.ok) {
    return {
      ok: false,
      reason: reserved.reason,
      remainingDailyCents: reserved.remainingDailyCents,
      remainingMonthlyCents: reserved.remainingMonthlyCents,
    }
  }

  let derived: string[] = []
  try {
    const res = await ctx.ai.text({
      model: FAST_MODEL,
      system: QUERIES_SYSTEM_PROMPT,
      prompt,
      output: { schema: QUERIES_SCHEMA },
      maxTokens: 300,
    })
    await settleMarketBudget(ctx, reserved.reservation, { kind: 'settled', actualCents: res.costCents })
    const payload = res.json && typeof res.json === 'object' ? (res.json as Record<string, unknown>) : {}
    derived = normalizeStringList(payload.queries, MAX_PLACES_QUERIES)
  } catch (err) {
    await settleGatewayFailure(ctx, reserved.reservation, err)
    return { ok: true, values: [], calledModel: true }
  }

  if (derived.length > 0) {
    await ctx.db.collection('sourcingPlans').update(plan.id, { placesQueries: derived }).catch(() => null)
  }
  return { ok: true, values: derived, calledModel: true }
}
