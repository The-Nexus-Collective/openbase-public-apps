import { OpenBaseError, type ActionContext } from '@openbase/app-sdk/server'
import type app from '../openbase.app'
import type { BUDGET_STEP_KINDS } from '../openbase.app'

export type BudgetCtx = ActionContext<typeof app.collections>
export type BudgetStepKind = (typeof BUDGET_STEP_KINDS)[number]

/** Default per-market caps when no explicit budget row has been configured yet. */
export const DEFAULT_DAILY_CAP_CENTS = 2_000 // €20.00 / day
export const DEFAULT_MONTHLY_CAP_CENTS = 20_000 // €200.00 / month
export const DEFAULT_BUFFER_DAYS = 3

/**
 * Baseline EUR-cent estimates per step kind.
 */
export const STEP_COST_ESTIMATES_CENTS: Record<BudgetStepKind, number> = {
  places_page: 4,
  millionverifier: 1,
  apollo_reveal: 5,
  web_search: 2,
  web_read: 1,
  ai_fast: 1,
  ai_standard: 5,
}

/**
 * Authoritative configured gateway upper-bound prices (EUR cents) per step kind.
 * Pre-dispatch reservation always reserves `max(configuredGatewayPrice, estimate)`.
 */
export const STEP_GATEWAY_PRICE_CENTS: Record<BudgetStepKind, number> = {
  places_page: 4,
  millionverifier: 1,
  apollo_reveal: 5,
  web_search: 2,
  web_read: 1,
  ai_fast: 2,
  ai_standard: 10,
}

const FALLBACK_AI_PRICING_USD: Record<'ai_fast' | 'ai_standard', { inputPerMTok: number; outputPerMTok: number; perRequest: number }> = {
  ai_fast: { inputPerMTok: 1, outputPerMTok: 5, perRequest: 0 },
  ai_standard: { inputPerMTok: 5, outputPerMTok: 25, perRequest: 0 },
}

export type MarketBudgetSnapshot = {
  marketRef: string
  dailyCapCents: number
  monthlyCapCents: number
  dayKey: string
  daySpentCents: number
  monthKey: string
  monthSpentCents: number
  bufferDays: number
}

export type BudgetReservation = {
  id: string
  marketRef: string
  dayKey: string
  monthKey: string
  stepKind: BudgetStepKind
  reservedCents: number
}

export type ReserveBudgetResult =
  | { ok: true; reservation: BudgetReservation }
  | { ok: false; reason: 'daily_cap' | 'monthly_cap'; remainingDailyCents: number; remainingMonthlyCents: number }

const MAX_ATOMIC_RETRIES = 12
const MAX_RETAINED_DAY_KEYS = 40
const MAX_RETAINED_MONTH_KEYS = 6
const addCents = (a: number, b: number) => Math.max(0, Math.trunc(a + b))

export function utcDayKey(now = new Date()): string {
  return now.toISOString().slice(0, 10)
}

export function utcMonthKey(now = new Date()): string {
  return now.toISOString().slice(0, 7)
}

export function dayPeriodKey(dayKey: string): string {
  return `day:${dayKey}`
}

export function monthPeriodKey(monthKey: string): string {
  return `month:${monthKey}`
}

/**
 * Resolves the authoritative pre-dispatch upper bound in EUR cents:
 * always the larger of the configured gateway price and the caller/step estimate.
 */
export function resolveReservationBoundCents(input: {
  stepKind: BudgetStepKind
  estimateCents?: number | null
  gatewayPriceCents?: number | null
}): number {
  const baseEstimate = STEP_COST_ESTIMATES_CENTS[input.stepKind]
  const baseGateway = STEP_GATEWAY_PRICE_CENTS[input.stepKind]
  const estimate =
    typeof input.estimateCents === 'number' && Number.isFinite(input.estimateCents) && input.estimateCents >= 0
      ? Math.ceil(input.estimateCents)
      : baseEstimate
  const gateway =
    typeof input.gatewayPriceCents === 'number' && Number.isFinite(input.gatewayPriceCents) && input.gatewayPriceCents >= 0
      ? Math.ceil(input.gatewayPriceCents)
      : baseGateway
  return Math.max(baseEstimate, baseGateway, estimate, gateway)
}

/**
 * Pure upper-bound text model cost computation mirroring `@openbase/ai/gateway`'s `estimateTextUsd`
 * with a pessimistic 1:1 USD->EUR ceiling so FX drift can never under-reserve.
 */
