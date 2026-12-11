import { APP_ACTOR_ID } from '@openbase/app-sdk'
import { OpenBaseError } from '@openbase/app-sdk/server'
import { TALLY_AMOUNTS, type SOURCING_SOURCES } from '../openbase.app'
import { localizedHint, PIPELINE_CRM_REQUIRED_HINT } from '../shared/crm-hints'
import { hasCriteria, matchesAnyIndustry, matchesAnyTitle, normalizeCriteria, type SearchCriteria } from '../shared/people-search'
import { AllocationReadError, computePlanAllocation } from './allocator'
import { reserveMarketBudget, settleMarketBudget, STEP_COST_ESTIMATES_CENTS } from './budget'
import { contracts, textOf } from './contracts'
import { PLACES_ORIGIN } from './places/client'
import { initPlacesRun, runPlacesStep } from './places/runner'
import {
  APOLLO_ORIGIN,
  buildProviderStatus,
  isEmailAddress,
  isPersonalMailbox,
  listHttpApiAccounts,
  MILLIONVERIFIER_MAX_PER_TICK,
  MILLIONVERIFIER_ORIGIN,
  REVEAL_BATCH,
  revealPeople,
  SEARCH_LAST_PAGE,
  SEARCH_PAGE_SIZE,
  searchPeople,
  selectProviderAccount,
  SIGNAL_PROVIDERS,
  type RevealedPerson,
} from './providers'
import { initLlmResearchRun, runLlmResearchStep } from './research/runner'
import {
  admits,
  buyingRoleFor,
  capStopMessage,
  dropReasonFor,
  leadBasisFor,
  plusTally,
  providerStop,
  sha256,
  stepCandidateDossierAndIngest,
  stopStep,
  VERDICT_LABELS,
  verifyCandidatesForDossier,
  zeroTally,
  type Ctx,
  type DropReason,
  type PersonRow,
  type Plan,
  type StepResult,
  type Tally,
} from './sourcing-pipeline'

export { admits, buyingRoleFor, dropReasonFor, leadBasisFor, VERDICT_LABELS }

export const DAILY_TRIGGER = 'dailySourcing'
export const WEEKLY_RESEARCH_TRIGGER = 'weeklyLlmResearch'
export const STEP_TRIGGER = 'sourcingStep'

const MAX_PAGES_PER_RUN = 20
const MAX_STEPS_PER_RUN = 250
// A step that the platform stopped (2 minutes) leaves its run "running"; after this long without a change it counts as stopped.
const STALE_RUN_MS = 15 * 60_000
/** Expiry TTL for temporary run working data in `sourcingRunWorkspaces`. */
export const RUN_WORKSPACE_TTL_MS = 24 * 60 * 60 * 1000

export async function readRunWorkingData(ctx: Ctx, runId: string, now = Date.now()): Promise<Record<string, unknown> | null> {
  const [row] = await ctx.db.collection('sourcingRunWorkspaces').list({ where: { runId }, limit: 1 })
  if (!row) return null
  const expiresMs = Date.parse(row.expiresAt)
  if (!Number.isFinite(expiresMs) || expiresMs <= now) {
    await clearRunWorkingData(ctx, runId)
    return null
  }
  return row.workingData ?? null
}

export async function saveRunWorkingData(
  ctx: Ctx,
  runId: string,
  workingData: Record<string, unknown>,
  now = Date.now(),
): Promise<void> {
  const expiresAt = new Date(now + RUN_WORKSPACE_TTL_MS).toISOString()
  const [existing] = await ctx.db.collection('sourcingRunWorkspaces').list({ where: { runId }, limit: 1 })
  if (existing) {
    await ctx.db.collection('sourcingRunWorkspaces').update(existing.id, { expiresAt, workingData })
    return
  }
  const initiator = ctx.user?.id && ctx.user.id !== APP_ACTOR_ID ? ctx.user.id : null
  try {
    await ctx.db.collection('sourcingRunWorkspaces').insert({
      runId,
      expiresAt,
      workingData,
      ...(initiator ? { initiator } : {}),
    })
  } catch (err) {
    if (!isConflict(err)) throw err
    const [raced] = await ctx.db.collection('sourcingRunWorkspaces').list({ where: { runId }, limit: 1 })
    if (raced) await ctx.db.collection('sourcingRunWorkspaces').update(raced.id, { expiresAt, workingData })
  }
}

export async function clearRunWorkingData(ctx: Ctx, runId: string): Promise<void> {
  const rows = await ctx.db.collection('sourcingRunWorkspaces').list({ where: { runId }, limit: 5 }).catch(() => [])
  for (const row of rows) {
    await ctx.db.collection('sourcingRunWorkspaces').update(row.id, { workingData: null }).catch(() => null)
    await ctx.db.collection('sourcingRunWorkspaces').delete(row.id).catch(() => null)
    await ctx.db.collection('sourcingRunWorkspaces').purge(row.id).catch(() => null)
  }
}

