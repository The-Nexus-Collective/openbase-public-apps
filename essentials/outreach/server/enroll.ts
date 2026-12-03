import { OpenBaseError } from '@openbase/app-sdk/server'
import type { EnrollmentRow, MailboxRow, SequenceRow } from './autopilot'
import { isMessageRef, validateAngleRecord } from './drafter'
import { pickMailbox, type MailboxSlot } from './scheduler'
import { callContract, listRecords, normalizeEmail, readChanges, readRecord, str, type Ctx } from './shared'

export type SkipReason = 'no_email' | 'suppressed' | 'consent_required' | 'already_contacted' | 'other_market' | 'no_market'

/** Lead bases that count as warm / consented (allowed for warm mail and in consent_required markets). */
export const CONSENTED_BASES = new Set(['consent', 'inbound', 'customer'])

/** Market contact bases that allow cold email outreach. */
export const COLD_EMAIL_MARKET_BASES = new Set(['opt_out', 'legitimate_interest'])

/** Throws 400/409 if a sequence's message@1 angle ref is invalid, belongs to another market, or is not in testing/scaling state. */
export async function assertSequenceAngleActive(ctx: Ctx, seq: Pick<SequenceRow, 'market' | 'message'>): Promise<void> {
  if (!seq.message) return
  if (!isMessageRef(seq.message)) {
    throw new OpenBaseError(400, 'invalid_angle', 'Messaging angle must be a valid message@1 record reference.')
  }
  const angle = await readRecord(ctx, seq.message)
  const check = validateAngleRecord(seq.message, angle, seq.market)
  if (!check.ok) {
    if (check.reason === 'market_mismatch') {
      throw new OpenBaseError(409, 'angle_market_mismatch', 'Messaging angle belongs to a different market than this sequence.')
    }
    throw new OpenBaseError(
      409,
      'angle_not_reviewed',
      `Messaging angle is ${check.state}; only reviewed angles in testing or scaling state can be used.`,
    )
  }
}

export type LeadInfo = {
  ref: string
  email: string
  name: string
  owner: string | null
  basis: string
  stage: string | null
  suppressed: boolean
  account: string | null
  market: string | null
}

export function leadInfo(rec: Record<string, unknown> | null): LeadInfo | null {
  if (!rec || typeof rec.ref !== 'string' || rec.removed) return null
  const email = normalizeEmail(str(rec.email))
  return {
    ref: rec.ref,
    email,
    name: str(rec.name).trim() || email.split('@')[0] || 'Contact',
    owner: str(rec.owner) || null,
    basis: str(rec.basis),
    stage: str(rec.stageType) || null,
    suppressed: rec.suppressionState === 'suppressed',
    account: str(rec.account) || null,
    market: str(rec.market) || null,
  }
}

/** Mailboxes new enrollments may go to, with how many running enrollments each carries already. */
export async function assignmentPool(ctx: Ctx): Promise<{ slots: MailboxSlot[]; boxes: Map<string, MailboxRow> }> {
  const boxes = (await ctx.db.collection('mailboxes').list({ where: { status: 'active', oauthStatus: 'connected' }, limit: 500 }))
  const slots = await Promise.all(
    boxes.map(async (m) => ({
      id: m.id,
      owner: m.owner ?? null,
      weight: m.dailySendCap,
      load: await ctx.db.collection('enrollments').count({ mailbox: m.id, status: { in: ['enrolled', 'drafted'] } }),
    })),
  )
  return { slots, boxes: new Map(boxes.map((b) => [b.id, b])) }
}

type MarketRules = { contactBasis: string | null }

export async function marketRules(ctx: Ctx, seq: SequenceRow): Promise<MarketRules> {
  const market = await readRecord(ctx, seq.market)
  return { contactBasis: str(market?.contactBasis) || null }
}

/**
 * Why a lead may not be enrolled, or null when it may. Enforces market binding
 * for both single and bulk enrollment so a lead can never bypass its market's
 * consent basis through a different market's sequence.
 */
export async function skipReason(ctx: Ctx, lead: LeadInfo, seq: SequenceRow, rules: MarketRules, bulk: boolean): Promise<SkipReason | null> {
  if (!lead.email.includes('@')) return 'no_email'
  if (lead.suppressed) return 'suppressed'
  if (lead.market && lead.market !== seq.market) return 'other_market'
  if (!CONSENTED_BASES.has(lead.basis)) {
    if (!lead.market) return 'no_market'
    if (!rules.contactBasis || !COLD_EMAIL_MARKET_BASES.has(rules.contactBasis)) return 'consent_required'
  }
  if (bulk) {
    if (lead.stage && lead.stage !== 'open') return 'already_contacted'
    const before = await ctx.db.collection('enrollments').count({ or: [{ leadRef: lead.ref }, { recipientAddress: lead.email }] })
    if (before > 0) return 'already_contacted'
  }
  const sup = await callContract<{ suppressed: boolean }>(ctx, 'lead@1', 'checkSuppression', { email: lead.email })
  if (!sup) throw new OpenBaseError(409, 'pipeline_missing', 'Pipeline is not installed; Outreach needs its suppression list before it enrolls anyone.')
  return sup.suppressed ? 'suppressed' : null
}