export function computeAiTextUpperBoundCents(input: {
  stepKind: 'ai_fast' | 'ai_standard'
  promptChars: number
  maxTokens: number
  reasoningTokens?: number
  pricing?: { inputPerMTok?: number; outputPerMTok?: number; perRequest?: number } | null
}): number {
  const fallback = FALLBACK_AI_PRICING_USD[input.stepKind]
  const p = input.pricing
  const hasCatalogPricing =
    Boolean(p) &&
    ((typeof p?.inputPerMTok === 'number' && p.inputPerMTok > 0) ||
      (typeof p?.outputPerMTok === 'number' && p.outputPerMTok > 0) ||
      (typeof p?.perRequest === 'number' && p.perRequest > 0))
  const inputPerMTok = hasCatalogPricing ? Math.max(0, p!.inputPerMTok ?? 0) : fallback.inputPerMTok
  const outputPerMTok = hasCatalogPricing ? Math.max(0, p!.outputPerMTok ?? 0) : fallback.outputPerMTok
  const perRequest = hasCatalogPricing ? Math.max(0, p!.perRequest ?? 0) : fallback.perRequest

  const inputTokens = Math.ceil(Math.max(0, input.promptChars) / 3)
  const outputTokens = Math.max(0, Math.trunc(input.maxTokens)) + Math.max(0, Math.trunc(input.reasoningTokens ?? 0))
  const usd = (inputPerMTok * inputTokens + outputPerMTok * outputTokens) / 1_000_000 + perRequest
  const gatewayCents = Number.isFinite(usd) && usd > 0 ? Math.ceil(usd * 100) : 0
  return resolveReservationBoundCents({
    stepKind: input.stepKind,
    estimateCents: STEP_COST_ESTIMATES_CENTS[input.stepKind],
    gatewayPriceCents: gatewayCents,
  })
}

/**
 * Reads live catalog pricing (when exposed by `ctx.ai.models`) and returns the
 * authoritative upper bound in EUR cents for a text model call.
 */
export async function estimateAiCallUpperBoundCents(
  ctx: BudgetCtx,
  input: {
    model: string
    stepKind: 'ai_fast' | 'ai_standard'
    system?: string
    prompt?: string
    maxTokens: number
    reasoningTokens?: number
  },
): Promise<number> {
  let pricing: { inputPerMTok?: number; outputPerMTok?: number; perRequest?: number } | null = null
  const modelsFn = (ctx as { ai?: { models?: (q?: { capability?: 'text' }) => Promise<Array<{ id: string; pricing?: { inputPerMTok?: number; outputPerMTok?: number; perRequest?: number } }>> } }).ai?.models
  if (typeof modelsFn === 'function') {
    try {
      const catalog = await modelsFn({ capability: 'text' })
      const entry = catalog.find((m) => m.id === input.model)
      if (entry?.pricing) pricing = entry.pricing
    } catch {
      // Fall back to conservative built-in pricing ceiling.
    }
  }
  const promptChars = (input.system?.length ?? 0) + (input.prompt?.length ?? 0)
  return computeAiTextUpperBoundCents({
    stepKind: input.stepKind,
    promptChars,
    maxTokens: input.maxTokens,
    reasoningTokens: input.reasoningTokens,
    pricing,
  })
}

/** Extracts an explicit numeric `costCents` attached to a gateway error, when present. */
export function extractErrorCostCents(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null
  const direct = (err as { costCents?: unknown }).costCents
  if (typeof direct === 'number' && Number.isFinite(direct) && direct >= 0) {
    return Math.ceil(direct)
  }
  const data = (err as { data?: unknown }).data
  if (data && typeof data === 'object') {
    const nested = (data as { costCents?: unknown }).costCents
    if (typeof nested === 'number' && Number.isFinite(nested) && nested >= 0) {
      return Math.ceil(nested)
    }
  }
  return null
}

function errorCodeOf(err: unknown): string | null {
  if (err instanceof OpenBaseError) return err.code
  if (err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string') {
    return (err as { code: string }).code
  }
  return null
}

