import { DEFAULT_BUFFER_DAYS, readMarketBudgetSnapshot } from './budget'
import { contracts, FORMAT_PAGE_LIMIT, textOf, type ContractItem } from './contracts'
import type { Ctx, Plan } from './sourcing-pipeline'

export class AllocationReadError extends Error {
  constructor(message: string, readonly causeError?: unknown) {
    super(message)
    this.name = 'AllocationReadError'
  }
}

export const LAPLACE_ALPHA = 1
export const POSITIVE_PRIOR_RATE = 0.005
export const EXPLORE_SAMPLE_THRESHOLD = 100
export const EXPLORE_SHARE = 0.2
export const SEED_POOL_SIZE = 10
export const MAX_ALLOCATION_PER_RUN = 60

export type MarketCapacity = {
  reportedAt: string
  mailboxes: number
  firstTouchSlotsPerDay: number
}

export type DemandMode = 'no_capacity_report' | 'zero_mailboxes' | 'zero_slots' | 'capacity_driven'

export type MarketDemand = {
  mode: DemandMode
  bufferDays: number
  freshPool: number
  targetBuffer: number
  gap: number
  capacity: MarketCapacity | null
}

export type PlanOutcomeInput = {
  planId: string
  messageRef: string | null
  sends: number
  positiveReplies: number
  lastCollectedAt: string | null
}

export type PlanAllocation = {
  planId: string
  weight: number
  goal: number
  lastCollectedAt: string | null
}

/**
 * Laplace-smoothed positive reply rate (ported from Jordan's `experiment.service.ts`).
 * Formula: `(positiveReplies + ALPHA) / (sends + ALPHA / POSITIVE_PRIOR_RATE)`.
 */
export function smoothedPositiveRate(positiveReplies: number, sends: number): number {
  const pos = Math.max(0, positiveReplies)
  const total = Math.max(0, sends)
  return (pos + LAPLACE_ALPHA) / (total + LAPLACE_ALPHA / POSITIVE_PRIOR_RATE)
}

/**
 * Explore/exploit weights across active plans of a market (ported from Jordan's `getStrategyWeights`).
 * - Plans with fewer than `EXPLORE_SAMPLE_THRESHOLD` sends share `EXPLORE_SHARE` equally.
 * - Plans at or above the threshold share `1 - EXPLORE_SHARE` proportionally to their Laplace-smoothed
 *   positive reply rate.
 * - When no outcome data exists (all sends < threshold), all plans receive equal weights `1 / N`.
 */
export function computeExploreExploitWeights(
  plans: readonly Pick<PlanOutcomeInput, 'planId' | 'sends' | 'positiveReplies'>[],
): Map<string, number> {
  const weights = new Map<string, number>()
  if (plans.length === 0) return weights

  const explorers: string[] = []
  const exploit = new Map<string, number>()

  for (const p of plans) {
    const sends = Math.max(0, p.sends)
    if (sends < EXPLORE_SAMPLE_THRESHOLD) {
      explorers.push(p.planId)
    } else {
      exploit.set(p.planId, smoothedPositiveRate(p.positiveReplies, sends))
    }
  }

  const exploitTotal = [...exploit.values()].reduce((acc, v) => acc + v, 0) || 1
  const exploreShare = explorers.length === 0 ? 0 : exploit.size === 0 ? 1 : EXPLORE_SHARE

  for (const id of explorers) {
    weights.set(id, exploreShare / explorers.length)
  }
  for (const [id, rate] of exploit) {
    weights.set(id, ((1 - exploreShare) * rate) / exploitTotal)
  }
  return weights
}

/**
 * Pure demand gap formula distinguishing the three capacity states:
 * 1. `capacity === null` (never reported): only caps / fallbackTarget apply.
 * 2. `capacity.mailboxes === 0`: small bootstrap seed only (`SEED_POOL_SIZE = 10`).
 * 3. `capacity.mailboxes > 0 && capacity.firstTouchSlotsPerDay === 0`: zero sourcing (`gap = 0`).
 * 4. `capacity.mailboxes > 0 && capacity.firstTouchSlotsPerDay > 0`: `slots × bufferDays − freshPool`.
 */
