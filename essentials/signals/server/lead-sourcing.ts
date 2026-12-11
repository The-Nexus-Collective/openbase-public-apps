import { f } from '@openbase/app-sdk'
import { defineAction, defineTrigger, OpenBaseError, type ActionContext } from '@openbase/app-sdk/server'
import app, { MODEL, SOURCING_SOURCES, UNCERTAIN_EMAIL_POLICIES } from '../openbase.app'
import {
  COMPANY_SIZE_LABELS,
  COMPANY_SIZES,
  describeSearch,
  hasCriteria,
  INDUSTRIES,
  normalizeCriteria,
  SENIORITIES,
  SENIORITY_LABELS,
} from '../shared/people-search'
import { fetchMarketBriefing } from './allocator'
import { readMarketBudgetSnapshot, setMarketBudgetCaps } from './budget'
import { contracts, listAllFormat, textOf } from './contracts'
import { DEFAULT_RECONCILE_BATCH, reconcileLegacyRefs } from './crm-reconcile'
import { DOSSIER_REFRESH_TRIGGER, handleLeadChangedForDossierRefresh, runDossierRefreshStep } from './dossier'
import { requireAdminOnly, requireAnalystOrAdmin } from './guards'
import { MAX_PLACES_QUERIES, normalizeStringList } from './places/plan'
import {
  APOLLO_ORIGIN,
  APOLLO_PURPOSE,
  buildProviderStatus,
  listHttpApiAccounts,
  MILLIONVERIFIER_ORIGIN,
  MILLIONVERIFIER_PURPOSE,
  PLACES_ORIGIN,
  PLACES_PURPOSE,
  SIGNAL_PROVIDERS,
} from './providers'
import { DEFAULT_RESEARCH_RUN_CAP_CENTS, MAX_RESEARCH_ROUNDS, utcIsoWeekKey } from './research/agent'
import {
  aggregateSourceRequirements,
  armDaily,
  clearRunWorkingData,
  criteriaOf,
  DAILY_TRIGGER,
  disarmDaily,
  isActiveAngleState,
  lookupsUsedToday,
  pauseLegacyPlanIfNeeded,
  runStep,
  startRun,
  STEP_TRIGGER,
  sweepExpiredRunWorkspaces,
  WEEKLY_RESEARCH_TRIGGER,
  type SourceProvider,
} from './sourcing'

const criteriaInput = {
  titles: f.json<string[]>({
    label: 'Job titles',
    description: 'Apollo only: job titles to look for, as a list of strings, e.g. ["Head of Operations", "COO"]. At most 25.',
  }),
  seniorities: f.enums(SENIORITIES, { label: 'Seniority' }),
  industries: f.json<string[]>({
    label: 'Industries',
    description: 'Apollo only: industries from the industry list. Unknown names are left out. At most 20.',
  }),
  locations: f.json<string[]>({
    label: 'Countries or regions',
    description: 'Apollo only: countries or regions, as a list of strings. At most 20.',
  }),
  companySizes: f.enums(COMPANY_SIZES, { label: 'Company size (employees)' }),
}

const configureLeadSourcing = defineAction(
  app,
  {
    effect: 'write',
    title: 'Configure lead sourcing settings',
    description:
      'Saves the daily paid-lookup limit for lead sourcing and requests outgoing access to Google Places, MillionVerifier and Apollo so the assistant’s secure key card or Settings → Connections → REST API accepts their base URLs and an admin can approve them under Admin → Outgoing requests (admin only). API keys are never action inputs — connect each provider via the assistant’s secure key card or Settings → Connections → REST API and grant the workspace connection to Signals.',
    input: {
      dailyLookupBudget: f.number({ min: 0, max: 100_000, integer: true, label: 'Paid lookups per day (all markets)' }),
    },
  },
  async (input, ctx) => {
    requireAdminOnly(ctx.user.role)
    const [existing] = await ctx.db.collection('providerConfig').list({ where: { scope: 'workspace' }, limit: 1 })
    const patch = {
      ...(input.dailyLookupBudget !== undefined ? { dailyLookupBudget: input.dailyLookupBudget } : {}),
    }
    if (existing) {
      if (Object.keys(patch).length > 0) await ctx.db.collection('providerConfig').update(existing.id, patch)
    } else {
      await ctx.db.collection('providerConfig').insert({ scope: 'workspace', ...patch })
    }

    await Promise.all([
      ctx.http.origins.request({ origin: PLACES_ORIGIN, purpose: PLACES_PURPOSE }),
      ctx.http.origins.request({ origin: MILLIONVERIFIER_ORIGIN, purpose: MILLIONVERIFIER_PURPOSE }),
      ctx.http.origins.request({ origin: APOLLO_ORIGIN, purpose: APOLLO_PURPOSE }),
    ])
    return { saved: true, requestedOrigins: [PLACES_ORIGIN, MILLIONVERIFIER_ORIGIN, APOLLO_ORIGIN] }
  },
)

