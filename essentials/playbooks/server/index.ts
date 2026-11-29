import { f } from '@openbase/app-sdk'
import { createWorker, defineAction, OpenBaseError, widget, type AccessClient } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { CONTACT_BASES, MESSAGE_CHANNELS, OUTCOME_KINDS } from '../shared/contracts'

async function requireStrategistOrAdmin(role: string, access: AccessClient): Promise<void> {
  if (role === 'admin') return
  const me = await access.me()
  if (me.roles.includes('strategist')) return
  throw new OpenBaseError(403, 'forbidden', 'Only a strategist or workspace admin may change GTM playbooks.')
}

function recordIdOf(raw: string): string {
  const trimmed = raw.trim()
  const idx = trimmed.lastIndexOf(':')
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed
}

const upsertMarket = defineAction(
  app,
  {
    effect: 'write',
    description: 'Creates or updates a target market with its legal contact regime, hierarchy, domain, ICP summary and response SLA.',
    input: {
      code: f.string({ required: true, maxLength: 24, label: 'Market code' }),
      name: f.string({ required: true, maxLength: 160, label: 'Market name' }),
      product: f.string({ maxLength: 160, label: 'Product' }),
      language: f.string({ required: true, maxLength: 16, label: 'Language' }),
      timeZone: f.string({ maxLength: 60, label: 'Time zone' }),
      currency: f.string({ maxLength: 8, label: 'Currency' }),
      domain: f.string({ maxLength: 160, label: 'Market domain' }),
      parent: f.string({ maxLength: 100, label: 'Parent market id' }),
      contactBasis: f.enum(CONTACT_BASES, { required: true, label: 'Contact basis' }),
      postalAddress: f.text({ maxLength: 500, label: 'Physical postal address' }),
      icpSummary: f.text({ maxLength: 2_000, label: 'ICP summary' }),
      slaMinutes: f.number({ integer: true, min: 1, max: 10_080, label: 'SLA minutes' }),
    },
  },
  async (input, ctx) => {
    await requireStrategistOrAdmin(ctx.user.role, ctx.access)
    const code = input.code.trim().toUpperCase()
    if (!/^[A-Z0-9_-]{2,24}$/.test(code)) {
      throw new OpenBaseError(400, 'invalid', 'Market code must be 2-24 uppercase letters, digits, hyphens or underscores.')
    }

    const parentRec = input.parent ? await ctx.db.collection('markets').get(recordIdOf(input.parent)) : null
    if (input.parent && !parentRec) {
      throw new OpenBaseError(404, 'not_found', 'Parent market not found.')
    }

    const postal = input.postalAddress?.trim() || parentRec?.postalAddress?.trim() || ''
    if (input.contactBasis === 'opt_out' && postal.length < 10) {
      throw new OpenBaseError(400, 'invalid', 'Opt-out outbound markets require a physical postal address for CAN-SPAM compliance.')
    }
    const [integration] = await ctx.db.collection('integrations').list({ where: { scope: 'workspace' }, limit: 1 })
    const readers = integration?.readers ?? []
    const [existing] = await ctx.db.collection('markets').list({ where: { code }, limit: 1 })
    const values = {
      code,
      name: input.name.trim(),
      product: input.product?.trim() || parentRec?.product || null,
      language: input.language.trim().toLowerCase(),
      timeZone: input.timeZone?.trim() || parentRec?.timeZone || 'America/New_York',
      currency: (input.currency?.trim() || parentRec?.currency || 'USD').toUpperCase(),
      domain: input.domain?.trim().toLowerCase() || parentRec?.domain || null,
      parent: parentRec?.id ?? null,
      contactBasis: input.contactBasis,
      postalAddress: postal || null,
      icpSummary: input.icpSummary?.trim() || parentRec?.icpSummary || null,
      slaMinutes: input.slaMinutes ?? parentRec?.slaMinutes ?? 15,
      readers,
    }
    if (existing) {
      if (existing.id === parentRec?.id) {
        throw new OpenBaseError(400, 'invalid', 'A market cannot be its own parent.')
      }
      const updated = await ctx.db.collection('markets').update(existing.id, values)
      return { market: updated, created: false }
    }
    const created = await ctx.db.collection('markets').insert({ ...values, status: 'active' })
    return { market: created, created: true }
  },
)