export async function insertEnrollment(ctx: Ctx, seq: SequenceRow, lead: LeadInfo, mailbox: string, companyWebsite: string | null): Promise<EnrollmentRow> {
  return ctx.db.collection('enrollments').insert({
    sequence: seq.id,
    leadRef: lead.ref,
    accountRef: lead.account,
    recipientAddress: lead.email,
    recipientName: lead.name.slice(0, 160),
    companyWebsite,
    mailbox,
    currentStep: 1,
    nextStepAt: new Date().toISOString(),
    lastProposalId: null,
    lastSubject: null,
    lastBody: null,
    threadExternalId: null,
    stopReason: null,
    failedAttempts: 0,
    status: 'enrolled',
  })
}

export type BulkTotals = { enrolled: number; skipped: Record<SkipReason, number> }

export const emptyTotals = (): BulkTotals => ({
  enrolled: 0,
  skipped: { no_email: 0, suppressed: 0, consent_required: 0, already_contacted: 0, other_market: 0, no_market: 0 },
})

export function addTotals(a: BulkTotals, b: BulkTotals): BulkTotals {
  const skipped = { ...a.skipped }
  for (const [k, v] of Object.entries(b.skipped) as [SkipReason, number][]) skipped[k] += v
  return { enrolled: a.enrolled + b.enrolled, skipped }
}

/** Enrolls the given leads, each onto the mailbox with the most room for it, round-robin within the batch. */
export async function enrollBatch(ctx: Ctx, seq: SequenceRow, leads: LeadInfo[]): Promise<BulkTotals> {
  const totals = emptyTotals()
  if (leads.length === 0) return totals
  const rules = await marketRules(ctx, seq)
  const pool = await assignmentPool(ctx)
  if (pool.slots.length === 0) throw new OpenBaseError(409, 'no_active_mailbox', 'No mailbox is active and connected yet, so nobody can be enrolled.')
  for (const lead of leads) {
    const reason = await skipReason(ctx, lead, seq, rules, true)
    if (reason) {
      totals.skipped[reason] += 1
      continue
    }
    const slot = pickMailbox(pool.slots, lead.owner)
    if (!slot) break
    await insertEnrollment(ctx, seq, lead, slot.id, null)
    slot.load += 1
    totals.enrolled += 1
  }
  return totals
}

export const MAX_SELECTED_LEADS = 200
const MARKET_PAGES_PER_RUN = 3

/** Reads the chosen lead refs one by one; refs that do not read as leads are skipped. */
export async function selectedLeads(ctx: Ctx, refs: string[]): Promise<LeadInfo[]> {
  const out: LeadInfo[] = []
  for (const ref of refs) {
    const lead = leadInfo(await readRecord(ctx, ref))
    if (lead) out.push(lead)
  }
  return out
}

/**
 * One stretch of a whole-market enrollment. Pipeline's change feed has no
 * depth limit, unlike its list, so a market of any size is covered; `cursor`
 * says where the next stretch starts.
 */
export async function enrollMarketStretch(ctx: Ctx, seq: SequenceRow, cursor: string | null): Promise<{ totals: BulkTotals; cursor: string | null; more: boolean }> {
  let totals = emptyTotals()
  let next = cursor
  for (let page = 0; page < MARKET_PAGES_PER_RUN; page += 1) {
    const feed = await readChanges(ctx, 'lead@1', { ...(next ? { cursor: next } : {}), limit: 200 })
    if (!feed) return { totals, cursor: next, more: false }
    const leads = feed.items.map(leadInfo).filter((l): l is LeadInfo => l !== null && l.market === seq.market)
    totals = addTotals(totals, await enrollBatch(ctx, seq, leads))
    next = feed.cursor
    if (!feed.more) return { totals, cursor: next, more: false }
  }
  return { totals, cursor: next, more: true }
}

/** Leads of the sequence's market for the picker, newest first, without those Outreach already enrolled. */
export async function marketLeadChoices(ctx: Ctx, seq: SequenceRow): Promise<{ value: string; label: string }[]> {
  const page = await listRecords(ctx, 'lead@1', { where: { market: seq.market }, limit: 100 })
  const out: { value: string; label: string }[] = []
  for (const rec of page.items) {
    const lead = leadInfo(rec)
    if (!lead || lead.suppressed || !lead.email) continue
    if ((await ctx.db.collection('enrollments').count({ leadRef: lead.ref })) > 0) continue
    out.push({ value: lead.ref, label: `${lead.name} · ${lead.email}` })
  }
  return out
}