/**
 * Settles a market budget reservation after a gateway (`ctx.ai` / `ctx.web`) error:
 * - If the error carries an explicit numeric `costCents`, settles with that exact charge.
 * - Unbilled local refusals (`limit`, `forbidden`, `invalid`) without a charge are released.
 * - Any other failure (including billed errors like `invalid_answer` without `costCents`)
 *   keeps the full upper-bound reservation booked (`uncertain`) rather than deriving charges
 *   from app-wide `ctx.ai.budget()` deltas.
 */
export async function settleGatewayFailure(
  ctx: BudgetCtx,
  reservation: BudgetReservation,
  err: unknown,
  now = new Date(),
): Promise<number> {
  const explicitCost = extractErrorCostCents(err)
  if (explicitCost !== null) {
    return settleMarketBudget(ctx, reservation, { kind: 'settled', actualCents: explicitCost }, now)
  }

  const code = errorCodeOf(err)
  if (code === 'limit' || code === 'forbidden' || code === 'invalid') {
    return settleMarketBudget(ctx, reservation, { kind: 'released' }, now)
  }

  return settleMarketBudget(ctx, reservation, { kind: 'uncertain' }, now)
}

/**
 * Extracts period-keyed spend counters from a `marketBudgets` row, transparently
 * seeding from legacy `dayKey`/`monthKey` columns if `periodCounters` is absent.
 */
export function readPeriodCounters(row: {
  dayKey: string
  daySpentCents: number
  monthKey: string
  monthSpentCents: number
  periodCounters?: Record<string, number> | null
}): Record<string, number> {
  const out: Record<string, number> = {}
  const raw = row.periodCounters
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw)) {
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
        out[k] = Math.trunc(v)
      }
    }
  }
  const dKey = dayPeriodKey(row.dayKey)
  const mKey = monthPeriodKey(row.monthKey)
  if (!(dKey in out) && row.dayKey) {
    out[dKey] = Math.max(0, Math.trunc(row.daySpentCents))
  }
  if (!(mKey in out) && row.monthKey) {
    out[mKey] = Math.max(0, Math.trunc(row.monthSpentCents))
  }
  return out
}

function prunePeriodCounters(
  counters: Record<string, number>,
  keepKeys: readonly string[],
): Record<string, number> {
  const keep = new Set(keepKeys)
  const dayKeys = Object.keys(counters)
    .filter((k) => k.startsWith('day:'))
    .sort()
  const monthKeys = Object.keys(counters)
    .filter((k) => k.startsWith('month:'))
    .sort()
  const retainedDays = new Set(dayKeys.slice(-MAX_RETAINED_DAY_KEYS))
  const retainedMonths = new Set(monthKeys.slice(-MAX_RETAINED_MONTH_KEYS))

  const next: Record<string, number> = {}
  for (const [k, v] of Object.entries(counters)) {
    if (keep.has(k) || retainedDays.has(k) || retainedMonths.has(k)) {
      next[k] = Math.max(0, Math.trunc(v))
    }
  }
  return next
}

/**
 * Pure period lookup: reads spend for `now`'s UTC day and month from period-keyed counters
 * (never mutating or resetting other periods).
 */
export function effectiveSpendFor(
  row: {
    dayKey: string
    daySpentCents: number
    monthKey: string
    monthSpentCents: number
    periodCounters?: Record<string, number> | null
  },
  now = new Date(),
): { dayKey: string; monthKey: string; daySpentCents: number; monthSpentCents: number } {
  const dayKey = utcDayKey(now)
  const monthKey = utcMonthKey(now)
  const counters = readPeriodCounters(row)
  return {
    dayKey,
    monthKey,
    daySpentCents: counters[dayPeriodKey(dayKey)] ?? 0,
    monthSpentCents: counters[monthPeriodKey(monthKey)] ?? 0,
  }
}

/** Pure cap check before committing a reservation. */
export function checkCapAllowance(input: {
  dailyCapCents: number
  monthlyCapCents: number
  daySpentCents: number
  monthSpentCents: number
  amountCents: number
}): { allowed: true } | { allowed: false; reason: 'daily_cap' | 'monthly_cap'; remainingDailyCents: number; remainingMonthlyCents: number } {
  const remainingDailyCents = Math.max(0, input.dailyCapCents - input.daySpentCents)
  const remainingMonthlyCents = Math.max(0, input.monthlyCapCents - input.monthSpentCents)
  if (input.daySpentCents + input.amountCents > input.dailyCapCents) {
    return { allowed: false, reason: 'daily_cap', remainingDailyCents, remainingMonthlyCents }
  }
  if (input.monthSpentCents + input.amountCents > input.monthlyCapCents) {
    return { allowed: false, reason: 'monthly_cap', remainingDailyCents, remainingMonthlyCents }
  }
  return { allowed: true }
}

