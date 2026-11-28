import { f } from '@openbase/app-sdk'
import {
  createWorker,
  defineAction,
  defineTrigger,
  OpenBaseError,
  widget,
  type AccessClient,
} from '@openbase/app-sdk/server'
import app, { CREATOR_CHANNELS, CREATOR_KINDS, MODEL } from '../openbase.app'

type RawFormatsBridge = {
  call: (
    format: string,
    action: string,
    input: Record<string, unknown>,
    options?: { idempotencyKey?: string },
  ) => Promise<{ status: string; result?: unknown }>
  list: (
    format: string,
    query?: { limit?: number },
  ) => Promise<{ items: Array<Record<string, unknown>>; next: string | null }>
}

async function callContract<T = Record<string, unknown>>(
  formats: unknown,
  contract: string,
  action: string,
  input: Record<string, unknown>,
  options?: { idempotencyKey?: string },
): Promise<T | null> {
  const bridge = formats as RawFormatsBridge
  const res = await bridge.call(contract, action, input, options)
  if (res.status === 'none') return null
  return (res.result ?? null) as T | null
}

async function listContract(formats: unknown, contract: string, limit = 100): Promise<Array<Record<string, unknown>>> {
  const bridge = formats as RawFormatsBridge
  const res = await bridge.list(contract, { limit })
  return res.items ?? []
}

function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase()
}

function normalizeReferralCode(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
}

function safeKey(raw: string): string {
  return raw.replace(/[^A-Za-z0-9._:-]/g, '-').slice(0, 140)
}

function safeJsonParse<T>(raw: string, fallback: T): T {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
  try {
    return JSON.parse(cleaned) as T
  } catch {
    return fallback
  }
}

