import { OpenBaseError } from '@openbase/app-sdk/server'
import { MODEL } from '../../openbase.app'
import type { LEAD_BASES } from '../../shared/contracts'
import { DOMAIN_CHECK_UNAVAILABLE_HINT, localizedHint, PIPELINE_CRM_REQUIRED_HINT } from '../../shared/crm-hints'
import {
  estimateAiCallUpperBoundCents,
  formatEurCents,
  reserveMarketBudget,
  resolveReservationBoundCents,
  settleGatewayFailure,
  settleMarketBudget,
} from '../budget'
import { contracts, textOf, type ContractItem } from '../contracts'
import {
  formatUntrustedWebPage,
  MAX_PAGE_CHARS,
  neutralizeUntrustedTag,
  normalizeCitationUrl,
  type GroundingSource,
} from '../dossier'
import { searchPlacesPage } from '../places/client'
import { domainFromUrl, isPlatformDomain, normalizeHost } from '../places/gates'
import { normalizeStringList } from '../places/plan'
import { MILLIONVERIFIER_MAX_PER_TICK } from '../providers'
import {
  capStopMessage,
  checkDomainEligibility,
  providerStop,
  safeUrl,
  stepCandidateDossierAndIngest,
  stepContactExtractionRead,
  stepOwnerExtractionAi,
  stopStep,
  verifyCandidatesForDossier,
  zeroTally,
  type Ctx,
  type ExtractionWorkState,
  type Plan,
  type StepResult,
} from '../sourcing-pipeline'
import {
  buildResearchSeedFacts,
  DEFAULT_RESEARCH_RUN_CAP_CENTS,
  evaluateJudgeVerdicts,
  matchCompanyPlace,
  MAX_RESEARCH_LEADS,
  MAX_RESEARCH_ROUNDS,
  parseLlmResearchResponse,
  redactContactData,
  RESEARCH_ACTION_SCHEMA,
  RESEARCH_AGENT_SYSTEM_PROMPT,
  RESEARCH_EMIT_SCHEMA,
  RESEARCH_JUDGE_SCHEMA,
  RESEARCH_JUDGE_SYSTEM_PROMPT,
  selectResearchFocus,
  type JudgeDrop,
  type ResearchLead,
} from './agent'

const MAX_SNIPPETS_STORED = 24
const MAX_READ_PAGES_STORED = 12
const GATE_BATCH_PER_TICK = 5

export type ResearchSearchHit = {
  title: string
  url: string
  snippet: string
}

export type ResearchReadPage = {
  requestedUrl: string
  finalUrl: string
  title: string
  excerpt: string
}

/**
 * Full working state stored ONLY in admin/app-restricted `sourcingRunWorkspaces`
 * (never in member-readable `sourcingRuns.runState`) and cleared on terminal status.
 */
export type LlmResearchRunState = {
  phase: 'plan_or_act' | 'exec_search' | 'exec_read' | 'emit_final' | 'judge' | 'process_candidates'
  rounds: number
  maxRounds: number
  runCapCents: number
  runSpentCents: number
  maxLeads: number
  languageCode: string
  countryName: string
  researchFocus: string | null
  localityHint: string | null
  productName: string
  productUrl: string | null
  productSummary: string | null
  angleName: string
  angleHypothesis: string
  icpSummary: string | null
  pendingAction:
    | { kind: 'web_search'; query: string; recency: 'day' | 'week' | 'month' | 'year' | null }
    | { kind: 'read_page'; url: string }
    | null
  searchedQueries: string[]
  searchResults: ResearchSearchHit[]
  readUrls: string[]
  readPages: ResearchReadPage[]
  failedUrls: string[]
  candidateLeads: ResearchLead[]
  droppedUncited: number
  judgeDropped: JudgeDrop[]
  deferredRetryIds: string[]
  deferredHeldIds: string[]
}

/**
 * Pure non-personal summary written to member-readable `sourcingRuns.runState`.
 * Contains ONLY phase, counts, and budget numbers — never excerpts, snippets, URLs, or contact data.
 */
export function publicResearchRunState(state: LlmResearchRunState): Record<string, unknown> {
  return {
    source: 'llm_research',
    phase: state.phase,
    rounds: state.rounds,
    maxRounds: state.maxRounds,
    runSpentCents: state.runSpentCents,
    runCapCents: state.runCapCents,
    searchedQueriesCount: state.searchedQueries.length,
    readPagesCount: state.readPages.length,
    candidateCount: state.candidateLeads.length,
    droppedUncited: state.droppedUncited,
    judgeDroppedCount: state.judgeDropped.length,
  }
}

/**
 * Pure run-cap headroom check:
 * Returns true iff `runSpentCents + stepBoundCents + closingReserveCents <= runCapCents`.
 */
export function fitsRunCap(input: {
  runSpentCents: number
  runCapCents: number
  stepBoundCents: number
  closingReserveCents?: number
}): boolean {
  const spent = Math.max(0, input.runSpentCents)
  const cap = Math.max(0, input.runCapCents)
  const step = Math.max(0, input.stepBoundCents)
  const reserve = Math.max(0, input.closingReserveCents ?? 0)
  return spent + step + reserve <= cap
}

function runCapStopMessage(runSpentCents: number, runCapCents: number): string {
  return `This LLM research run reached its per-run spend cap (${formatEurCents(runSpentCents)} / ${formatEurCents(runCapCents)}).`
}

function errorCodeOf(err: unknown): string | null {
  if (err instanceof OpenBaseError) return err.code
  if (err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string') {
    return (err as { code: string }).code
  }
  return null
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
}

function readWorkingState(raw: unknown): LlmResearchRunState | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  if (typeof r.phase !== 'string') return null
  return r as unknown as LlmResearchRunState
}

function researchGroundingSources(state: LlmResearchRunState): GroundingSource[] {
  return state.readPages.map((p) => ({
    url: p.requestedUrl,
    finalUrl: p.finalUrl,
    text: p.excerpt,
  }))
}

