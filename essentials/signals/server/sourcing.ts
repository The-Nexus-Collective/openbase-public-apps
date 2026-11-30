import type { InputOf, RecordOf } from '@openbase/app-sdk'
import { OpenBaseError, type ActionContext } from '@openbase/app-sdk/server'
import type app from '../openbase.app'
import { TALLY_AMOUNTS, type DROP_REASONS, type EMAIL_VERDICTS, type RUN_STATUSES, type sourcedPeople, type sourcingPlans } from '../openbase.app'
import type { CONTACT_BASES, LEAD_BASES } from '../shared/contracts'
import { companySizeOf, COMPANY_SIZE_LABELS, hasCriteria, matchesAnyIndustry, matchesAnyTitle, normalizeCriteria, type SearchCriteria } from '../shared/people-search'
import {
  APOLLO_ORIGIN,
  BOUNCER_ORIGIN,
  checkEmail,
  isEmailAddress,
  isPersonalMailbox,
  REVEAL_BATCH,
  revealPeople,
  SEARCH_LAST_PAGE,
  SEARCH_PAGE_SIZE,
  searchPeople,
  type ProviderFailure,
  type RevealedPerson,
} from './providers'
import { contracts, textOf } from './contracts'

type Ctx = ActionContext<typeof app.collections>
type RunStatus = (typeof RUN_STATUSES)[number]
type DropReason = (typeof DROP_REASONS)[number]
type Verdict = (typeof EMAIL_VERDICTS)[number]
type Plan = RecordOf<typeof sourcingPlans>
type PersonRow = InputOf<typeof sourcedPeople>

export const DAILY_TRIGGER = 'dailySourcing'
export const STEP_TRIGGER = 'sourcingStep'

const MAX_PAGES_PER_RUN = 20
const MAX_STEPS_PER_RUN = 80
const MAX_CHECK_ATTEMPTS = 3
// A step that the platform stopped (2 minutes) leaves its run "running"; after this long without a change it counts as stopped.
const STALE_RUN_MS = 15 * 60_000

export const SETUP_HELP = {
  keys: 'Apollo and Bouncer are not connected yet. A workspace admin pastes both API keys under Providers.',
  budget: 'No daily budget for paid lookups is set. A workspace admin sets it under Providers.',
  criteria: 'Say whom to look for: at least one job title or seniority.',
  market: 'This market cannot be read. Check that it still exists in Playbooks and that you may open it.',
  consent: 'This market needs consent before the first contact. People found through a search have not given it, so Signals finds no leads here.',
  pipeline: 'Pipeline is missing. Install it from the OpenGTM bundle in the App Store.',
} as const

export function utcDay(now = new Date()): string {
  return now.toISOString().slice(0, 10)
}

/** The next morning run, 05:00 UTC (06:00 or 07:00 in Central Europe). */
export function nextMorning(now: Date): string {
  const at = new Date(now)
  at.setUTCHours(5, 0, 0, 0)
  if (at.getTime() <= now.getTime() + 60_000) at.setUTCDate(at.getUTCDate() + 1)
  return at.toISOString()
}

export function leadBasisFor(contactBasis: string | null | undefined): (typeof LEAD_BASES)[number] | null {
  const basis = contactBasis as (typeof CONTACT_BASES)[number] | null | undefined
  if (basis === 'opt_out') return 'opt_out'
  if (basis === 'legitimate_interest') return 'legitimate_interest'
  return null
}

export function buyingRoleFor(seniority: string | null): 'decision_maker' | 'champion' | 'influencer' | 'unknown' {
  switch ((seniority ?? '').toLowerCase()) {
    case 'owner':
    case 'founder':
    case 'c_suite':
    case 'partner':
    case 'vp':
      return 'decision_maker'
    case 'head':
    case 'director':
      return 'champion'
    case 'manager':
    case 'senior':
      return 'influencer'
    default:
      return 'unknown'
  }
}

/** How many leads a run should add: the fresh pool is topped up to the target, never beyond. */
export function leadsNeeded(target: number, freshInPipeline: number): number {
  return Math.max(0, target - freshInPipeline)
}

/** How many people one step reveals: one Apollo batch, never more than still needed, and only while the budget pays for the reveal and its check. */
export function revealCount(unseen: number, stillNeeded: number, lookupsLeft: number): number {
  return Math.max(0, Math.min(REVEAL_BATCH, unseen, stillNeeded, Math.floor(lookupsLeft / 2)))
}