export function computeMarketGap(input: {
  capacity: MarketCapacity | null
  bufferDays?: number
  freshPool: number
  fallbackTarget: number
  seedSize?: number
  maxPerRun?: number
}): MarketDemand {
  const bufferDays = Math.max(1, Math.trunc(input.bufferDays ?? DEFAULT_BUFFER_DAYS))
  const freshPool = Math.max(0, Math.trunc(input.freshPool))
  const seedSize = Math.max(0, Math.trunc(input.seedSize ?? SEED_POOL_SIZE))
  const maxPerRun = Math.max(1, Math.trunc(input.maxPerRun ?? MAX_ALLOCATION_PER_RUN))

  if (!input.capacity) {
    const targetBuffer = Math.max(0, Math.trunc(input.fallbackTarget))
    return {
      mode: 'no_capacity_report',
      bufferDays,
      freshPool,
      targetBuffer,
      gap: Math.min(maxPerRun, Math.max(0, targetBuffer - freshPool)),
      capacity: null,
    }
  }

  const mailboxes = Math.max(0, Math.trunc(input.capacity.mailboxes))
  const slots = Math.max(0, Math.trunc(input.capacity.firstTouchSlotsPerDay))

  if (mailboxes === 0) {
    const gap = Math.min(maxPerRun, Math.max(0, seedSize - freshPool))
    return {
      mode: 'zero_mailboxes',
      bufferDays,
      freshPool,
      targetBuffer: seedSize,
      gap,
      capacity: input.capacity,
    }
  }

  if (slots === 0) {
    return {
      mode: 'zero_slots',
      bufferDays,
      freshPool,
      targetBuffer: 0,
      gap: 0,
      capacity: input.capacity,
    }
  }

  const targetBuffer = slots * bufferDays
  return {
    mode: 'capacity_driven',
    bufferDays,
    freshPool,
    targetBuffer,
    gap: Math.min(maxPerRun, Math.max(0, targetBuffer - freshPool)),
    capacity: input.capacity,
  }
}

function collectedAtMs(iso: string | null): number {
  if (!iso) return 0
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? ms : 0
}

/**
 * Two-pass proportional floor + round-robin remainder handout by `(weight DESC, lastCollectedAt ASC nulls-first)`
 * ported from Jordan's `distributeBudgetByWeight`.
 */
export function distributeGapByWeight(
  plans: readonly PlanOutcomeInput[],
  totalGap: number,
): PlanAllocation[] {
  if (plans.length === 0) return []
  const weights = computeExploreExploitWeights(plans)
  const detail: PlanAllocation[] = plans.map((p) => ({
    planId: p.planId,
    weight: weights.get(p.planId) ?? 1 / plans.length,
    goal: 0,
    lastCollectedAt: p.lastCollectedAt,
  }))
  const budget = Math.max(0, Math.trunc(totalGap))
  if (budget <= 0) return detail

  const totalWeight = detail.reduce((acc, d) => acc + Math.max(0, d.weight), 0)
  if (totalWeight <= 0) {
    for (const d of detail) d.weight = 1 / detail.length
  }
  const denom = detail.reduce((acc, d) => acc + Math.max(0, d.weight), 0) || 1

  let assigned = 0
  for (const d of detail) {
    d.goal = Math.floor((Math.max(0, d.weight) / denom) * budget)
    assigned += d.goal
  }

  let left = budget - assigned
  if (left <= 0) return detail

  const indices = detail
    .map((_, idx) => idx)
    .sort((ai, bi) => {
      const a = detail[ai]!
      const b = detail[bi]!
      if (b.weight !== a.weight) return b.weight - a.weight
      const tDiff = collectedAtMs(a.lastCollectedAt) - collectedAtMs(b.lastCollectedAt)
      if (tDiff !== 0) return tDiff
      return a.planId.localeCompare(b.planId)
    })

  const extras = new Array<number>(detail.length).fill(0)
  while (left > 0) {
    for (const idx of indices) {
      if (left === 0) break
      extras[idx] = (extras[idx] ?? 0) + 1
      left -= 1
    }
  }
  return detail.map((d, idx) => {
    const allocated = d.goal + (extras[idx] ?? 0)
    return { ...d, goal: allocated }
  })
}