/** Resolves research hints from plan -> Playbooks `message@1.getSourcingHints` -> Places terms. */
async function resolveResearchHints(
  ctx: Ctx,
  plan: Plan,
): Promise<{ hints: string[]; audienceNote: string | null }> {
  const existing = normalizeStringList(plan.researchHints, 5)
  if (existing.length > 0) return { hints: existing, audienceNote: null }

  if (plan.messageRef) {
    try {
      const res = await contracts(ctx.formats).call('message@1', 'getSourcingHints', { message: plan.messageRef })
      if (res.status === 'ok') {
        const hints = normalizeStringList(res.result.researchHints, 5)
        const audienceNote = textOf(res.result.audienceNote)
        if (hints.length > 0) {
          await ctx.db.collection('sourcingPlans').update(plan.id, { researchHints: hints }).catch(() => null)
          return { hints, audienceNote }
        }
        return { hints: [], audienceNote }
      }
    } catch {
      // Optional action unavailable; continue without hints.
    }
  }
  return { hints: [], audienceNote: null }
}

/** Initializes an LLM research run with snapshotted Playbooks briefing context, hints, and round/EUR caps. */
export async function initLlmResearchRun(
  ctx: Ctx,
  plan: Plan,
  market: ContractItem,
  angle: ContractItem,
  goal: number,
  briefing: Record<string, unknown> | null,
): Promise<StepResult> {
  const tally = zeroTally()
  const [{ hints, audienceNote }, priorRuns] = await Promise.all([
    resolveResearchHints(ctx, plan),
    ctx.db.collection('sourcingRuns').list({ where: { plan: plan.id }, limit: 100 }),
  ])

  const placesQueries = normalizeStringList(plan.placesQueries, 5)
  const localities = normalizeStringList(plan.placesLocalities, 50)
  const runCount = Math.max(0, priorRuns.length - 1)
  const researchFocus = selectResearchFocus(hints, placesQueries, runCount)
  const localityHint = localities.length > 0 ? (localities[runCount % localities.length] ?? null) : null

  const maxRounds = Math.min(MAX_RESEARCH_ROUNDS, Math.max(1, Math.trunc(plan.researchMaxRounds ?? MAX_RESEARCH_ROUNDS)))
  const runCapCents = Math.max(1, Math.trunc(plan.researchRunCapCents ?? DEFAULT_RESEARCH_RUN_CAP_CENTS))
  const maxLeads = Math.min(MAX_RESEARCH_LEADS, Math.max(1, Math.trunc(goal)))

  const productName = textOf(briefing?.productName) ?? textOf(market.product) ?? textOf(market.name) ?? 'Product'
  const productUrl = textOf(briefing?.productUrl) ?? textOf(market.productUrl)
  const productProfile = textOf(briefing?.productProfile) ?? textOf(market.productProfile)
  const icpParts = [
    textOf(market.icpSummary),
    textOf(angle.icp),
    audienceNote,
    briefing?.icp ? JSON.stringify(briefing.icp) : null,
  ].filter(Boolean)

  const state: LlmResearchRunState = {
    phase: 'plan_or_act',
    rounds: 0,
    maxRounds,
    runCapCents,
    runSpentCents: 0,
    maxLeads,
    languageCode: textOf(market.language) ?? 'en',
    countryName: textOf(market.name) ?? plan.marketName,
    researchFocus,
    localityHint,
    productName: productName.slice(0, 160),
    productUrl: productUrl?.slice(0, 300) ?? null,
    productSummary: productProfile ? productProfile.slice(0, 2_000) : null,
    angleName: (textOf(angle.name) ?? plan.messageName ?? 'Angle').slice(0, 160),
    angleHypothesis: (textOf(angle.hypothesis) ?? '').slice(0, 1_500),
    icpSummary: icpParts.length > 0 ? icpParts.join('\n').slice(0, 2_000) : null,
    pendingAction: null,
    searchedQueries: [],
    searchResults: [],
    readUrls: [],
    readPages: [],
    failedUrls: [],
    candidateLeads: [],
    droppedUncited: 0,
    judgeDropped: [],
    deferredRetryIds: [],
    deferredHeldIds: [],
  }

  return {
    tally,
    goal: maxLeads,
    runState: publicResearchRunState(state),
    workingData: state as unknown as Record<string, unknown>,
    next: true,
  }
}

/**
 * Builds the research agent prompt with untrusted search snippets and web pages
 * clearly delimited inside `<untrusted_search_results>` and `<untrusted_web_page>` tags.
 */
export function buildResearchPrompt(state: LlmResearchRunState, instruction: string): string {
  const metadata = JSON.stringify({
    instruction,
    today: new Date().toISOString().slice(0, 10),
    targetLanguage: state.languageCode,
    market: state.countryName,
    localityHint: state.localityHint,
    researchFocus: state.researchFocus,
    maxLeads: state.maxLeads,
    roundsUsed: state.rounds,
    maxRounds: state.maxRounds,
    product: {
      name: state.productName,
      url: state.productUrl,
      summary: state.productSummary,
    },
    targetAngle: {
      name: state.angleName,
      hypothesis: state.angleHypothesis,
    },
    icpSummary: state.icpSummary,
    searchedQueries: state.searchedQueries,
    readUrls: state.readUrls,
    failedUrls: state.failedUrls,
  })

  const parts: string[] = [metadata]

  if (state.searchResults.length > 0) {
    const snippetJson = neutralizeUntrustedTag(JSON.stringify(state.searchResults), 'untrusted_search_results')
    parts.push(`<untrusted_search_results>\n${snippetJson}\n</untrusted_search_results>`)
  }

  if (state.readPages.length > 0) {
    const pages = state.readPages
      .map((p) => formatUntrustedWebPage({ url: p.finalUrl, title: p.title, text: p.excerpt }, MAX_PAGE_CHARS))
      .join('\n\n')
    parts.push(pages)
  }

  return parts.join('\n\n')
}

/** Builds the judge prompt with stable `candidateId`s and redacted claim + verbatim excerpt pairs inside `<untrusted_candidate_evidence>`. */
export function buildJudgePrompt(state: LlmResearchRunState): string {
  const header = JSON.stringify({
    product: { name: state.productName, summary: state.productSummary ?? '' },
    targetAngle: { name: state.angleName, hypothesis: state.angleHypothesis },
  })
  const candidatesPayload = state.candidateLeads.map((lead) => ({
    candidateId: lead.candidateId,
    company: lead.company,
    domain: lead.domain,
    evidence: lead.evidence.map((e) => ({
      claim: redactContactData(e.description),
      excerpt: redactContactData(e.excerpt),
      sourceUrl: e.url,
    })),
    specifics: (lead.specifics ?? []).map((s) => ({
      claim: redactContactData(s.text),
      excerpt: redactContactData(s.excerpt),
      sourceUrl: s.sourceUrl,
    })),
  }))
  const body = neutralizeUntrustedTag(JSON.stringify(candidatesPayload), 'untrusted_candidate_evidence')
  return `${header}\n\n<untrusted_candidate_evidence>\n${body}\n</untrusted_candidate_evidence>`
}