function hasSponsorDisclosure(caption: string): boolean {
  return /(#ad\b|#sponsored\b|#anzeige\b|#werbung\b|paid partnership|sponsored by)/i.test(caption)
}

async function requirePartnerManagerOrAdmin(userRole: string, access: AccessClient): Promise<void> {
  if (userRole === 'admin' || userRole === 'server') return
  const me = await access.me()
  if (me.isAdmin || me.roles.includes('partnerManager')) return
  throw new OpenBaseError(403, 'forbidden', 'Only Partner & Creator Managers or workspace admins can run this action.')
}

function requireAdminOnly(userRole: string): void {
  if (userRole !== 'admin') {
    throw new OpenBaseError(403, 'forbidden', 'Only workspace admins can configure portal referral settings and webhooks.')
  }
}

const configureCreators = defineAction(
  app,
  {
    effect: 'write',
    description: 'Configures the creator referral landing base URL, default commission rate and referral attribution webhook (admin only).',
    input: {
      referralBaseUrl: f.string({ required: true, maxLength: 500, label: 'Referral landing base URL' }),
      defaultCommissionBps: f.number({ min: 0, max: 5_000, integer: true, label: 'Default referral commission (bps, e.g. 1000 = 10%)' }),
    },
  },
  async (input, ctx) => {
    requireAdminOnly(ctx.user.role)
    const [existing] = await ctx.db.collection('portalConfig').list({ limit: 1 })

    let referralHookId = existing?.referralHookId ?? null
    let referralHookUrl = existing?.referralHookUrl ?? null
    const existingHook = (await ctx.hooks.list({ target: 'referrals' }))[0]
    if (!existingHook || !referralHookUrl) {
      if (existingHook) await ctx.hooks.revoke(existingHook.id)
      const created = await ctx.hooks.create({
        action: 'handleReferralWebhook',
        target: 'referrals',
        name: 'Creator UTM & Referral Attribution',
      })
      referralHookId = created.hook.id
      referralHookUrl = created.url
    }

    const patch = {
      referralBaseUrl: input.referralBaseUrl.trim().replace(/\/$/, ''),
      defaultCommissionBps: input.defaultCommissionBps ?? existing?.defaultCommissionBps ?? 1_000,
      referralHookId,
      referralHookUrl,
    }
    if (existing) {
      await ctx.db.collection('portalConfig').update(existing.id, patch)
    } else {
      await ctx.db.collection('portalConfig').insert(patch)
    }

    return {
      configured: true,
      referralHookUrl: referralHookUrl!,
      defaultCommissionBps: patch.defaultCommissionBps,
    }
  },
)

const enrollCreator = defineAction(
  app,
  {
    effect: 'write',
    description: 'Enrolls a UGC creator, referral affiliate or customer advocate with a unique referral UTM code.',
    input: {
      name: f.string({ required: true, maxLength: 160, label: 'Creator or advocate name' }),
      email: f.string({ required: true, maxLength: 254, label: 'Email address' }),
      handle: f.string({ maxLength: 120, label: 'Social handle / channel slug' }),
      channel: f.enum(CREATOR_CHANNELS, { required: true, label: 'Primary channel' }),
      kind: f.enum(CREATOR_KINDS, { required: true, label: 'Partner type' }),
      referralCode: f.string({ maxLength: 80, label: 'Custom referral UTM code' }),
      accountRef: f.string({ maxLength: 300, label: 'Pipeline customer account ref (account@1)' }),
    },
  },
  async (input, ctx) => {
    await requirePartnerManagerOrAdmin(ctx.user.role, ctx.access)
    const email = normalizeEmail(input.email)
    if (!email.includes('@')) throw new OpenBaseError(400, 'invalid_email', 'Provide a valid email address.')

    const baseCode = normalizeReferralCode(input.referralCode || input.handle || input.name)
    const referralCode = baseCode || `partner-${Date.now().toString(36)}`

    const [existing] = await ctx.db.collection('creators').list({ where: { email }, limit: 1 })
    if (existing) {
      const updated = await ctx.db.collection('creators').update(existing.id, {
        name: input.name.trim(),
        handle: input.handle ?? existing.handle ?? null,
        channel: input.channel,
        kind: input.kind,
        accountRef: input.accountRef ?? existing.accountRef ?? null,
      })
      return { creator: updated, created: false }
    }

    const creator = await ctx.db.collection('creators').insert({
      name: input.name.trim(),
      email,
      handle: input.handle ?? null,
      channel: input.channel,
      kind: input.kind,
      accountRef: input.accountRef ?? null,
      referralCode,
      status: 'invited',
    })

    return { creator, created: true }
  },
)

const issueCreatorPortalToken = defineAction(
  app,
  {
    effect: 'write',
    server: true,
    description: 'Mints a 30-day external Creator Portal session token without consuming a workspace member seat.',
    input: {
      creatorId: f.string({ required: true, maxLength: 120, label: 'Creator ID' }),
    },
  },
  async (input, ctx) => {
    if (ctx.user.role !== 'server') {
      throw new OpenBaseError(403, 'forbidden', 'Portal tokens may only be minted with a server key.')
    }
    const creator = await ctx.db.collection('creators').get(input.creatorId)
    if (!creator) throw new OpenBaseError(404, 'not_found', 'Creator not found.')
    const issued = await ctx.customers.token(creator.id, { days: 30 })
    return { creatorId: creator.id, token: issued.token, expiresAt: issued.expiresAt }
  },
)

const createCreatorBrief = defineAction(
  app,
  {
    effect: 'write',
    description: 'Creates a creator brief or customer case-study invitation grounded in Playbooks messaging and Company Brain truth.',
    input: {
      creatorId: f.string({ required: true, maxLength: 120, label: 'Assigned creator ID' }),
      title: f.string({ required: true, maxLength: 200, label: 'Brief title' }),
      market: f.string({ maxLength: 200, label: 'Playbooks market ref (market@1)' }),
      message: f.string({ maxLength: 200, label: 'Playbooks message ref (message@1)' }),
      talkingPoints: f.text({ maxLength: 3_000, label: 'Talking points (auto-enriched from Brain if omitted)' }),
      prohibitedClaims: f.text({ maxLength: 2_000, label: 'Prohibited claims & compliance guardrails' }),
      payoutMinor: f.number({ required: true, min: 0, integer: true, label: 'Agreed flat fee (minor units)' }),
      currency: f.string({ maxLength: 10, label: 'Currency (default USD)' }),
      rightsMonths: f.number({ min: 1, max: 60, integer: true, label: 'Usage-rights duration (months, default 12)' }),
    },
  },
  async (input, ctx) => {
    await requirePartnerManagerOrAdmin(ctx.user.role, ctx.access)
    const creator = await ctx.db.collection('creators').get(input.creatorId)
    if (!creator) throw new OpenBaseError(404, 'not_found', 'Creator not found.')

    let talkingPoints = input.talkingPoints?.trim() ?? ''
    if (!talkingPoints) {
      const msgRec = input.message ? ((await ctx.formats.get(input.message)) as Record<string, unknown> | null) : null
      const brainRes = await callContract<{ hits?: Array<{ title: string; excerpt?: string }> }>(
        ctx.formats,
        'knowledge@1',
        'search',
        { query: String(msgRec?.name ?? input.title), limit: 3 },
      )
      const brainBullets = (brainRes?.hits ?? []).map((h) => `- ${h.title}: ${h.excerpt ?? ''}`).join('\n')
      talkingPoints = [
        msgRec?.hypothesis ? `Core angle: ${String(msgRec.hypothesis)}` : `Topic: ${input.title}`,
        brainBullets,
      ]
        .filter(Boolean)
        .join('\n')
        .slice(0, 2_900)
    }

    const prohibitedClaims =
      input.prohibitedClaims?.trim() ||
      'Always include #ad or #sponsored disclosure upfront. Do not invent unverified benchmarks or customer logos.'

    const brief = await ctx.db.collection('briefs').insert({
      title: input.title.trim(),
      creator: creator.id,
      market: input.market ?? null,
      message: input.message ?? null,
      talkingPoints,
      prohibitedClaims,
      payoutMinor: input.payoutMinor,
      currency: (input.currency ?? 'USD').toUpperCase().slice(0, 10),
      rightsMonths: input.rightsMonths ?? 12,
      status: 'open',
    })

    await ctx.customers.notify(creator.id, {
      type: 'brief_assigned',
      data: { briefId: brief.id, title: brief.title, payoutMinor: brief.payoutMinor, currency: brief.currency },
    })

    return { brief }
  },
)

const creatorPortalView = defineAction(
  app,
  {
    effect: 'read',
    customer: true,
    description: 'Returns the authenticated external creator profile, referral tracking link, assigned briefs, deliverables and payout ledger.',
    input: {},
  },
  async (_input, ctx) => {
    const customerId = ctx.user.customer?.id
    if (!customerId) throw new OpenBaseError(403, 'forbidden', 'Creator portal session token required.')
    const creator = await ctx.db.collection('creators').get(customerId)
    if (!creator) throw new OpenBaseError(404, 'not_found', 'Creator profile not found.')

    const [cfgList, assignedBriefs, myDeliverables, myPayouts] = await Promise.all([
      ctx.db.collection('portalConfig').list({ limit: 1 }),
      ctx.db.collection('briefs').list({ where: { creator: creator.id }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 30 }),
      ctx.db.collection('deliverables').list({ where: { creator: creator.id }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 30 }),
      ctx.db.collection('payoutLedger').list({ where: { creator: creator.id }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 50 }),
    ])

    const baseUrl = cfgList[0]?.referralBaseUrl ?? 'https://openbase.one'
    const referralUrl = `${baseUrl}?utm_source=creator&utm_medium=${creator.channel}&utm_content=${creator.referralCode}`
    const totalEarnedMinor = myPayouts.reduce((acc, p) => acc + p.amountMinor, 0)

    return {
      creator: {
        id: creator.id,
        name: creator.name,
        channel: creator.channel,
        kind: creator.kind,
        referralCode: creator.referralCode,
        status: creator.status,
      },
      referralUrl,
      briefs: assignedBriefs,
      deliverables: myDeliverables,
      payouts: myPayouts,
      totalEarnedMinor,
    }
  },
)

const creatorSubmitDeliverable = defineAction(
  app,
  {
    effect: 'write',
    customer: true,
    description:
      'Submits a creator video or post draft from the external Creator Portal and runs automated FTC/GDPR #ad disclosure and Company Brain compliance checks.',
    input: {
      briefId: f.string({ required: true, maxLength: 120, label: 'Brief ID' }),
      assetUrl: f.string({ required: true, maxLength: 500, label: 'Video or draft post URL' }),
      captionText: f.text({ required: true, maxLength: 4_000, label: 'Post caption & transcript excerpt' }),
    },
  },
  async (input, ctx) => {
    const customerId = ctx.user.customer?.id
    if (!customerId) throw new OpenBaseError(403, 'forbidden', 'Creator portal session token required.')
    const creator = await ctx.db.collection('creators').get(customerId)
    if (!creator) throw new OpenBaseError(404, 'not_found', 'Creator profile not found.')

    const brief = await ctx.db.collection('briefs').get(input.briefId)
    if (!brief || brief.creator !== creator.id) {
      throw new OpenBaseError(404, 'brief_not_found', 'Brief not found or not assigned to this creator.')
    }

    let pageSnippet = ''
    if (input.assetUrl.startsWith('http')) {
      const readRes = await ctx.web.read({ url: input.assetUrl }).catch(() => null)
      if (readRes?.markdown) pageSnippet = readRes.markdown.slice(0, 1_200)
    }

    const disclosureCheckPassed = hasSponsorDisclosure(input.captionText)
    const aiRes = await ctx.ai.text({
      model: MODEL,
      system: [
        'You review sponsored creator submissions for factual accuracy against the Brain-grounded brief talking points and compliance guardrails.',
        'Flag any unverified claims, prohibited promises, or missing sponsorship transparency.',
        'Return JSON: { complianceScore: number, reviewNotes: string } where complianceScore is 0..100.',
      ].join(' '),
      prompt: JSON.stringify({
        briefTitle: brief.title,
        talkingPoints: brief.talkingPoints,
        prohibitedClaims: brief.prohibitedClaims ?? '',
        disclosureCheckPassed,
        captionText: input.captionText,
        pageSnippet,
      }),
      output: 'json',
      temperature: 0.1,
      maxTokens: 400,
    })

    const parsed = safeJsonParse<{ complianceScore?: number; reviewNotes?: string }>(aiRes.text, {})
    const baseScore = typeof parsed.complianceScore === 'number' ? parsed.complianceScore : 85
    const aiComplianceScore = Math.max(0, Math.min(100, Math.round(disclosureCheckPassed ? baseScore : Math.min(baseScore, 45))))
    const aiReviewNotes = [
      !disclosureCheckPassed ? 'Missing #ad / #sponsored disclosure in caption.' : 'Sponsorship disclosure verified.',
      parsed.reviewNotes ?? '',
    ]
      .filter(Boolean)
      .join(' ')
      .slice(0, 1_900)

    if (creator.status === 'invited') {
      await ctx.db.collection('creators').transition(creator.id, 'activateCreator')
    }
    if (brief.status === 'open' || brief.status === 'revision_requested') {
      await ctx.db.collection('briefs').transition(brief.id, 'markBriefSubmitted')
    }

    const deliverable = await ctx.db.collection('deliverables').insert({
      brief: brief.id,
      creator: creator.id,
      assetUrl: input.assetUrl.trim(),
      captionText: input.captionText.trim(),
      disclosureCheckPassed,
      aiComplianceScore,
      aiReviewNotes,
      rightsExpiresAt: null,
      status: 'submitted',
    })

    return {
      deliverable,
      disclosureCheckPassed,
      aiComplianceScore,
    }
  },
)

const reviewDeliverable = defineAction(
  app,
  {
    effect: 'write',
    description:
      'Approves or rejects a submitted creator deliverable, activates the usage-rights window, records flat-fee payout in payoutLedger and notifies the creator.',
    input: {
      deliverableId: f.string({ required: true, maxLength: 120, label: 'Deliverable ID' }),
      decision: f.enum(['approve', 'reject'], { required: true, label: 'Review decision' }),
      reviewerNote: f.string({ maxLength: 500, label: 'Feedback note to creator' }),
    },
  },
  async (input, ctx) => {
    await requirePartnerManagerOrAdmin(ctx.user.role, ctx.access)
    const deliverable = await ctx.db.collection('deliverables').get(input.deliverableId)
    if (!deliverable) throw new OpenBaseError(404, 'not_found', 'Deliverable not found.')
    const brief = await ctx.db.collection('briefs').get(deliverable.brief)
    if (!brief) throw new OpenBaseError(404, 'not_found', 'Associated brief not found.')

    if (input.decision === 'reject') {
      const rejected = await ctx.db.collection('deliverables').transition(deliverable.id, 'rejectDeliverable')
      if (brief.status === 'submitted') {
        await ctx.db.collection('briefs').transition(brief.id, 'requestBriefRevision')
      }
      await ctx.customers.notify(deliverable.creator, {
        type: 'revision_requested',
        data: { deliverableId: deliverable.id, briefId: brief.id, note: input.reviewerNote ?? '' },
      })
      return { deliverable: rejected, payoutId: null }
    }

    const expires = new Date(Date.now() + brief.rightsMonths * 30 * 24 * 60 * 60 * 1_000).toISOString()
    await ctx.db.collection('deliverables').update(deliverable.id, { rightsExpiresAt: expires })
    const approved = await ctx.db.collection('deliverables').transition(deliverable.id, 'approveDeliverable')
    if (brief.status === 'submitted') {
      await ctx.db.collection('briefs').transition(brief.id, 'approveBrief')
    }

    let payoutId: string | null = null
    if (brief.payoutMinor > 0) {
      const ledgerRow = await ctx.db.collection('payoutLedger').insert({
        creator: deliverable.creator,
        brief: brief.id,
        kind: 'flat_fee',
        amountMinor: brief.payoutMinor,
        currency: brief.currency,
        leadRef: null,
        note: input.reviewerNote?.trim() || `Approved deliverable for "${brief.title}"`,
      })
      payoutId = ledgerRow.id
    }

    if (brief.message) {
      await callContract(ctx.formats, 'message@1', 'recordOutcome', {
        message: brief.message,
        channel: 'creator',
        kind: 'positive_reply',
      })
    }

    await ctx.customers.notify(deliverable.creator, {
      type: 'deliverable_approved',
      data: { deliverableId: deliverable.id, briefId: brief.id, rightsExpiresAt: expires, payoutMinor: brief.payoutMinor },
    })

    return { deliverable: approved, payoutId, rightsExpiresAt: expires }
  },
)

const handleReferralWebhook = defineAction(
  app,
  {
    effect: 'write',
    hook: true,
    description:
      'Captures referral UTM signups and partner conversions via signed webhook, attributes the lead in Pipeline and appends referral commission to payoutLedger.',
    input: {
      target: f.string({ required: true, maxLength: 120, label: 'Webhook target' }),
      payload: f.json({
        label: 'Referral signup payload',
        description: 'JSON payload containing referralCode (or utm_content), email, name, companyName and optional revenueMinor.',
      }),
    },
  },
  async (input, ctx) => {
    const raw = (input.payload && typeof input.payload === 'object' ? input.payload : {}) as Record<string, unknown>
    const rawCode = String(raw.referralCode ?? raw.utm_content ?? '').trim()
    const referralCode = normalizeReferralCode(rawCode)
    const email = raw.email ? normalizeEmail(String(raw.email)) : ''
    if (!referralCode || !email.includes('@')) {
      throw new OpenBaseError(400, 'invalid_referral', 'Referral webhook requires referralCode and valid email.')
    }

    const [creator] = await ctx.db.collection('creators').list({ where: { referralCode }, limit: 1 })
    if (!creator || creator.status === 'archived') {
      throw new OpenBaseError(404, 'creator_not_found', 'Active creator not found for referralCode.')
    }

    const ingested = await callContract<{ id: string; account?: string | null; suppressed: boolean }>(
      ctx.formats,
      'lead@1',
      'ingest',
      {
        email,
        name: String(raw.name ?? email).slice(0, 160),
        ...(raw.companyName ? { companyName: String(raw.companyName).slice(0, 200) } : {}),
        basis: 'inbound',
        source: `creator:${creator.referralCode}`,
      },
      { idempotencyKey: safeKey(`creator-ref:${creator.referralCode}:${email}`) },
    )

    if (ingested?.account) {
      await callContract(
        ctx.formats,
        'account@1',
        'signal',
        {
          account: ingested.account,
          kind: 'creator_referral',
          source: `creator:${creator.referralCode}`,
          weight: 25,
          summary: `Referred via creator ${creator.name} (${creator.channel}).`,
        },
        { idempotencyKey: safeKey(`creator-sig:${creator.referralCode}:${email}`) },
      )
    }

    const [cfg] = await ctx.db.collection('portalConfig').list({ limit: 1 })
    const bps = cfg?.defaultCommissionBps ?? 1_000
    const revenueMinor = Math.max(0, Math.round(Number(raw.revenueMinor ?? 0)))
    const commissionMinor = Math.round((revenueMinor * bps) / 10_000)

    let commissionPayoutId: string | null = null
    if (commissionMinor > 0) {
      const row = await ctx.db.collection('payoutLedger').insert({
        creator: creator.id,
        brief: null,
        kind: 'commission',
        amountMinor: commissionMinor,
        currency: String(raw.currency ?? 'USD').toUpperCase().slice(0, 10),
        leadRef: ingested?.id ?? null,
        note: `Referral commission (${bps / 100}%) for ${email}`,
      })
      commissionPayoutId = row.id
    }

    return {
      ok: true,
      creatorId: creator.id,
      leadRef: ingested?.id ?? null,
      commissionMinor,
      commissionPayoutId,
    }
  },
)

const accountAdvocacyView = defineAction(
  app,
  {
    effect: 'read',
    description: 'Returns customer advocates and case-study briefs linked to a Pipeline account@1 record.',
    input: {
      ref: f.string({ required: true, maxLength: 300, label: 'Account contract ref' }),
    },
  },
  async (input, ctx) => {
    const advocates = await ctx.db.collection('creators').list({
      where: { accountRef: input.ref },
      orderBy: { field: 'createdAt', direction: 'desc' },
      limit: 20,
    })
    return { advocates }
  },
)

const creatorsOverview = defineAction(
  app,
  {
    effect: 'read',
    description: 'Returns active creators and advocates, approved deliverables, active usage-rights count and total payouts.',
    input: {},
  },
  async (_input, ctx) => {
    const [creatorList, deliverableList, ledgerList] = await Promise.all([
      ctx.db.collection('creators').list({ limit: 100 }),
      ctx.db.collection('deliverables').list({ limit: 100 }),
      ctx.db.collection('payoutLedger').list({ limit: 100 }),
    ])

    const nowIso = new Date().toISOString()
    const activeCreatorsCount = creatorList.filter((c) => c.status === 'active' || c.status === 'invited').length
    const advocatesCount = creatorList.filter((c) => c.kind === 'customer_advocate').length
    const approvedDeliverablesCount = deliverableList.filter((d) => d.status === 'approved').length
    const activeRightsCount = deliverableList.filter(
      (d) => d.status === 'approved' && d.rightsExpiresAt && d.rightsExpiresAt > nowIso,
    ).length
    const totalPayoutMinor = ledgerList.reduce((acc, l) => acc + l.amountMinor, 0)

    return {
      activeCreatorsCount,
      advocatesCount,
      approvedDeliverablesCount,
      activeRightsCount,
      totalPayoutMinor,
      _widget: widget('creatorPulse', {}),
    }
  },
)

const onDealWonAdvocacy = defineTrigger(
  app,
  {
    on: { contract: 'deal@1', event: 'won' },
    as: 'actor',
    description:
      'Invites the primary champion of a newly closed-won deal@1 account into Creators as a customer advocate with a customer-story brief.',
  },
  async (event, ctx) => {
    if (event.kind !== 'contract') return
    const deal = (await ctx.formats.get(event.ref)) as Record<string, unknown> | null
    if (!deal) return
    const accountRef = typeof deal.account === 'string' ? deal.account : null
    if (!accountRef) return

    const leads = await listContract(ctx.formats, 'lead@1', 100)
    const accountLeads = leads.filter(
      (l) => l.account === accountRef && l.suppressionState !== 'suppressed' && typeof l.email === 'string',
    )
    const champion =
      accountLeads.find((l) => l.role === 'champion') ??
      accountLeads[0]
    if (!champion || typeof champion.email !== 'string') return

    const email = normalizeEmail(champion.email)
    const [existing] = await ctx.db.collection('creators').list({ where: { email }, limit: 1 })
    if (existing) return

    const name = String(champion.name ?? email).trim().slice(0, 160)
    const referralCode = normalizeReferralCode(`advocate-${name}-${Date.now().toString(36).slice(-4)}`)

    const advocate = await ctx.db.collection('creators').insert({
      name,
      email,
      handle: null,
      channel: 'linkedin',
      kind: 'customer_advocate',
      accountRef,
      referralCode,
      status: 'invited',
    })

    await ctx.db.collection('briefs').insert({
      title: `Customer Story & Reference: ${String(deal.title ?? name).slice(0, 140)}`,
      creator: advocate.id,
      market: typeof deal.market === 'string' ? deal.market : null,
      message: null,
      talkingPoints: 'Share your candid evaluation criteria, deployment experience and measurable outcomes with peers.',
      prohibitedClaims: 'Share authentic first-hand results only.',
      payoutMinor: 0,
      currency: String(deal.currency ?? 'USD').toUpperCase().slice(0, 10),
      rightsMonths: 24,
      status: 'open',
    })
  },
)

export const actions = {
  configureCreators,
  enrollCreator,
  issueCreatorPortalToken,
  createCreatorBrief,
  creatorPortalView,
  creatorSubmitDeliverable,
  reviewDeliverable,
  handleReferralWebhook,
  accountAdvocacyView,
  creatorsOverview,
}

export const triggers = {
  onDealWonAdvocacy,
}

export default createWorker(app, { actions, triggers })