/**
 * Computes settled cents from a provider's reported `costCents` (when returned)
 * or falls back to the reserved upper bound.
 */
export function settledCentsFrom(reservedCents: number, reportedCostCents?: number | null): number {
  if (typeof reportedCostCents === 'number' && Number.isFinite(reportedCostCents) && reportedCostCents >= 0) {
    return Math.ceil(reportedCostCents)
  }
  return Math.max(0, Math.ceil(reservedCents))
}

function isConflictError(err: unknown): boolean {
  if (err instanceof OpenBaseError) return err.code === 'conflict' || err.status === 409
  if (err && typeof err === 'object') {
    const e = err as { code?: unknown; status?: unknown }
    return e.code === 'conflict' || e.status === 409
  }
  return false
}

function buildBudgetRowPatch(
  row: { dayKey: string; monthKey: string },
  counters: Record<string, number>,
  touchedDayKey: string,
  touchedMonthKey: string,
) {
  const pruned = prunePeriodCounters(counters, [dayPeriodKey(touchedDayKey), monthPeriodKey(touchedMonthKey)])
  // Display mirror columns never regress to an older day/month when a pre-midnight retry commits late.
  const displayDayKey = row.dayKey && row.dayKey > touchedDayKey ? row.dayKey : touchedDayKey
  const displayMonthKey = row.monthKey && row.monthKey > touchedMonthKey ? row.monthKey : touchedMonthKey
  return {
    dayKey: displayDayKey,
    daySpentCents: pruned[dayPeriodKey(displayDayKey)] ?? 0,
    monthKey: displayMonthKey,
    monthSpentCents: pruned[monthPeriodKey(displayMonthKey)] ?? 0,
    periodCounters: pruned,
  }
}

/** Ensures a `marketBudgets` row exists for `marketRef`, racing safely on the unique key. */
export async function ensureMarketBudget(
  ctx: BudgetCtx,
  marketRef: string,
  marketName?: string | null,
  now = new Date(),
) {
  const [existing] = await ctx.db.collection('marketBudgets').list({ where: { marketRef }, limit: 1 })
  if (existing) return existing
  const dayKey = utcDayKey(now)
  const monthKey = utcMonthKey(now)
  try {
    return await ctx.db.collection('marketBudgets').insert({
      marketRef,
      marketName: marketName?.slice(0, 160) ?? null,
      dailyCapCents: DEFAULT_DAILY_CAP_CENTS,
      monthlyCapCents: DEFAULT_MONTHLY_CAP_CENTS,
      dayKey,
      daySpentCents: 0,
      monthKey,
      monthSpentCents: 0,
      periodCounters: { [dayPeriodKey(dayKey)]: 0, [monthPeriodKey(monthKey)]: 0 },
      bufferDays: DEFAULT_BUFFER_DAYS,
    })
  } catch (err) {
    if (!isConflictError(err)) throw err
    const [raced] = await ctx.db.collection('marketBudgets').list({ where: { marketRef }, limit: 1 })
    if (!raced) throw err
    return raced
  }
}

export async function readMarketBudgetSnapshot(
  ctx: BudgetCtx,
  marketRef: string,
  now = new Date(),
): Promise<MarketBudgetSnapshot> {
  const [row] = await ctx.db.collection('marketBudgets').list({ where: { marketRef }, limit: 1 })
  if (!row) {
    return {
      marketRef,
      dailyCapCents: DEFAULT_DAILY_CAP_CENTS,
      monthlyCapCents: DEFAULT_MONTHLY_CAP_CENTS,
      dayKey: utcDayKey(now),
      daySpentCents: 0,
      monthKey: utcMonthKey(now),
      monthSpentCents: 0,
      bufferDays: DEFAULT_BUFFER_DAYS,
    }
  }
  const effective = effectiveSpendFor(row, now)
  return {
    marketRef,
    dailyCapCents: row.dailyCapCents,
    monthlyCapCents: row.monthlyCapCents,
    dayKey: effective.dayKey,
    daySpentCents: effective.daySpentCents,
    monthKey: effective.monthKey,
    monthSpentCents: effective.monthSpentCents,
    bufferDays: row.bufferDays ?? DEFAULT_BUFFER_DAYS,
  }
}