async function estimateClosingReserve(ctx: Ctx, state: LlmResearchRunState): Promise<{ emitBound: number; judgeBound: number; total: number }> {
  const emitPrompt = buildResearchPrompt(
    state,
    `Emit ONLY verified leads supported by concrete evidence on pages in readUrls (at most ${state.maxLeads}). Every evidence item and specific MUST include an exact URL from readUrls and a verbatim excerpt from that page.`,
  )
  const judgePromptEstimate = buildJudgePrompt(state)
  const [emitBound, judgeBound] = await Promise.all([
    estimateAiCallUpperBoundCents(ctx, {
      model: MODEL,
      stepKind: 'ai_standard',
      system: RESEARCH_AGENT_SYSTEM_PROMPT,
      prompt: emitPrompt,
      maxTokens: 2_000,
    }),
    estimateAiCallUpperBoundCents(ctx, {
      model: MODEL,
      stepKind: 'ai_standard',
      system: RESEARCH_JUDGE_SYSTEM_PROMPT,
      prompt: judgePromptEstimate,
      maxTokens: 1_200,
    }),
  ])
  return { emitBound, judgeBound, total: emitBound + judgeBound }
}

/**
 * Executes ONE bounded tick of an LLM research sourcing run.
 * Guarantees AT MOST ONE paid step per tick, reserves EVERY research phase (plan, search, read,
 * emit, judge) against BOTH the per-run EUR cap AND the per-market EUR cap (stopping evidence
 * collection while enough room for emission + judge remains), verifies verbatim page excerpts,
 * and stores raw working data ONLY in restricted `sourcingRunWorkspaces`.
 */
