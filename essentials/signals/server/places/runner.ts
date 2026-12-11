import type { LEAD_BASES } from '../../shared/contracts'
import { DOMAIN_CHECK_UNAVAILABLE_HINT, localizedHint, PIPELINE_CRM_REQUIRED_HINT } from '../../shared/crm-hints'
import { reserveMarketBudget, settleMarketBudget } from '../budget'
import { textOf, type ContractItem } from '../contracts'
import { MILLIONVERIFIER_MAX_PER_TICK } from '../providers'
import {
  capStopMessage,
  checkDomainEligibility,
  providerStop,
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
import { ensureMarketLocalities, resolvePlacesQueries } from './autoconfig'
import { PLACES_MAX_PAGES_PER_QUERY, searchPlacesPage, type NormalizedPlace } from './client'
import { evaluatePlaceGates } from './gates'
import {
  advanceLocalityCursorBySearches,
  buildSearchPlan,
  normalizeStringList,
  recordSearchedLocality,
  selectPlacesRunSlice,
} from './plan'

export type PlacesPhase = 'init_queries' | 'init_localities' | 'running'

export type PlacesRunState = {
  phase: PlacesPhase
  queries: string[]
  localities: string[]
  effectiveLocalities: string[]
  startLocalityCursor: number
  searchedLocalities: string[]
  pairIndex: number
  pageInQuery: number
  pageToken: string | null
  languageCode: string
  countryName: string
  deferredRetryIds: string[]
  deferredHeldIds: string[]
}

const GATE_BATCH_PER_TICK = 5

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
}

function readWorkingState(raw: unknown): PlacesRunState | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  const phase: PlacesPhase =
    r.phase === 'init_queries' || r.phase === 'init_localities' || r.phase === 'running' ? r.phase : 'running'
  const queries = stringArray(r.queries)
  const localities = stringArray(r.localities)
  if (phase === 'running' && (queries.length === 0 || localities.length === 0)) return null
  return {
    phase,
    queries,
    localities,
    effectiveLocalities: stringArray(r.effectiveLocalities),
    startLocalityCursor: typeof r.startLocalityCursor === 'number' ? r.startLocalityCursor : 0,
    searchedLocalities: stringArray(r.searchedLocalities),
    pairIndex: typeof r.pairIndex === 'number' ? r.pairIndex : 0,
    pageInQuery: typeof r.pageInQuery === 'number' ? r.pageInQuery : 0,
    pageToken: typeof r.pageToken === 'string' && r.pageToken ? r.pageToken : null,
    languageCode: typeof r.languageCode === 'string' && r.languageCode ? r.languageCode : 'en',
    countryName: typeof r.countryName === 'string' && r.countryName ? r.countryName : 'Market',
    deferredRetryIds: stringArray(r.deferredRetryIds),
    deferredHeldIds: stringArray(r.deferredHeldIds),
  }
}

function publicPlacesRunState(state: PlacesRunState): Record<string, unknown> {
  return {
    source: 'places',
    phase: state.phase,
    queriesCount: state.queries.length,
    localitiesCount: state.localities.length,
    searchedLocalitiesCount: state.searchedLocalities.length,
    pairIndex: state.pairIndex,
    pageInQuery: state.pageInQuery,
  }
}

/**
 * Persists newly discovered Google Places candidates before the search cursor moves.
 * Idempotent: places already recorded under `places:<placeId>` are skipped without duplicating.
 */
export async function persistDiscoveredPlaces(
  ctx: Ctx,
  planId: string,
  runId: string,
  places: readonly NormalizedPlace[],
  locality: string,
  countryName: string,
): Promise<number> {
  if (places.length === 0) return 0
  const keys = places.map((p) => `places:${p.placeId}`.slice(0, 160))
  const existing = await ctx.db.collection('sourcedPeople').list({
    where: { personKey: { in: keys.slice(0, 50) } },
    limit: 50,
  })
  const seen = new Set(existing.map((r) => r.personKey))

  let inserted = 0
  for (const place of places) {
    const personKey = `places:${place.placeId}`.slice(0, 160)
    if (seen.has(personKey)) continue
    seen.add(personKey)
    await ctx.db.collection('sourcedPeople').insert({
      personKey,
      plan: planId,
      run: runId,
      outcome: 'pending',
      stage: 'discovered',
      companyName: place.name.slice(0, 200),
      workState: {
        place,
        locality,
        countryName,
      },
    })
    inserted += 1
  }
  return inserted
}

/**
 * Initializes a Places run without making any model calls on step 0:
 * persists `phase: 'init_queries'` so query resolution and locality derivation
 * execute in separate ticks (strictly at most one model call per tick).
 */