/** Whether an address the check answered for goes to Pipeline. */
export function admits(verdict: Verdict, uncertainEmails: 'skip' | 'add'): boolean {
  if (verdict === 'valid') return true
  return (verdict === 'catch_all' || verdict === 'risky') && uncertainEmails === 'add'
}

export function dropReasonFor(verdict: Verdict): DropReason {
  if (verdict === 'invalid') return 'invalid'
  if (verdict === 'catch_all') return 'catch_all'
  if (verdict === 'risky') return 'risky'
  return 'unverifiable'
}

export const VERDICT_LABELS: Record<Verdict, string> = {
  valid: 'Email confirmed',
  catch_all: 'Domain accepts every address (catch-all)',
  risky: 'Email may bounce',
  invalid: 'Email does not exist',
  unknown: 'Email could not be checked',
}

export function criteriaOf(plan: { titles?: unknown; seniorities?: unknown; industries?: unknown; locations?: unknown; companySizes?: unknown }): SearchCriteria {
  return normalizeCriteria(plan)
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function safeUrl(raw: string | null): string | null {
  if (!raw) return null
  try {
    const url = new URL(raw.startsWith('http') ? raw : `https://${raw}`)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href.slice(0, 500) : null
  } catch {
    return null
  }
}

async function freshLeadsInPipeline(ctx: Ctx, marketRef: string, target: number): Promise<number> {
  let found = 0
  let cursor: string | null = null
  for (let page = 0; page < 10 && found < target; page++) {
    const res: { items: Array<Record<string, unknown>>; next: string | null } = await contracts(ctx.formats).list('lead@1', { where: { market: marketRef }, state: 'new', limit: 100, ...(cursor ? { cursor } : {}) })
    found += res.items.filter((l) => l.suppressionState !== 'suppressed').length
    cursor = res.next
    if (!cursor) break
  }
  return found
}

export async function lookupsUsedToday(ctx: Ctx, day = utcDay()): Promise<number> {
  const rows = await ctx.db.collection('sourcingTally').balance({ sum: ['lookups'], where: { day } })
  return rows.reduce((sum, r) => sum + (r.sums.lookups ?? 0), 0)
}

async function runTotals(ctx: Ctx, runId: string): Promise<Tally> {
  const row = (await ctx.db.collection('sourcingTally').balance({ sum: [...TALLY_AMOUNTS], where: { run: runId } }))[0]
  return Object.fromEntries(TALLY_AMOUNTS.map((k) => [k, row?.sums[k] ?? 0])) as Tally
}

function plus(a: Tally, b: Tally): Tally {
  return Object.fromEntries(TALLY_AMOUNTS.map((k) => [k, a[k] + b[k]])) as Tally
}

async function workspaceSetup(ctx: Ctx) {
  const cfg = (await ctx.db.collection('providerConfig').list({ where: { scope: 'workspace' }, limit: 1 }))[0]
  return {
    apolloKey: cfg?.apolloApiKey?.trim() || null,
    bouncerKey: cfg?.bouncerApiKey?.trim() || null,
    budget: cfg?.dailyLookupBudget ?? 0,
  }
}

export async function originsWaiting(ctx: Ctx): Promise<string[]> {
  const origins = await ctx.http.origins.list()
  const approved = new Set(origins.filter((o) => o.status === 'approved').map((o) => o.origin))
  return [APOLLO_ORIGIN, BOUNCER_ORIGIN].filter((o) => !approved.has(o))
}

export async function armDaily(ctx: Ctx, planId: string): Promise<void> {
  await ctx.timers.set({ trigger: DAILY_TRIGGER, key: `daily:${planId}`, at: nextMorning(new Date()), data: { plan: planId } })
}

export async function disarmDaily(ctx: Ctx, planId: string): Promise<void> {
  await ctx.timers.cancel({ trigger: DAILY_TRIGGER, key: `daily:${planId}` })
}

export async function startRun(ctx: Ctx, planId: string, started: 'daily' | 'by_hand') {
  const running = await ctx.db.collection('sourcingRuns').list({ where: { plan: planId, status: 'running' }, limit: 5 })
  for (const r of running) {
    if (Date.now() - Date.parse(r.updatedAt) < STALE_RUN_MS) return r
    await ctx.db.collection('sourcingRuns').update(r.id, { status: 'failed', message: 'This run stopped before it finished. Nothing found so far was lost.' })
  }
  const run = await ctx.db.collection('sourcingRuns').insert({
    plan: planId,
    day: utcDay(),
    started,
    status: 'running',
    goal: 0,
    message: 'Starting…',
  })
  await ctx.timers.set({ trigger: STEP_TRIGGER, key: `step:${run.id}:0`, at: new Date().toISOString(), data: { run: run.id } })
  return run
}

type Tally = Record<(typeof TALLY_AMOUNTS)[number], number>
type StepResult = { tally: Tally; goal?: number; nextPage?: number } & ({ next: true } | { next: false; status: Exclude<RunStatus, 'running'>; message: string })

const zero = (): Tally => ({ found: 0, verified: 0, dropped: 0, added: 0, lookups: 0, pages: 0, steps: 0 })

function stop(tally: Tally, status: Exclude<RunStatus, 'running'>, message: string, extra: { goal?: number; nextPage?: number } = {}): StepResult {
  return { tally, next: false, status, message, ...extra }
}

function providerStop(tally: Tally, provider: 'Apollo' | 'Bouncer', f: ProviderFailure): StepResult {
  switch (f.reason) {
    case 'key':
      return stop(tally, 'needs_setup', `${provider} did not accept the API key. A workspace admin pastes a new one under Providers.`)
    case 'credits':
      return stop(tally, 'budget_reached', `The ${provider} account has no credits left. The next run continues once it has.`)
    case 'rate_limited':
      return stop(tally, 'stopped', `${provider} asked to slow down. The next run continues where this one stopped.`)
    default:
      return stop(tally, 'failed', `${provider} did not answer. The next run tries again.`)
  }
}

/** One step of a run, small enough for one trigger run: the checks before the first step, then one search page and one reveal batch per step. */
export async function runStep(ctx: Ctx, runId: string): Promise<void> {
  const run = await ctx.db.collection('sourcingRuns').get(runId)
  if (!run || run.status !== 'running') return
  const plan = await ctx.db.collection('sourcingPlans').get(run.plan)
  const before = await runTotals(ctx, run.id)

  let result: StepResult
  try {
    if (!plan) result = stop(zero(), 'failed', 'The market’s lead sourcing was removed.')
    else if (run.started === 'daily' && plan.status === 'paused') result = stop(zero(), 'stopped', 'Daily sourcing is paused for this market.')
    else if (before.steps >= MAX_STEPS_PER_RUN) result = stop(zero(), 'done', 'This run did as much as one run may. The next run continues.')
    else result = before.steps === 0 ? await firstStep(ctx, plan) : await searchStep(ctx, plan, { id: run.id, goal: run.goal, added: before.added, pages: before.pages })
  } catch (err) {
    const message =
      err instanceof OpenBaseError && err.status === 403
        ? 'You may no longer do this. Someone with the Signals Analyst role saves the market’s lead sourcing again to run it.'
        : 'Something went wrong in this run. Nothing found so far was lost; the next run tries again.'
    result = stop(zero(), 'failed', message)
  }

  const step: Tally = { ...result.tally, steps: 1 }
  await ctx.db.collection('sourcingTally').post([{ run: run.id, day: run.day, ...step }])
  const total = plus(before, step)
  const goal = result.goal ?? run.goal
  if (plan && result.nextPage !== undefined) await ctx.db.collection('sourcingPlans').update(plan.id, { nextPage: result.nextPage })

  if (result.next) {
    await ctx.db.collection('sourcingRuns').update(run.id, { goal, message: `Working: ${total.added} of ${goal} leads added so far.` })
    await ctx.timers.set({ trigger: STEP_TRIGGER, key: `step:${run.id}:${total.steps}`, at: new Date().toISOString(), data: { run: run.id } })
    return
  }
  await ctx.db.collection('sourcingRuns').update(run.id, { goal, status: result.status, message: result.message.slice(0, 500) })
}

async function firstStep(ctx: Ctx, plan: Plan): Promise<StepResult> {
  const tally = zero()
  const setup = await workspaceSetup(ctx)
  if (!setup.apolloKey || !setup.bouncerKey) return stop(tally, 'needs_setup', SETUP_HELP.keys)
  if (setup.budget < 2) return stop(tally, 'needs_setup', SETUP_HELP.budget)
  const waiting = await originsWaiting(ctx)
  if (waiting.length > 0) {
    const hosts = waiting.map((o) => new URL(o).host).join(' and ')
    return stop(tally, 'needs_setup', `Waiting for a workspace admin to allow ${hosts} under Admin, Outgoing requests.`)
  }
  if (!hasCriteria(criteriaOf(plan))) return stop(tally, 'needs_setup', SETUP_HELP.criteria)

  const market = await contracts(ctx.formats).get(plan.marketRef)
  if (!market) return stop(tally, 'needs_setup', SETUP_HELP.market)
  if (market.state === 'paused') return stop(tally, 'stopped', 'The market is paused in Playbooks.')
  if (!leadBasisFor(textOf(market.contactBasis))) return stop(tally, 'needs_setup', SETUP_HELP.consent)

  const fresh = await freshLeadsInPipeline(ctx, plan.marketRef, plan.dailyTarget)
  const goal = leadsNeeded(plan.dailyTarget, fresh)
  if (goal === 0) return stop(tally, 'pool_full', `Pipeline already holds ${fresh} fresh leads for this market that nobody contacted yet. Nothing to add.`, { goal })
  return { tally, goal, next: true }
}

async function searchStep(ctx: Ctx, plan: Plan, run: { id: string; goal: number; added: number; pages: number }): Promise<StepResult> {
  const tally = zero()
  const setup = await workspaceSetup(ctx)
  if (!setup.apolloKey || !setup.bouncerKey) return stop(tally, 'needs_setup', SETUP_HELP.keys)
  const lookupsLeft = setup.budget - (await lookupsUsedToday(ctx))
  if (lookupsLeft < 2) return stop(tally, 'budget_reached', `Today’s budget of ${setup.budget} paid lookups is used up. The next run continues.`)

  const market = await contracts(ctx.formats).get(plan.marketRef)
  const basis = leadBasisFor(market ? textOf(market.contactBasis) : null)
  if (!market || !basis) return stop(tally, 'needs_setup', market ? SETUP_HELP.consent : SETUP_HELP.market)
  const keys = { apollo: setup.apolloKey, bouncer: setup.bouncerKey }
  const stillNeeded = run.goal - run.added

  const retries = await ctx.db.collection('sourcedPeople').list({ where: { plan: plan.id, outcome: 'retry' }, orderBy: { field: 'updatedAt', direction: 'asc' }, limit: Math.min(REVEAL_BATCH, stillNeeded, lookupsLeft) })
  if (retries.length > 0) {
    const people = retries.map((r) => ({
      row: r.id,
      attempts: r.attempts ?? 0,
      person: { id: r.personKey, name: r.name ?? null, title: r.jobTitle ?? null, email: r.email ?? null, linkedinUrl: null, seniority: null, companyName: r.companyName ?? null, domain: r.domain ?? null, website: null, industry: null, employees: null },
    }))
    return await settle(ctx, { plan, runId: run.id, basis, keys, lookupsLeft, goalLeft: stillNeeded, tally }, people)
  }

  const criteria = criteriaOf(plan)
  const page = Math.min(Math.max(1, plan.nextPage), SEARCH_LAST_PAGE)
  const search = await searchPeople(ctx.http, keys.apollo, criteria, page)
  if (!search.ok) return providerStop(tally, 'Apollo', search)
  tally.pages = 1

  const fitting = search.people.filter((p) => p.hasEmail && matchesAnyTitle(p.title, criteria.titles))
  const seenRows = fitting.length > 0 ? await ctx.db.collection('sourcedPeople').list({ where: { personKey: { in: fitting.map((p) => p.id) } }, limit: 50 }) : []
  const seen = new Set(seenRows.map((r) => r.personKey))
  const unseen = fitting.filter((p) => !seen.has(p.id))
  const lastPage = search.people.length < SEARCH_PAGE_SIZE || page * SEARCH_PAGE_SIZE >= search.total || page >= SEARCH_LAST_PAGE

  if (unseen.length === 0) {
    if (lastPage) {
      return stop(tally, 'exhausted', 'No more new people match this search. Add job titles, company sizes or regions to find more.', { nextPage: 1 })
    }
    if (run.pages + 1 >= MAX_PAGES_PER_RUN) {
      return stop(tally, 'done', `Read ${run.pages + 1} pages of results without enough new matches. The next run reads on.`, { nextPage: page + 1 })
    }
    return { tally, next: true, nextPage: page + 1 }
  }

  const take = revealCount(unseen.length, stillNeeded, lookupsLeft)
  if (take === 0) return stop(tally, 'budget_reached', `Today’s budget of ${setup.budget} paid lookups is used up. The next run continues.`)
  const ids = unseen.slice(0, take).map((p) => p.id)
  const revealed = await revealPeople(ctx.http, keys.apollo, ids)
  if (!revealed.ok) return providerStop(tally, 'Apollo', revealed)
  tally.lookups += revealed.credits
  tally.found += ids.length

  const people = ids.map((id) => ({ row: null, attempts: 0, person: revealed.people.get(id) ?? emptyPerson(id) }))
  return await settle(ctx, { plan, runId: run.id, basis, keys, lookupsLeft: lookupsLeft - revealed.credits, goalLeft: stillNeeded, tally }, people)
}

function emptyPerson(id: string): RevealedPerson {
  return { id, name: null, title: null, email: null, linkedinUrl: null, seniority: null, companyName: null, domain: null, website: null, industry: null, employees: null }
}

type SettleInput = {
  plan: Plan
  runId: string
  basis: (typeof LEAD_BASES)[number]
  keys: { apollo: string; bouncer: string }
  lookupsLeft: number
  goalLeft: number
  tally: Tally
}

type Candidate = { row: string | null; attempts: number; person: RevealedPerson }

/** Checks, dedupes and hands revealed people to Pipeline; every person ends with a row, so no one is revealed twice. */
async function settle(ctx: Ctx, input: SettleInput, candidates: Candidate[]): Promise<StepResult> {
  const { plan, tally } = input
  const criteria = criteriaOf(plan)

  const save = async (c: Candidate, data: Partial<PersonRow> & Pick<PersonRow, 'outcome'>) => {
    const row: PersonRow = {
      personKey: c.person.id,
      plan: plan.id,
      run: input.runId,
      jobTitle: c.person.title?.slice(0, 160) ?? null,
      companyName: c.person.companyName?.slice(0, 200) ?? null,
      domain: c.person.domain?.slice(0, 253) ?? null,
      email: null,
      name: null,
      ...data,
    }
    if (c.row) await ctx.db.collection('sourcedPeople').update(c.row, row)
    else await ctx.db.collection('sourcedPeople').insert(row)
  }
  const drop = async (c: Candidate, reason: DropReason, extra: Partial<PersonRow> = {}) => {
    tally.dropped += 1
    await save(c, { outcome: 'dropped', dropReason: reason, ...extra })
  }

  const toCheck: Array<Candidate & { email: string; hash: string }> = []
  for (const c of candidates) {
    const email = c.person.email?.trim().toLowerCase() ?? ''
    if (!isEmailAddress(email)) {
      await drop(c, 'no_email')
      continue
    }
    const hash = await sha256(email)
    if (isPersonalMailbox(email)) {
      await drop(c, 'personal_address', { emailHash: hash })
      continue
    }
    if (criteria.industries.length > 0 && !matchesAnyIndustry(c.person.industry, criteria.industries)) {
      await drop(c, 'outside_profile', { emailHash: hash })
      continue
    }
    const known = await contracts(ctx.formats).list('lead@1', { where: { email }, limit: 1 })
    if (known.items.length > 0) {
      await drop(c, 'already_in_pipeline', { emailHash: hash, leadRef: known.items[0]!.ref })
      continue
    }
    const suppression = await contracts(ctx.formats).call('lead@1', 'checkSuppression', { email })
    if (suppression.status === 'none') return stop(tally, 'needs_setup', SETUP_HELP.pipeline)
    if (suppression.result.suppressed === true) {
      await drop(c, 'suppressed', { emailHash: hash })
      continue
    }
    toCheck.push({ ...c, email, hash })
  }

  const affordable = Math.max(0, input.lookupsLeft)
  const checking = toCheck.slice(0, affordable)
  const later = toCheck.slice(affordable)
  const checks = await Promise.all(checking.map((c) => checkEmail(ctx.http, input.keys.bouncer, c.email)))

  let halt: StepResult | null = null
  let added = 0
  for (let i = 0; i < checking.length; i++) {
    const c = checking[i]!
    const check = checks[i]!
    const attempts = c.attempts + 1
    if (!check.ok) {
      if (check.reason === 'key' || check.reason === 'credits') halt ??= providerStop(tally, 'Bouncer', check)
      if (check.reason === 'unavailable' && attempts >= MAX_CHECK_ATTEMPTS) {
        await drop(c, 'unverifiable', { emailHash: c.hash, emailVerdict: 'unknown', verdictDetail: 'no_answer', attempts })
      } else {
        await save(c, { outcome: 'retry', emailHash: c.hash, email: c.email, name: c.person.name?.slice(0, 160) ?? null, attempts: check.reason === 'unavailable' ? attempts : c.attempts })
      }
      continue
    }
    tally.lookups += 1
    const checked = { emailHash: c.hash, emailVerdict: check.verdict, verdictDetail: check.detail.slice(0, 60), checkedAt: new Date().toISOString(), attempts }
    if (!admits(check.verdict, input.plan.uncertainEmails)) {
      await drop(c, dropReasonFor(check.verdict), checked)
      continue
    }
    if (added >= input.goalLeft) {
      await save(c, { outcome: 'retry', email: c.email, name: c.person.name?.slice(0, 160) ?? null, ...checked, attempts: c.attempts })
      continue
    }
    tally.verified += 1
    const lead = await handOver(ctx, input, c, check.verdict)
    if (lead === 'no_pipeline') return stop(tally, 'needs_setup', SETUP_HELP.pipeline)
    if (lead.suppressed) {
      await drop(c, 'suppressed', { ...checked, leadRef: lead.ref })
      continue
    }
    added += 1
    tally.added += 1
    await save(c, { outcome: 'added', dropReason: null, leadRef: lead.ref, ...checked })
  }
  for (const c of later) {
    await save(c, { outcome: 'retry', emailHash: c.hash, email: c.email, name: c.person.name?.slice(0, 160) ?? null, attempts: c.attempts })
  }

  if (halt) return halt
  if (later.length > 0) return stop(tally, 'budget_reached', 'Today’s budget of paid lookups is used up. The emails not checked yet are checked first in the next run.')
  if (added >= input.goalLeft) return stop(tally, 'done', `Added ${tally.added} leads in this step; the market’s fresh pool is full again.`)
  return { tally, next: true }
}

async function handOver(ctx: Ctx, input: SettleInput, c: Candidate & { email: string; hash: string }, verdict: Verdict): Promise<{ ref: string; suppressed: boolean } | 'no_pipeline'> {
  const p = c.person
  const domain = p.domain ?? c.email.slice(c.email.lastIndexOf('@') + 1)
  const companyName = (p.companyName ?? domain).slice(0, 200)
  const size = companySizeOf(p.employees)
  await contracts(ctx.formats)
    .call(
      'account@1',
      'upsert',
      {
        name: companyName,
        domain,
        market: input.plan.marketRef,
        ...(safeUrl(p.website) ? { website: safeUrl(p.website)! } : {}),
        ...(p.industry ? { industry: p.industry.slice(0, 120) } : {}),
        ...(size ? { employeeRange: COMPANY_SIZE_LABELS[size] } : {}),
      },
      { idempotencyKey: `signals-sourcing:account:${domain}`.slice(0, 200) },
    )
    .catch(() => null)

  const linkedinUrl = safeUrl(p.linkedinUrl)
  const res = await contracts(ctx.formats).call(
    'lead@1',
    'ingest',
    {
      email: c.email,
      name: (p.name ?? companyName).slice(0, 160),
      companyName,
      domain,
      market: input.plan.marketRef,
      ...(p.title ? { jobTitle: p.title.slice(0, 160) } : {}),
      role: buyingRoleFor(p.seniority),
      ...(linkedinUrl ? { linkedinUrl } : {}),
      basis: input.basis,
      source: 'signals_sourcing',
    },
    { idempotencyKey: `signals-sourcing:lead:${c.hash}` },
  )
  if (res.status === 'none') return 'no_pipeline'
  const ref = textOf(res.result.id)
  if (!ref) return 'no_pipeline'
  await ctx.db.collection('signalEvents').insert({
    domain,
    companyName,
    accountRef: textOf(res.result.account),
    leadRef: ref,
    category: 'lead_sourced',
    weight: verdict === 'valid' ? 15 : 8,
    emailVerdict: verdict,
    summary: `Found by the lead search for ${input.plan.marketName}${p.title ? ` as ${p.title}` : ''}. ${VERDICT_LABELS[verdict]} (Bouncer).`.slice(0, 2_000),
  })
  return { ref, suppressed: res.result.suppressed === true }
}