const createMessage = defineAction(
  app,
  {
    effect: 'write',
    description: 'Creates a messaging angle hypothesis for a target market with proof-backed claims and objection rebuttals.',
    input: {
      market: f.string({ required: true, maxLength: 100, label: 'Market id' }),
      name: f.string({ required: true, maxLength: 160, label: 'Angle name' }),
      hypothesis: f.text({ required: true, maxLength: 2_000, label: 'Core hypothesis' }),
      icp: f.text({ maxLength: 2_000, label: 'Target segment' }),
      claims: f.text({ maxLength: 4_000, label: 'Proof-backed claims' }),
      objections: f.text({ maxLength: 4_000, label: 'Objection rebuttals' }),
      avoidPhrases: f.text({ maxLength: 1_000, label: 'Phrases to avoid' }),
      activateNow: f.boolean({ label: 'Move straight into testing' }),
    },
  },
  async (input, ctx) => {
    await requireStrategistOrAdmin(ctx.user.role, ctx.access)
    const marketId = recordIdOf(input.market)
    const market = await ctx.db.collection('markets').get(marketId)
    if (!market) throw new OpenBaseError(404, 'not_found', 'Target market not found.')
    const [integration] = await ctx.db.collection('integrations').list({ where: { scope: 'workspace' }, limit: 1 })
    const created = await ctx.db.collection('messages').insert({
      market: market.id,
      name: input.name.trim(),
      hypothesis: input.hypothesis.trim(),
      icp: input.icp?.trim() || null,
      claims: input.claims?.trim() || null,
      objections: input.objections?.trim() || null,
      avoidPhrases: input.avoidPhrases?.trim() || null,
      status: 'draft',
      readers: integration?.readers ?? [],
    })
    if (input.activateNow) {
      const testing = await ctx.db.collection('messages').transition(created.id, 'startTest')
      return { message: testing }
    }
    return { message: created }
  },
)

const recordOutcome = defineAction(
  app,
  {
    effect: 'write',
    description: 'Appends one channel outcome against a messaging angle in the outcomes journal.',
    input: {
      message: f.string({ required: true, maxLength: 200, label: 'Message id' }),
      channel: f.enum(MESSAGE_CHANNELS, { required: true, label: 'Channel' }),
      kind: f.enum(OUTCOME_KINDS, { required: true, label: 'Outcome kind' }),
      note: f.string({ maxLength: 500, label: 'Note' }),
    },
  },
  async (input, ctx) => {
    if (!ctx.user.app) await requireStrategistOrAdmin(ctx.user.role, ctx.access)
    const messageId = recordIdOf(input.message)
    const msg = await ctx.db.collection('messages').get(messageId)
    if (!msg) throw new OpenBaseError(404, 'not_found', 'Messaging angle not found.')
    const entry = await ctx.db.collection('outcomes').insert({
      message: msg.id,
      channel: input.channel,
      kind: input.kind,
      units: 1,
      note: input.note?.trim() || null,
    })
    return { id: msg.id, outcomeId: entry.id }
  },
)