const saveMarketBudget = defineAction(
  app,
  {
    effect: 'write',
    title: 'Set market spend caps',
    description:
      'Sets daily and monthly EUR spend caps (in cents) and optional lead buffer days for one market so lead finding and research stay within budget. Get market refs from leadSourcingSetup.',
    input: {
      market: f.string({
        required: true,
        maxLength: 300,
        label: 'Market',
        description: 'Playbooks market ref (from leadSourcingSetup).',
      }),
      dailyCapCents: f.number({ required: true, min: 0, max: 100_000_000, integer: true, label: 'Daily spend cap (EUR cents)' }),
      monthlyCapCents: f.number({ required: true, min: 0, max: 1_000_000_000, integer: true, label: 'Monthly spend cap (EUR cents)' }),
      bufferDays: f.number({ min: 1, max: 30, integer: true, label: 'Fresh lead buffer (days)' }),
    },
  },
  async (input, ctx) => {
    await requireAnalystOrAdmin(ctx.user.role, ctx.access)
    const market = await readMarket(ctx, input.market)
    const marketName = (textOf(market.name) ?? 'Market').slice(0, 160)
    const snapshot = await setMarketBudgetCaps(ctx, {
      marketRef: market.ref,
      marketName,
      dailyCapCents: input.dailyCapCents,
      monthlyCapCents: input.monthlyCapCents,
      ...(input.bufferDays != null ? { bufferDays: input.bufferDays } : {}),
    })
    return { budget: { ...snapshot, marketName } }
  },
)