/**
 * Atomically reserves an authoritative upper bound (`max(gatewayPrice, estimate)`)
 * against a market's period-keyed daily (`day:YYYY-MM-DD`) and monthly (`month:YYYY-MM`)
 * EUR caps BEFORE executing a paid step. Uses `ctx.db.atomic` with `expectedVersion` so
 * concurrent reservations serialize and cross-midnight/month-end retries never erase
 * another period's booked spend.
 */
export async function reserveMarketBudget(
  ctx: BudgetCtx,
  input: {
    marketRef: string
    marketName?: string | null
    stepKind: BudgetStepKind
    amountCents?: number
    gatewayPriceCents?: number | null
    runRef?: string | null
    now?: Date
  },
): Promise<ReserveBudgetResult> {
  const now = input.now ?? new Date()
  const dayKey = utcDayKey(now)
  const monthKey = utcMonthKey(now)
  const dKey = dayPeriodKey(dayKey)
  const mKey = monthPeriodKey(monthKey)
  const amountCents = resolveReservationBoundCents({
    stepKind: input.stepKind,
    estimateCents: input.amountCents,
    gatewayPriceCents: input.gatewayPriceCents,
  })

  for (let attempt = 0; attempt < MAX_ATOMIC_RETRIES; attempt++) {
    const row = await ensureMarketBudget(ctx, input.marketRef, input.marketName, now)
    const counters = readPeriodCounters(row)
    const daySpentCents = counters[dKey] ?? 0
    const monthSpentCents = counters[mKey] ?? 0

    const check = checkCapAllowance({
      dailyCapCents: row.dailyCapCents,
      monthlyCapCents: row.monthlyCapCents,
      daySpentCents,
      monthSpentCents,
      amountCents,
    })
    if (!check.allowed) {
      return {
        ok: false,
        reason: check.reason,
        remainingDailyCents: check.remainingDailyCents,
        remainingMonthlyCents: check.remainingMonthlyCents,
      }
    }

    const nextCounters: Record<string, number> = {
      ...counters,
      [dKey]: addCents(daySpentCents, amountCents),
      [mKey]: addCents(monthSpentCents, amountCents),
    }
    const patch = buildBudgetRowPatch(row, nextCounters, dayKey, monthKey)

    try {
      const { results } = await ctx.db.atomic({
        checks: [{ collection: 'marketBudgets', id: row.id, expectedVersion: row.version }],
        operations: [
          {
            op: 'update',
            collection: 'marketBudgets',
            id: row.id,
            expectedVersion: row.version,
            patch,
          },
          {
            op: 'insert',
            collection: 'budgetReservations',
            data: {
              marketRef: input.marketRef,
              dayKey,
              monthKey,
              stepKind: input.stepKind,
              status: 'reserved',
              reservedCents: amountCents,
              actualCents: null,
              runRef: input.runRef?.slice(0, 120) ?? null,
            },
          },
        ],
      })
      const inserted = results[1] as { id: string }
      return {
        ok: true,
        reservation: {
          id: inserted.id,
          marketRef: input.marketRef,
          dayKey,
          monthKey,
          stepKind: input.stepKind,
          reservedCents: amountCents,
        },
      }
    } catch (err) {
      if (!isConflictError(err)) throw err
      // Optimistic lock lost to a concurrent reservation; re-read fresh balance and re-check caps.
    }
  }

  throw new OpenBaseError(409, 'budget_contention', 'Could not reserve market budget due to concurrent updates. Try again.')
}

/**
 * Settles a prior reservation after a paid step completes.
 * - `settled`: adjusts the reservation's own period keys (`day:<dayKey>`, `month:<monthKey>`)
 *   by `actualCents - reservedCents`, so post-midnight settlements never corrupt today's balance.
 * - `uncertain`: keeps the full reservation so ambiguous/timed-out calls never under-count spend.
 * - `released`: refunds the reservation only when the call was definitely never billed (e.g. local refusal).
 */