const setBudget = defineAction(
  app,
  {
    effect: 'write',
    description: 'Creates or updates a channel budget allocation for a market and period.',
    input: {
      market: f.string({ required: true, maxLength: 100, label: 'Market id' }),
      channel: f.enum(MESSAGE_CHANNELS, { required: true, label: 'Channel' }),
      period: f.string({ required: true, maxLength: 24, label: 'Period' }),
      plannedAmount: f.number({ required: true, min: 0, label: 'Planned budget' }),
      currency: f.string({ maxLength: 8, label: 'Currency' }),
      notes: f.text({ maxLength: 1_000, label: 'Notes' }),
    },
  },
  async (input, ctx) => {
    await requireStrategistOrAdmin(ctx.user.role, ctx.access)
    const marketId = recordIdOf(input.market)
    const market = await ctx.db.collection('markets').get(marketId)
    if (!market) throw new OpenBaseError(404, 'not_found', 'Target market not found.')
    const period = input.period.trim().toUpperCase()
    const [existing] = await ctx.db.collection('budgets').list({ where: { market: market.id, channel: input.channel, period }, limit: 1 })
    const currency = (input.currency?.trim() || market.currency || 'USD').toUpperCase()
    if (existing) {
      if (existing.status === 'closed') throw new OpenBaseError(409, 'conflict', 'Closed budgets cannot be modified.')
      const updated = await ctx.db.collection('budgets').update(existing.id, {
        plannedAmount: input.plannedAmount,
        currency,
        notes: input.notes?.trim() || null,
      })
      return { budget: updated, created: false }
    }
    const created = await ctx.db.collection('budgets').insert({
      market: market.id,
      channel: input.channel,
      period,
      plannedAmount: input.plannedAmount,
      currency,
      notes: input.notes?.trim() || null,
      status: 'planned',
    })
    return { budget: created, created: true }
  },
)

const logReview = defineAction(
  app,
  {
    effect: 'write',
    description: 'Records the weekly GTM council review with capital allocation and messaging decisions.',
    input: {
      week: f.string({ required: true, maxLength: 20, label: 'ISO week' }),
      summary: f.text({ required: true, maxLength: 4_000, label: 'Performance summary' }),
      decisions: f.text({ required: true, maxLength: 4_000, label: 'Decisions' }),
      topMessage: f.string({ maxLength: 100, label: 'Winning angle id' }),
    },
  },
  async (input, ctx) => {
    await requireStrategistOrAdmin(ctx.user.role, ctx.access)
    const week = input.week.trim().toUpperCase()
    const topMessage = input.topMessage ? recordIdOf(input.topMessage) : null
    const [existing] = await ctx.db.collection('reviews').list({ where: { week }, limit: 1 })
    if (existing) {
      const updated = await ctx.db.collection('reviews').update(existing.id, {
        summary: input.summary.trim(),
        decisions: input.decisions.trim(),
        topMessage,
      })
      return { review: updated, created: false }
    }
    const created = await ctx.db.collection('reviews').insert({
      week,
      summary: input.summary.trim(),
      decisions: input.decisions.trim(),
      topMessage,
      author: ctx.user.id,
    })
    return { review: created, created: true }
  },
)

const grantApps = defineAction(
  app,
  {
    effect: 'write',
    description: 'Grants workspace GTM apps background read access to markets and angles and permission to report outcomes.',
    input: {
      callers: f.apps({ label: 'Apps allowed to report outcomes' }),
      readers: f.apps({ label: 'Apps allowed to read markets and angles' }),
    },
  },
  async (input, ctx) => {
    if (ctx.user.role !== 'admin') throw new OpenBaseError(403, 'forbidden', 'Only a workspace admin may grant background app permissions.')
    const callers = input.callers ?? []
    const readers = input.readers ?? []
    const [existing] = await ctx.db.collection('integrations').list({ where: { scope: 'workspace' }, limit: 1 })
    const integration = existing
      ? await ctx.db.collection('integrations').update(existing.id, { callers, readers })
      : await ctx.db.collection('integrations').insert({ scope: 'workspace', callers, readers })
    const [allMarkets, allMessages] = await Promise.all([
      ctx.db.collection('markets').list({ limit: 200 }),
      ctx.db.collection('messages').list({ limit: 500 }),
    ])
    await Promise.all([
      ...allMarkets.map((m) => ctx.db.collection('markets').update(m.id, { readers })),
      ...allMessages.map((m) => ctx.db.collection('messages').update(m.id, { readers })),
    ])
    return { integration, updatedMarkets: allMarkets.length, updatedMessages: allMessages.length }
  },
)