const leadSourcingSetup = defineAction(
  app,
  {
    effect: 'read',
    title: 'Show Signals setup progress',
    description:
      'Shows what is set up in Signals and the next step to finish lead sourcing setup: per-provider REST API connections (whether each origin is requested, workspace connection granted to Signals, and Admin → Outgoing requests approved, plus exact base URL and auth settings), sourcing plans, per-market EUR spend caps, Playbooks markets and active messaging angles (with refs for saveLeadSourcing, saveMarketBudget and suggestLeadSearch). Returns ordered done and missing checklists plus nextStep.',
    input: {},
  },
  async (_input, ctx) => {
    const [[cfg], origins, accounts, plans, budgetRows] = await Promise.all([
      ctx.db.collection('providerConfig').list({ where: { scope: 'workspace' }, limit: 1 }),
      ctx.http.origins.list(),
      listHttpApiAccounts(ctx.connectors),
      ctx.db.collection('sourcingPlans').list({ limit: 200 }),
      ctx.db.collection('marketBudgets').list({ limit: 200 }),
    ])
    const formatClient = contracts(ctx.formats)
    let markets: Awaited<ReturnType<typeof listAllFormat>> = []
    let messages: Awaited<ReturnType<typeof listAllFormat>> = []
    const readErrors: string[] = []

    const [marketsRes, messagesRes] = await Promise.allSettled([
      listAllFormat(formatClient, 'market@1'),
      listAllFormat(formatClient, 'message@1'),
    ])
    if (marketsRes.status === 'fulfilled') markets = marketsRes.value
    else readErrors.push(`Could not read markets from Playbooks: ${marketsRes.reason instanceof Error ? marketsRes.reason.message : 'unavailable'}`)
    if (messagesRes.status === 'fulfilled') messages = messagesRes.value
    else readErrors.push(`Could not read messaging angles from Playbooks: ${messagesRes.reason instanceof Error ? messagesRes.reason.message : 'unavailable'}`)

    const marketBudgets = await Promise.all(
      markets.map(async (m) => {
        const [snapshot, briefing] = await Promise.all([
          readMarketBudgetSnapshot(ctx, m.ref),
          fetchMarketBriefing(ctx, m.ref).catch(() => null),
        ])
        return {
          ...snapshot,
          marketName: textOf(m.name) ?? 'Market',
          capacity: briefing?.capacity ?? null,
        }
      }),
    )

    const activeMessages = messages.filter((msg) => isActiveAngleState(msg.state))
    const hintsByMessage = new Map<string, { placesTerms: string[]; researchHints: string[]; audienceNote: string | null }>()
    // Bound Playbooks hint lookups so large workspaces stay fast.
    await Promise.all(
      activeMessages.slice(0, 30).map(async (msg) => {
        const res = await formatClient.call('message@1', 'getSourcingHints', { message: msg.ref }).catch(() => null)
        if (!res || res.status !== 'ok') return
        const placesTerms = Array.isArray(res.result.placesTerms)
          ? res.result.placesTerms.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).slice(0, MAX_PLACES_QUERIES)
          : []
        const researchHints = Array.isArray(res.result.researchHints)
          ? res.result.researchHints.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).slice(0, 5)
          : []
        const audienceNote = textOf(res.result.audienceNote)
        hintsByMessage.set(msg.ref, { placesTerms, researchHints, audienceNote })
      }),
    )

    const googlePlaces = buildProviderStatus(SIGNAL_PROVIDERS.googlePlaces, { origins, accounts })
    const millionVerifier = buildProviderStatus(SIGNAL_PROVIDERS.millionVerifier, { origins, accounts })
    const apollo = buildProviderStatus(SIGNAL_PROVIDERS.apollo, { origins, accounts })
    const dailyLookupBudget = cfg?.dailyLookupBudget ?? 0

    let enrichmentOrigin: string | null = null
    let enrichmentBaseUrl: string | null = null
    let enrichmentPath: string | null = null
    if (cfg?.enrichmentEndpointUrl) {
      try {
        const parsed = new URL(cfg.enrichmentEndpointUrl)
        enrichmentOrigin = parsed.origin
        enrichmentPath = parsed.pathname || '/'
        enrichmentBaseUrl = `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '') || parsed.origin
      } catch {
        enrichmentOrigin = null
        enrichmentBaseUrl = null
        enrichmentPath = null
      }
    }
    const enrichment = {
      ...buildProviderStatus(SIGNAL_PROVIDERS.enrichment, {
        origin: enrichmentOrigin,
        baseUrl: enrichmentBaseUrl,
        requiredPaths: enrichmentPath ? [enrichmentPath] : [],
        origins,
        accounts,
        requestAction: 'configureSignals',
      }),
      configured: Boolean(enrichmentBaseUrl),
    }

    const activePlans = plans.filter((p) => p.status === 'active')
    const relevantPlans = activePlans.length > 0 ? activePlans : plans
    const configuredSources: Array<(typeof SOURCING_SOURCES)[number]> =
      relevantPlans.length > 0
        ? [...new Set(relevantPlans.map((p) => (p.source ?? 'apollo') as (typeof SOURCING_SOURCES)[number]))]
        : [apollo.connectionGranted && !googlePlaces.connectionGranted ? 'apollo' : 'places']
    const requirements = aggregateSourceRequirements(configuredSources)

    const providerStatuses: Record<SourceProvider, ReturnType<typeof buildProviderStatus>> = {
      googlePlaces,
      millionVerifier,
      apollo,
    }

    const done: string[] = []
    const missing: string[] = []
    let nextStep: string | null = null
    const setNext = (step: string) => {
      if (nextStep === null) nextStep = step
    }

    // 1. Granted REST API connections (only for the providers required by configured sourcing plans)
    const requiredStatuses = requirements.providers.map((p) => providerStatuses[p])
    const missingConnections = requiredStatuses.filter((p) => !p.connectionGranted)
    if (missingConnections.length > 0) {
      for (const p of missingConnections) {
        if (p.nextStep) {
          missing.push(p.nextStep)
          setNext(p.nextStep)
        }
      }
    } else {
      const grantedNames = requiredStatuses.map((p) => p.name).join(', ')
      done.push(`Provider REST API connections are granted to Signals (${grantedNames}).`)
    }

    // 2. Daily paid-lookup budget (same minimum the runner checks for the configured sources)
    if (dailyLookupBudget < requirements.minDailyLookupBudget) {
      missing.push(
        `Daily paid-lookup budget is ${dailyLookupBudget} (needs at least ${requirements.minDailyLookupBudget} for the configured sourcing plan${relevantPlans.length === 1 ? '' : 's'}). An admin must set dailyLookupBudget with configureLeadSourcing or on Signals → Providers.`,
      )
      setNext(
        `Ask a workspace admin to set a daily paid-lookup budget of at least ${requirements.minDailyLookupBudget} with configureLeadSourcing or on Signals → Providers.`,
      )
    } else {
      done.push(`Daily paid-lookup budget is set (${dailyLookupBudget} lookups/day).`)
    }

    // 3. Outside-service approvals (only for the providers required by configured sourcing plans)
    const unapproved = requiredStatuses.filter((p) => !p.originApproved)
    if (unapproved.length > 0) {
      const summary = unapproved
        .map((p) => `${p.name} (${p.approval === 'not_requested' ? 'not requested yet' : p.approval})`)
        .join(', ')
      const needsRequest = unapproved.some((p) => !p.originRequested)
      missing.push(
        `Outside service not yet approved by an admin: ${summary}. ${needsRequest ? 'Run configureLeadSourcing to request access; then an admin approves each service under Admin → Outgoing requests.' : 'An admin must approve each service under Admin → Outgoing requests.'}`,
      )
      setNext(
        needsRequest
          ? 'Run configureLeadSourcing (or save settings under Signals → Providers) to request outside-service access, then approve the requests under Admin → Outgoing requests.'
          : 'Ask a workspace admin to open Admin → Outgoing requests and approve the pending outgoing requests for Signals.',
      )
    } else {
      done.push('Outside sourcing services are approved under Admin → Outgoing requests.')
    }

    // 4. Sourcing plan (plus Apollo criteria check matching the runner)
    if (plans.length === 0) {
      missing.push('No lead sourcing plan exists yet (create one with saveLeadSourcing or on Signals → Lead sourcing).')
      setNext(
        'Create a lead sourcing plan with saveLeadSourcing (using a market and active angle ref from leadSourcingSetup) or on Signals → Lead sourcing.',
      )
    } else {
      const missingCriteriaPlans = relevantPlans.filter((p) => (p.source ?? 'apollo') === 'apollo' && !hasCriteria(criteriaOf(p)))
      if (missingCriteriaPlans.length > 0) {
        missing.push(
          `Apollo sourcing plan is missing search criteria (add at least one job title or seniority with saveLeadSourcing).`,
        )
        setNext('Update the Apollo sourcing plan with saveLeadSourcing to include at least one job title or seniority.')
      } else {
        done.push(`${plans.length} lead sourcing plan${plans.length === 1 ? '' : 's'} saved (${activePlans.length} active).`)
      }
    }

    // 5. Market spend cap
    const budgetedMarkets = new Set(budgetRows.map((b) => b.marketRef))
    if (markets.length > 0) {
      const uncapped = markets.filter((m) => !budgetedMarkets.has(m.ref))
      if (uncapped.length > 0) {
        missing.push(
          `No market spend cap is set yet for ${uncapped.map((m) => textOf(m.name) ?? m.ref).join(', ')} (set daily and monthly EUR caps with saveMarketBudget).`,
        )
        setNext('Run saveMarketBudget for each market (using market refs from leadSourcingSetup) to set daily and monthly EUR spend caps.')
      } else {
        done.push(`Market spend caps are set for every market (${markets.length}).`)
      }
    } else if (budgetRows.length === 0) {
      missing.push('No market spend cap is set yet (set daily and monthly EUR caps with saveMarketBudget).')
      setNext('Run saveMarketBudget to set daily and monthly EUR spend caps for your market.')
    } else {
      done.push(`Market spend caps are set (${budgetRows.length} market${budgetRows.length === 1 ? '' : 's'}).`)
    }

    // 5. Angle in testing in Playbooks
    if (activeMessages.length === 0) {
      missing.push(
        'No messaging angle is in testing or scaling in Playbooks yet (move an angle to testing in Playbooks before sourcing leads).',
      )
      setNext('Open Playbooks and move at least one messaging angle to testing so Signals can source leads for it.')
    } else {
      done.push(
        `${activeMessages.length} messaging angle${activeMessages.length === 1 ? '' : 's'} active in Playbooks (${activeMessages.map((m) => textOf(m.name) ?? 'Angle').slice(0, 5).join(', ')}).`,
      )
    }

    return {
      ready: missing.length === 0,
      done,
      missing,
      nextStep,
      googlePlaces,
      millionVerifier,
      apollo,
      enrichment,
      providers: [googlePlaces, millionVerifier, apollo, ...(enrichment.configured ? [enrichment] : [])],
      dailyLookupBudget: cfg?.dailyLookupBudget ?? 0,
      usedToday: await lookupsUsedToday(ctx),
      plansCount: plans.length,
      activePlansCount: plans.filter((p) => p.status === 'active').length,
      readErrors,
      marketBudgets,
      markets: markets.map((m) => ({
        value: m.ref,
        label: textOf(m.name) ?? 'Market',
        contactBasis: textOf(m.contactBasis) ?? 'legitimate_interest',
        language: textOf(m.language) ?? 'en',
        hasProfile: textOf(m.icpSummary) !== null,
      })),
      messages: activeMessages.map((msg) => {
        const hints = hintsByMessage.get(msg.ref)
        return {
          value: msg.ref,
          label: textOf(msg.name) ?? 'Angle',
          marketRef: textOf(msg.market) ?? '',
          state: msg.state,
          placesTerms: hints?.placesTerms ?? [],
          researchHints: hints?.researchHints ?? [],
          audienceNote: hints?.audienceNote ?? null,
        }
      }),
    }
  },
)

async function readMarket(ctx: ActionContext<typeof app.collections>, ref: string) {
  const market = await contracts(ctx.formats).get(ref)
  if (!market || market.format !== 'market@1') {
    throw new OpenBaseError(404, 'market_not_found', 'This market cannot be found in Playbooks.')
  }
  return market
}

async function readActiveAngle(ctx: ActionContext<typeof app.collections>, ref: string, marketRef: string) {
  const angle = await contracts(ctx.formats).get(ref)
  if (!angle || angle.format !== 'message@1') {
    throw new OpenBaseError(404, 'angle_not_found', 'This messaging angle cannot be found in Playbooks.')
  }
  const angleMarket = textOf(angle.market)
  if (angleMarket && angleMarket !== marketRef) {
    throw new OpenBaseError(400, 'angle_market_mismatch', 'The chosen messaging angle belongs to a different market in Playbooks.')
  }
  if (!isActiveAngleState(angle.state)) {
    throw new OpenBaseError(400, 'angle_inactive', 'Choose an active messaging angle (testing or scaling) in Playbooks.')
  }
  return angle
}

const saveLeadSourcing = defineAction(
  app,
  {
    effect: 'write',
    title: 'Save lead sourcing plan',
    description:
      'Creates or updates a lead sourcing plan to find leads per day for one market, active Playbooks messaging angle and source (Google Places, weekly web research, or Apollo). Get market and message refs from leadSourcingSetup. Set onlyThesePlaces to true when Google Places should search only the cities you list instead of adding ~25 major cities automatically.',
    input: {
      plan: f.string({
        maxLength: 100,
        label: 'Existing plan ID (optional)',
        description: 'Optional existing sourcing plan ID (from reading sourcingPlans) to update in place.',
      }),
      market: f.string({
        required: true,
        maxLength: 300,
        label: 'Market',
        description: 'Playbooks market ref (from leadSourcingSetup).',
      }),
      message: f.string({
        required: true,
        maxLength: 300,
        label: 'Active messaging angle',
        description: 'Playbooks messaging angle ref in testing or scaling state (from leadSourcingSetup).',
      }),
      source: f.enum(SOURCING_SOURCES, { label: 'Lead source (places, llm_research, apollo)' }),
      ...criteriaInput,
      placesQueries: f.json<string[]>({
        label: 'Places search terms',
        description: 'Up to 3 local-language Google Places category terms. Leave empty to derive automatically from the angle and market ICP.',
      }),
      placesLocalities: f.json<string[]>({
        label: 'Priority places',
        description: 'Optional cities, towns or regions to search. By default Google Places also adds ~25 large cities for the market; set onlyThesePlaces to true to search only the places listed here.',
      }),
      onlyThesePlaces: f.boolean({
        label: 'Only search listed places',
        description: 'When true, Google Places searches only the places in placesLocalities and skips adding the market’s ~25 largest cities automatically. Defaults to false.',
      }),
      researchHints: f.json<string[]>({
        label: 'Web research hints',
        description: 'Web research only: up to 5 research angles, buying signals or web queries. Leave empty to pull hints from Playbooks.',
      }),
      researchMaxRounds: f.number({
        min: 1,
        max: MAX_RESEARCH_ROUNDS,
        integer: true,
        label: 'Max web research rounds (1-8)',
      }),
      researchRunCapCents: f.number({
        min: 1,
        max: 10_000,
        integer: true,
        label: 'Per-run web research cap (EUR cents)',
      }),
      blockedDomains: f.json<string[]>({
        label: 'Blocked domains',
        description: 'Optional list of company domains to exclude, e.g. ["competitor.example", "chain.example"]. At most 100.',
      }),
      blockedPlaceTypes: f.json<string[]>({
        label: 'Blocked business types',
        description: 'Optional list of Google Places business types to exclude, e.g. ["hospital", "shopping_mall"]. At most 50.',
      }),
      dailyTarget: f.number({ required: true, min: 1, max: 500, integer: true, label: 'Fresh leads per day target' }),
      uncertainEmails: f.enum(UNCERTAIN_EMAIL_POLICIES, { required: true, label: 'Addresses the check cannot confirm' }),
      active: f.boolean({ label: 'Run automatically on schedule' }),
    },
  },
  async (input, ctx) => {
    await requireAnalystOrAdmin(ctx.user.role, ctx.access)
    const market = await readMarket(ctx, input.market)
    const angle = await readActiveAngle(ctx, input.message, market.ref)
    const criteria = normalizeCriteria(input)

    const source = input.source ?? (hasCriteria(criteria) ? 'apollo' : 'places')
    if (source === 'apollo' && !hasCriteria(criteria)) {
      throw new OpenBaseError(400, 'criteria_missing', 'Say whom to look for: at least one job title or seniority.')
    }

    const placesQueries = normalizeStringList(input.placesQueries, MAX_PLACES_QUERIES)
    const placesLocalities = normalizeStringList(input.placesLocalities, 50)
    const researchHints = normalizeStringList(input.researchHints, 5)
    const blockedDomains = normalizeStringList(input.blockedDomains, 100)
    const blockedPlaceTypes = normalizeStringList(input.blockedPlaceTypes, 50)

    let existing = null
    if (input.plan) {
      existing = await ctx.db.collection('sourcingPlans').get(input.plan)
      if (!existing) throw new OpenBaseError(404, 'not_found', 'This sourcing plan does not exist.')
      // Market and source are immutable once set; angle is only assignable on a legacy plan without one.
      if (existing.marketRef !== market.ref) {
        throw new OpenBaseError(400, 'immutable_market', 'Market cannot be changed on an existing sourcing plan. Create a new plan instead.')
      }
      if (existing.source && existing.source !== source) {
        throw new OpenBaseError(400, 'immutable_source', 'Sourcing source cannot be changed on an existing plan. Create a new plan instead.')
      }
      if (existing.messageRef && existing.messageRef !== angle.ref) {
        throw new OpenBaseError(400, 'immutable_angle', 'Messaging angle cannot be changed once assigned. Create a new plan for a different angle.')
      }
    } else {
      const [found] = await ctx.db.collection('sourcingPlans').list({
        where: { marketRef: market.ref, messageRef: angle.ref, source },
        limit: 1,
      })
      existing = found ?? null
    }

    const onlyThesePlaces = input.onlyThesePlaces ?? existing?.onlyThesePlaces ?? false
    if (onlyThesePlaces && placesLocalities.length === 0) {
      throw new OpenBaseError(
        400,
        'localities_required',
        'List at least one place in placesLocalities when onlyThesePlaces is true.',
      )
    }

    const apolloChanged = !existing || describeSearch(criteriaOf(existing)) !== describeSearch(criteria)
    const prevQueries = normalizeStringList(existing?.placesQueries, MAX_PLACES_QUERIES)
    const prevLocalities = normalizeStringList(existing?.placesLocalities, 50)
    const placesChanged =
      !existing ||
      existing.messageRef !== angle.ref ||
      Boolean(existing.onlyThesePlaces) !== onlyThesePlaces ||
      JSON.stringify(prevQueries) !== JSON.stringify(placesQueries) ||
      JSON.stringify(prevLocalities) !== JSON.stringify(placesLocalities)

    const status = input.active === false ? 'paused' : input.active ? 'active' : (existing?.status ?? 'active')
    const researchMaxRounds =
      input.researchMaxRounds ?? existing?.researchMaxRounds ?? (source === 'llm_research' ? MAX_RESEARCH_ROUNDS : null)
    const researchRunCapCents =
      input.researchRunCapCents ?? existing?.researchRunCapCents ?? (source === 'llm_research' ? DEFAULT_RESEARCH_RUN_CAP_CENTS : null)

    const data = {
      marketRef: market.ref,
      marketName: (textOf(market.name) ?? 'Market').slice(0, 160),
      messageRef: angle.ref,
      messageName: (textOf(angle.name) ?? 'Angle').slice(0, 160),
      source,
      ...criteria,
      placesQueries,
      placesLocalities,
      onlyThesePlaces,
      researchHints,
      researchMaxRounds,
      researchRunCapCents,
      blockedDomains,
      blockedPlaceTypes,
      dailyTarget: input.dailyTarget,
      uncertainEmails: input.uncertainEmails,
      status,
      runsAs: ctx.user.id,
      ...(apolloChanged ? { nextPage: 1 } : {}),
      ...(placesChanged ? { placesLocalityCursor: 0, placesQueryCursor: 0 } : {}),
    }

    const plan = existing
      ? await ctx.db.collection('sourcingPlans').update(existing.id, data)
      : await ctx.db.collection('sourcingPlans').insert({ ...data, nextPage: 1, placesLocalityCursor: 0, placesQueryCursor: 0 })

    // LLM research runs weekly via `weeklyLlmResearch`, never on the daily morning timer.
    if (status === 'active' && source !== 'llm_research') await armDaily(ctx, plan.id)
    else await disarmDaily(ctx, plan.id)

    const placePhrase =
      placesLocalities.length > 0
        ? onlyThesePlaces
          ? ` only in ${placesLocalities.join(', ')}`
          : ` starting in ${placesLocalities.join(', ')}`
        : ' across major market cities'
    const description =
      source === 'places'
        ? placesQueries.length > 0
          ? `Google Places search for ${placesQueries.join(', ')}${placePhrase}.`
          : `Google Places search auto-configured from angle "${textOf(angle.name) ?? 'Angle'}"${placesLocalities.length > 0 ? placePhrase : ''}.`
        : source === 'apollo'
          ? describeSearch(criteria)
          : `Weekly LLM web research for angle "${textOf(angle.name) ?? 'Angle'}" (up to ${researchMaxRounds ?? MAX_RESEARCH_ROUNDS} rounds).`
    return { plan, description }
  },
)

const setLeadSourcingActive = defineAction(
  app,
  {
    effect: 'write',
    title: 'Pause or resume lead sourcing',
    description:
      'Pauses or resumes scheduled lead finding for one sourcing plan (daily for Places and Apollo, weekly for web research). Use runLeadSourcing instead to run a plan right now.',
    input: {
      plan: f.string({
        required: true,
        maxLength: 100,
        label: 'Lead sourcing plan ID',
        description: 'Sourcing plan ID returned by saveLeadSourcing (or from reading sourcingPlans).',
      }),
      active: f.boolean({ required: true, label: 'Run automatically on schedule' }),
    },
  },
  async (input, ctx) => {
    await requireAnalystOrAdmin(ctx.user.role, ctx.access)
    const plan = await ctx.db.collection('sourcingPlans').get(input.plan)
    if (!plan) throw new OpenBaseError(404, 'not_found', 'This sourcing plan does not exist.')

    if (input.active) {
      if (await pauseLegacyPlanIfNeeded(ctx, plan)) {
        throw new OpenBaseError(400, 'angle_required', 'Assign an active messaging angle before resuming this sourcing plan.')
      }
      await readActiveAngle(ctx, plan.messageRef!, plan.marketRef)
    }

    const updated = await ctx.db.collection('sourcingPlans').update(plan.id, {
      status: input.active ? 'active' : 'paused',
      ...(input.active ? { runsAs: ctx.user.id } : {}),
    })
    if (input.active && plan.source !== 'llm_research') await armDaily(ctx, plan.id)
    else await disarmDaily(ctx, plan.id)
    return { plan: updated }
  },
)

const runLeadSourcing = defineAction(
  app,
  {
    effect: 'write',
    title: 'Find leads now',
    description:
      'Starts finding leads right now for one sourcing plan (Google Places, web research or Apollo), checking email addresses and writing cited dossiers within market spend caps. Use setLeadSourcingActive instead to pause or resume its automatic schedule.',
    input: {
      plan: f.string({
        required: true,
        maxLength: 100,
        label: 'Lead sourcing plan ID',
        description: 'Sourcing plan ID returned by saveLeadSourcing (or from reading sourcingPlans).',
      }),
    },
  },
  async (input, ctx) => {
    await requireAnalystOrAdmin(ctx.user.role, ctx.access)
    const plan = await ctx.db.collection('sourcingPlans').get(input.plan)
    if (!plan) throw new OpenBaseError(404, 'not_found', 'This sourcing plan does not exist.')
    if (await pauseLegacyPlanIfNeeded(ctx, plan)) {
      throw new OpenBaseError(400, 'angle_required', 'Assign an active messaging angle before running this sourcing plan.')
    }
    await readActiveAngle(ctx, plan.messageRef!, plan.marketRef)
    const run = await startRun(ctx, plan.id, 'by_hand')
    return { run: { id: run.id, status: run.status } }
  },
)

const SUGGEST_SCHEMA = {
  type: 'object',
  properties: {
    titles: { type: 'array', items: { type: 'string' }, maxItems: 12 },
    seniorities: { type: 'array', items: { type: 'string', enum: [...SENIORITIES] } },
    industries: { type: 'array', items: { type: 'string' }, maxItems: 8 },
    locations: { type: 'array', items: { type: 'string' }, maxItems: 10 },
    companySizes: { type: 'array', items: { type: 'string', enum: [...COMPANY_SIZES] } },
  },
  required: ['titles', 'seniorities', 'industries', 'locations', 'companySizes'],
}

const suggestLeadSearch = defineAction(
  app,
  {
    effect: 'read',
    title: 'Suggest lead search filters',
    description:
      'Suggests Apollo people-search filters (job titles, seniority, industries, regions, company size) from a market’s Playbooks customer profile without saving anything. Get market refs from leadSourcingSetup.',
    input: {
      market: f.string({
        required: true,
        maxLength: 300,
        label: 'Market',
        description: 'Playbooks market ref (from leadSourcingSetup).',
      }),
    },
  },
  async (input, ctx) => {
    await requireAnalystOrAdmin(ctx.user.role, ctx.access)
    const market = await readMarket(ctx, input.market)
    const profile = textOf(market.icpSummary) ?? ''
    if (!profile) {
      throw new OpenBaseError(
        400,
        'no_profile',
        'This market has no customer profile in Playbooks yet. Fill in whom to look for by hand, or describe the customers in Playbooks first.',
      )
    }

    const { json } = await ctx.ai.text({
      model: MODEL,
      system: [
        'You turn a description of a company’s ideal customers into the filters of a B2B people search.',
        'Use only what the description says or clearly implies; leave a list empty rather than guess.',
        'Job titles: the titles of the people who buy or decide, in the language they use on their profiles, short and without company names.',
        `Seniorities: only these values: ${SENIORITIES.join(', ')}.`,
        `Industries: only names from this list, written exactly as listed: ${INDUSTRIES.join('; ')}.`,
        'Locations: countries or regions in English, as people write them on profiles.',
        `Company sizes: only these values: ${COMPANY_SIZES.map((s) => `${s} (${COMPANY_SIZE_LABELS[s]} employees)`).join(', ')}.`,
      ].join('\n'),
      prompt: JSON.stringify({
        market: textOf(market.name),
        product: textOf(market.product),
        language: textOf(market.language),
        customerProfile: profile.slice(0, 4_000),
      }),
      output: { schema: SUGGEST_SCHEMA },
      maxTokens: 800,
    })
    const criteria = normalizeCriteria(json && typeof json === 'object' ? (json as Record<string, unknown>) : {})
    return { criteria, description: describeSearch(criteria), seniorityLabels: criteria.seniorities.map((s) => SENIORITY_LABELS[s]) }
  },
)

const dailySourcing = defineTrigger(
  app,
  {
    on: { timer: true },
    as: 'actor',
    description:
      'Every morning, tops up a Places or Apollo plan’s fresh leads in Pipeline as the person who turned it on, and sets the next morning’s run. Legacy plans without an angle are paused and their timers cancelled.',
  },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const data = event.data && typeof event.data === 'object' ? (event.data as Record<string, unknown>) : {}
    const planId = typeof data.plan === 'string' ? data.plan : null
    if (!planId) return
    const plan = await ctx.db.collection('sourcingPlans').get(planId)
    if (!plan || plan.status !== 'active') return
    if (plan.source === 'llm_research') {
      await disarmDaily(ctx, plan.id)
      return
    }
    if (await pauseLegacyPlanIfNeeded(ctx, plan)) return
    // Set tomorrow's run first: a run that fails must not end the daily chain.
    await armDaily(ctx, plan.id)
    await startRun(ctx, plan.id, 'daily')
  },
)

const weeklyLlmResearch = defineTrigger(
  app,
  {
    on: { schedule: 'weekly', weekday: 1, at: '06:00' },
    as: 'app',
    description:
      'Weekly schedule for active LLM web research plans. Deduplicates per plan and UTC ISO week via scheduleSlotKey so replaying the trigger never starts a duplicate run.',
  },
  async (event, ctx) => {
    if (event.kind !== 'schedule') return
    await sweepExpiredRunWorkspaces(ctx)
    const weekKey = utcIsoWeekKey(event.at ? new Date(event.at) : new Date())
    const plans = await ctx.db.collection('sourcingPlans').list({
      where: { source: 'llm_research', status: 'active' },
      limit: 100,
    })
    for (const plan of plans) {
      if (await pauseLegacyPlanIfNeeded(ctx, plan)) continue
      await startRun(ctx, plan.id, 'weekly', { scheduleSlotKey: `weekly:${plan.id}:${weekKey}` })
    }
  },
)

const sourcingStep = defineTrigger(
  app,
  {
    on: { timer: true },
    as: 'actor',
    description:
      'Executes one bounded step of a lead sourcing run (Google Places, LLM web research, Apollo, email verification, or lead dossier build) and schedules the next step.',
  },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const data = event.data && typeof event.data === 'object' ? (event.data as Record<string, unknown>) : {}
    if (typeof data.run === 'string') await runStep(ctx, data.run)
  },
)

const onSourcingRunUpdated = defineTrigger(
  app,
  {
    on: { collection: 'sourcingRuns', event: 'updated' },
    as: 'app',
    description:
      'Clears temporary run working data whenever a sourcing run transitions to any terminal or cancelled state.',
  },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    const run = await ctx.db.collection('sourcingRuns').get(event.recordId)
    if (!run || run.status !== 'running') {
      await clearRunWorkingData(ctx, event.recordId)
    }
  },
)

const onSourcingRunDeleted = defineTrigger(
  app,
  {
    on: { collection: 'sourcingRuns', event: 'deleted' },
    as: 'app',
    description: 'Clears temporary run working data when a sourcing run is deleted or erased.',
  },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    await clearRunWorkingData(ctx, event.recordId)
  },
)

const reconcileCrmRefs = defineAction(
  app,
  {
    effect: 'write',
    title: 'Reconcile legacy Pipeline refs to OpenCRM',
    description:
      'Maps legacy account@1 and lead@1 refs stored in Signals (tamCandidates, sourcedPeople, dossierRefreshes) onto target-account@1, lead@2, organization@1 and person@1 in resumable batches, and catches up missed lead@2 dossierRequestedAt changes.',
    input: {
      batchSize: f.number({
        min: 1,
        max: 200,
        integer: true,
        label: 'Max legacy rows to map per run (default 50)',
      }),
    },
  },
  async (input, ctx) => {
    await requireAnalystOrAdmin(ctx.user.role, ctx.access)
    return reconcileLegacyRefs(ctx, { batchSize: input.batchSize ?? DEFAULT_RECONCILE_BATCH })
  },
)

const dailyCrmReconcile = defineTrigger(
  app,
  {
    on: { schedule: 'daily', at: '03:30' },
    as: 'app',
    description:
      'Reconciles legacy account@1 and lead@1 refs stored in Signals against target-account@1 and lead@2, and catches up missed lead@2 dossierRequestedAt changes via the changes feed.',
  },
  async (_event, ctx) => {
    await reconcileLegacyRefs(ctx)
  },
)

const onLeadChanged = defineTrigger(
  app,
  {
    on: { contract: 'lead@2', event: 'changed' },
    as: 'app',
    description:
      'Refreshes a lead’s dossier when Pipeline records a strictly newer dossierRequestedAt timestamp on lead@2. Never re-creates erased dossiers unless explicitly re-requested.',
  },
  async (event, ctx) => {
    if (event.kind !== 'contract') return
    await handleLeadChangedForDossierRefresh(ctx, event.ref)
  },
)

const dossierRefreshStep = defineTrigger(
  app,
  {
    on: { timer: true },
    as: 'app',
    description:
      'Executes one bounded paid step of a background lead dossier refresh and writes verified company facts back to Pipeline via target-account@1.addFacts.',
  },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const data = event.data && typeof event.data === 'object' ? (event.data as Record<string, unknown>) : {}
    const refreshId = typeof data.refreshId === 'string' ? data.refreshId : null
    const step = typeof data.step === 'number' && Number.isFinite(data.step) ? data.step : 0
    const requestedAt = typeof data.requestedAt === 'string' ? data.requestedAt : null
    if (refreshId) await runDossierRefreshStep(ctx, refreshId, step, requestedAt)
  },
)

export const sourcingActions = {
  configureLeadSourcing,
  saveMarketBudget,
  leadSourcingSetup,
  saveLeadSourcing,
  setLeadSourcingActive,
  runLeadSourcing,
  suggestLeadSearch,
  reconcileCrmRefs,
}

export const sourcingTriggers = {
  dailySourcing,
  weeklyLlmResearch,
  sourcingStep,
  onSourcingRunUpdated,
  onSourcingRunDeleted,
  dailyCrmReconcile,
  onLeadChanged,
  dossierRefreshStep,
} satisfies Record<
  | typeof DAILY_TRIGGER
  | typeof WEEKLY_RESEARCH_TRIGGER
  | typeof STEP_TRIGGER
  | 'onSourcingRunUpdated'
  | 'onSourcingRunDeleted'
  | 'dailyCrmReconcile'
  | 'onLeadChanged'
  | typeof DOSSIER_REFRESH_TRIGGER,
  unknown
>
