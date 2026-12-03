import { loadCapacity } from './autopilot'
import { ensureConfig } from './pool'
import { DAY_MS } from './scheduler'
import { callContract, listRecords, type Ctx } from './shared'

export const CAPACITY_TIMER = { trigger: 'reportCapacityTick', key: 'capacity' } as const
const FIRST_TOUCH_MIN_SHARE = 0.25

export type MarketCapacityReport = {
  market: string
  mailboxes: number
  firstTouchSlotsPerDay: number
  reported: boolean
}

/** Schedules a coalesced capacity report after mailbox pool changes. */
export async function scheduleCapacityReport(ctx: Ctx, at: Date = new Date()): Promise<void> {
  await ctx.timers.set({ ...CAPACITY_TIMER, at }).catch(() => null)
}

/**
 * Computes active sending mailboxes and daily first-touch slots per market
 * from the shared mailbox capacity pool and follow-ups due in the next 24h,
 * then reports each market to Playbooks via `market@1.reportCapacity`.
 */
export async function reportCapacityForMarkets(ctx: Ctx, now: Date = new Date()): Promise<MarketCapacityReport[]> {
  const nextDayIso = new Date(now.getTime() + DAY_MS).toISOString()
  const [capacity, activeSeqs, dueFollowups, listedMarkets] = await Promise.all([
    loadCapacity(ctx, now),
    ctx.db.collection('sequences').list({ where: { status: 'active' }, limit: 200 }),
    ctx.db.collection('enrollments').list({
      where: {
        status: { in: ['enrolled', 'drafted'] },
        currentStep: { gt: 1 },
        nextStepAt: { lte: nextDayIso },
      },
      limit: 500,
    }),
    listRecords(ctx, 'market@1', { limit: 100 }),
  ])

  const activeSlots = [...capacity.values()].filter((s) => s.eff.cap > 0)
  const activeMailboxes = activeSlots.length
  const totalDailyCap = activeSlots.reduce((sum, s) => sum + s.eff.cap, 0)

  const seqMarket = new Map(activeSeqs.map((s) => [s.id, s.market]))
  const activeMarketsFromHolder = new Set<string>()
  for (const m of listedMarkets.items) {
    if (typeof m.ref === 'string' && m.state !== 'paused') {
      activeMarketsFromHolder.add(m.ref)
    }
  }
  const marketsWithSeq = new Set(activeSeqs.map((s) => s.market))
  // Prefer live active markets from Playbooks so newly activated markets without a sequence yet still receive capacity;
  // fall back to active sequence markets only if market@1 cannot be listed.
  const targetMarkets = activeMarketsFromHolder.size > 0 ? activeMarketsFromHolder : marketsWithSeq
  if (targetMarkets.size === 0) return []

  const followupsByMarket = new Map<string, number>()
  for (const enr of dueFollowups) {
    const market = seqMarket.get(enr.sequence)
    if (!market) continue
    followupsByMarket.set(market, (followupsByMarket.get(market) ?? 0) + 1)
  }

  const shareCount = Math.max(1, targetMarkets.size)
  const capPerMarket = Math.floor(totalDailyCap / shareCount)

  const results: MarketCapacityReport[] = []
  for (const market of targetMarkets) {
    const followups = followupsByMarket.get(market) ?? 0
    const firstTouchSlotsPerDay =
      capPerMarket <= 0 ? 0 : Math.max(capPerMarket - followups, Math.floor(capPerMarket * FIRST_TOUCH_MIN_SHARE))
    const mailboxes = activeMailboxes
    const res = await callContract<{ id: string; reportedAt: string }>(ctx, 'market@1', 'reportCapacity', {
      market,
      mailboxes,
      firstTouchSlotsPerDay,
    }).catch(() => null)
    results.push({
      market,
      mailboxes,
      firstTouchSlotsPerDay,
      reported: Boolean(res),
    })
  }
  if (results.some((r) => r.reported)) {
    const cfg = await ensureConfig(ctx).catch(() => null)
    if (cfg) {
      await ctx.db
        .collection('providerConfig')
        .update(cfg.id, { lastCapacityReportAt: now.toISOString() })
        .catch(() => null)
    }
  }
  return results
}
