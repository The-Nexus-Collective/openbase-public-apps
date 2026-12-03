import { loadCapacity, windowOf } from './autopilot'
import { DAY_MS, isWithinBusinessHours, nextWindowOpen, sendGapMs } from './scheduler'
import { workspaceConfig } from './pool'
import { UNMATCHED_RECEIPT_REASON } from './replies'
import type { Ctx } from './shared'

const REPLY_KINDS = [
  'replied',
  'positive_reply',
  'neutral_reply',
  'negative_reply',
  'auto_reply',
  'ooo',
  'bounced',
  'unsubscribed',
  'notification',
] as const

/** Everything the overview shows, computed once on the server: capacity, queue, mailbox health and replies. */
export async function buildOverview(ctx: Ctx, now: Date) {
  const nowIso = now.toISOString()
  const weekAgo = new Date(now.getTime() - 7 * DAY_MS).toISOString()
  const isAdmin = ctx.user.role === 'admin'
  const [cfg, capacity, domainList, sequenceList, upcoming, dueNow, waitingApproval, activeCount, inbound, unmatchedReceipts, adminUnmatchedCount, escalations, warmSent, allTime] = await Promise.all([
    workspaceConfig(ctx),
    loadCapacity(ctx, now),
    ctx.db.collection('domains').list({ limit: 500 }),
    ctx.db.collection('sequences').list({ limit: 200 }),
    ctx.db.collection('enrollments').list({ where: { status: { in: ['enrolled', 'drafted'] } }, orderBy: { field: 'nextStepAt', direction: 'asc' }, limit: 15 }),
    ctx.db.collection('enrollments').count({ status: { in: ['enrolled', 'drafted'] }, nextStepAt: { lte: nowIso } }),
    ctx.db.collection('enrollments').count({ status: 'drafted', lastProposalStatus: 'pending' }),
    ctx.db.collection('enrollments').count({ status: { in: ['enrolled', 'drafted'] } }),
    ctx.db.collection('sendLog').list({ where: { direction: 'inbound' }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 10 }),
    isAdmin
      ? ctx.db
          .collection('inboundReceipts')
          .list({ where: { status: 'unmatched' }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 20 })
          .catch(() => [])
      : Promise.resolve([]),
    isAdmin ? ctx.db.collection('inboundReceipts').count({ status: 'unmatched' }).catch(() => 0) : Promise.resolve<number | null>(null),
    ctx.db.collection('escalations').count({ status: 'open' }),
    ctx.db.collection('warmMessages').count({ status: 'sent' }),
    ctx.db.collection('sendLog').balance({ sum: ['units'], groupBy: ['kind'] }),
  ])
  const unmatchedRepliesCount = isAdmin ? (adminUnmatchedCount ?? 0) : (cfg?.unmatchedRepliesCount ?? 0)
  const week = await ctx.db.collection('sendLog').balance({ sum: ['units'], groupBy: ['kind'], where: { createdAt: { gte: weekAgo } } })
  const byKind = (rows: typeof week, kind: string) => rows.find((r) => r.group.kind === kind)?.count ?? 0
  const seqs = new Map(sequenceList.map((s) => [s.id, s]))

  const mailboxes = [...capacity.values()]
    .sort((a, b) => a.mbx.address.localeCompare(b.mbx.address))
    .map((s) => ({
      id: s.mbx.id,
      address: s.mbx.address,
      senderName: s.mbx.senderName,
      status: s.mbx.status,
      oauthStatus: s.mbx.oauthStatus,
      state: s.eff.state,
      reason: s.eff.reason,
      capToday: s.eff.cap,
      targetCap: s.eff.target,
      rampDay: s.eff.rampDay,
      sentToday: s.sent24h,
      bounceRate7d: Math.round(s.eff.bounceRate7d * 1000) / 10,
      warmupScore: s.mbx.warmupScore ?? null,
      lastSentAt: s.mbx.lastSentAt ?? null,
      lastError: s.mbx.lastError ?? null,
    }))
  const capacityToday = mailboxes.reduce((sum, m) => sum + m.capToday, 0)
  const sentToday = mailboxes.reduce((sum, m) => sum + m.sentToday, 0)
  const remainingDailyCapacity = mailboxes.reduce((sum, m) => sum + Math.max(0, m.capToday - m.sentToday), 0)

  const queue = upcoming.map((e) => {
    const seq = seqs.get(e.sequence)
    const slot = capacity.get(e.mailbox)
    let state: 'waiting_approval' | 'approved' | 'due' | 'scheduled' | 'outside_hours' | 'mailbox_paused' | 'sequence_paused' = 'scheduled'
    let at = e.nextStepAt ?? nowIso
    if (seq && seq.status !== 'active') state = 'sequence_paused'
    else if (e.status === 'drafted' && e.lastProposalStatus === 'pending') state = 'waiting_approval'
    else if (slot && slot.eff.cap <= 0) state = 'mailbox_paused'
    else if (Date.parse(at) <= now.getTime()) {
      state = e.status === 'drafted' && e.lastProposalStatus === 'approved' ? 'approved' : 'due'
      if (seq) {
        const { tz, window } = windowOf(seq)
        if (!isWithinBusinessHours(tz, now, window)) {
          state = 'outside_hours'
          at = nextWindowOpen(tz, now, window).toISOString()
        } else if (slot && slot.eff.cap > 0) {
          at = new Date(Math.max(now.getTime(), slot.lastSentMs + sendGapMs(window, slot.eff.cap))).toISOString()
        }
      }
    }
    return {
      id: e.id,
      recipientName: e.recipientName,
      recipientAddress: e.recipientAddress,
      sequenceId: e.sequence,
      sequenceName: seq?.name ?? 'Sequence',
      step: e.currentStep,
      stepCount: seq?.stepCount ?? e.currentStep,
      state,
      at,
      problem: e.lastError ?? null,
    }
  })

  return {
    autopilot: {
      enabled: cfg?.autopilotEnabled === true,
      lastRunAt: cfg?.lastAutopilotTickAt ?? null,
      lastNote: cfg?.lastAutopilotNote ?? null,
      lastReplyCheckAt: cfg?.lastReplyPollAt ?? null,
    },
    sentToday,
    capacityToday,
    remainingDailyCapacity,
    dueNow,
    waitingApproval,
    activeEnrollmentsCount: activeCount,
    daysToClearQueue: capacityToday > 0 ? Math.ceil(dueNow / capacityToday) : null,
    queue,
    mailboxes,
    replies7d: Object.fromEntries(REPLY_KINDS.map((k) => [k, byKind(week, k)])) as Record<(typeof REPLY_KINDS)[number], number>,
    sent7d: byKind(week, 'sent'),
    recentReplies: inbound.map((l) => ({
      id: l.id,
      recipientAddress: l.recipientAddress,
      kind: l.kind,
      classification: l.classification ?? null,
      sentiment: l.sentiment ?? null,
      classificationReason: l.classificationReason ?? null,
      excerpt: l.excerpt ?? l.subject ?? '',
      at: l.createdAt,
    })),
    unmatchedRepliesCount,
    unmatchedReplies: isAdmin
      ? unmatchedReceipts.map((r) => ({
          id: r.id,
          source: r.source,
          mailboxKey: r.mailboxKey,
          fromEmail: r.fromEmail,
          subject: r.subject ?? null,
          receivedAt: r.receivedAt ?? r.createdAt,
          reason: r.reviewReason ?? UNMATCHED_RECEIPT_REASON,
        }))
      : [],
    domainsCount: domainList.length,
    readyDomainsCount: domainList.filter((d) => d.status === 'ready').length,
    activeMailboxesCount: mailboxes.filter((m) => m.status === 'active').length,
    warmingMailboxesCount: mailboxes.filter((m) => m.status === 'warming').length,
    quarantinedMailboxesCount: mailboxes.filter((m) => m.status === 'quarantined').length,
    activeSequencesCount: sequenceList.filter((s) => s.status === 'active').length,
    totalSent: byKind(allTime, 'sent'),
    totalReplied: byKind(allTime, 'replied') + byKind(allTime, 'positive_reply') + byKind(allTime, 'neutral_reply') + byKind(allTime, 'negative_reply'),
    totalBounces: byKind(allTime, 'bounced'),
    openEscalationsCount: escalations,
    warmSentCount: warmSent,
  }
}
