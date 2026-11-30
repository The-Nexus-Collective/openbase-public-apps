import { f, type TriggerEvent } from '@openbase/app-sdk'
import {
  createWorker,
  defineAction,
  defineTrigger,
  OpenBaseError,
  widget,
  type AccessClient,
  type ActionContext,
} from '@openbase/app-sdk/server'
import app, {
  DEAL_STATUSES,
  MODEL,
  ROOM_BUYER_ROLES,
  SIGNATURE_STATUSES,
  SUPPRESSION_REASONS,
  TOUCH_KINDS,
  TRUST_LEVELS,
} from '../openbase.app'
import { ACCOUNT_TIERS, BUYING_ROLES, LEAD_BASES, MESSAGE_CHANNELS, STAGE_TYPES } from '../shared/contracts'
import { parseCsv } from './csv'

type AppCollections = typeof app.collections

const FREE_MAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'yahoo.com',
  'icloud.com',
  'proton.me',
  'protonmail.com',
])

type RawFormatsBridge = {
  call: (
    format: string,
    action: string,
    input: Record<string, unknown>,
    options?: { idempotencyKey?: string },
  ) => Promise<{ status: string; result?: unknown }>
}

async function callContract<T>(
  formats: unknown,
  format: string,
  action: string,
  input: Record<string, unknown>,
  options?: { idempotencyKey?: string },
): Promise<T | null> {
  const bridge = formats as RawFormatsBridge
  const res = await bridge
    .call(format, action, input, options)
    .catch((): { status: string; result?: unknown } => ({ status: 'none' }))
  if (res.status === 'none') return null
  return (res.result ?? null) as T | null
}

function safeJsonParse<T>(raw: string): T | null {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '')
  try {
    return JSON.parse(cleaned) as T
  } catch {
    return null
  }
}

const TOUCH_POINTS: Record<(typeof TOUCH_KINDS)[number], number> = {
  sent: 2,
  replied: 20,
  positive_reply: 45,
  ooo: 1,
  bounced: -50,
  unsubscribed: -100,
  meeting_booked: 70,
  note: 3,
}

function normalizeEmail(raw: string): string {
  const email = raw.trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new OpenBaseError(400, 'invalid_email', 'Work email address is invalid.')
  }
  return email
}

function normalizeDomain(raw: string | undefined, fallbackEmail?: string): string | undefined {
  const candidate = raw?.trim().toLowerCase() || fallbackEmail?.split('@')[1]?.toLowerCase()
  if (!candidate) return undefined
  return candidate
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .split('/')[0]!
    .split(':')[0]!
    .trim()
}

function recordIdOf(raw: string): string {
  const trimmed = raw.trim()
  const idx = trimmed.lastIndexOf(':')
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed
}

async function requireAdmin(role: string, access: AccessClient): Promise<void> {
  if (role === 'admin') return
  const me = await access.me()
  if (!me.isAdmin) {
    throw new OpenBaseError(403, 'forbidden', 'Only workspace admins can manage Pipeline integrations and trust policies.')
  }
}

/** Lead bases that count as consent where a market requires it; cold contacts (opt_out, legitimate_interest) do not. */
const CONSENTED_BASES = new Set<string>(['consent', 'inbound', 'customer'])

async function requireRepOrApp(ctx: ActionContext<AppCollections>): Promise<void> {
  if (ctx.user.app || ctx.user.role === 'admin') return
  const me = await ctx.access.me()
  if (!me.isAdmin && !me.roles.includes('rep')) {
    throw new OpenBaseError(403, 'forbidden', 'Only Account Executives or authorized GTM apps can mutate Pipeline records.')
  }
}

async function readWorkspaceReaders(ctx: ActionContext<AppCollections>): Promise<string[]> {
  const rows = await ctx.db.collection('integrations').list({ where: { scope: 'workspace' }, limit: 1 })
  return rows[0]?.readers ?? []
}

async function findSuppression(
  ctx: ActionContext<AppCollections>,
  email: string,
): Promise<{ suppressed: boolean; reason: (typeof SUPPRESSION_REASONS)[number] | null }> {
  const normalized = normalizeEmail(email)
  const domain = normalizeDomain(undefined, normalized)
  const direct = await ctx.db.collection('suppressions').list({ where: { targetKey: normalized }, limit: 1 })
  if (direct[0]) return { suppressed: true, reason: direct[0].reason }
  if (domain) {
    const domainHit = await ctx.db.collection('suppressions').list({ where: { targetKey: domain }, limit: 1 })
    if (domainHit[0]) return { suppressed: true, reason: domainHit[0].reason }
  }
  return { suppressed: false, reason: null }
}

async function computeMarketSlaDue(ctx: ActionContext<AppCollections>, marketRef: string | null | undefined): Promise<string> {
  let slaMinutes = 15
  if (marketRef) {
    const market = (await ctx.formats.get(marketRef).catch(() => null)) as Record<string, unknown> | null
    const raw = Number(market?.slaMinutes)
    if (Number.isFinite(raw) && raw >= 1) slaMinutes = raw
  }
  return new Date(Date.now() + slaMinutes * 60_000).toISOString()
}

async function appendStageTransition(
  ctx: ActionContext<AppCollections>,
  params: { entityKind: 'lead' | 'deal'; entityRef: string; fromStage: string; toStage: string; note?: string },
): Promise<void> {
  if (params.fromStage === params.toStage) return
  const prior = await ctx.db
    .collection('stageHistory')
    .list({
      where: { entityKind: params.entityKind, entityRef: params.entityRef },
      orderBy: { field: 'createdAt', direction: 'desc' },
      limit: 1,
    })
  const lastAt = prior[0]?.createdAt ? Date.parse(prior[0].createdAt) : Date.now()
  const dwellMinutes = Math.max(0, Math.round((Date.now() - lastAt) / 60_000))
  await ctx.db.collection('stageHistory').insert({
    entityKind: params.entityKind,
    entityRef: params.entityRef,
    fromStage: params.fromStage,
    toStage: params.toStage,
    dwellMinutes,
    note: params.note ?? null,
  })
}

async function recomputeAccountIntent(ctx: ActionContext<AppCollections>, accountId: string): Promise<number> {
  const signalRows = await ctx.db.collection('signals').list({ where: { account: accountId }, limit: 500 })
  const intentScore = signalRows.reduce((acc, s) => acc + (s.weight ?? 0), 0)
  await ctx.db.collection('accounts').update(accountId, { intentScore })
  return intentScore
}

async function recomputeLeadScore(ctx: ActionContext<AppCollections>, leadId: string): Promise<{ score: number; reasons: string }> {
  const lead = await ctx.db.collection('leads').get(leadId)
  if (!lead) return { score: 0, reasons: 'Lead missing' }
  const touchRows = await ctx.db.collection('touches').list({ where: { lead: leadId }, limit: 500 })
  const touchScore = touchRows.reduce((acc, t) => acc + (t.points ?? 0), 0)
  let accountIntent = 0
  if (lead.account) {
    const account = await ctx.db.collection('accounts').get(lead.account)
    accountIntent = account?.intentScore ?? 0
  }
  const score = Math.max(-100, Math.min(1_000, touchScore + accountIntent))
  const reasons = [
    `touches: ${touchScore >= 0 ? `+${touchScore}` : touchScore}`,
    `account intent: ${accountIntent >= 0 ? `+${accountIntent}` : accountIntent}`,
  ].join(' · ')
  await ctx.db.collection('leads').update(leadId, { score, scoreReasons: reasons })
  return { score, reasons }
}