export async function sweepExpiredRunWorkspaces(ctx: Ctx, now = Date.now()): Promise<number> {
  const rows = await ctx.db.collection('sourcingRunWorkspaces').list({ limit: 50 }).catch(() => [])
  let cleared = 0
  for (const row of rows) {
    const expiresMs = Date.parse(row.expiresAt)
    if (!Number.isFinite(expiresMs) || expiresMs <= now) {
      await clearRunWorkingData(ctx, row.runId)
      cleared += 1
    }
  }
  return cleared
}

export const SETUP_HELP = {
  budget: 'No daily budget for paid lookups is set. A workspace admin sets it under Providers.',
  criteria: 'Say whom to look for: at least one job title or seniority.',
  angle: 'Assign an active messaging angle from Playbooks before running this sourcing plan.',
  angleStopped: 'The messaging angle for this sourcing plan is no longer active in Playbooks. Choose an active angle to resume.',
  market: 'This market cannot be read. Check that it still exists in Playbooks and that you may open it.',
  pipeline: PIPELINE_CRM_REQUIRED_HINT.en,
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

/** How many leads a run should add: the fresh pool is topped up to the target, never beyond. */
export function leadsNeeded(target: number, freshInPipeline: number): number {
  return Math.max(0, target - freshInPipeline)
}

/** How many people one Apollo step reveals: one batch, never more than still needed, and only while the budget pays for reveal and check. */
export function revealCount(unseen: number, stillNeeded: number, lookupsLeft: number): number {
  return Math.max(0, Math.min(REVEAL_BATCH, unseen, stillNeeded, Math.floor(lookupsLeft / 2)))
}

export function criteriaOf(plan: { titles?: unknown; seniorities?: unknown; industries?: unknown; locations?: unknown; companySizes?: unknown }): SearchCriteria {
  return normalizeCriteria(plan)
}

/** True when a messaging angle contract item is active (testing or scaling; null state from untagged test fixtures is allowed). */
export function isActiveAngleState(state: string | null | undefined): boolean {
  return state !== 'stopped' && state !== 'draft'
}

/**
 * Legacy plans upgraded from before per-angle sourcing have no `messageRef`.
 * Pause them and cancel their daily timer until a person assigns an active angle.
 */
export async function pauseLegacyPlanIfNeeded(
  ctx: Ctx,
  plan: { id: string; messageRef?: string | null; source?: (typeof SOURCING_SOURCES)[number] | null; status: string },
): Promise<boolean> {
  if (plan.messageRef && plan.messageRef.trim()) return false
  const patch: Record<string, unknown> = {}
  if (plan.status !== 'paused') patch.status = 'paused'
  if (!plan.source) patch.source = 'apollo'
  if (Object.keys(patch).length > 0) {
    await ctx.db.collection('sourcingPlans').update(plan.id, patch)
  }
  await disarmDaily(ctx, plan.id)
  return true
}

export async function lookupsUsedToday(ctx: Ctx, day = utcDay()): Promise<number> {
  const rows = await ctx.db.collection('sourcingTally').balance({ sum: ['lookups'], where: { day } })
  return rows.reduce((sum, r) => sum + (r.sums.lookups ?? 0), 0)
}

async function runTotals(ctx: Ctx, runId: string): Promise<Tally> {
  const row = (await ctx.db.collection('sourcingTally').balance({ sum: [...TALLY_AMOUNTS], where: { run: runId } }))[0]
  return Object.fromEntries(TALLY_AMOUNTS.map((k) => [k, row?.sums[k] ?? 0])) as Tally
}

async function workspaceSetup(ctx: Ctx) {
  const [[cfg], accounts, origins] = await Promise.all([
    ctx.db.collection('providerConfig').list({ where: { scope: 'workspace' }, limit: 1 }),
    listHttpApiAccounts(ctx.connectors),
    ctx.http.origins.list(),
  ])
  return {
    apolloAccountId: selectProviderAccount(accounts, SIGNAL_PROVIDERS.apollo)?.id ?? null,
    googlePlacesAccountId: selectProviderAccount(accounts, SIGNAL_PROVIDERS.googlePlaces)?.id ?? null,
    millionVerifierAccountId: selectProviderAccount(accounts, SIGNAL_PROVIDERS.millionVerifier)?.id ?? null,
    budget: cfg?.dailyLookupBudget ?? 0,
    accounts,
    origins,
  }
}

export type SourceProvider = 'googlePlaces' | 'millionVerifier' | 'apollo'

export type SourceRequirement = {
  providers: readonly SourceProvider[]
  origins: readonly string[]
  minDailyLookupBudget: number
  needsCriteria: boolean
}

/** Single source of truth for what each sourcing adapter needs to run, shared by the runner and `leadSourcingSetup`. */
export function requirementsForSource(source: (typeof SOURCING_SOURCES)[number]): SourceRequirement {
  if (source === 'places') {
    return {
      providers: ['googlePlaces', 'millionVerifier'],
      origins: [PLACES_ORIGIN, MILLIONVERIFIER_ORIGIN],
      minDailyLookupBudget: 1,
      needsCriteria: false,
    }
  }
  if (source === 'llm_research') {
    return {
      providers: ['millionVerifier'],
      origins: [MILLIONVERIFIER_ORIGIN],
      minDailyLookupBudget: 1,
      needsCriteria: false,
    }
  }
  return {
    providers: ['apollo', 'millionVerifier'],
    origins: [APOLLO_ORIGIN, MILLIONVERIFIER_ORIGIN],
    minDailyLookupBudget: 2,
    needsCriteria: true,
  }
}

export function aggregateSourceRequirements(sources: readonly (typeof SOURCING_SOURCES)[number][]): SourceRequirement {
  const providers = new Set<SourceProvider>()
  const origins = new Set<string>()
  let minDailyLookupBudget = 0
  let needsCriteria = false
  for (const source of sources) {
    const req = requirementsForSource(source)
    for (const p of req.providers) providers.add(p)
    for (const o of req.origins) origins.add(o)
    minDailyLookupBudget = Math.max(minDailyLookupBudget, req.minDailyLookupBudget)
    if (req.needsCriteria) needsCriteria = true
  }
  return {
    providers: [...providers],
    origins: [...origins],
    minDailyLookupBudget,
    needsCriteria,
  }
}

function requiredProvidersForSource(source: (typeof SOURCING_SOURCES)[number]) {
  return requirementsForSource(source).providers.map((p) => SIGNAL_PROVIDERS[p])
}

function providerSetupBlock(
  setup: Awaited<ReturnType<typeof workspaceSetup>>,
  source: (typeof SOURCING_SOURCES)[number],
): string | null {
  const statuses = requiredProvidersForSource(source).map((spec) =>
    buildProviderStatus(spec, { origins: setup.origins, accounts: setup.accounts }),
  )
  const missingConnection = statuses.find((s) => !s.connectionGranted)
  if (missingConnection?.nextStep) return missingConnection.nextStep
  const unapproved = statuses.filter((s) => !s.originApproved)
  if (unapproved.length > 0) {
    const hosts = unapproved.map((s) => new URL(s.origin!).host).join(' and ')
    return `Waiting for a workspace admin to approve ${hosts} for Signals under Admin → Outgoing requests.`
  }
  return null
}

export async function originsWaiting(ctx: Ctx, source: (typeof SOURCING_SOURCES)[number]): Promise<string[]> {
  const origins = await ctx.http.origins.list()
  const approved = new Set(origins.filter((o) => o.status === 'approved').map((o) => o.origin))
  return requirementsForSource(source).origins.filter((o) => !approved.has(o))
}

function isOriginApprovedIn(origins: readonly { origin: string; status: string }[], origin: string): boolean {
  return origins.some((o) => o.origin === origin && o.status === 'approved')
}

export async function armDaily(ctx: Ctx, planId: string): Promise<void> {
  await ctx.timers.set({ trigger: DAILY_TRIGGER, key: `daily:${planId}`, at: nextMorning(new Date()), data: { plan: planId } })
}

export async function disarmDaily(ctx: Ctx, planId: string): Promise<void> {
  await ctx.timers.cancel({ trigger: DAILY_TRIGGER, key: `daily:${planId}` })
}

function isConflict(err: unknown): boolean {
  if (err instanceof OpenBaseError) return err.code === 'conflict' || err.status === 409
  if (err && typeof err === 'object') {
    const e = err as { code?: unknown; status?: unknown }
    return e.code === 'conflict' || e.status === 409
  }
  return false
}

export async function startRun(
  ctx: Ctx,
  planId: string,
  started: 'daily' | 'weekly' | 'by_hand',
  opts: { scheduleSlotKey?: string } = {},
) {
  if (opts.scheduleSlotKey) {
    const [existingSlot] = await ctx.db.collection('sourcingRuns').list({
      where: { scheduleSlotKey: opts.scheduleSlotKey },
      limit: 1,
    })
    if (existingSlot) return existingSlot
  }

  const running = await ctx.db.collection('sourcingRuns').list({ where: { plan: planId, status: 'running' }, limit: 5 })
  for (const r of running) {
    if (Date.now() - Date.parse(r.updatedAt) < STALE_RUN_MS) return r
    await ctx.db.collection('sourcingRuns').update(r.id, {
      status: 'failed',
      activeLockKey: null,
      message: 'This run stopped before it finished. Nothing found so far was lost.',
    })
  }
  let run
  try {
    run = await ctx.db.collection('sourcingRuns').insert({
      plan: planId,
      day: utcDay(),
      started,
      status: 'running',
      goal: 0,
      message: 'Starting…',
      activeLockKey: planId,
      ...(opts.scheduleSlotKey ? { scheduleSlotKey: opts.scheduleSlotKey } : {}),
    })
  } catch (err) {
    if (!isConflict(err)) throw err
    if (opts.scheduleSlotKey) {
      const [existingSlot] = await ctx.db.collection('sourcingRuns').list({
        where: { scheduleSlotKey: opts.scheduleSlotKey },
        limit: 1,
      })
      if (existingSlot) return existingSlot
    }
    const [existing] = await ctx.db.collection('sourcingRuns').list({ where: { activeLockKey: planId }, limit: 1 })
    if (existing) return existing
    throw err
  }
  await ctx.timers.set({ trigger: STEP_TRIGGER, key: `step:${run.id}:0`, at: new Date().toISOString(), data: { run: run.id } })
  return run
}

/** One step of a run, bounded for one trigger invocation; dispatches by plan.source adapter. */
export async function runStep(ctx: Ctx, runId: string): Promise<void> {
  const run = await ctx.db.collection('sourcingRuns').get(runId)
  if (!run || run.status !== 'running') return
  const plan = await ctx.db.collection('sourcingPlans').get(run.plan)
  const before = await runTotals(ctx, run.id)

  let result: StepResult
  try {
    if (!plan) {
      result = stopStep(zeroTally(), 'failed', 'The sourcing plan was removed.')
    } else if (await pauseLegacyPlanIfNeeded(ctx, plan)) {
      result = stopStep(zeroTally(), 'needs_setup', SETUP_HELP.angle)
    } else if ((run.started === 'daily' || run.started === 'weekly') && plan.status === 'paused') {
      result = stopStep(zeroTally(), 'stopped', 'Scheduled sourcing is paused for this plan.')
    } else if (before.steps >= MAX_STEPS_PER_RUN) {
      result = stopStep(zeroTally(), 'done', 'This run did as much as one run may. The next run continues.')
    } else if (before.steps === 0) {
      result = await firstStep(ctx, plan)
    } else {
      const workingData = await readRunWorkingData(ctx, run.id)
      result = await nextSourceStep(ctx, plan, {
        id: run.id,
        goal: run.goal,
        added: before.added,
        pages: before.pages,
        runState: run.runState ?? null,
        workingData,
      })
    }
  } catch (err) {
    const message =
      err instanceof OpenBaseError && err.status === 403
        ? 'You may no longer do this. Someone with the Signals Analyst role saves the sourcing plan again to run it.'
        : 'Something went wrong in this run. Nothing found so far was lost; the next run tries again.'
    result = stopStep(zeroTally(), 'failed', message)
  }

  const step: Tally = { ...result.tally, steps: 1 }
  await ctx.db.collection('sourcingTally').post([{ run: run.id, day: run.day, ...step }])
  const total = plusTally(before, step)
  const goal = result.goal ?? run.goal

  if (plan) {
    const patch: Record<string, unknown> = { ...(result.planPatch ?? {}) }
    if (result.nextPage !== undefined) patch.nextPage = result.nextPage
    if (Object.keys(patch).length > 0) {
      await ctx.db.collection('sourcingPlans').update(plan.id, patch)
    }
  }

  const runPatch: Record<string, unknown> = { goal }
  if (result.runState !== undefined) runPatch.runState = result.runState

  if (result.next) {
    if (result.workingData !== undefined) {
      if (result.workingData === null) await clearRunWorkingData(ctx, run.id)
      else await saveRunWorkingData(ctx, run.id, result.workingData)
    }
    await ctx.db.collection('sourcingRuns').update(run.id, {
      ...runPatch,
      message: `Working: ${total.added} of ${goal} leads added (${total.dossiersReady} dossiers ready).`,
    })
    await ctx.timers.set({ trigger: STEP_TRIGGER, key: `step:${run.id}:${total.steps}`, at: new Date().toISOString(), data: { run: run.id } })
    return
  }
  await clearRunWorkingData(ctx, run.id)
  await sweepExpiredRunWorkspaces(ctx)
  await ctx.db.collection('sourcingRuns').update(run.id, {
    ...runPatch,
    status: result.status,
    activeLockKey: null,
    message: result.message.slice(0, 500),
  })
}

async function firstStep(ctx: Ctx, plan: Plan): Promise<StepResult> {
  const tally = zeroTally()
  if (await pauseLegacyPlanIfNeeded(ctx, plan)) {
    return stopStep(tally, 'needs_setup', SETUP_HELP.angle)
  }
  const source = plan.source ?? 'apollo'

  const setup = await workspaceSetup(ctx)
  const req = requirementsForSource(source)
  const providerBlock = providerSetupBlock(setup, source)
  if (providerBlock) return stopStep(tally, 'needs_setup', providerBlock)
  if (setup.budget < req.minDailyLookupBudget) return stopStep(tally, 'needs_setup', SETUP_HELP.budget)
  if (req.needsCriteria && !hasCriteria(criteriaOf(plan))) return stopStep(tally, 'needs_setup', SETUP_HELP.criteria)

  const angle = await contracts(ctx.formats).get(plan.messageRef!)
  if (!angle || angle.format !== 'message@1') return stopStep(tally, 'needs_setup', SETUP_HELP.angle)
  if (!isActiveAngleState(angle.state)) {
    await ctx.db.collection('sourcingPlans').update(plan.id, { status: 'paused' })
    await disarmDaily(ctx, plan.id)
    return stopStep(tally, 'stopped', SETUP_HELP.angleStopped)
  }

  const market = await contracts(ctx.formats).get(plan.marketRef)
  if (!market) return stopStep(tally, 'needs_setup', SETUP_HELP.market)
  if (market.state === 'paused') return stopStep(tally, 'stopped', 'The market is paused in Playbooks.')
  if (!leadBasisFor(textOf(market.contactBasis))) return stopStep(tally, 'needs_setup', SETUP_HELP.market)

  let allocation: Awaited<ReturnType<typeof computePlanAllocation>>
  try {
    allocation = await computePlanAllocation(ctx, plan)
  } catch (err) {
    if (err instanceof AllocationReadError) {
      return stopStep(
        tally,
        'failed',
        'Could not read current Pipeline leads to size demand. Sourcing was aborted to avoid oversourcing; the next run tries again.',
      )
    }
    throw err
  }
  const { demand, planGoal, briefing } = allocation
  if (demand.mode === 'zero_slots') {
    return stopStep(tally, 'pool_full', 'Reported sending capacity has 0 first-touch slots today. Nothing to source.', { goal: 0 })
  }
  if (demand.mode === 'zero_mailboxes' && demand.gap === 0) {
    return stopStep(
      tally,
      'pool_full',
      `No sending mailboxes are connected yet and Pipeline already holds ${demand.freshPool} seed leads with dossiers.`,
      { goal: 0 },
    )
  }
  if (planGoal <= 0) {
    return stopStep(
      tally,
      'pool_full',
      `Pipeline already holds ${demand.freshPool} fresh dossier-ready leads for this market (target buffer ${demand.targetBuffer}). Nothing to add.`,
      { goal: 0 },
    )
  }

  if (source === 'places') {
    return initPlacesRun(ctx, plan, market, angle, planGoal)
  }
  if (source === 'llm_research') {
    return initLlmResearchRun(ctx, plan, market, angle, planGoal, briefing)
  }
  return {
    tally,
    goal: planGoal,
    runState: { source: 'apollo', phase: 'searching' },
    workingData: { deferredRetryIds: [], languageCode: textOf(market.language) ?? 'en' },
    next: true,
  }
}

async function nextSourceStep(
  ctx: Ctx,
  plan: Plan,
  run: {
    id: string
    goal: number
    added: number
    pages: number
    runState: Record<string, unknown> | null
    workingData: Record<string, unknown> | null
  },
): Promise<StepResult> {
  const tally = zeroTally()
  const setup = await workspaceSetup(ctx)
  const source = plan.source ?? 'apollo'

  // Revalidate active angle and market on every continuation step.
  if (await pauseLegacyPlanIfNeeded(ctx, plan)) {
    return stopStep(tally, 'needs_setup', SETUP_HELP.angle)
  }
  const angle = await contracts(ctx.formats).get(plan.messageRef!)
  if (!angle || angle.format !== 'message@1') return stopStep(tally, 'needs_setup', SETUP_HELP.angle)
  if (!isActiveAngleState(angle.state)) {
    await ctx.db.collection('sourcingPlans').update(plan.id, { status: 'paused' })
    await disarmDaily(ctx, plan.id)
    return stopStep(tally, 'stopped', SETUP_HELP.angleStopped)
  }

  const market = await contracts(ctx.formats).get(plan.marketRef)
  if (!market) return stopStep(tally, 'needs_setup', SETUP_HELP.market)
  if (market.state === 'paused') return stopStep(tally, 'stopped', 'The market is paused in Playbooks.')
  const basis = leadBasisFor(textOf(market.contactBasis))
  if (!basis) return stopStep(tally, 'needs_setup', SETUP_HELP.market)

  const lookupsLeft = setup.budget - (await lookupsUsedToday(ctx))
  const stillNeeded = run.goal - run.added
  const providerBlock = providerSetupBlock(setup, source)
  if (providerBlock) return stopStep(tally, 'needs_setup', providerBlock)

  if (source === 'places') {
    return runPlacesStep(ctx, {
      plan,
      market,
      angle,
      runId: run.id,
      workingDataRaw: run.workingData,
      basis,
      googlePlacesAccountId: setup.googlePlacesAccountId!,
      millionVerifierAccountId: setup.millionVerifierAccountId!,
      lookupsLeft,
      budget: setup.budget,
      goalLeft: stillNeeded,
      addedSoFar: run.added,
    })
  }

  if (source === 'llm_research') {
    const placesApproved = setup.googlePlacesAccountId ? isOriginApprovedIn(setup.origins, PLACES_ORIGIN) : false
    return runLlmResearchStep(ctx, {
      plan,
      runId: run.id,
      workingDataRaw: run.workingData,
      basis,
      googlePlacesAccountId: setup.googlePlacesAccountId,
      placesApproved,
      millionVerifierAccountId: setup.millionVerifierAccountId!,
      lookupsLeft,
      budget: setup.budget,
      goalLeft: stillNeeded,
      addedSoFar: run.added,
    })
  }

  return apolloSearchStep(ctx, plan, run, {
    basis,
    language: textOf(market.language) ?? 'en',
    apolloAccountId: setup.apolloAccountId!,
    millionVerifierAccountId: setup.millionVerifierAccountId!,
    lookupsLeft,
    budget: setup.budget,
    stillNeeded,
  })
}

async function apolloSearchStep(
  ctx: Ctx,
  plan: Plan,
  run: {
    id: string
    goal: number
    added: number
    pages: number
    runState: Record<string, unknown> | null
    workingData: Record<string, unknown> | null
  },
  input: {
    basis: NonNullable<ReturnType<typeof leadBasisFor>>
    language: string
    apolloAccountId: string
    millionVerifierAccountId: string
    lookupsLeft: number
    budget: number
    stillNeeded: number
  },
): Promise<StepResult> {
  const tally = zeroTally()
  const deferredRetryIds = Array.isArray(run.workingData?.deferredRetryIds)
    ? (run.workingData.deferredRetryIds as unknown[]).filter((v): v is string => typeof v === 'string')
    : []
  const deferred = new Set(deferredRetryIds)
  const publicState = (phase = 'searching') => ({ source: 'apollo', phase })
  const keepWork = (nextDeferred = deferredRetryIds) => ({ deferredRetryIds: nextDeferred, languageCode: input.language })
  const planPatch = { lastCollectedAt: new Date().toISOString() }

  if (input.stillNeeded <= 0) {
    return stopStep(tally, 'done', `Added ${run.added} leads with dossiers; the market’s fresh pool is full again.`, {
      runState: publicState('done'),
      planPatch,
    })
  }

  // Priority 0: Finish dossier building & Pipeline ingest for verified Apollo candidates
  const [ingestingRow] = await ctx.db.collection('sourcedPeople').list({
    where: { plan: plan.id, outcome: 'pending', stage: 'ingesting' },
    orderBy: { field: 'updatedAt', direction: 'asc' },
    limit: 1,
  })
  const [dossierRow] = ingestingRow
    ? [ingestingRow]
    : await ctx.db.collection('sourcedPeople').list({
        where: { plan: plan.id, outcome: 'pending', stage: 'dossier' },
        orderBy: { field: 'updatedAt', direction: 'asc' },
        limit: 1,
      })
  if (dossierRow) {
    const res = await stepCandidateDossierAndIngest(
      ctx,
      { plan, runId: run.id, basis: input.basis, tally, collectedBy: 'signals/dossier' },
      dossierRow,
    )
    if (res.status === 'no_pipeline') {
      return stopStep(tally, 'needs_setup', localizedHint(PIPELINE_CRM_REQUIRED_HINT, input.language), { runState: publicState('dossier') })
    }
    if (res.status === 'halt') return stopStep(tally, res.haltStatus, res.haltMessage, { runState: publicState('dossier') })
    if (res.status === 'added' && run.added + 1 >= run.goal) {
      return stopStep(tally, 'done', `Added ${run.added + 1} leads with dossiers; the market’s fresh pool is full again.`, {
        runState: publicState('done'),
        planPatch,
      })
    }
    return { tally, runState: publicState('dossier'), workingData: keepWork(), planPatch, next: true }
  }

  // Priority 1: Verify pending / retry Apollo candidates via MillionVerifier (1 per tick) -> moves to `dossier`
  const [verifyingRows, retryRows] = await Promise.all([
    ctx.db.collection('sourcedPeople').list({
      where: { plan: plan.id, outcome: 'pending', stage: 'verifying' },
      orderBy: { field: 'updatedAt', direction: 'asc' },
      limit: 5,
    }),
    ctx.db.collection('sourcedPeople').list({
      where: { plan: plan.id, outcome: 'retry' },
      orderBy: { field: 'updatedAt', direction: 'asc' },
      limit: 20,
    }),
  ])
  const readyVerify = [
    ...retryRows.filter((r) => !deferred.has(r.id) && r.email),
    ...verifyingRows.filter((r) => !deferred.has(r.id) && r.email),
  ].slice(0, MILLIONVERIFIER_MAX_PER_TICK)

  if (readyVerify.length > 0) {
    if (input.lookupsLeft < 1) {
      return stopStep(tally, 'budget_reached', `Today’s budget of ${input.budget} paid lookups is used up. The next run continues.`, {
        runState: publicState('verifying'),
      })
    }
    const verified = await verifyCandidatesForDossier(
      ctx,
      {
        plan,
        runId: run.id,
        language: input.language,
        millionVerifierAccountId: input.millionVerifierAccountId,
        lookupsLeft: input.lookupsLeft,
        sourceTag: 'signals_sourcing',
        sourceLabel: 'Apollo',
        tally,
      },
      readyVerify,
    )
    const nextDeferred = [...new Set([...deferredRetryIds, ...verified.deferredIds])]
    if (verified.halt) return { ...verified.halt, runState: publicState('verifying') }
    return { tally, runState: publicState('verifying'), workingData: keepWork(nextDeferred), planPatch, next: true }
  }

  if (input.lookupsLeft < 2) {
    return stopStep(tally, 'budget_reached', `Today’s budget of ${input.budget} paid lookups is used up. The next run continues.`, {
      runState: publicState('searching'),
    })
  }

  const criteria = criteriaOf(plan)
  const page = Math.min(Math.max(1, plan.nextPage), SEARCH_LAST_PAGE)
  const search = await searchPeople(ctx.connectors, input.apolloAccountId, criteria, page)
  if (!search.ok) return providerStop(tally, 'Apollo', search, { runState: publicState('searching') })
  tally.pages = 1

  const fitting = search.people.filter((p) => p.hasEmail && matchesAnyTitle(p.title, criteria.titles))
  const seenRows =
    fitting.length > 0
      ? await ctx.db.collection('sourcedPeople').list({ where: { personKey: { in: fitting.map((p) => p.id) } }, limit: 50 })
      : []
  const seen = new Set(seenRows.map((r) => r.personKey))
  const unseen = fitting.filter((p) => !seen.has(p.id))
  const lastPage = search.people.length < SEARCH_PAGE_SIZE || page * SEARCH_PAGE_SIZE >= search.total || page >= SEARCH_LAST_PAGE

  if (unseen.length === 0) {
    if (lastPage) {
      return stopStep(tally, 'exhausted', 'No more new people match this search. Add job titles, company sizes or regions to find more.', { nextPage: 1, runState: publicState('exhausted') })
    }
    if (run.pages + 1 >= MAX_PAGES_PER_RUN) {
      return stopStep(tally, 'done', `Read ${run.pages + 1} pages of results without enough new matches. The next run reads on.`, { nextPage: page + 1, runState: publicState('done') })
    }
    return { tally, next: true, nextPage: page + 1, runState: publicState('searching'), workingData: keepWork() }
  }

  const take = revealCount(unseen.length, input.stillNeeded, input.lookupsLeft)
  if (take === 0) return stopStep(tally, 'budget_reached', `Today’s budget of ${input.budget} paid lookups is used up. The next run continues.`)
  const ids = unseen.slice(0, take).map((p) => p.id)

  const reserved = await reserveMarketBudget(ctx, {
    marketRef: plan.marketRef,
    marketName: plan.marketName,
    stepKind: 'apollo_reveal',
    amountCents: take * STEP_COST_ESTIMATES_CENTS.apollo_reveal,
    runRef: run.id,
  })
  if (!reserved.ok) {
    return stopStep(tally, 'budget_reached', capStopMessage(reserved.reason, reserved.remainingDailyCents, reserved.remainingMonthlyCents))
  }

  const revealed = await revealPeople(ctx.connectors, input.apolloAccountId, ids)
  if (!revealed.ok) {
    const release = revealed.reason === 'key' || revealed.reason === 'not_connected' || revealed.reason === 'credits' || revealed.reason === 'rate_limited'
    await settleMarketBudget(ctx, reserved.reservation, { kind: release ? 'released' : 'uncertain' })
    return providerStop(tally, 'Apollo', revealed)
  }
  await settleMarketBudget(ctx, reserved.reservation, {
    kind: 'settled',
    actualCents: revealed.credits * STEP_COST_ESTIMATES_CENTS.apollo_reveal,
  })
  tally.lookups += revealed.credits
  tally.found += ids.length

  const people = ids.map((id) => revealed.people.get(id) ?? emptyPerson(id))
  return persistApolloRevealed(ctx, { plan, runId: run.id, deferredRetryIds, language: input.language, tally }, people)
}

function emptyPerson(id: string): RevealedPerson {
  return { id, name: null, title: null, email: null, linkedinUrl: null, seniority: null, companyName: null, domain: null, website: null, industry: null, employees: null }
}

async function persistApolloRevealed(
  ctx: Ctx,
  input: {
    plan: Plan
    runId: string
    deferredRetryIds: string[]
    language: string
    tally: Tally
  },
  people: readonly RevealedPerson[],
): Promise<StepResult> {
  const { plan, tally } = input
  const criteria = criteriaOf(plan)

  const insertDrop = async (p: RevealedPerson, reason: DropReason, extra: Partial<PersonRow> = {}) => {
    tally.dropped += 1
    await ctx.db.collection('sourcedPeople').insert({
      personKey: p.id,
      plan: plan.id,
      run: input.runId,
      stage: 'done',
      jobTitle: p.title?.slice(0, 160) ?? null,
      companyName: p.companyName?.slice(0, 200) ?? null,
      domain: p.domain?.slice(0, 253) ?? null,
      email: null,
      name: null,
      outcome: 'dropped',
      dropReason: reason,
      ...extra,
    })
  }

  for (const p of people) {
    const email = p.email?.trim().toLowerCase() ?? ''
    if (!isEmailAddress(email)) {
      await insertDrop(p, 'no_email')
      continue
    }
    const hash = await sha256(email)
    if (isPersonalMailbox(email)) {
      await insertDrop(p, 'personal_address', { emailHash: hash })
      continue
    }
    if (criteria.industries.length > 0 && !matchesAnyIndustry(p.industry, criteria.industries)) {
      await insertDrop(p, 'outside_profile', { emailHash: hash })
      continue
    }
    const known = await contracts(ctx.formats).list('lead@2', { where: { email }, limit: 1 })
    if (known.items.length > 0) {
      const existingLead = known.items[0]!
      await insertDrop(p, 'already_in_pipeline', {
        emailHash: hash,
        leadV2Ref: existingLead.ref,
        personRef: textOf(existingLead.person),
        organizationRef: textOf(existingLead.organization),
        targetAccountRef: textOf(existingLead.targetAccount),
      })
      continue
    }
    const suppression = await contracts(ctx.formats).call('lead@2', 'checkSuppression', { email })
    if (suppression.status === 'none') {
      return stopStep(tally, 'needs_setup', localizedHint(PIPELINE_CRM_REQUIRED_HINT, input.language))
    }
    if (suppression.result.suppressed === true) {
      await insertDrop(p, 'suppressed', { emailHash: hash })
      continue
    }
    tally.gatesPassed += 1
    tally.emailsFound += 1
    await ctx.db.collection('sourcedPeople').insert({
      personKey: p.id,
      plan: plan.id,
      run: input.runId,
      stage: 'verifying',
      outcome: 'pending',
      emailHash: hash,
      email,
      name: p.name?.slice(0, 160) ?? null,
      jobTitle: p.title?.slice(0, 160) ?? null,
      companyName: p.companyName?.slice(0, 200) ?? null,
      domain: p.domain?.slice(0, 253) ?? null,
      attempts: 0,
      workState: {
        website: p.website,
        industry: p.industry,
        employees: p.employees,
        linkedinUrl: p.linkedinUrl,
        seniority: p.seniority,
      },
    })
  }

  return {
    tally,
    runState: { source: 'apollo', phase: 'verifying' },
    workingData: { deferredRetryIds: input.deferredRetryIds, languageCode: input.language },
    planPatch: { lastCollectedAt: new Date().toISOString() },
    next: true,
  }
}