export async function initPlacesRun(
  _ctx: Ctx,
  plan: Plan,
  market: ContractItem,
  _angle: ContractItem,
  goal: number,
): Promise<StepResult> {
  const tally = zeroTally()
  const state: PlacesRunState = {
    phase: 'init_queries',
    queries: [],
    localities: [],
    effectiveLocalities: [],
    startLocalityCursor: plan.placesLocalityCursor ?? 0,
    searchedLocalities: [],
    pairIndex: 0,
    pageInQuery: 0,
    pageToken: null,
    languageCode: textOf(market.language) ?? 'en',
    countryName: textOf(market.name) ?? plan.marketName,
    deferredRetryIds: [],
    deferredHeldIds: [],
  }

  return {
    tally,
    goal,
    runState: publicPlacesRunState(state),
    workingData: state as unknown as Record<string, unknown>,
    next: true,
  }
}

function nextLocalityCursor(state: PlacesRunState): number {
  return advanceLocalityCursorBySearches(
    state.effectiveLocalities,
    state.startLocalityCursor,
    state.searchedLocalities,
  )
}

/**
 * Executes one bounded tick of a Google Places sourcing run (strictly AT MOST ONE paid call per tick):
 * - Init phase `init_queries`: resolves Places search terms (at most 1 model call), then yields to next tick.
 * - Init phase `init_localities`: resolves cached market localities (at most 1 model call), then yields to next tick.
 * - Running phase priorities:
 *   0. Advance 1 verified candidate through dossier building (1 paid step) & Pipeline ingest (with dossier).
 *   1. Verify AT MOST ONE extracted/retry email via MillionVerifier and move admitted row to `dossier`.
 *   2. Run 1 cheap owner-extraction AI call on a candidate finished reading pages.
 *   3. Perform 1 `ctx.web.read({ mainContent: false })` on a candidate in contact extraction (pending or retry).
 *   4. Evaluate deterministic gates + `lead@1.checkDomain` on discovered AND previously `held` candidates.
 *   5. Fetch 1 Google Places page (≤20 results, ≤3 pages/query) after reserving market EUR budget atomically.
 */