const grantApps = defineAction(
  app,
  {
    effect: 'write',
    description: 'Grants OpenGTM apps background read access to accounts, leads and deals and permission to invoke contract actions.',
    input: {
      callers: f.apps({ label: 'Allowed callers' }),
      readers: f.apps({ label: 'Allowed readers' }),
    },
  },
  async (input, ctx) => {
    await requireAdmin(ctx.user.role, ctx.access)
    const callers = Array.from(new Set((input.callers ?? []).map((c) => c.trim()).filter(Boolean)))
    const readers = Array.from(new Set((input.readers ?? []).map((r) => r.trim()).filter(Boolean)))
    const existing = await ctx.db.collection('integrations').list({ where: { scope: 'workspace' }, limit: 1 })
    if (existing[0]) {
      await ctx.db.collection('integrations').update(existing[0].id, { callers, readers })
    } else {
      await ctx.db.collection('integrations').insert({ scope: 'workspace', callers, readers })
    }

    const [accts, leadRows, dealRows] = await Promise.all([
      ctx.db.collection('accounts').list({ limit: 500 }),
      ctx.db.collection('leads').list({ limit: 500 }),
      ctx.db.collection('deals').list({ limit: 500 }),
    ])
    for (const row of accts) await ctx.db.collection('accounts').update(row.id, { readers })
    for (const row of leadRows) await ctx.db.collection('leads').update(row.id, { readers })
    for (const row of dealRows) await ctx.db.collection('deals').update(row.id, { readers })

    return { callers, readers }
  },
)

const PIPELINE_CONTRACTS = ['account@1', 'lead@1', 'deal@1']

const appAccessChoices = defineAction(
  app,
  {
    effect: 'read',
    description:
      'Lists the workspace apps that may be allowed to read accounts, leads and deals and to send proposals, which of them use these contracts, the current grants, and the proposal kinds the approval queue has seen.',
    input: {},
  },
  async (_input, ctx) => {
    const [workspaceApps, integration, proposalRows, policyRows] = await Promise.all([
      ctx.apps.list().catch(() => []),
      ctx.db.collection('integrations').list({ where: { scope: 'workspace' }, limit: 1 }),
      ctx.db.collection('proposals').list({ orderBy: { field: 'createdAt', direction: 'desc' }, limit: 500 }),
      ctx.db.collection('policies').list({ limit: 200 }),
    ])
    const callers = integration[0]?.callers ?? []
    const readers = integration[0]?.readers ?? []
    const apps = workspaceApps
      .map((a) => ({ id: a.id, name: a.name, usesPipeline: a.asks.some((k) => PIPELINE_CONTRACTS.includes(k)) }))
      .sort((a, b) => Number(b.usesPipeline) - Number(a.usesPipeline) || a.name.localeCompare(b.name))
    const ungranted = apps.filter((a) => a.usesPipeline && (!callers.includes(a.id) || !readers.includes(a.id)))
    const kinds = new Map<string, string[]>()
    for (const row of [...proposalRows, ...policyRows]) {
      const channels = kinds.get(row.kind) ?? []
      if (!channels.includes(row.channel)) channels.push(row.channel)
      kinds.set(row.kind, channels)
    }
    return {
      apps,
      callers,
      readers,
      ungranted: ungranted.map((a) => ({ id: a.id, name: a.name })),
      proposalKinds: [...kinds.entries()].map(([kind, channels]) => ({ kind, channels })).sort((a, b) => a.kind.localeCompare(b.kind)),
    }
  },
)

const setPolicy = defineAction(
  app,
  {
    effect: 'write',
    description: 'Configures the trust level (manual, veto_15m, auto) and daily cap for a channel and proposal kind.',
    input: {
      channel: f.enum(MESSAGE_CHANNELS, { required: true }),
      kind: f.string({ required: true, maxLength: 80 }),
      trustLevel: f.enum(TRUST_LEVELS, { required: true }),
      dailyCap: f.number({ required: true, integer: true, min: 1, max: 5_000 }),
    },
  },
  async (input, ctx) => {
    await requireAdmin(ctx.user.role, ctx.access)
    const kind = input.kind.trim()
    const existing = await ctx.db.collection('policies').list({ where: { channel: input.channel, kind }, limit: 1 })
    if (existing[0]) {
      return await ctx.db.collection('policies').update(existing[0].id, {
        trustLevel: input.trustLevel,
        dailyCap: input.dailyCap,
      })
    }
    return await ctx.db.collection('policies').insert({
      channel: input.channel,
      kind,
      trustLevel: input.trustLevel,
      dailyCap: input.dailyCap,
    })
  },
)