/** Parses `capacity` from `market@1.getBriefing` output; returns null when absent or invalid. */
export function parseBriefingCapacity(raw: unknown): MarketCapacity | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const cap = (raw as Record<string, unknown>).capacity
  if (!cap || typeof cap !== 'object' || Array.isArray(cap)) return null
  const c = cap as Record<string, unknown>
  if (
    typeof c.reportedAt !== 'string' ||
    typeof c.mailboxes !== 'number' ||
    !Number.isFinite(c.mailboxes) ||
    typeof c.firstTouchSlotsPerDay !== 'number' ||
    !Number.isFinite(c.firstTouchSlotsPerDay)
  ) {
    return null
  }
  return {
    reportedAt: c.reportedAt,
    mailboxes: Math.max(0, Math.trunc(c.mailboxes)),
    firstTouchSlotsPerDay: Math.max(0, Math.trunc(c.firstTouchSlotsPerDay)),
  }
}

/** Reads `market@1.getBriefing` safely; returns null when Playbooks does not implement it or fails. */
export async function fetchMarketBriefing(
  ctx: Ctx,
  marketRef: string,
): Promise<Record<string, unknown> | null> {
  try {
    const res = await contracts(ctx.formats).call('market@1', 'getBriefing', {
      market: marketRef,
      ensureProfile: false,
    })
    return res.status === 'ok' ? res.result : null
  } catch {
    return null
  }
}

const ACCOUNT_LOOKUP_BATCH = 10
export const MAX_ALLOCATOR_LEAD_PAGES = 4

/**
 * Counts fresh, pitch-ready leads in Pipeline for a market:
 * `state: 'new'`, not suppressed, AND dossier ready (`targetAccount.dossierReady` / `dossierReadyAt` set,
 * or non-empty `lead@2.dossier` when target-account metadata is absent).
 *
 * Pages through `lead@2` (at most `MAX_ALLOCATOR_LEAD_PAGES` pages of 100 = 400 rows,
 * staying inside the gateway's 500-record window) until `targetReady` is reached OR
 * results are exhausted. If the 4-page window is exhausted without reaching `targetReady`
 * while more rows exist (`page.next`), treats the pool as having enough unprocessed leads
 * (returns `targetReady` so this tick does not source more and does not error).
 * Any real read failure throws `AllocationReadError` so the allocation tick aborts.
 */
export async function countFreshDossierReadyLeads(
  ctx: Ctx,
  marketRef: string,
  targetReady = 500,
): Promise<number> {
  const target = Math.max(0, Math.trunc(targetReady))
  if (target === 0) return 0

  const client = contracts(ctx.formats)
  const pageLimit = Math.min(100, FORMAT_PAGE_LIMIT)
  const targetAccountDossierCache = new Map<string, boolean | null>()
  const seenCursors = new Set<string>()
  let cursor: string | null = null
  let fresh = 0
  let pagesFetched = 0

  while (fresh < target && pagesFetched < MAX_ALLOCATOR_LEAD_PAGES) {
    let page: { items: ContractItem[]; next: string | null }
    try {
      page = await client.list('lead@2', {
        where: { market: marketRef },
        state: 'new',
        limit: pageLimit,
        ...(cursor ? { cursor } : {}),
      })
    } catch (err) {
      throw new AllocationReadError('Failed to list Pipeline leads while counting fresh pool.', err)
    }
    pagesFetched += 1

    const activeLeads = page.items.filter((l) => l.suppression !== 'suppressed')

    // Pre-fetch uncached target accounts referenced by active leads on this page in bounded parallel batches.
    const uncachedTargetAccountRefs = [
      ...new Set(
        activeLeads
          .map((l) => textOf(l.targetAccount))
          .filter((ref): ref is string => ref !== null && !targetAccountDossierCache.has(ref)),
      ),
    ]
    for (let i = 0; i < uncachedTargetAccountRefs.length; i += ACCOUNT_LOOKUP_BATCH) {
      const batch = uncachedTargetAccountRefs.slice(i, i + ACCOUNT_LOOKUP_BATCH)
      const targetAccounts = await Promise.all(
        batch.map(async (ref) => {
          try {
            return await client.get(ref)
          } catch (err) {
            throw new AllocationReadError('Failed to read Pipeline target account while counting fresh pool.', err)
          }
        }),
      )
      for (let j = 0; j < batch.length; j += 1) {
        const ref = batch[j]!
        const ta = targetAccounts[j] ?? null
        targetAccountDossierCache.set(ref, ta ? ta.dossierReady === true || textOf(ta.dossierReadyAt) !== null : null)
      }
    }

    for (const lead of activeLeads) {
      if (fresh >= target) break
      const targetAccountRef = textOf(lead.targetAccount)
      const targetAccountReady = targetAccountRef ? targetAccountDossierCache.get(targetAccountRef) : null
      if (targetAccountReady === true) {
        fresh += 1
        continue
      }
      // Target account has no dossierReady/dossierReadyAt (or record absent): check lead@2.dossier.
      let res: Awaited<ReturnType<typeof client.call>>
      try {
        res = await client.call('lead@2', 'dossier', { lead: lead.ref })
      } catch (err) {
        throw new AllocationReadError('Failed to read lead dossier while counting fresh pool.', err)
      }
      if (res.status === 'ok') {
        const facts = Array.isArray(res.result.facts) ? res.result.facts : []
        if (facts.length > 0) fresh += 1
      }
    }

    if (fresh >= target || !page.next) break
    if (pagesFetched >= MAX_ALLOCATOR_LEAD_PAGES) {
      return target
    }
    if (seenCursors.has(page.next)) {
      throw new AllocationReadError('Repeated pagination cursor while counting fresh Pipeline leads.')
    }
    seenCursors.add(page.next)
    cursor = page.next
  }

  return fresh
}