export async function settleMarketBudget(
  ctx: BudgetCtx,
  reservation: BudgetReservation,
  outcome:
    | { kind: 'settled'; actualCents?: number | null }
    | { kind: 'uncertain' }
    | { kind: 'released' },
  _now = new Date(),
): Promise<number> {
  if (outcome.kind === 'uncertain') {
    await ctx.db
      .collection('budgetReservations')
      .update(reservation.id, { status: 'uncertain', actualCents: reservation.reservedCents })
      .catch(() => null)
    return reservation.reservedCents
  }

  const finalCents =
    outcome.kind === 'released'
      ? 0
      : settledCentsFrom(reservation.reservedCents, outcome.actualCents)
  const delta = finalCents - reservation.reservedCents
  const nextStatus = outcome.kind === 'released' ? 'released' : 'settled'

  if (delta === 0) {
    await ctx.db
      .collection('budgetReservations')
      .update(reservation.id, { status: nextStatus, actualCents: finalCents })
      .catch(() => null)
    return finalCents
  }

  const dKey = dayPeriodKey(reservation.dayKey)
  const mKey = monthPeriodKey(reservation.monthKey)

  for (let attempt = 0; attempt < MAX_ATOMIC_RETRIES; attempt++) {
    const [row] = await ctx.db.collection('marketBudgets').list({ where: { marketRef: reservation.marketRef }, limit: 1 })
    const resRow = await ctx.db.collection('budgetReservations').get(reservation.id)
    if (!row || !resRow) return finalCents
    if (resRow.status !== 'reserved') return resRow.actualCents ?? finalCents

    const counters = readPeriodCounters(row)
    const nextCounters: Record<string, number> = {
      ...counters,
      [dKey]: Math.max(0, (counters[dKey] ?? 0) + delta),
      [mKey]: Math.max(0, (counters[mKey] ?? 0) + delta),
    }
    const patch = buildBudgetRowPatch(row, nextCounters, reservation.dayKey, reservation.monthKey)

    try {
      await ctx.db.atomic({
        checks: [
          { collection: 'marketBudgets', id: row.id, expectedVersion: row.version },
          { collection: 'budgetReservations', id: resRow.id, expectedVersion: resRow.version },
        ],
        operations: [
          {
            op: 'update',
            collection: 'marketBudgets',
            id: row.id,
            expectedVersion: row.version,
            patch,
          },
          {
            op: 'update',
            collection: 'budgetReservations',
            id: resRow.id,
            expectedVersion: resRow.version,
            patch: {
              status: nextStatus,
              actualCents: finalCents,
            },
          },
        ],
      })
      return finalCents
    } catch (err) {
      if (!isConflictError(err)) throw err
    }
  }

  return finalCents
}

export async function setMarketBudgetCaps(
  ctx: BudgetCtx,
  input: {
    marketRef: string
    marketName?: string | null
    dailyCapCents: number
    monthlyCapCents: number
    bufferDays?: number
    now?: Date
  },
): Promise<MarketBudgetSnapshot> {
  const now = input.now ?? new Date()
  const dayKey = utcDayKey(now)
  const monthKey = utcMonthKey(now)
  for (let attempt = 0; attempt < MAX_ATOMIC_RETRIES; attempt++) {
    const row = await ensureMarketBudget(ctx, input.marketRef, input.marketName, now)
    const counters = readPeriodCounters(row)
    const bufferDays = input.bufferDays ?? row.bufferDays ?? DEFAULT_BUFFER_DAYS
    const periodPatch = buildBudgetRowPatch(row, counters, dayKey, monthKey)
    try {
      await ctx.db.atomic({
        checks: [{ collection: 'marketBudgets', id: row.id, expectedVersion: row.version }],
        operations: [
          {
            op: 'update',
            collection: 'marketBudgets',
            id: row.id,
            expectedVersion: row.version,
            patch: {
              marketName: input.marketName?.slice(0, 160) ?? row.marketName ?? null,
              dailyCapCents: input.dailyCapCents,
              monthlyCapCents: input.monthlyCapCents,
              ...periodPatch,
              bufferDays,
            },
          },
        ],
      })
      return {
        marketRef: input.marketRef,
        dailyCapCents: input.dailyCapCents,
        monthlyCapCents: input.monthlyCapCents,
        dayKey,
        daySpentCents: counters[dayPeriodKey(dayKey)] ?? 0,
        monthKey,
        monthSpentCents: counters[monthPeriodKey(monthKey)] ?? 0,
        bufferDays,
      }
    } catch (err) {
      if (!isConflictError(err)) throw err
    }
  }
  return readMarketBudgetSnapshot(ctx, input.marketRef, now)
}

export function formatEurCents(cents: number): string {
  return `€${(cents / 100).toFixed(2)}`
}