export async function runPlacesStep(
  ctx: Ctx,
  input: {
    plan: Plan
    market: ContractItem
    angle: ContractItem
    runId: string
    workingDataRaw: unknown
    basis: (typeof LEAD_BASES)[number]
    googlePlacesAccountId: string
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
    return stopStep(tally, 'failed', 'Run cursor state was missing or expired. Start a new run.')
  }
  const saveWork = () => state as unknown as Record<string, unknown>
  const publicState = () => publicPlacesRunState(state)
  const planPatch = () =>
    state.phase === 'running'
      ? { placesLocalityCursor: nextLocalityCursor(state), lastCollectedAt: new Date().toISOString() }
      : { lastCollectedAt: new Date().toISOString() }

  // ── Init Phase 1: Resolve Places search terms (at most 1 model call) ──
  if (state.phase === 'init_queries') {
    const res = await resolvePlacesQueries(ctx, input.plan, input.market, input.angle, input.runId)
    if (!res.ok) {
      return stopStep(
        tally,
        'budget_reached',
        capStopMessage(res.reason, res.remainingDailyCents, res.remainingMonthlyCents),
        { runState: publicState() },
      )
    }
    if (res.values.length === 0) {
      return stopStep(
        tally,
        'needs_setup',
        'Could not derive Google Places search terms for this angle. Enter 1–3 search terms on the plan.',
        { runState: publicState() },
      )
    }
    state.queries = res.values
    state.phase = 'init_localities'
    return {
      tally,
      runState: publicState(),
      workingData: saveWork(),
      next: true,
    }
  }

  // ── Init Phase 2: Resolve cached market localities (at most 1 model call) ──
  if (state.phase === 'init_localities') {
    const manualLocalities = normalizeStringList(input.plan.placesLocalities, 50)
    const onlyThesePlaces = Boolean(input.plan.onlyThesePlaces)
    let cachedLocalities: string[] = []
    if (!onlyThesePlaces) {
      const res = await ensureMarketLocalities(ctx, input.market, input.runId)
      if (!res.ok) {
        return stopStep(
          tally,
          'budget_reached',
          capStopMessage(res.reason, res.remainingDailyCents, res.remainingMonthlyCents),
          { runState: publicState() },
        )
      }
      cachedLocalities = res.values
    }
    const startLocalityCursor = input.plan.placesLocalityCursor ?? 0
    const queryCursor = input.plan.placesQueryCursor ?? 0
    const slice = selectPlacesRunSlice({
      queries: state.queries,
      manualLocalities,
      cachedLocalities,
      queryCursor,
      localityCursor: startLocalityCursor,
    })
    if (slice.pickedLocalities.length === 0) {
      return stopStep(
        tally,
        'needs_setup',
        onlyThesePlaces
          ? 'Only-these-places is enabled, but no places are listed on this sourcing plan. Add places in placesLocalities or turn off onlyThesePlaces.'
          : 'Could not determine localities for this market. Add target cities on the sourcing plan.',
        { runState: publicState() },
      )
    }

    state.queries = slice.orderedQueries
    state.localities = slice.pickedLocalities
    state.effectiveLocalities = slice.effectiveLocalities
    state.startLocalityCursor = startLocalityCursor
    state.phase = 'running'

    return {
      tally,
      runState: publicState(),
      workingData: saveWork(),
      planPatch: { placesQueryCursor: slice.nextQueryCursor },
      next: true,
    }
  }

  if (input.goalLeft <= 0) {
    return stopStep(tally, 'done', `Added ${input.addedSoFar} leads; the market’s fresh pool is full again.`, {
      runState: publicState(),
      planPatch: planPatch(),
    })
  }

  const deferred = new Set(state.deferredRetryIds)
  const deferredHeld = new Set(state.deferredHeldIds)
  const budgetScope = { marketRef: input.plan.marketRef, marketName: input.plan.marketName, runId: input.runId }

  // Priority 0: Dossier building (1 paid step per tick) & Pipeline ingest for verified candidates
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
        collectedBy: 'signals/dossier',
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
      return stopStep(tally, res.haltStatus, res.haltMessage, {
        runState: publicState(),
        planPatch: planPatch(),
      })
    }
    if (res.status === 'added' && input.addedSoFar + 1 >= input.addedSoFar + input.goalLeft) {
      return stopStep(tally, 'done', `Added ${input.addedSoFar + 1} leads with dossiers; the market’s fresh pool is full again.`, {
        runState: publicState(),
        planPatch: planPatch(),
      })
    }
    return { tally, runState: publicState(), workingData: saveWork(), planPatch: planPatch(), next: true }
  }

  // Priority 1: MillionVerifier verification (1 check per tick) -> persists verdict into `dossier` stage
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
      return stopStep(tally, 'budget_reached', `Today’s budget of ${input.budget} paid lookups is used up. The next run checks pending emails first.`, {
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
        sourceTag: 'signals_places',
        sourceLabel: 'Google Places',
        tally,
      },
      readyToVerify,
    )
    if (verified.deferredIds.length > 0) {
      state.deferredRetryIds = [...new Set([...state.deferredRetryIds, ...verified.deferredIds])]
    }
    if (verified.halt) {
      return { ...verified.halt, runState: publicState(), planPatch: planPatch() }
    }
    return { tally, runState: publicState(), workingData: saveWork(), planPatch: planPatch(), next: true }
  }

  // Stop before starting more extraction/search if today's lookup budget is exhausted.
  if (input.lookupsLeft < 1) {
    return stopStep(tally, 'budget_reached', `Today’s budget of ${input.budget} paid lookups is used up. The next run continues.`, {
      runState: publicState(),
      planPatch: planPatch(),
    })
  }

  // Priority 2: ONE cheap AI call for owner name/role + pickBestEmail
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

  // Priority 3: ONE ctx.web.read({ mainContent: false }) call for contact extraction (pending or retry)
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
      return stopStep(tally, readRes.haltStatus, readRes.haltMessage, {
        runState: publicState(),
        planPatch: planPatch(),
      })
    }
    if (readRes.transitioned === 'deferred') {
      state.deferredRetryIds = [...new Set([...state.deferredRetryIds, extractRow.id])]
    }
    return { tally, runState: publicState(), workingData: saveWork(), planPatch: planPatch(), next: true }
  }

  // Priority 4: Gate evaluation on discovered AND previously held candidates (bounded batch)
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
    const blockedDomains = stringArray(input.plan.blockedDomains)
    const blocklist = {
      domains: blockedDomains,
      placeTypes: stringArray(input.plan.blockedPlaceTypes),
    }
    let heldCount = 0
    for (const row of gateBatch) {
      const ws = (row.workState && typeof row.workState === 'object' ? row.workState : {}) as Record<string, unknown>
      const place = ws.place as NormalizedPlace | undefined
      if (!place) {
        tally.dropped += 1
        await ctx.db.collection('sourcedPeople').update(row.id, {
          outcome: 'dropped',
          stage: 'done',
          dropReason: 'no_website',
          workState: null,
        })
        continue
      }

      const gate = evaluatePlaceGates(place, blocklist)
      if (!gate.pass) {
        tally.dropped += 1
        await ctx.db.collection('sourcedPeople').update(row.id, {
          outcome: 'dropped',
          stage: 'done',
          dropReason: gate.reason,
          domain: gate.domain,
          workState: null,
        })
        continue
      }

      const domainCheck = await checkDomainEligibility(ctx, input.plan.marketRef, gate.domain, place.placeTypes)
      if (domainCheck.decision === 'hold') {
        heldCount += 1
        state.deferredHeldIds = [...new Set([...state.deferredHeldIds, row.id])]
        await ctx.db.collection('sourcedPeople').update(row.id, {
          outcome: 'held',
          stage: 'discovered',
          domain: gate.domain,
        })
        continue
      }
      if (domainCheck.decision === 'drop') {
        tally.dropped += 1
        await ctx.db.collection('sourcedPeople').update(row.id, {
          outcome: 'dropped',
          stage: 'done',
          dropReason: domainCheck.dropReason,
          domain: gate.domain,
          workState: null,
        })
        continue
      }

      tally.gatesPassed += 1
      const extractState: ExtractionWorkState = {
        websiteUri: place.websiteUri!,
        businessDomain: gate.domain,
        pagesRead: 0,
        pendingUrls: [place.websiteUri!],
        visitedUrls: [],
        readUrls: [],
        extractedEmails: [],
        contactPageUrl: null,
        contactSnippet: null,
        contactPageEmails: [],
        contactPageIsContact: false,
        readAttempts: 0,
        blockedDomains,
        primaryType: place.primaryType,
        locality: typeof ws.locality === 'string' ? ws.locality : null,
        countryName: typeof ws.countryName === 'string' ? ws.countryName : state.countryName,
        phone: place.phone,
        rating: place.rating,
        userRatingCount: place.userRatingCount,
        formattedAddress: place.formattedAddress,
      }
      await ctx.db.collection('sourcedPeople').update(row.id, {
        outcome: 'pending',
        stage: 'extracting',
        domain: gate.domain,
        workState: extractState as unknown as Record<string, unknown>,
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

  // Priority 5: Fetch ONE Google Places page (<= 20 results, <= 3 pages per query),
  // reserving per-market EUR budget atomically BEFORE calling Google Places.
  const searchPlan = buildSearchPlan(state.queries, state.localities)
  if (state.pairIndex >= searchPlan.length) {
    return stopStep(
      tally,
      input.addedSoFar > 0 ? 'done' : 'exhausted',
      input.addedSoFar > 0
        ? `Finished searching the planned localities and added ${input.addedSoFar} leads.`
        : 'No more matching businesses in this slice of localities. The next run moves to the next localities.',
      { runState: publicState(), planPatch: planPatch() },
    )
  }

  const reserved = await reserveMarketBudget(ctx, {
    ...budgetScope,
    stepKind: 'places_page',
  })
  if (!reserved.ok) {
    return stopStep(
      tally,
      'budget_reached',
      capStopMessage(reserved.reason, reserved.remainingDailyCents, reserved.remainingMonthlyCents),
      { runState: publicState(), planPatch: planPatch() },
    )
  }

  const pair = searchPlan[state.pairIndex]!
  state.searchedLocalities = recordSearchedLocality(state.searchedLocalities, pair.locality)

  const page = await searchPlacesPage(ctx.connectors, input.googlePlacesAccountId, {
    query: pair.query,
    locality: pair.locality,
    languageCode: state.languageCode,
    pageToken: state.pageToken,
  })
  if (!page.ok) {
    const release = page.reason === 'key' || page.reason === 'not_connected' || page.reason === 'credits' || page.reason === 'rate_limited'
    await settleMarketBudget(ctx, reserved.reservation, { kind: release ? 'released' : 'uncertain' })
    return providerStop(tally, 'Google Places', page, {
      runState: publicState(),
      planPatch: planPatch(),
    })
  }
  await settleMarketBudget(ctx, reserved.reservation, { kind: 'settled' })
  tally.pages += 1

  // Persist candidates BEFORE advancing the pagination cursor so any crash replay is idempotent.
  const inserted = await persistDiscoveredPlaces(
    ctx,
    input.plan.id,
    input.runId,
    page.places,
    pair.locality,
    state.countryName,
  )
  tally.found += inserted

  const nextPageInQuery = state.pageInQuery + 1
  if (page.nextPageToken && nextPageInQuery < PLACES_MAX_PAGES_PER_QUERY) {
    state.pageInQuery = nextPageInQuery
    state.pageToken = page.nextPageToken
  } else {
    state.pairIndex += 1
    state.pageInQuery = 0
    state.pageToken = null
  }

  return { tally, runState: publicState(), workingData: saveWork(), planPatch: planPatch(), next: true }
}