export async function runLlmResearchStep(
  ctx: Ctx,
  input: {
    plan: Plan
    runId: string
    workingDataRaw: unknown
    basis: (typeof LEAD_BASES)[number]
    googlePlacesAccountId: string | null
    placesApproved: boolean
    millionVerifierAccountId: string
    lookupsLeft: number
    budget: number
    goalLeft: number
    addedSoFar: number
  },
): Promise<StepResult> {
  const tally = zeroTally()
  const state = readWorkingState(input.workingDataRaw)
  if (!state) {
    return stopStep(tally, 'failed', 'LLM research state was missing or expired. Start a new run.')
  }
  const saveWork = () => state as unknown as Record<string, unknown>
  const publicState = () => publicResearchRunState(state)
  const planPatch = () => ({ lastCollectedAt: new Date().toISOString() })
  const budgetScope = { marketRef: input.plan.marketRef, marketName: input.plan.marketName, runId: input.runId }

  // ── Phase 1: Agentic planning / action decision (1 AI call, hard <= 8 round ceiling & EUR run cap + closing reserve) ──
  if (state.phase === 'plan_or_act') {
    const planInstruction =
      'Decide the single next step: call action="web_search" with a query, call action="read_page" with a URL to verify evidence directly on the primary page, or call action="emit_leads" with verified leads citing ONLY URLs in readUrls with verbatim excerpts.'
    const planPrompt = buildResearchPrompt(state, planInstruction)
    const [planBound, closing] = await Promise.all([
      estimateAiCallUpperBoundCents(ctx, {
        model: MODEL,
        stepKind: 'ai_standard',
        system: RESEARCH_AGENT_SYSTEM_PROMPT,
        prompt: planPrompt,
        maxTokens: 1_500,
      }),
      estimateClosingReserve(ctx, state),
    ])

    const canCollectMore =
      state.rounds < state.maxRounds &&
      fitsRunCap({
        runSpentCents: state.runSpentCents,
        runCapCents: state.runCapCents,
        stepBoundCents: planBound,
        closingReserveCents: closing.total,
      })

    if (!canCollectMore) {
      if (state.readUrls.length === 0) {
        return stopStep(tally, 'budget_reached', runCapStopMessage(state.runSpentCents, state.runCapCents), {
          runState: publicState(),
          planPatch: planPatch(),
        })
      }
      state.phase = 'emit_final'
      return { tally, runState: publicState(), workingData: saveWork(), next: true }
    }

    const reserved = await reserveMarketBudget(ctx, {
      ...budgetScope,
      stepKind: 'ai_standard',
      gatewayPriceCents: planBound,
    })
    if (!reserved.ok) {
      return stopStep(
        tally,
        'budget_reached',
        capStopMessage(reserved.reason, reserved.remainingDailyCents, reserved.remainingMonthlyCents),
        { runState: publicState() },
      )
    }

    state.rounds += 1
    let actionObj: Record<string, unknown> = {}
    try {
      const res = await ctx.ai.text({
        model: MODEL,
        system: RESEARCH_AGENT_SYSTEM_PROMPT,
        prompt: planPrompt,
        output: { schema: RESEARCH_ACTION_SCHEMA },
        temperature: 0.2,
        maxTokens: 1_500,
      })
      const actual = await settleMarketBudget(ctx, reserved.reservation, { kind: 'settled', actualCents: res.costCents })
      state.runSpentCents += actual
      actionObj = res.json && typeof res.json === 'object' ? (res.json as Record<string, unknown>) : {}
    } catch (err) {
      const code = errorCodeOf(err)
      const actual = await settleGatewayFailure(ctx, reserved.reservation, err)
      state.runSpentCents += actual
      if (code === 'limit') {
        return stopStep(tally, 'budget_reached', 'AI research reached the workspace credit or budget limit.', {
          runState: publicState(),
        })
      }
      if (code === 'forbidden') {
        return stopStep(tally, 'needs_setup', 'AI service is not enabled for this workspace.', {
          runState: publicState(),
        })
      }
      if (
        state.rounds >= state.maxRounds ||
        !fitsRunCap({
          runSpentCents: state.runSpentCents,
          runCapCents: state.runCapCents,
          stepBoundCents: planBound,
          closingReserveCents: closing.total,
        })
      ) {
        state.phase = 'emit_final'
      }
      return { tally, runState: publicState(), workingData: saveWork(), next: true }
    }

    const action = typeof actionObj.action === 'string' ? actionObj.action : ''
    const searchBound = resolveReservationBoundCents({ stepKind: 'web_search' })
    const readBound = resolveReservationBoundCents({ stepKind: 'web_read' })

    if (action === 'web_search') {
      const query = typeof actionObj.query === 'string' ? actionObj.query.trim().slice(0, 380) : ''
      const rec = actionObj.recency
      const recency = rec === 'day' || rec === 'week' || rec === 'month' || rec === 'year' ? rec : 'month'
      if (
        query &&
        fitsRunCap({
          runSpentCents: state.runSpentCents,
          runCapCents: state.runCapCents,
          stepBoundCents: searchBound,
          closingReserveCents: closing.total,
        })
      ) {
        state.pendingAction = { kind: 'web_search', query, recency }
        state.phase = 'exec_search'
        return { tally, runState: publicState(), workingData: saveWork(), next: true }
      }
    } else if (action === 'read_page') {
      const url = typeof actionObj.url === 'string' ? safeUrl(actionObj.url) : null
      if (
        url &&
        fitsRunCap({
          runSpentCents: state.runSpentCents,
          runCapCents: state.runCapCents,
          stepBoundCents: readBound,
          closingReserveCents: closing.total,
        })
      ) {
        state.pendingAction = { kind: 'read_page', url }
        state.phase = 'exec_read'
        return { tally, runState: publicState(), workingData: saveWork(), next: true }
      }
    } else if (action === 'emit_leads' && Array.isArray(actionObj.leads)) {
      const parsed = parseLlmResearchResponse(actionObj, state.maxLeads, researchGroundingSources(state))
      state.candidateLeads = parsed.leads
      state.droppedUncited += parsed.droppedUncited
      tally.dropped += parsed.skippedInvalid + parsed.droppedUncited
      if (parsed.leads.length === 0) {
        return stopStep(
          tally,
          'exhausted',
          parsed.droppedUncited > 0
            ? 'All candidate leads lacked a verified verbatim excerpt from a read page and were dropped.'
            : 'LLM research found no verified leads matching this angle.',
          { runState: publicState(), planPatch: planPatch() },
        )
      }
      state.phase = 'judge'
      return { tally, runState: publicState(), workingData: saveWork(), next: true }
    }

    if (
      state.rounds >= state.maxRounds ||
      !fitsRunCap({
        runSpentCents: state.runSpentCents,
        runCapCents: state.runCapCents,
        stepBoundCents: planBound,
        closingReserveCents: closing.total,
      })
    ) {
      state.phase = 'emit_final'
    }
    return { tally, runState: publicState(), workingData: saveWork(), next: true }
  }

  // ── Phase 2: Execute ONE `ctx.web.search` call (checked against BOTH run cap + closing reserve AND market cap) ──
  if (state.phase === 'exec_search') {
    const pending = state.pendingAction
    state.pendingAction = null
    if (!pending || pending.kind !== 'web_search') {
      state.phase = state.rounds >= state.maxRounds ? 'emit_final' : 'plan_or_act'
      return { tally, runState: publicState(), workingData: saveWork(), next: true }
    }

    const searchBound = resolveReservationBoundCents({ stepKind: 'web_search' })
    const closing = await estimateClosingReserve(ctx, state)
    if (
      !fitsRunCap({
        runSpentCents: state.runSpentCents,
        runCapCents: state.runCapCents,
        stepBoundCents: searchBound,
        closingReserveCents: closing.total,
      })
    ) {
      if (state.readUrls.length === 0) {
        return stopStep(tally, 'budget_reached', runCapStopMessage(state.runSpentCents, state.runCapCents), {
          runState: publicState(),
          planPatch: planPatch(),
        })
      }
      state.phase = 'emit_final'
      return { tally, runState: publicState(), workingData: saveWork(), next: true }
    }

    const reserved = await reserveMarketBudget(ctx, {
      ...budgetScope,
      stepKind: 'web_search',
      gatewayPriceCents: searchBound,
    })
    if (!reserved.ok) {
      return stopStep(
        tally,
        'budget_reached',
        capStopMessage(reserved.reason, reserved.remainingDailyCents, reserved.remainingMonthlyCents),
        { runState: publicState() },
      )
    }

    try {
      const res = await ctx.web.search({
        query: pending.query,
        limit: 8,
        ...(pending.recency ? { recency: pending.recency } : {}),
      })
      const actual = await settleMarketBudget(ctx, reserved.reservation, { kind: 'settled', actualCents: res.costCents })
      state.runSpentCents += actual
      tally.pages += 1
      if (!state.searchedQueries.includes(pending.query)) {
        state.searchedQueries = [...state.searchedQueries, pending.query].slice(-12)
      }
      const existingUrls = new Set(state.searchResults.map((h) => h.url))
      for (const hit of res.results) {
        if (existingUrls.has(hit.url)) continue
        existingUrls.add(hit.url)
        state.searchResults.push({
          title: hit.title.slice(0, 160),
          url: hit.url.slice(0, 500),
          snippet: hit.snippet.slice(0, 260),
        })
      }
      state.searchResults = state.searchResults.slice(-MAX_SNIPPETS_STORED)
    } catch (err) {
      const code = errorCodeOf(err)
      const actual = await settleGatewayFailure(ctx, reserved.reservation, err)
      state.runSpentCents += actual
      if (code === 'limit') {
        return stopStep(tally, 'budget_reached', 'Web search reached the workspace credit or budget limit.', {
          runState: publicState(),
        })
      }
      if (code === 'forbidden') {
        return stopStep(tally, 'needs_setup', 'Web search is not enabled for this workspace.', {
          runState: publicState(),
        })
      }
    }

    state.phase = state.rounds >= state.maxRounds ? 'emit_final' : 'plan_or_act'
    return { tally, runState: publicState(), workingData: saveWork(), next: true }
  }

  // ── Phase 3: Execute ONE `ctx.web.read` call (checked against BOTH run cap + closing reserve AND market cap) ──
  if (state.phase === 'exec_read') {
    const pending = state.pendingAction
    state.pendingAction = null
    if (!pending || pending.kind !== 'read_page') {
      state.phase = state.rounds >= state.maxRounds ? 'emit_final' : 'plan_or_act'
      return { tally, runState: publicState(), workingData: saveWork(), next: true }
    }

    const readBound = resolveReservationBoundCents({ stepKind: 'web_read' })
    const closing = await estimateClosingReserve(ctx, state)
    if (
      !fitsRunCap({
        runSpentCents: state.runSpentCents,
        runCapCents: state.runCapCents,
        stepBoundCents: readBound,
        closingReserveCents: closing.total,
      })
    ) {
      if (state.readUrls.length === 0) {
        return stopStep(tally, 'budget_reached', runCapStopMessage(state.runSpentCents, state.runCapCents), {
          runState: publicState(),
          planPatch: planPatch(),
        })
      }
      state.phase = 'emit_final'
      return { tally, runState: publicState(), workingData: saveWork(), next: true }
    }

    const reserved = await reserveMarketBudget(ctx, {
      ...budgetScope,
      stepKind: 'web_read',
      gatewayPriceCents: readBound,
    })
    if (!reserved.ok) {
      return stopStep(
        tally,
        'budget_reached',
        capStopMessage(reserved.reason, reserved.remainingDailyCents, reserved.remainingMonthlyCents),
        { runState: publicState() },
      )
    }

    try {
      const page = await ctx.web.read({ url: pending.url, mainContent: true })
      const actual = await settleMarketBudget(ctx, reserved.reservation, { kind: 'settled', actualCents: page.costCents })
      state.runSpentCents += actual
      tally.pages += 1
      const finalUrl = (page.finalUrl || page.url || pending.url).slice(0, 500)
      const normFinal = normalizeCitationUrl(finalUrl)
      if (normFinal && !state.readUrls.some((u) => normalizeCitationUrl(u) === normFinal)) {
        state.readUrls.push(finalUrl)
      }
      const text = (page.markdown ?? '').trim().slice(0, MAX_PAGE_CHARS)
      if (normFinal && !state.readPages.some((p) => normalizeCitationUrl(p.finalUrl) === normFinal)) {
        state.readPages.push({
          requestedUrl: pending.url,
          finalUrl,
          title: (page.title || finalUrl).slice(0, 160),
          excerpt: text,
        })
        state.readPages = state.readPages.slice(-MAX_READ_PAGES_STORED)
      }
    } catch (err) {
      const code = errorCodeOf(err)
      const actual = await settleGatewayFailure(ctx, reserved.reservation, err)
      state.runSpentCents += actual
      if (code === 'limit') {
        return stopStep(tally, 'budget_reached', 'Web reading reached the workspace credit or budget limit.', {
          runState: publicState(),
        })
      }
      if (code === 'forbidden') {
        return stopStep(tally, 'needs_setup', 'Web reading is not enabled for this workspace.', {
          runState: publicState(),
        })
      }
      if (!state.failedUrls.includes(pending.url)) {
        state.failedUrls = [...state.failedUrls, pending.url].slice(-12)
      }
    }

    state.phase = state.rounds >= state.maxRounds ? 'emit_final' : 'plan_or_act'
    return { tally, runState: publicState(), workingData: saveWork(), next: true }
  }

  // ── Phase 4: Dedicated JSON emit call (reserves against BOTH run cap + judge reserve AND market cap) ──
  if (state.phase === 'emit_final') {
    if (state.readUrls.length === 0 || state.readPages.length === 0) {
      return stopStep(
        tally,
        'exhausted',
        'LLM research completed without reading any primary evidence page; no leads emitted.',
        { runState: publicState(), planPatch: planPatch() },
      )
    }

    const emitInstruction = `Emit ONLY verified leads supported by concrete evidence on pages in readUrls (at most ${state.maxLeads}). Every evidence item and specific MUST cite an exact URL from readUrls AND include a short verbatim excerpt copied from that page.`
    const emitPrompt = buildResearchPrompt(state, emitInstruction)
    const closing = await estimateClosingReserve(ctx, state)
    const emitBound = closing.emitBound

    if (
      !fitsRunCap({
        runSpentCents: state.runSpentCents,
        runCapCents: state.runCapCents,
        stepBoundCents: emitBound,
        closingReserveCents: closing.judgeBound,
      })
    ) {
      return stopStep(tally, 'budget_reached', runCapStopMessage(state.runSpentCents, state.runCapCents), {
        runState: publicState(),
        planPatch: planPatch(),
      })
    }

    const reserved = await reserveMarketBudget(ctx, {
      ...budgetScope,
      stepKind: 'ai_standard',
      gatewayPriceCents: emitBound,
    })
    if (!reserved.ok) {
      return stopStep(
        tally,
        'budget_reached',
        capStopMessage(reserved.reason, reserved.remainingDailyCents, reserved.remainingMonthlyCents),
        { runState: publicState() },
      )
    }

    let rawOutput: unknown = null
    try {
      const res = await ctx.ai.text({
        model: MODEL,
        system: RESEARCH_AGENT_SYSTEM_PROMPT,
        prompt: emitPrompt,
        output: { schema: RESEARCH_EMIT_SCHEMA },
        temperature: 0.1,
        maxTokens: 2_000,
      })
      const actual = await settleMarketBudget(ctx, reserved.reservation, { kind: 'settled', actualCents: res.costCents })
      state.runSpentCents += actual
      rawOutput = res.json ?? res.text
    } catch (err) {
      const code = errorCodeOf(err)
      const actual = await settleGatewayFailure(ctx, reserved.reservation, err)
      state.runSpentCents += actual
      if (code === 'limit') {
        return stopStep(tally, 'budget_reached', 'AI emit step reached the workspace credit or budget limit.', {
          runState: publicState(),
        })
      }
      return stopStep(tally, 'exhausted', 'LLM research could not emit structured leads; zero leads added.', {
        runState: publicState(),
        planPatch: planPatch(),
      })
    }

    const parsed = parseLlmResearchResponse(rawOutput, state.maxLeads, researchGroundingSources(state))
    state.candidateLeads = parsed.leads
    state.droppedUncited += parsed.droppedUncited
    tally.dropped += parsed.skippedInvalid + parsed.droppedUncited

    if (parsed.leads.length === 0) {
      return stopStep(
        tally,
        'exhausted',
        parsed.droppedUncited > 0
          ? 'All candidate leads lacked a verified verbatim excerpt from a read page and were dropped.'
          : 'LLM research found no verified leads matching this angle.',
        { runState: publicState(), planPatch: planPatch() },
      )
    }

    state.phase = 'judge'
    return { tally, runState: publicState(), workingData: saveWork(), next: true }
  }

  // ── Phase 5: Fail-closed judge model call (reserves against BOTH run cap AND market cap; failure -> 0 leads!) ──
  if (state.phase === 'judge') {
    if (state.candidateLeads.length === 0) {
      return stopStep(tally, 'exhausted', 'No research candidates remained for judge review.', {
        runState: publicState(),
        planPatch: planPatch(),
      })
    }

    const judgePrompt = buildJudgePrompt(state)
    const judgeBound = await estimateAiCallUpperBoundCents(ctx, {
      model: MODEL,
      stepKind: 'ai_standard',
      system: RESEARCH_JUDGE_SYSTEM_PROMPT,
      prompt: judgePrompt,
      maxTokens: 1_200,
    })

    if (
      !fitsRunCap({
        runSpentCents: state.runSpentCents,
        runCapCents: state.runCapCents,
        stepBoundCents: judgeBound,
      })
    ) {
      return stopStep(tally, 'budget_reached', runCapStopMessage(state.runSpentCents, state.runCapCents), {
        runState: publicState(),
        planPatch: planPatch(),
      })
    }

    const reserved = await reserveMarketBudget(ctx, {
      ...budgetScope,
      stepKind: 'ai_standard',
      gatewayPriceCents: judgeBound,
    })
    if (!reserved.ok) {
      return stopStep(
        tally,
        'budget_reached',
        capStopMessage(reserved.reason, reserved.remainingDailyCents, reserved.remainingMonthlyCents),
        { runState: publicState() },
      )
    }

    let rawJudge: unknown = null
    try {
      const res = await ctx.ai.text({
        model: MODEL,
        system: RESEARCH_JUDGE_SYSTEM_PROMPT,
        prompt: judgePrompt,
        output: { schema: RESEARCH_JUDGE_SCHEMA },
        temperature: 0,
        maxTokens: 1_200,
      })
      const actual = await settleMarketBudget(ctx, reserved.reservation, { kind: 'settled', actualCents: res.costCents })
      state.runSpentCents += actual
      rawJudge = res.json ?? res.text
    } catch (err) {
      const actual = await settleGatewayFailure(ctx, reserved.reservation, err)
      state.runSpentCents += actual
      // Fail-closed: judge failure MUST NOT admit any unjudged lead!
      return stopStep(
        tally,
        'failed',
        'Research judge model failed; all candidate leads were dropped to prevent unverified outreach.',
        { runState: publicState(), planPatch: planPatch() },
      )
    }

    const judged = evaluateJudgeVerdicts(state.candidateLeads, rawJudge)
    if (!judged.ok) {
      return stopStep(
        tally,
        'failed',
        'Research judge returned an invalid response; all candidate leads were dropped.',
        { runState: publicState(), planPatch: planPatch() },
      )
    }

    state.judgeDropped = judged.droppedReasons
    tally.dropped += judged.droppedReasons.length

    if (judged.kept.length === 0) {
      return stopStep(
        tally,
        'exhausted',
        'Research judge dropped all speculative or non-buyer candidates.',
        { runState: publicState(), planPatch: planPatch() },
      )
    }

    // Persist kept candidates into `sourcedPeople` for shared gate -> Places lookup -> contact extraction -> MV -> dossier -> ingest.
    const nowIso = new Date().toISOString()
    const keys = judged.kept.map((l) => `llm:${l.domain}`.slice(0, 160))
    const existing = await ctx.db.collection('sourcedPeople').list({
      where: { personKey: { in: keys.slice(0, 50) } },
      limit: 50,
    })
    const seen = new Set(existing.map((r) => r.personKey))
    const pageByNorm = new Map(
      state.readPages.map((p) => [normalizeCitationUrl(p.finalUrl) ?? p.finalUrl, p] as const),
    )
    const groundingSources = researchGroundingSources(state)

    for (const lead of judged.kept) {
      const personKey = `llm:${lead.domain}`.slice(0, 160)
      if (seen.has(personKey)) continue
      seen.add(personKey)
      const seedFacts = buildResearchSeedFacts(lead, groundingSources, nowIso)
      const leadReadUrls = [
        ...new Set([
          ...lead.evidence.map((e) => e.url),
          ...(lead.specifics ?? []).map((s) => s.sourceUrl),
          ...(lead.mirroringPhrases ?? []).map((m) => m.sourceUrl),
        ]),
      ]
      const leadExcerpts = leadReadUrls
        .map((u) => pageByNorm.get(normalizeCitationUrl(u) ?? u))
        .filter((p): p is ResearchReadPage => Boolean(p))
        .map((p) => ({ url: p.finalUrl, title: p.title, excerpt: p.excerpt }))

      await ctx.db.collection('sourcedPeople').insert({
        personKey,
        plan: input.plan.id,
        run: input.runId,
        outcome: 'pending',
        stage: 'discovered',
        companyName: lead.company.slice(0, 200),
        domain: lead.domain.slice(0, 253),
        workState: {
          seedFacts,
          readUrls: leadReadUrls,
          pageExcerpts: leadExcerpts,
          locality: state.localityHint,
          countryName: state.countryName,
        },
      })
      tally.found += 1
    }

    // Drop raw research excerpts and candidate leads as soon as kept candidates are persisted.
    state.candidateLeads = []
    state.readPages = []
    state.searchResults = []
    state.phase = 'process_candidates'
    return { tally, runState: publicState(), workingData: saveWork(), next: true }
  }

  // ── Phase 6: Process persisted candidates through shared W2/W3 pipeline (1 paid step per tick) ──
  if (input.goalLeft <= 0) {
    return stopStep(tally, 'done', `Added ${input.addedSoFar} researched leads with dossiers.`, {
      runState: publicState(),
      planPatch: planPatch(),
    })
  }

  const deferred = new Set(state.deferredRetryIds)
  const deferredHeld = new Set(state.deferredHeldIds)

  // Priority 0: Dossier & Pipeline ingest
  const [ingestingRow] = await ctx.db.collection('sourcedPeople').list({
    where: { plan: input.plan.id, outcome: 'pending', stage: 'ingesting' },
    orderBy: { field: 'updatedAt', direction: 'asc' },
    limit: 1,
  })
  const [dossierRow] = ingestingRow
    ? [ingestingRow]
    : await ctx.db.collection('sourcedPeople').list({
        where: { plan: input.plan.id, outcome: 'pending', stage: 'dossier' },
        orderBy: { field: 'updatedAt', direction: 'asc' },
        limit: 1,
      })
  if (dossierRow) {
    const res = await stepCandidateDossierAndIngest(
      ctx,
      {
        plan: input.plan,
        runId: input.runId,
        basis: input.basis,
        tally,
        collectedBy: 'signals/llm-research',
      },
      dossierRow,
    )
    if (res.status === 'no_pipeline') {
      return stopStep(tally, 'needs_setup', localizedHint(PIPELINE_CRM_REQUIRED_HINT, state.languageCode), {
        runState: publicState(),
        planPatch: planPatch(),
      })
    }
    if (res.status === 'halt') {
      return stopStep(tally, res.haltStatus, res.haltMessage, { runState: publicState(), planPatch: planPatch() })
    }
    if (res.status === 'added' && input.addedSoFar + 1 >= input.addedSoFar + input.goalLeft) {
      return stopStep(tally, 'done', `Added ${input.addedSoFar + 1} researched leads with dossiers.`, {
        runState: publicState(),
        planPatch: planPatch(),
      })
    }
    return { tally, runState: publicState(), workingData: saveWork(), planPatch: planPatch(), next: true }
  }

  // Priority 1: MillionVerifier verification (1 check per tick)
  const [verifyingRows, retryVerifyRows] = await Promise.all([
    ctx.db.collection('sourcedPeople').list({
      where: { plan: input.plan.id, outcome: 'pending', stage: 'verifying' },
      orderBy: { field: 'updatedAt', direction: 'asc' },
      limit: 5,
    }),
    ctx.db.collection('sourcedPeople').list({
      where: { plan: input.plan.id, outcome: 'retry', stage: 'verifying' },
      orderBy: { field: 'updatedAt', direction: 'asc' },
      limit: 20,
    }),
  ])
  const readyToVerify = [
    ...retryVerifyRows.filter((r) => !deferred.has(r.id) && r.email),
    ...verifyingRows.filter((r) => !deferred.has(r.id) && r.email),
  ].slice(0, MILLIONVERIFIER_MAX_PER_TICK)
  if (readyToVerify.length > 0) {
    if (input.lookupsLeft < 1) {
      return stopStep(tally, 'budget_reached', `Today’s budget of ${input.budget} paid lookups is used up.`, {
        runState: publicState(),
        planPatch: planPatch(),
      })
    }
    const verified = await verifyCandidatesForDossier(
      ctx,
      {
        plan: input.plan,
        runId: input.runId,
        language: state.languageCode,
        millionVerifierAccountId: input.millionVerifierAccountId,
        lookupsLeft: input.lookupsLeft,
        sourceTag: 'signals_llm_research',
        sourceLabel: 'LLM Research',
        tally,
      },
      readyToVerify,
    )
    if (verified.deferredIds.length > 0) {
      state.deferredRetryIds = [...new Set([...state.deferredRetryIds, ...verified.deferredIds])]
    }
    if (verified.halt) return { ...verified.halt, runState: publicState(), planPatch: planPatch() }
    return { tally, runState: publicState(), workingData: saveWork(), planPatch: planPatch(), next: true }
  }

  // Priority 2: Owner extraction AI (reuses W2 stepOwnerExtractionAi)
  const [aiRow] = await ctx.db.collection('sourcedPeople').list({
    where: { plan: input.plan.id, outcome: 'pending', stage: 'ai_extract' },
    orderBy: { field: 'updatedAt', direction: 'asc' },
    limit: 1,
  })
  if (aiRow && aiRow.workState) {
    const res = await stepOwnerExtractionAi(
      ctx,
      aiRow,
      aiRow.workState as unknown as ExtractionWorkState,
      state.languageCode,
      tally,
      budgetScope,
    )
    if (res.status === 'no_pipeline') {
      return stopStep(tally, 'needs_setup', localizedHint(PIPELINE_CRM_REQUIRED_HINT, state.languageCode), {
        runState: publicState(),
        planPatch: planPatch(),
      })
    }
    if (res.status === 'budget_reached') {
      return stopStep(tally, 'budget_reached', res.message ?? 'Spend cap reached.', {
        runState: publicState(),
        planPatch: planPatch(),
      })
    }
    return { tally, runState: publicState(), workingData: saveWork(), planPatch: planPatch(), next: true }
  }

  // Priority 3: Contact extraction web.read (reuses W2 stepContactExtractionRead)
  const [pendingExtract, retryExtract] = await Promise.all([
    ctx.db.collection('sourcedPeople').list({
      where: { plan: input.plan.id, outcome: 'pending', stage: 'extracting' },
      orderBy: { field: 'updatedAt', direction: 'asc' },
      limit: 5,
    }),
    ctx.db.collection('sourcedPeople').list({
      where: { plan: input.plan.id, outcome: 'retry', stage: 'extracting' },
      orderBy: { field: 'updatedAt', direction: 'asc' },
      limit: 5,
    }),
  ])
  const extractRow = [...pendingExtract, ...retryExtract].find((r) => !deferred.has(r.id) && r.workState)
  if (extractRow && extractRow.workState) {
    const readRes = await stepContactExtractionRead(
      ctx,
      extractRow,
      extractRow.workState as unknown as ExtractionWorkState,
      tally,
      budgetScope,
    )
    if (readRes.transitioned === 'halt') {
      return stopStep(tally, readRes.haltStatus, readRes.haltMessage, { runState: publicState(), planPatch: planPatch() })
    }
    if (readRes.transitioned === 'deferred') {
      state.deferredRetryIds = [...new Set([...state.deferredRetryIds, extractRow.id])]
    }
    return { tally, runState: publicState(), workingData: saveWork(), planPatch: planPatch(), next: true }
  }

  // Priority 4: Optional Places lookup (1 call per tick when Places key exists & origin approved)
  const [lookupRow] = await ctx.db.collection('sourcedPeople').list({
    where: { plan: input.plan.id, outcome: 'pending', stage: 'place_lookup' },
    orderBy: { field: 'updatedAt', direction: 'asc' },
    limit: 1,
  })
  if (lookupRow && lookupRow.workState) {
    const ws = lookupRow.workState as Record<string, unknown>
    const domain = lookupRow.domain ?? ''
    const company = lookupRow.companyName ?? domain
    let websiteUri = `https://${domain}`
    let primaryType: string | null = null
    let phone: string | null = null
    let rating: number | null = null
    let userRatingCount: number | null = null
    let formattedAddress: string | null = null

    // Priority 4: Optional Places lookup (1 call per tick when Places connection is granted & origin approved)
    if (input.googlePlacesAccountId && input.placesApproved) {
      const reserved = await reserveMarketBudget(ctx, { ...budgetScope, stepKind: 'places_page' })
      if (!reserved.ok) {
        return stopStep(
          tally,
          'budget_reached',
          capStopMessage(reserved.reason, reserved.remainingDailyCents, reserved.remainingMonthlyCents),
          { runState: publicState(), planPatch: planPatch() },
        )
      }
      const res = await searchPlacesPage(ctx.connectors, input.googlePlacesAccountId, {
        query: company,
        locality: state.localityHint ?? state.countryName,
        languageCode: state.languageCode,
        pageSize: 5,
      })
      if (res.ok) {
        await settleMarketBudget(ctx, reserved.reservation, { kind: 'settled' })
        const matched = matchCompanyPlace(res.places, company, domain)
        if (matched) {
          const matchedDomain = matched.websiteUri ? domainFromUrl(matched.websiteUri) : null
          if (matched.websiteUri && matchedDomain && !isPlatformDomain(matchedDomain) && matchedDomain === domain) {
            websiteUri = matched.websiteUri
          }
          primaryType = matched.primaryType
          phone = matched.phone
          rating = matched.rating
          userRatingCount = matched.userRatingCount
          formattedAddress = matched.formattedAddress
        }
      } else {
        const release = res.reason === 'key' || res.reason === 'not_connected' || res.reason === 'credits' || res.reason === 'rate_limited'
        await settleMarketBudget(ctx, reserved.reservation, { kind: release ? 'released' : 'uncertain' })
        if (res.reason === 'key' || res.reason === 'not_connected' || res.reason === 'credits') {
          return providerStop(tally, 'Google Places', res, { runState: publicState(), planPatch: planPatch() })
        }
      }
    }

    const extractState: ExtractionWorkState & Record<string, unknown> = {
      websiteUri,
      businessDomain: domain,
      pagesRead: 0,
      pendingUrls: [websiteUri],
      visitedUrls: [],
      readUrls: Array.isArray(ws.readUrls) ? (ws.readUrls as string[]) : [],
      extractedEmails: [],
      contactPageUrl: null,
      contactSnippet: null,
      contactPageEmails: [],
      contactPageIsContact: false,
      readAttempts: 0,
      blockedDomains: stringArray(input.plan.blockedDomains),
      primaryType,
      locality: state.localityHint,
      countryName: state.countryName,
      phone,
      rating,
      userRatingCount,
      formattedAddress,
      ...(Array.isArray(ws.seedFacts) ? { seedFacts: ws.seedFacts } : {}),
      ...(Array.isArray(ws.pageExcerpts) ? { pageExcerpts: ws.pageExcerpts } : {}),
    }
    await ctx.db.collection('sourcedPeople').update(lookupRow.id, {
      stage: 'extracting',
      outcome: 'pending',
      workState: extractState,
    })
    return { tally, runState: publicState(), workingData: saveWork(), planPatch: planPatch(), next: true }
  }

  // Priority 5: Gate evaluation on discovered AND held research leads
  const [discoveredPending, heldCandidates] = await Promise.all([
    ctx.db.collection('sourcedPeople').list({
      where: { plan: input.plan.id, outcome: 'pending', stage: 'discovered' },
      orderBy: { field: 'createdAt', direction: 'asc' },
      limit: GATE_BATCH_PER_TICK,
    }),
    ctx.db.collection('sourcedPeople').list({
      where: { plan: input.plan.id, outcome: 'held', stage: 'discovered' },
      orderBy: { field: 'updatedAt', direction: 'asc' },
      limit: GATE_BATCH_PER_TICK,
    }),
  ])
  const gateBatch = [
    ...heldCandidates.filter((r) => !deferredHeld.has(r.id)),
    ...discoveredPending,
  ].slice(0, GATE_BATCH_PER_TICK)

  if (gateBatch.length > 0) {
    const blockedDomains = new Set(stringArray(input.plan.blockedDomains).map(normalizeHost).filter(Boolean))
    let heldCount = 0

    for (const row of gateBatch) {
      const domain = row.domain ? normalizeHost(row.domain) : null
      if (!domain || !domain.includes('.')) {
        tally.dropped += 1
        await ctx.db.collection('sourcedPeople').update(row.id, {
          outcome: 'dropped',
          stage: 'done',
          dropReason: 'no_website',
          workState: null,
        })
        continue
      }
      if (isPlatformDomain(domain)) {
        tally.dropped += 1
        await ctx.db.collection('sourcedPeople').update(row.id, {
          outcome: 'dropped',
          stage: 'done',
          dropReason: 'platform_domain',
          workState: null,
        })
        continue
      }
      if (blockedDomains.has(domain) || [...blockedDomains].some((b) => domain.endsWith(`.${b}`))) {
        tally.dropped += 1
        await ctx.db.collection('sourcedPeople').update(row.id, {
          outcome: 'dropped',
          stage: 'done',
          dropReason: 'blocked',
          workState: null,
        })
        continue
      }

      const domainCheck = await checkDomainEligibility(ctx, input.plan.marketRef, domain)
      if (domainCheck.decision === 'hold') {
        heldCount += 1
        state.deferredHeldIds = [...new Set([...state.deferredHeldIds, row.id])]
        await ctx.db.collection('sourcedPeople').update(row.id, {
          outcome: 'held',
          stage: 'discovered',
          domain,
        })
        continue
      }
      if (domainCheck.decision === 'drop') {
        tally.dropped += 1
        await ctx.db.collection('sourcedPeople').update(row.id, {
          outcome: 'dropped',
          stage: 'done',
          dropReason: domainCheck.dropReason,
          domain,
          workState: null,
        })
        continue
      }

      tally.gatesPassed += 1
      await ctx.db.collection('sourcedPeople').update(row.id, {
        outcome: 'pending',
        stage: 'place_lookup',
        domain,
      })
    }

    if (heldCount > 0) {
      return stopStep(
        tally,
        'needs_setup',
        localizedHint(DOMAIN_CHECK_UNAVAILABLE_HINT, state.languageCode),
        { runState: publicState(), planPatch: planPatch() },
      )
    }
    return { tally, runState: publicState(), workingData: saveWork(), planPatch: planPatch(), next: true }
  }

  return stopStep(
    tally,
    input.addedSoFar > 0 ? 'done' : 'exhausted',
    input.addedSoFar > 0
      ? `LLM research finished and added ${input.addedSoFar} leads with verified dossiers.`
      : 'LLM research finished with no new eligible leads added.',
    { runState: publicState(), planPatch: planPatch() },
  )
}