function outcomeCountsFromMessage(msg: ContractItem | null): { sends: number; positiveReplies: number } {
  if (!msg) return { sends: 0, positiveReplies: 0 }
  const extra = msg.extra && typeof msg.extra === 'object' ? (msg.extra as Record<string, unknown>) : {}
  const num = (v: unknown): number => {
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return Math.trunc(v)
    if (v && typeof v === 'object' && 'value' in v && typeof (v as { value?: unknown }).value === 'number') {
      return Math.max(0, Math.trunc((v as { value: number }).value))
    }
    return 0
  }
  const sends = num(msg.sends ?? extra.sends)
  const positiveReplies = num(msg.positiveReplies ?? extra.positiveReplies)
  return { sends, positiveReplies }
}

/**
 * Computes the market-level demand gap and this plan's explore/exploit share for a run.
 */
export async function computePlanAllocation(
  ctx: Ctx,
  plan: Plan,
): Promise<{
  demand: MarketDemand
  planGoal: number
  allocations: PlanAllocation[]
  briefing: Record<string, unknown> | null
}> {
  const [briefing, budgetSnap, marketPlans] = await Promise.all([
    fetchMarketBriefing(ctx, plan.marketRef),
    readMarketBudgetSnapshot(ctx, plan.marketRef),
    ctx.db.collection('sourcingPlans').list({ where: { marketRef: plan.marketRef }, limit: 100 }),
  ])

  const capacity = parseBriefingCapacity(briefing)
  const activePlans = marketPlans.filter((p) => p.status === 'active' && Boolean(p.messageRef))
  const participating = activePlans.some((p) => p.id === plan.id) ? activePlans : [...activePlans, plan]
  const fallbackTarget = participating.reduce((sum, p) => sum + p.dailyTarget, 0)

  const targetToCount = !capacity
    ? fallbackTarget
    : capacity.mailboxes === 0
      ? SEED_POOL_SIZE
      : capacity.firstTouchSlotsPerDay === 0
        ? 0
        : capacity.firstTouchSlotsPerDay * budgetSnap.bufferDays
  const freshPool = await countFreshDossierReadyLeads(ctx, plan.marketRef, targetToCount)

  const demand = computeMarketGap({
    capacity,
    bufferDays: budgetSnap.bufferDays,
    freshPool,
    fallbackTarget,
  })

  if (demand.gap <= 0) {
    return {
      demand,
      planGoal: 0,
      allocations: participating.map((p) => ({
        planId: p.id,
        weight: 1 / Math.max(1, participating.length),
        goal: 0,
        lastCollectedAt: p.lastCollectedAt ?? null,
      })),
      briefing,
    }
  }

  const client = contracts(ctx.formats)
  const outcomeInputs: PlanOutcomeInput[] = await Promise.all(
    participating.map(async (p) => {
      const msg = p.messageRef ? await client.get(p.messageRef).catch(() => null) : null
      const counts = outcomeCountsFromMessage(msg)
      return {
        planId: p.id,
        messageRef: p.messageRef ?? null,
        sends: counts.sends,
        positiveReplies: counts.positiveReplies,
        lastCollectedAt: p.lastCollectedAt ?? null,
      }
    }),
  )

  const allocations = distributeGapByWeight(outcomeInputs, demand.gap)
  const mine = allocations.find((a) => a.planId === plan.id)
  return {
    demand,
    planGoal: mine?.goal ?? 0,
    allocations,
    briefing,
  }
}