const cockpitSummary = defineAction(
  app,
  {
    effect: 'read',
    description:
      'Returns active markets, messaging conversion metrics derived from the outcomes journal, approved budgets and capital & trust recommendations.',
    input: {
      marketCode: f.string({ maxLength: 24, label: 'Optional market code filter' }),
    },
  },
  async (input, ctx) => {
    const codeFilter = input.marketCode?.trim().toUpperCase()
    const [marketList, messageList, outcomeList, budgetList, appList, integrationList] = await Promise.all([
      ctx.db.collection('markets').list({ ...(codeFilter ? { where: { code: codeFilter } } : {}), limit: 100 }),
      ctx.db.collection('messages').list({ limit: 200 }),
      ctx.db.collection('outcomes').list({ limit: 1_000 }),
      ctx.db.collection('budgets').list({ limit: 200 }),
      ctx.apps.list(),
      ctx.db.collection('integrations').list({ where: { scope: 'workspace' }, limit: 1 }),
    ])
    const marketIds = new Set(marketList.map((m) => m.id))
    const filteredMessages = messageList.filter((m) => marketIds.has(m.market))
    const statsByMessage = new Map<string, Record<string, number>>()
    for (const o of outcomeList) {
      const bucket = statsByMessage.get(o.message) ?? {}
      bucket[o.kind] = (bucket[o.kind] ?? 0) + o.units
      statsByMessage.set(o.message, bucket)
    }
    const angles = filteredMessages.map((m) => {
      const s = statsByMessage.get(m.id) ?? {}
      const sent = s.sent ?? 0
      const replied = (s.replied ?? 0) + (s.positive_reply ?? 0)
      const positiveReplies = s.positive_reply ?? 0
      const meetings = s.meeting_booked ?? 0
      const won = s.won ?? 0
      const bounced = s.bounced ?? 0
      const unsubscribed = s.unsubscribed ?? 0
      const replyRatePct = sent > 0 ? Math.round((replied / sent) * 1000) / 10 : 0
      const complaints = bounced + unsubscribed
      let recommendation: 'scale' | 'stop' | 'trust_upgrade' | 'keep_testing' = 'keep_testing'
      if (sent >= 10 && (replyRatePct < 2 || complaints >= 3)) {
        recommendation = 'stop'
      } else if (sent >= 2 && positiveReplies >= 1 && complaints === 0 && replyRatePct >= 20) {
        recommendation = m.status === 'scaling' ? 'trust_upgrade' : 'scale'
      }
      return {
        id: m.id,
        market: m.market,
        name: m.name,
        status: m.status,
        sent,
        replied,
        positiveReplies,
        meetings,
        won,
        bounced,
        unsubscribed,
        replyRatePct,
        recommendation,
      }
    })
    const recommendations = angles
      .filter((a) => a.recommendation !== 'keep_testing')
      .map((a) => ({
        angleId: a.id,
        angleName: a.name,
        action: a.recommendation,
        summary:
          a.recommendation === 'scale'
            ? `Promote "${a.name}" to scaling (${a.replyRatePct}% reply rate, 0 complaints).`
            : a.recommendation === 'trust_upgrade'
              ? `"${a.name}" sustains ${a.replyRatePct}% replies with 0 complaints — candidate to promote channel policy from manual to veto_15m.`
              : `Stop "${a.name}" (${a.replyRatePct}% reply rate, ${a.bounced + a.unsubscribed} bounces/opt-outs).`,
      }))
    const approvedBudgetTotal = budgetList
      .filter((b) => marketIds.has(b.market) && b.status === 'approved')
      .reduce((acc, b) => acc + b.plannedAmount, 0)
    const plannedBudgetTotal = budgetList
      .filter((b) => marketIds.has(b.market) && b.status === 'planned')
      .reduce((acc, b) => acc + b.plannedAmount, 0)
    return {
      markets: marketList,
      angles,
      recommendations,
      approvedBudgetTotal,
      plannedBudgetTotal,
      installedApps: appList.map((a) => ({ id: a.id, name: a.name, asks: a.asks })),
      grants: { callers: integrationList[0]?.callers ?? [], readers: integrationList[0]?.readers ?? [] },
      _widget: widget('cockpit', { marketCode: codeFilter ?? null }),
    }
  },
)

export const actions = {
  upsertMarket,
  createMessage,
  recordOutcome,
  setBudget,
  logReview,
  grantApps,
  cockpitSummary,
}

export default createWorker(app, { actions })