const upsertAccount = defineAction(
  app,
  {
    effect: 'write',
    description: 'Finds an account by normalized domain or creates it when none exists yet.',
    input: {
      name: f.string({ required: true, maxLength: 200 }),
      domain: f.string({ required: true, maxLength: 253 }),
      website: f.string({ maxLength: 500 }),
      market: f.string({ maxLength: 300 }),
      tier: f.enum(ACCOUNT_TIERS),
      industry: f.string({ maxLength: 120 }),
      employeeRange: f.string({ maxLength: 60 }),
      country: f.string({ maxLength: 10 }),
      summary: f.text({ maxLength: 2_000 }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const domain = normalizeDomain(input.domain)
    if (!domain || !domain.includes('.')) {
      throw new OpenBaseError(400, 'invalid_domain', 'Account domain must be a valid hostname.')
    }
    const readers = await readWorkspaceReaders(ctx)
    const existing = await ctx.db.collection('accounts').list({ where: { domain }, limit: 1 })
    if (existing[0]) {
      const updated = await ctx.db.collection('accounts').update(existing[0].id, {
        name: input.name.trim() || existing[0].name,
        website: input.website?.trim() || existing[0].website || `https://${domain}`,
        market: input.market ?? existing[0].market ?? null,
        tier: input.tier ?? existing[0].tier ?? null,
        industry: input.industry?.trim() || existing[0].industry || null,
        employeeRange: input.employeeRange?.trim() || existing[0].employeeRange || null,
        country: input.country?.trim().toUpperCase() || existing[0].country || null,
        summary: input.summary?.trim() || existing[0].summary || null,
        readers,
      })
      return { id: updated.id, accountId: updated.id, created: false }
    }
    const created = await ctx.db.collection('accounts').insert({
      name: input.name.trim(),
      domain,
      website: input.website?.trim() || `https://${domain}`,
      market: input.market ?? null,
      owner: ctx.user.app ? null : ctx.user.id,
      tier: input.tier ?? 'tier_2',
      industry: input.industry?.trim() || null,
      employeeRange: input.employeeRange?.trim() || null,
      country: input.country?.trim().toUpperCase() || null,
      intentScore: 0,
      summary: input.summary?.trim() || null,
      status: 'prospect',
      readers,
    })
    return { id: created.id, accountId: created.id, created: true }
  },
)

const signalAccount = defineAction(
  app,
  {
    effect: 'write',
    description: 'Appends a buying or product signal to the account journal and recalculates its derived intent score.',
    input: {
      account: f.string({ required: true }),
      kind: f.string({ required: true, maxLength: 80 }),
      source: f.string({ required: true, maxLength: 80 }),
      weight: f.number({ required: true, min: -100, max: 100 }),
      summary: f.text({ required: true, maxLength: 1_000 }),
      sourceUrl: f.string({ maxLength: 500 }),
      url: f.string({ maxLength: 500 }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const rawId = recordIdOf(input.account)
    const account = await ctx.db.collection('accounts').get(rawId)
    if (!account) throw new OpenBaseError(404, 'not_found', 'Account not found.')

    const sig = await ctx.db.collection('signals').insert({
      account: account.id,
      kind: input.kind.trim(),
      source: input.source.trim(),
      weight: input.weight,
      summary: input.summary.trim(),
      sourceUrl: input.sourceUrl?.trim() || input.url?.trim() || null,
    })

    const intentScore = await recomputeAccountIntent(ctx, account.id)
    const current = await ctx.db.collection('accounts').get(account.id)
    if (current) {
      if ((current.status === 'prospect' || current.status === 'signaled') && intentScore >= 50) {
        await ctx.db.collection('accounts').transition(account.id, 'qualifyAccount')
      } else if (current.status === 'prospect' && intentScore >= 15) {
        await ctx.db.collection('accounts').transition(account.id, 'markSignaled')
      }
    }
    const accountLeads = await ctx.db.collection('leads').list({ where: { account: account.id }, limit: 200 })
    for (const l of accountLeads) {
      await recomputeLeadScore(ctx, l.id)
    }
    return { id: sig.id, intentScore }
  },
)

const recordFact = defineAction(
  app,
  {
    effect: 'write',
    description: 'Appends a verified enrichment fact with provenance and confidence to the facts journal.',
    input: {
      account: f.string({ required: true }),
      lead: f.string(),
      factKey: f.string({ required: true, maxLength: 80 }),
      factValue: f.text({ required: true, maxLength: 1_000 }),
      source: f.string({ required: true, maxLength: 120 }),
      confidence: f.number({ required: true, integer: true, min: 0, max: 100 }),
      evidenceUrl: f.string({ maxLength: 500 }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const accountId = recordIdOf(input.account)
    const account = await ctx.db.collection('accounts').get(accountId)
    if (!account) throw new OpenBaseError(404, 'not_found', 'Account not found.')
    const leadId = input.lead ? recordIdOf(input.lead) : null
    const fact = await ctx.db.collection('facts').insert({
      account: account.id,
      lead: leadId,
      factKey: input.factKey.trim(),
      factValue: input.factValue.trim(),
      source: input.source.trim(),
      confidence: input.confidence,
      evidenceUrl: input.evidenceUrl?.trim() || null,
    })
    return { id: fact.id }
  },
)

async function ingestOneLead(
  ctx: ActionContext<AppCollections>,
  input: {
    email: string
    name: string
    companyName?: string | null
    domain?: string | null
    market?: string | null
    jobTitle?: string | null
    role?: (typeof BUYING_ROLES)[number] | null
    linkedinUrl?: string | null
    basis?: (typeof LEAD_BASES)[number] | null
    source?: string | null
    clickId?: string | null
    clickNetwork?: string | null
  },
): Promise<{ id: string; leadId: string; account: string | null; suppressed: boolean; created: boolean }> {
  const contactEmail = normalizeEmail(input.email)
  const domain = normalizeDomain(input.domain ?? undefined, contactEmail)
  const readers = await readWorkspaceReaders(ctx)

  let accountId: string | null = null
  if (domain && domain.includes('.') && !FREE_MAIL_DOMAINS.has(domain)) {
    const existingAcct = await ctx.db.collection('accounts').list({ where: { domain }, limit: 1 })
    if (existingAcct[0]) {
      accountId = existingAcct[0].id
    } else {
      const createdAcct = await ctx.db.collection('accounts').insert({
        name: input.companyName?.trim() || domain,
        domain,
        website: `https://${domain}`,
        market: input.market ?? null,
        owner: ctx.user.app ? null : ctx.user.id,
        tier: 'tier_2',
        intentScore: 0,
        status: 'prospect',
        readers,
      })
      accountId = createdAcct.id
    }
  }

  const sup = await findSuppression(ctx, contactEmail)
  const existing = await ctx.db.collection('leads').list({ where: { contactEmail }, limit: 1 })
  if (existing[0]) {
    const updated = await ctx.db.collection('leads').update(existing[0].id, {
      name: input.name.trim() || existing[0].name,
      account: accountId ?? existing[0].account ?? null,
      market: input.market ?? existing[0].market ?? null,
      jobTitle: input.jobTitle?.trim() || existing[0].jobTitle || null,
      role: input.role ?? existing[0].role ?? null,
      linkedinUrl: input.linkedinUrl?.trim() || existing[0].linkedinUrl || null,
      basis: input.basis ?? existing[0].basis,
      clickId: input.clickId?.trim() || existing[0].clickId || null,
      clickNetwork: input.clickNetwork?.trim() || existing[0].clickNetwork || null,
      suppressionState: sup.suppressed ? 'suppressed' : existing[0].suppressionState,
      readers,
    })
    if (sup.suppressed && updated.status !== 'suppressed' && updated.status !== 'closed') {
      await ctx.db.collection('leads').transition(updated.id, 'suppressLead')
    }
    await recomputeLeadScore(ctx, updated.id)
    return {
      id: updated.id,
      leadId: updated.id,
      account: updated.account ?? null,
      suppressed: sup.suppressed,
      created: false,
    }
  }

  const responseDue = await computeMarketSlaDue(ctx, input.market)
  const created = await ctx.db.collection('leads').insert({
    contactEmail,
    name: input.name.trim(),
    account: accountId,
    market: input.market ?? null,
    owner: ctx.user.app ? null : ctx.user.id,
    jobTitle: input.jobTitle?.trim() || null,
    role: input.role ?? 'champion',
    linkedinUrl: input.linkedinUrl?.trim() || null,
    stageType: 'open',
    score: 0,
    responseDue,
    basis: input.basis ?? 'legitimate_interest',
    suppressionState: sup.suppressed ? 'suppressed' : 'active',
    clickId: input.clickId?.trim() || null,
    clickNetwork: input.clickNetwork?.trim() || null,
    source: input.source?.trim() || (ctx.user.app?.id ?? 'manual'),
    status: 'new',
    readers,
  })
  if (sup.suppressed) {
    await ctx.db.collection('leads').transition(created.id, 'suppressLead')
  }
  await appendStageTransition(ctx, {
    entityKind: 'lead',
    entityRef: created.id,
    fromStage: 'ingested',
    toStage: sup.suppressed ? 'suppressed' : 'new',
    note: input.source?.trim() ?? 'ingest',
  })
  await recomputeLeadScore(ctx, created.id)
  return { id: created.id, leadId: created.id, account: accountId, suppressed: sup.suppressed, created: true }
}

const ingestLead = defineAction(
  app,
  {
    effect: 'write',
    description: 'Normalizes email and company domain, enforces workspace suppressions and creates or updates the lead.',
    input: {
      email: f.string({ required: true, maxLength: 254 }),
      name: f.string({ required: true, maxLength: 160 }),
      companyName: f.string({ maxLength: 200 }),
      domain: f.string({ maxLength: 253 }),
      market: f.string({ maxLength: 300 }),
      jobTitle: f.string({ maxLength: 160 }),
      role: f.enum(BUYING_ROLES),
      linkedinUrl: f.string({ maxLength: 500 }),
      basis: f.enum(LEAD_BASES),
      source: f.string({ maxLength: 80 }),
      clickId: f.string({ maxLength: 200 }),
      clickNetwork: f.string({ maxLength: 40 }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    return await ingestOneLead(ctx, input)
  },
)

const importLeadsCsv = defineAction(
  app,
  {
    effect: 'write',
    description: 'Imports CSV rows (RFC 4180, quoted fields allowed; email,name,company,title,linkedinUrl) into Pipeline with dedupe and suppression checks.',
    input: {
      csv: f.text({ required: true, maxLength: 100_000 }),
      basis: f.enum(LEAD_BASES, { required: true }),
      market: f.string({ maxLength: 300 }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const rows = parseCsv(input.csv)
    let imported = 0
    let suppressed = 0
    for (let i = 0; i < rows.length; i++) {
      const cells = rows[i]!.map((c) => c.trim())
      const firstCell = (cells[0] ?? '').toLowerCase()
      if (i === 0 && (firstCell === 'email' || firstCell === 'e-mail' || firstCell === 'email address')) continue
      const [email = '', name = '', companyName = '', jobTitle = '', linkedinUrl = ''] = cells
      if (!email.includes('@')) continue
      const res = await ingestOneLead(ctx, {
        email,
        name: name || email.split('@')[0]!,
        companyName: companyName || null,
        jobTitle: jobTitle || null,
        linkedinUrl: linkedinUrl || null,
        basis: input.basis,
        market: input.market ?? null,
        source: 'csv_import',
      })
      imported += 1
      if (res.suppressed) suppressed += 1
    }
    return { imported, suppressed }
  },
)

const logTouch = defineAction(
  app,
  {
    effect: 'write',
    description: 'Appends an outbound or inbound interaction to the touches journal and derives score and lead stage.',
    input: {
      lead: f.string({ required: true }),
      channel: f.enum(MESSAGE_CHANNELS, { required: true }),
      direction: f.enum(['outbound', 'inbound'], { required: true }),
      kind: f.enum(TOUCH_KINDS, { required: true }),
      subject: f.string({ maxLength: 300 }),
      summary: f.text({ required: true, maxLength: 2_000 }),
      externalId: f.string({ maxLength: 200 }),
      message: f.string({ maxLength: 300 }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const rawId = recordIdOf(input.lead)
    const lead = await ctx.db.collection('leads').get(rawId)
    if (!lead) throw new OpenBaseError(404, 'not_found', 'Lead not found.')

    if (input.externalId) {
      const dup = await ctx.db.collection('touches').list({ where: { lead: lead.id, externalId: input.externalId }, limit: 1 })
      if (dup[0]) {
        return { id: dup[0].id, touchId: dup[0].id, suppressed: lead.suppressionState !== 'active' }
      }
    }

    const points = TOUCH_POINTS[input.kind] ?? 0
    const touch = await ctx.db.collection('touches').insert({
      lead: lead.id,
      channel: input.channel,
      direction: input.direction,
      kind: input.kind,
      points,
      subject: input.subject?.trim() || null,
      summary: input.summary.trim(),
      externalId: input.externalId?.trim() || null,
      message: input.message ?? null,
      actor: ctx.user.app ? null : ctx.user.id,
    })

    if (input.kind === 'unsubscribed' || input.kind === 'bounced') {
      const reason = input.kind === 'bounced' ? 'hard_bounce' : 'unsubscribe'
      const existingSup = await ctx.db.collection('suppressions').list({ where: { targetKey: lead.contactEmail }, limit: 1 })
      if (!existingSup[0]) {
        await ctx.db.collection('suppressions').insert({
          targetKind: 'email',
          targetKey: lead.contactEmail,
          reason,
          note: input.summary.slice(0, 400),
        })
      }
      await ctx.db.collection('leads').update(lead.id, {
        suppressionState: 'suppressed',
        stageType: 'lost',
      })
      if (lead.status !== 'suppressed' && lead.status !== 'closed') {
        await ctx.db.collection('leads').transition(lead.id, 'suppressLead')
        await appendStageTransition(ctx, {
          entityKind: 'lead',
          entityRef: lead.id,
          fromStage: lead.status,
          toStage: 'suppressed',
          note: input.kind,
        })
      }
    } else if (
      (input.kind === 'positive_reply' || input.kind === 'meeting_booked') &&
      (lead.status === 'new' || lead.status === 'engaged')
    ) {
      const responseDue = await computeMarketSlaDue(ctx, lead.market)
      await ctx.db.collection('leads').transition(lead.id, 'qualifyLead')
      await ctx.db.collection('leads').update(lead.id, { stageType: 'ongoing', responseDue })
      await appendStageTransition(ctx, {
        entityKind: 'lead',
        entityRef: lead.id,
        fromStage: lead.status,
        toStage: 'qualified',
        note: input.kind,
      })
    } else if (input.kind === 'replied' && lead.status === 'new') {
      const responseDue = await computeMarketSlaDue(ctx, lead.market)
      await ctx.db.collection('leads').transition(lead.id, 'engageLead')
      await ctx.db.collection('leads').update(lead.id, { stageType: 'ongoing', responseDue })
      await appendStageTransition(ctx, {
        entityKind: 'lead',
        entityRef: lead.id,
        fromStage: 'new',
        toStage: 'engaged',
        note: input.kind,
      })
    }

    if (input.message) {
      const outcomeMap: Partial<
        Record<(typeof TOUCH_KINDS)[number], 'sent' | 'replied' | 'positive_reply' | 'meeting_booked' | 'unsubscribed'>
      > = {
        sent: 'sent',
        replied: 'replied',
        positive_reply: 'positive_reply',
        meeting_booked: 'meeting_booked',
        unsubscribed: 'unsubscribed',
      }
      const mapped = outcomeMap[input.kind]
      if (mapped) {
        await callContract(ctx.formats, 'message@1', 'recordOutcome', {
          message: input.message,
          channel: input.channel,
          kind: mapped,
          note: input.summary.slice(0, 240),
        })
      }
    }

    await recomputeLeadScore(ctx, lead.id)
    const freshLead = await ctx.db.collection('leads').get(lead.id)
    return { id: touch.id, touchId: touch.id, suppressed: freshLead?.suppressionState !== 'active' }
  },
)

const proposeTouch = defineAction(
  app,
  {
    effect: 'write',
    description: 'Evaluates suppression, market legal regime and trust policy, then queues, approves or blocks a proposed outbound touch.',
    input: {
      lead: f.string({ required: true }),
      channel: f.enum(MESSAGE_CHANNELS, { required: true }),
      kind: f.string({ required: true, maxLength: 80 }),
      subject: f.string({ maxLength: 300 }),
      body: f.text({ required: true, maxLength: 20_000 }),
      rationale: f.text({ maxLength: 1_000 }),
      senderAddress: f.string({ maxLength: 254 }),
      message: f.string({ maxLength: 300 }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const rawId = recordIdOf(input.lead)
    const lead = await ctx.db.collection('leads').get(rawId)
    if (!lead) throw new OpenBaseError(404, 'not_found', 'Lead not found.')

    const sup = await findSuppression(ctx, lead.contactEmail)
    const marketRec = lead.market ? ((await ctx.formats.get(lead.market).catch(() => null)) as Record<string, unknown> | null) : null

    const kind = input.kind.trim()
    const policyRows = await ctx.db.collection('policies').list({ where: { channel: input.channel, kind }, limit: 1 })
    const policy = policyRows[0]
    const trustLevel = policy?.trustLevel ?? 'manual'
    const dailyCap = policy?.dailyCap ?? 50

    const dayStart = `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`
    const approvedToday = await ctx.db
      .collection('proposals')
      .count({ channel: input.channel, kind, status: { in: ['approved', 'executed'] }, createdAt: { gte: dayStart } })

    const vetoDeadline = trustLevel === 'veto_15m' ? new Date(Date.now() + 15 * 60_000).toISOString() : null

    const created = await ctx.db.collection('proposals').insert({
      lead: lead.id,
      channel: input.channel,
      kind,
      subject: input.subject?.trim() || null,
      body: input.body.trim(),
      rationale: input.rationale?.trim() || null,
      senderAddress: input.senderAddress?.trim().toLowerCase() || null,
      message: input.message ?? null,
      assignee: lead.owner ?? (ctx.user.app ? null : ctx.user.id),
      vetoDeadline,
      status: 'pending',
    })

    if (sup.suppressed || lead.suppressionState !== 'active') {
      const reason = `Blocked: ${lead.contactEmail} is globally suppressed (${sup.reason ?? lead.suppressionState}).`
      await ctx.db.collection('proposals').update(created.id, { blockReason: reason })
      await ctx.db.collection('proposals').transition(created.id, 'blockProposal')
      return { id: created.id, proposalId: created.id, status: 'blocked', reason }
    }

    if (marketRec?.contactBasis === 'consent_required' && !CONSENTED_BASES.has(lead.basis ?? '')) {
      const reason = 'Blocked: target market requires explicit consent; this lead has no consent on record, so cold contact is refused.'
      await ctx.db.collection('proposals').update(created.id, { blockReason: reason })
      await ctx.db.collection('proposals').transition(created.id, 'blockProposal')
      return { id: created.id, proposalId: created.id, status: 'blocked', reason }
    }

    if (trustLevel === 'auto' && approvedToday < dailyCap) {
      await ctx.db.collection('proposals').transition(created.id, 'approveProposal')
      return { id: created.id, proposalId: created.id, status: 'approved', reason: 'Auto-approved within daily policy cap.' }
    }

    if (trustLevel === 'veto_15m' && vetoDeadline) {
      await ctx.timers.set({
        trigger: 'vetoWindowExpired',
        key: created.id,
        at: vetoDeadline,
        data: { proposalId: created.id },
      })
      return {
        id: created.id,
        proposalId: created.id,
        status: 'pending',
        reason: `Queued in 15-minute veto window until ${vetoDeadline}.`,
      }
    }

    const reason =
      trustLevel === 'auto' && approvedToday >= dailyCap
        ? `Queued for manual approval: daily cap (${dailyCap}) reached.`
        : 'Queued for Account Executive review.'
    await ctx.db.collection('proposals').update(created.id, { blockReason: reason })
    return { id: created.id, proposalId: created.id, status: 'pending', reason }
  },
)

const decideProposal = defineAction(
  app,
  {
    effect: 'write',
    description: 'Approves (with optional subject/body edits) or rejects a pending proposal in the unified queue.',
    input: {
      proposal: f.string({ required: true }),
      decision: f.enum(['approve', 'reject'], { required: true }),
      subject: f.string({ maxLength: 300 }),
      body: f.text({ maxLength: 20_000 }),
      note: f.string({ maxLength: 500 }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const proposal = await ctx.db.collection('proposals').get(input.proposal)
    if (!proposal) throw new OpenBaseError(404, 'not_found', 'Proposal not found.')

    await ctx.timers.cancel({ trigger: 'vetoWindowExpired', key: proposal.id }).catch(() => null)

    if (input.decision === 'reject') {
      if (input.note) await ctx.db.collection('proposals').update(proposal.id, { blockReason: input.note.trim() })
      const rejected = await ctx.db.collection('proposals').transition(proposal.id, 'rejectProposal')
      return { proposal: rejected }
    }

    const lead = await ctx.db.collection('leads').get(proposal.lead)
    if (!lead) throw new OpenBaseError(404, 'not_found', 'Lead not found.')
    const sup = await findSuppression(ctx, lead.contactEmail)
    if (sup.suppressed || lead.suppressionState !== 'active') {
      await ctx.db.collection('proposals').update(proposal.id, { blockReason: 'Suppressed before approval.' })
      await ctx.db.collection('proposals').transition(proposal.id, 'blockProposal')
      throw new OpenBaseError(409, 'lead_suppressed', 'Cannot approve proposal because the lead is suppressed.')
    }

    if (input.subject !== undefined || input.body !== undefined) {
      await ctx.db.collection('proposals').update(proposal.id, {
        subject: input.subject?.trim() ?? proposal.subject,
        body: input.body?.trim() ?? proposal.body,
      })
    }
    const approved = await ctx.db.collection('proposals').transition(proposal.id, 'approveProposal')
    return { proposal: approved }
  },
)

const suppressAddress = defineAction(
  app,
  {
    effect: 'write',
    description: 'Adds an email address or domain to the workspace-wide suppression list and halts pending proposals.',
    input: {
      email: f.string({ maxLength: 254 }),
      domain: f.string({ maxLength: 253 }),
      reason: f.enum(SUPPRESSION_REASONS, { required: true }),
      note: f.string({ maxLength: 500 }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const email = input.email ? normalizeEmail(input.email) : undefined
    const domain = input.domain ? normalizeDomain(input.domain) : undefined
    const targetKey = email ?? domain
    if (!targetKey) throw new OpenBaseError(400, 'target_required', 'Provide an email or domain to suppress.')
    const targetKind = email ? 'email' : 'domain'

    const existing = await ctx.db.collection('suppressions').list({ where: { targetKey }, limit: 1 })
    if (!existing[0]) {
      await ctx.db.collection('suppressions').insert({
        targetKind,
        targetKey,
        reason: input.reason,
        note: input.note?.trim() || null,
      })
    }

    const allLeads = await ctx.db.collection('leads').list({ limit: 500 })
    const matching = allLeads.filter((l) =>
      targetKind === 'email' ? l.contactEmail === targetKey : l.contactEmail.endsWith(`@${targetKey}`),
    )

    for (const lead of matching) {
      await ctx.db.collection('leads').update(lead.id, {
        suppressionState: 'suppressed',
        stageType: 'lost',
      })
      if (lead.status !== 'suppressed' && lead.status !== 'closed') {
        await ctx.db.collection('leads').transition(lead.id, 'suppressLead')
      }
      const pending = await ctx.db.collection('proposals').list({ where: { lead: lead.id, status: 'pending' }, limit: 100 })
      for (const p of pending) {
        await ctx.timers.cancel({ trigger: 'vetoWindowExpired', key: p.id }).catch(() => null)
        await ctx.db.collection('proposals').update(p.id, { blockReason: `Suppressed (${input.reason})` })
        await ctx.db.collection('proposals').transition(p.id, 'rejectProposal')
      }
    }

    return { suppressedLeads: matching.length }
  },
)

const checkSuppression = defineAction(
  app,
  {
    effect: 'read',
    description: 'Checks whether an email address or its domain is currently suppressed before any external send.',
    input: {
      email: f.string({ required: true, maxLength: 254 }),
    },
  },
  async (input, ctx) => {
    return await findSuppression(ctx, input.email)
  },
)

const getProposalStatus = defineAction(
  app,
  {
    effect: 'read',
    description: 'Reads the current approval status and approved subject/body of a proposal in the unified approval queue.',
    input: {
      proposalId: f.string({ required: true, maxLength: 120 }),
    },
  },
  async (input, ctx) => {
    const proposal = await ctx.db.collection('proposals').get(input.proposalId.trim())
    if (!proposal) {
      return {
        proposalId: input.proposalId.trim(),
        status: 'not_found' as const,
        subject: null,
        body: null,
        reason: null,
      }
    }
    return {
      proposalId: proposal.id,
      status: proposal.status,
      subject: proposal.subject ?? null,
      body: proposal.body ?? null,
      reason: proposal.blockReason ?? null,
    }
  },
)

const openDeal = defineAction(
  app,
  {
    effect: 'write',
    description: 'Opens a deal on an account and initializes stage velocity tracking.',
    input: {
      account: f.string({ required: true }),
      leadId: f.string(),
      title: f.string({ required: true, maxLength: 200 }),
      amount: f.number({ min: 0 }),
      currency: f.string({ maxLength: 8 }),
      market: f.string({ maxLength: 300 }),
      closeDate: f.date(),
      dealRoomNotes: f.text({ maxLength: 4_000 }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const rawAccountId = recordIdOf(input.account)
    const account = await ctx.db.collection('accounts').get(rawAccountId)
    if (!account) throw new OpenBaseError(404, 'not_found', 'Account not found.')
    const readers = await readWorkspaceReaders(ctx)

    const deal = await ctx.db.collection('deals').insert({
      title: input.title.trim(),
      account: account.id,
      market: input.market ?? account.market ?? null,
      owner: ctx.user.app ? (account.owner ?? null) : ctx.user.id,
      amount: input.amount ?? 0,
      currency: (input.currency ?? 'EUR').trim().toUpperCase(),
      stageType: 'open',
      closeDate: input.closeDate ?? null,
      dealRoomNotes: input.dealRoomNotes?.trim() || null,
      signatureStatus: 'not_started',
      status: 'discovery',
      readers,
    })

    await appendStageTransition(ctx, {
      entityKind: 'deal',
      entityRef: deal.id,
      fromStage: 'created',
      toStage: 'discovery',
      note: deal.title,
    })

    if (account.status === 'prospect' || account.status === 'signaled') {
      await ctx.db.collection('accounts').transition(account.id, 'qualifyAccount')
    }
    if (input.leadId) {
      const lead = await ctx.db.collection('leads').get(input.leadId)
      if (lead && (lead.status === 'new' || lead.status === 'engaged')) {
        await ctx.db.collection('leads').transition(lead.id, 'qualifyLead')
        await ctx.db.collection('leads').update(lead.id, { stageType: 'ongoing' })
        await appendStageTransition(ctx, {
          entityKind: 'lead',
          entityRef: lead.id,
          fromStage: lead.status,
          toStage: 'qualified',
          note: `Deal opened: ${deal.title}`,
        })
      }
    }
    return { id: deal.id, dealId: deal.id }
  },
)

const advanceDealStage = defineAction(
  app,
  {
    effect: 'write',
    description: 'Advances a deal across discovery, proposal, negotiation, won or lost while recording stage dwell time.',
    input: {
      dealId: f.string({ required: true }),
      targetStage: f.enum(DEAL_STATUSES, { required: true }),
      lostReason: f.string({ maxLength: 300 }),
      signatureStatus: f.enum(SIGNATURE_STATUSES),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const deal = await ctx.db.collection('deals').get(input.dealId)
    if (!deal) throw new OpenBaseError(404, 'not_found', 'Deal not found.')
    const prevStage = deal.status
    const transitionMap: Partial<Record<(typeof DEAL_STATUSES)[number], string>> = {
      proposal: 'sendProposal',
      negotiation: 'enterNegotiation',
      won: 'markWon',
      lost: 'markLost',
    }
    const transition = transitionMap[input.targetStage]
    if (!transition) throw new OpenBaseError(400, 'invalid_stage', 'Choose proposal, negotiation, won or lost.')

    const stageType: (typeof STAGE_TYPES)[number] =
      input.targetStage === 'won' ? 'won' : input.targetStage === 'lost' ? 'lost' : 'ongoing'

    await ctx.db.collection('deals').update(deal.id, {
      stageType,
      lostReason: input.lostReason?.trim() ?? deal.lostReason ?? null,
      signatureStatus: input.targetStage === 'won' ? 'signed' : (input.signatureStatus ?? deal.signatureStatus ?? null),
    })
    const updated = await ctx.db.collection('deals').transition(deal.id, transition)

    await appendStageTransition(ctx, {
      entityKind: 'deal',
      entityRef: deal.id,
      fromStage: prevStage,
      toStage: input.targetStage,
      note: input.lostReason?.trim(),
    })

    if (input.targetStage === 'won') {
      const account = await ctx.db.collection('accounts').get(deal.account)
      if (account && account.status !== 'customer' && account.status !== 'disqualified') {
        await ctx.db.collection('accounts').transition(account.id, 'promoteCustomer')
      }
    }
    return updated
  },
)

const createDealRoomLink = defineAction(
  app,
  {
    effect: 'write',
    description: 'Creates or updates a Digital Deal Room for a deal and issues a revocable share link.',
    input: {
      deal: f.string({ required: true }),
      headline: f.string({ maxLength: 200 }),
      brief: f.text({ maxLength: 8_000 }),
      commercialSummary: f.text({ maxLength: 4_000 }),
      securitySummary: f.text({ maxLength: 4_000 }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const deal = await ctx.db.collection('deals').get(input.deal)
    if (!deal) throw new OpenBaseError(404, 'not_found', 'Deal not found.')

    const headline = input.headline?.trim() || `${deal.title} — Deal Room`
    const brief =
      input.brief?.trim() ||
      deal.dealRoomNotes?.trim() ||
      '1. Architecture & security alignment\n2. Mutual evaluation checklist\n3. Commercial rollout plan'

    const existing = await ctx.db.collection('dealRooms').list({ where: { deal: deal.id }, limit: 1 })
    const room = existing[0]
      ? await ctx.db.collection('dealRooms').update(existing[0].id, {
          headline,
          brief,
          commercialSummary: input.commercialSummary?.trim() ?? existing[0].commercialSummary ?? null,
          securitySummary: input.securitySummary?.trim() ?? existing[0].securitySummary ?? null,
        })
      : await ctx.db.collection('dealRooms').insert({
          deal: deal.id,
          headline,
          brief,
          commercialSummary: input.commercialSummary?.trim() || null,
          securitySummary: input.securitySummary?.trim() || null,
        })

    await ctx.db.collection('deals').update(deal.id, { dealRoomNotes: brief.slice(0, 4_000) })
    const createdLink = await ctx.links.create({ collection: 'dealRooms', id: room.id })
    return { roomId: room.id, url: createdLink.url, shareUrl: createdLink.url, link: createdLink.link }
  },
)

const inviteBuyerToRoom = defineAction(
  app,
  {
    effect: 'write',
    description: 'Registers an external buying-committee stakeholder on a Digital Deal Room.',
    input: {
      roomId: f.string({ required: true }),
      buyerName: f.string({ required: true, maxLength: 160 }),
      buyerEmail: f.string({ required: true, maxLength: 254 }),
      buyerRole: f.enum(ROOM_BUYER_ROLES, { required: true }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const room = await ctx.db.collection('dealRooms').get(input.roomId)
    if (!room) throw new OpenBaseError(404, 'not_found', 'Deal Room not found.')
    const buyerEmail = normalizeEmail(input.buyerEmail)
    const existing = await ctx.db.collection('roomBuyers').list({ where: { room: room.id, buyerEmail }, limit: 1 })
    if (existing[0]) {
      return await ctx.db.collection('roomBuyers').update(existing[0].id, {
        buyerName: input.buyerName.trim(),
        buyerRole: input.buyerRole,
      })
    }
    return await ctx.db.collection('roomBuyers').insert({
      room: room.id,
      buyerName: input.buyerName.trim(),
      buyerEmail,
      buyerRole: input.buyerRole,
      status: 'invited',
    })
  },
)

const issueBuyerRoomToken = defineAction(
  app,
  {
    effect: 'write',
    server: true,
    description: 'Mints a 30-day customer portal session token for a Deal Room stakeholder.',
    input: {
      buyerId: f.string({ required: true }),
    },
  },
  async (input, ctx) => {
    const buyer = await ctx.db.collection('roomBuyers').get(input.buyerId)
    if (!buyer) throw new OpenBaseError(404, 'not_found', 'Deal Room stakeholder not found.')
    const issued = await ctx.customers.token(buyer.id, { days: 30 })
    return { buyerId: buyer.id, token: issued.token, expiresAt: issued.expiresAt }
  },
)

const buyerOpenRoom = defineAction(
  app,
  {
    effect: 'write',
    customer: true,
    description: 'External buyer portal read/open of their assigned Digital Deal Room.',
    input: {},
  },
  async (_input, ctx) => {
    const customerId = ctx.user.customer?.id
    if (!customerId) throw new OpenBaseError(403, 'forbidden', 'Customer session token required.')
    const buyer = await ctx.db.collection('roomBuyers').get(customerId)
    if (!buyer) throw new OpenBaseError(404, 'not_found', 'Stakeholder record not found.')
    const room = await ctx.db.collection('dealRooms').get(buyer.room)
    if (!room) throw new OpenBaseError(404, 'not_found', 'Deal Room not found.')
    const deal = await ctx.db.collection('deals').get(room.deal)

    if (buyer.status === 'invited') {
      await ctx.db.collection('roomBuyers').update(buyer.id, { status: 'viewed' })
    }
    if (deal) {
      await ctx.db.collection('signals').insert({
        account: deal.account,
        kind: 'deal_room_viewed',
        source: 'deal_room',
        weight: 10,
        summary: `${buyer.buyerName} (${buyer.buyerRole}) opened Deal Room "${room.headline}".`,
      })
      await recomputeAccountIntent(ctx, deal.account)
    }

    return {
      buyer: {
        id: buyer.id,
        buyerName: buyer.buyerName,
        buyerRole: buyer.buyerRole,
        status: buyer.status === 'invited' ? 'viewed' : buyer.status,
      },
      room: {
        id: room.id,
        headline: room.headline,
        brief: room.brief,
        commercialSummary: room.commercialSummary ?? '',
        securitySummary: room.securitySummary ?? '',
      },
      deal: deal
        ? {
            id: deal.id,
            title: deal.title,
            amount: deal.amount ?? 0,
            currency: deal.currency ?? 'EUR',
            signatureStatus: deal.signatureStatus ?? 'not_started',
          }
        : null,
    }
  },
)

const buyerRespondRoom = defineAction(
  app,
  {
    effect: 'write',
    customer: true,
    description: 'External stakeholder posts mutual-action-plan feedback or requests contract signature.',
    input: {
      comment: f.text({ required: true, maxLength: 2_000 }),
      approveScope: f.boolean({ required: true }),
    },
  },
  async (input, ctx) => {
    const customerId = ctx.user.customer?.id
    if (!customerId) throw new OpenBaseError(403, 'forbidden', 'Customer session token required.')
    const buyer = await ctx.db.collection('roomBuyers').get(customerId)
    if (!buyer) throw new OpenBaseError(404, 'not_found', 'Stakeholder record not found.')
    const room = await ctx.db.collection('dealRooms').get(buyer.room)
    if (!room) throw new OpenBaseError(404, 'not_found', 'Deal Room not found.')
    const deal = await ctx.db.collection('deals').get(room.deal)

    const status = input.approveScope ? 'approved_scope' : 'viewed'
    await ctx.db.collection('roomBuyers').update(buyer.id, {
      lastResponse: input.comment.trim(),
      status,
    })

    if (deal) {
      if (input.approveScope && deal.signatureStatus !== 'signed') {
        await ctx.db.collection('deals').update(deal.id, { signatureStatus: 'buyer_requested' })
      }
      await ctx.db.collection('signals').insert({
        account: deal.account,
        kind: input.approveScope ? 'deal_room_scope_approved' : 'deal_room_comment',
        source: 'deal_room',
        weight: input.approveScope ? 30 : 15,
        summary: `${buyer.buyerName} (${buyer.buyerRole}): ${input.comment.trim().slice(0, 300)}`,
      })
      await recomputeAccountIntent(ctx, deal.account)
    }

    return {
      buyerId: buyer.id,
      status,
      signatureStatus: input.approveScope ? 'buyer_requested' : (deal?.signatureStatus ?? 'not_started'),
    }
  },
)

const scheduleDealCall = defineAction(
  app,
  {
    effect: 'write',
    description: 'Schedules a live OpenBase video call on a deal with guest link, recording and automatic transcription.',
    input: {
      dealId: f.string({ required: true }),
      callTitle: f.string({ required: true, maxLength: 200 }),
      scheduledAt: f.datetime(),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const deal = await ctx.db.collection('deals').get(input.dealId)
    if (!deal) throw new OpenBaseError(404, 'not_found', 'Deal not found.')

    const call = await ctx.db.collection('calls').insert({
      deal: deal.id,
      account: deal.account,
      callTitle: input.callTitle.trim(),
      host: ctx.user.app ? (deal.owner ?? null) : ctx.user.id,
      scheduledAt: input.scheduledAt ?? new Date(Date.now() + 3_600_000).toISOString(),
      status: 'scheduled',
    })

    const moderators = call.host ? [call.host] : []
    await ctx.meetings
      .configure({
        collection: 'calls',
        record: call.id,
        moderators,
        guests: true,
        lobby: false,
        recording: true,
        transcripts: true,
      })
      .catch(() =>
        ctx.meetings.configure({
          collection: 'calls',
          record: call.id,
          moderators,
          guests: true,
          lobby: false,
          recording: true,
        }),
      )
      .catch(() => null)

    const invite = await ctx.meetings
      .invite({
        collection: 'calls',
        record: call.id,
        label: input.callTitle.trim(),
      })
      .catch(() => null)

    if (invite?.url) {
      await ctx.db.collection('calls').update(call.id, { guestUrl: invite.url })
    }

    return { id: call.id, callId: call.id, guestUrl: invite?.url ?? null }
  },
)

async function runCallTranscriptIntelligence(
  ctx: ActionContext<AppCollections>,
  callId: string,
  transcriptText: string,
): Promise<{
  id: string
  meddicSummary: string
  extractedObjections: string
  competitorsMentioned: string
  nextSteps: string
}> {
  const call = await ctx.db.collection('calls').get(callId)
  if (!call) throw new OpenBaseError(404, 'not_found', 'Call not found.')
  const deal = await ctx.db.collection('deals').get(call.deal)
  const account = await ctx.db.collection('accounts').get(call.account)

  const aiRes = await ctx.ai.text({
    model: MODEL,
    system: [
      'You are an executive revenue call analyst.',
      'Return JSON with keys meddicSummary, extractedObjections, competitorsMentioned, nextSteps, and contributeObjectionNote (boolean).',
      'Set contributeObjectionNote to true when a reusable product or commercial objection surfaced.',
    ].join('\n'),
    prompt: [
      `Account: ${account?.name ?? 'Unknown'} (${account?.domain ?? ''})`,
      `Deal: ${deal?.title ?? call.callTitle} (${deal?.status ?? 'discovery'})`,
      `Transcript:\n${transcriptText.slice(0, 14_000)}`,
    ].join('\n\n'),
    output: 'json',
    temperature: 0.2,
    maxTokens: 700,
  })

  const rawParsed = safeJsonParse<{
    meddicSummary?: string
    extractedObjections?: string
    competitorsMentioned?: string
    nextSteps?: string
    contributeObjectionNote?: boolean
  }>(aiRes.text)
  const parsed = {
    meddicSummary: rawParsed?.meddicSummary?.trim() || aiRes.text.slice(0, 600),
    extractedObjections: rawParsed?.extractedObjections?.trim() || '',
    competitorsMentioned: rawParsed?.competitorsMentioned?.trim() || '',
    nextSteps: rawParsed?.nextSteps?.trim() || 'Follow up with buying committee.',
    contributeObjectionNote: Boolean(rawParsed?.contributeObjectionNote),
  }

  await ctx.db.collection('calls').update(call.id, {
    meddicSummary: parsed.meddicSummary,
    extractedObjections: parsed.extractedObjections,
    competitorsMentioned: parsed.competitorsMentioned,
    nextSteps: parsed.nextSteps,
  })
  if (call.status === 'scheduled') {
    await ctx.db.collection('calls').transition(call.id, 'analyzeComplete')
  }

  await ctx.db.collection('signals').insert({
    account: call.account,
    kind: 'call_analyzed',
    source: 'meetings',
    weight: 20,
    summary: `Call "${call.callTitle}" analyzed — next steps: ${parsed.nextSteps.slice(0, 220)}`,
  })
  await recomputeAccountIntent(ctx, call.account)

  if (parsed.contributeObjectionNote && parsed.extractedObjections) {
    await callContract(ctx.formats, 'knowledge@1', 'contribute', {
      source: { kind: 'meeting', ref: `deal@1:${call.deal}` },
      title: `Sales Call Objections — ${deal?.title ?? call.callTitle}`,
      content: `Objections surfaced:\n${parsed.extractedObjections}\n\nCompetitors mentioned: ${parsed.competitorsMentioned}\n\nRecommended follow-up:\n${parsed.nextSteps}`,
    })
  }

  return {
    id: call.id,
    meddicSummary: parsed.meddicSummary,
    extractedObjections: parsed.extractedObjections,
    competitorsMentioned: parsed.competitorsMentioned,
    nextSteps: parsed.nextSteps,
  }
}

const analyzeCallTranscript = defineAction(
  app,
  {
    effect: 'write',
    description: 'Runs MEDDIC, objection, competitor and next-step AI intelligence on a deal call transcript and feeds objections to Brain.',
    input: {
      callId: f.string({ required: true }),
      transcriptText: f.text({ maxLength: 30_000 }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const call = await ctx.db.collection('calls').get(input.callId)
    if (!call) throw new OpenBaseError(404, 'not_found', 'Call not found.')

    let text = input.transcriptText?.trim() ?? ''
    if (!text && call.transcript) {
      const fileRes = await ctx.files.readText(call.transcript.id).catch(() => null)
      text = fileRes?.text?.trim() ?? ''
    }
    if (!text) {
      throw new OpenBaseError(400, 'transcript_required', 'Provide transcriptText or wait for call transcription to finish.')
    }
    return await runCallTranscriptIntelligence(ctx, call.id, text)
  },
)

const draftAccountBrief = defineAction(
  app,
  {
    effect: 'write',
    description: 'Synthesizes an executive account dossier from signals, facts, touches and Company Brain knowledge.',
    input: {
      accountId: f.string({ required: true }),
    },
  },
  async (input, ctx) => {
    await requireRepOrApp(ctx)
    const account = await ctx.db.collection('accounts').get(input.accountId)
    if (!account) throw new OpenBaseError(404, 'not_found', 'Account not found.')

    const [acctSignals, acctFacts, acctLeads, brainHits] = await Promise.all([
      ctx.db.collection('signals').list({ where: { account: account.id }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 15 }),
      ctx.db.collection('facts').list({ where: { account: account.id }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 15 }),
      ctx.db.collection('leads').list({ where: { account: account.id }, limit: 20 }),
      callContract<{ hits?: Array<{ title: string; excerpt?: string }> }>(ctx.formats, 'knowledge@1', 'search', {
        query: `${account.name} ${account.industry ?? ''}`.trim(),
        limit: 4,
      }),
    ])

    const aiRes = await ctx.ai.text({
      model: MODEL,
      system: [
        'You are a B2B revenue strategist.',
        'Return JSON with keys summary and recommendedNextStep based strictly on the provided account attributes, recorded signals, verified facts, known contacts, and internal knowledge excerpts.',
        'Never invent metrics or events that are not present in the provided records.',
      ].join('\n'),
      prompt: JSON.stringify({
        account: {
          name: account.name,
          domain: account.domain,
          industry: account.industry,
          tier: account.tier,
          intentScore: account.intentScore,
        },
        signals: acctSignals.map((s) => ({ kind: s.kind, weight: s.weight, summary: s.summary })),
        facts: acctFacts.map((fc) => ({ key: fc.factKey, value: fc.factValue, confidence: fc.confidence })),
        contacts: acctLeads.map((l) => ({ name: l.name, jobTitle: l.jobTitle, role: l.role, status: l.status, score: l.score })),
        knowledge: brainHits?.hits ?? [],
      }),
      output: 'json',
      temperature: 0.2,
      maxTokens: 500,
    })

    const brief = safeJsonParse<{ summary?: string; recommendedNextStep?: string }>(aiRes.text)
    const combined = `${brief?.summary?.trim() || aiRes.text.slice(0, 800)}\n\nNext step: ${brief?.recommendedNextStep?.trim() || 'Review signals and schedule executive outreach.'}`
    await ctx.db.collection('accounts').update(account.id, { summary: combined.slice(0, 2_000) })
    return { accountId: account.id, summary: combined }
  },
)

const myQueue = defineAction(
  app,
  {
    effect: 'read',
    description: 'Returns pending proposals in the approval queue, hot signaled accounts, SLA watch and open deal pipeline metrics.',
    input: {},
  },
  async (_input, ctx) => {
    const [pendingProposals, accountList, leadList, dealList, supList, stageRows, appList] = await Promise.all([
      ctx.db
        .collection('proposals')
        .list({ where: { status: 'pending' }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 100 }),
      ctx.db.collection('accounts').list({ limit: 500 }),
      ctx.db.collection('leads').list({ limit: 500 }),
      ctx.db.collection('deals').list({ limit: 500 }),
      ctx.db.collection('suppressions').list({ limit: 500 }),
      ctx.db.collection('stageHistory').list({ limit: 500 }),
      ctx.apps.list(),
    ])

    const hotAccounts = accountList.filter((a) => a.status === 'signaled' || a.status === 'qualified' || (a.intentScore ?? 0) >= 15)
    const openDeals = dealList.filter((d) => d.status !== 'won' && d.status !== 'lost')
    const openPipelineAmount = openDeals.reduce((sum, d) => sum + (d.amount ?? 0), 0)
    const wonAmount = dealList.filter((d) => d.status === 'won').reduce((sum, d) => sum + (d.amount ?? 0), 0)
    const nowMs = Date.now()
    const overdueSlaLeads = leadList.filter(
      (l) => (l.status === 'new' || l.status === 'engaged') && l.responseDue && Date.parse(l.responseDue) < nowMs,
    ).length
    const avgStageDwellMinutes =
      stageRows.length > 0 ? Math.round(stageRows.reduce((s, r) => s + (r.dwellMinutes ?? 0), 0) / stageRows.length) : 0
    const byStage = (['discovery', 'proposal', 'negotiation', 'won', 'lost'] as const).map((st) => ({
      stage: st,
      count: dealList.filter((d) => d.status === st).length,
      value: dealList.filter((d) => d.status === st).reduce((s, d) => s + (d.amount ?? 0), 0),
    }))

    return {
      pendingProposals,
      hotAccounts,
      totalAccounts: accountList.length,
      totalLeads: leadList.length,
      qualifiedLeads: leadList.filter((l) => l.status === 'qualified').length,
      suppressedLeads: leadList.filter((l) => l.suppressionState === 'suppressed').length,
      suppressionsCount: supList.length,
      overdueSlaLeads,
      openDealsCount: openDeals.length,
      openPipelineAmount,
      openPipelineValue: openPipelineAmount,
      wonAmount,
      wonRevenueValue: wonAmount,
      avgStageDwellMinutes,
      byStage,
      installedApps: appList.map((a) => ({ id: a.id, name: a.name, asks: a.asks })),
      _widget: widget('queue', {}),
    }
  },
)

const vetoWindowExpired = defineTrigger(
  app,
  {
    on: { timer: true },
    as: 'app',
    description: 'Auto-approves a veto_15m proposal when its 15-minute veto window expires without rejection or suppression.',
  },
  async (event: TriggerEvent, ctx) => {
    if (event.kind !== 'timer') return
    const payload = (event.data ?? {}) as { proposalId?: string }
    const proposalId = payload.proposalId ?? event.key
    const proposal = await ctx.db.collection('proposals').get(proposalId)
    if (!proposal || proposal.status !== 'pending') return

    const lead = await ctx.db.collection('leads').get(proposal.lead)
    if (!lead) return
    const sup = await findSuppression(ctx, lead.contactEmail)
    if (sup.suppressed || lead.suppressionState !== 'active') {
      await ctx.db.collection('proposals').update(proposal.id, { blockReason: 'Suppressed during veto window.' })
      await ctx.db.collection('proposals').transition(proposal.id, 'blockProposal')
      return
    }
    await ctx.db.collection('proposals').transition(proposal.id, 'approveProposal')
  },
)

const callRecordedTrigger = defineTrigger(
  app,
  {
    on: { meeting: { collection: 'calls', event: 'recorded', into: 'recording' } },
    as: 'app',
    description: 'Attaches completed OpenBase meeting recordings directly onto the Deal Call record.',
  },
  async (event: TriggerEvent, ctx) => {
    if (event.kind !== 'meeting' || !event.recording?.file) return
    const call = await ctx.db.collection('calls').get(event.recordId)
    if (!call) return
    await ctx.db.collection('calls').update(call.id, { recording: event.recording.file })
  },
)

const callTranscribedTrigger = defineTrigger(
  app,
  {
    on: { meeting: { collection: 'calls', event: 'transcribed', into: 'transcript' } },
    as: 'app',
    description: 'Attaches plain-text call transcripts and runs automatic MEDDIC + objection analysis.',
  },
  async (event: TriggerEvent, ctx) => {
    if (event.kind !== 'meeting' || !event.transcript?.file) return
    const call = await ctx.db.collection('calls').get(event.recordId)
    if (!call) return
    await ctx.db.collection('calls').update(call.id, { transcript: event.transcript.file })
    const fileRes = await ctx.files.readText(event.transcript.file.id).catch(() => null)
    if (fileRes?.text?.trim()) {
      await runCallTranscriptIntelligence(ctx, call.id, fileRes.text)
    }
  },
)

export default createWorker(app, {
  actions: {
    grantApps,
    appAccessChoices,
    setPolicy,
    upsertAccount,
    signalAccount,
    recordFact,
    ingestLead,
    importLeadsCsv,
    logTouch,
    proposeTouch,
    decideProposal,
    suppressAddress,
    checkSuppression,
    getProposalStatus,
    openDeal,
    advanceDealStage,
    createDealRoomLink,
    inviteBuyerToRoom,
    issueBuyerRoomToken,
    buyerOpenRoom,
    buyerRespondRoom,
    scheduleDealCall,
    analyzeCallTranscript,
    draftAccountBrief,
    myQueue,
  },
  triggers: {
    vetoWindowExpired,
    callRecordedTrigger,
    callTranscribedTrigger,
  },
})
