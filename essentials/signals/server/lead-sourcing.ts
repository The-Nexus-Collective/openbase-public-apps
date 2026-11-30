import { f } from '@openbase/app-sdk'
import { defineAction, defineTrigger, OpenBaseError, type ActionContext } from '@openbase/app-sdk/server'
import app, { MODEL, UNCERTAIN_EMAIL_POLICIES } from '../openbase.app'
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
import { requireAdminOnly, requireAnalystOrAdmin } from './guards'
import { contracts, textOf } from './contracts'
import { APOLLO_ORIGIN, APOLLO_PURPOSE, BOUNCER_ORIGIN, BOUNCER_PURPOSE } from './providers'
import { armDaily, criteriaOf, DAILY_TRIGGER, disarmDaily, lookupsUsedToday, runStep, startRun, STEP_TRIGGER } from './sourcing'

const criteriaInput = {
  titles: f.json<string[]>({ label: 'Job titles', description: 'Job titles to look for, as a list of strings, e.g. ["Head of Operations", "COO"]. At most 25.' }),
  seniorities: f.enums(SENIORITIES, { label: 'Seniority' }),
  industries: f.json<string[]>({ label: 'Industries', description: 'Industries of the companies, as a list of strings from the industry list, e.g. ["Logistics and Supply Chain"]. Unknown names are left out. At most 20.' }),
  locations: f.json<string[]>({ label: 'Countries or regions', description: 'Where the people are based, as a list of strings, e.g. ["Germany", "Vienna, Austria"]. At most 20.' }),
  companySizes: f.enums(COMPANY_SIZES, { label: 'Company size (employees)' }),
}

const configureLeadSourcing = defineAction(
  app,
  {
    effect: 'write',
    title: 'Connect lead sourcing',
    description: 'Stores the Apollo and Bouncer API keys and the daily budget of paid lookups for lead sourcing, and asks the workspace admin to allow both services (admin only).',
    input: {
      apolloApiKey: f.string({ maxLength: 200, label: 'Apollo API key' }),
      bouncerApiKey: f.string({ maxLength: 200, label: 'Bouncer API key' }),
      dailyLookupBudget: f.number({ min: 0, max: 100_000, integer: true, label: 'Paid lookups per day (all markets)' }),
    },
  },
  async (input, ctx) => {
    requireAdminOnly(ctx.user.role)
    const [existing] = await ctx.db.collection('providerConfig').list({ where: { scope: 'workspace' }, limit: 1 })
    const patch = {
      ...(input.apolloApiKey?.trim() ? { apolloApiKey: input.apolloApiKey.trim() } : {}),
      ...(input.bouncerApiKey?.trim() ? { bouncerApiKey: input.bouncerApiKey.trim() } : {}),
      ...(input.dailyLookupBudget !== undefined ? { dailyLookupBudget: input.dailyLookupBudget } : {}),
    }
    if (existing) await ctx.db.collection('providerConfig').update(existing.id, patch)
    else await ctx.db.collection('providerConfig').insert({ scope: 'workspace', ...patch })
    await ctx.http.origins.request({ origin: APOLLO_ORIGIN, purpose: APOLLO_PURPOSE })
    await ctx.http.origins.request({ origin: BOUNCER_ORIGIN, purpose: BOUNCER_PURPOSE })
    return { saved: true }
  },
)

const leadSourcingSetup = defineAction(
  app,
  {
    effect: 'read',
    description: 'Says whether lead sourcing is connected (Apollo, Bouncer, admin approval of both), the daily budget of paid lookups and how much of it is used today, and lists the markets to source for.',
    input: {},
  },
  async (_input, ctx) => {
    const [cfg] = await ctx.db.collection('providerConfig').list({ where: { scope: 'workspace' }, limit: 1 })
    const origins = await ctx.http.origins.list()
    const originStatus = (origin: string) => origins.find((o) => o.origin === origin)?.status ?? 'not_requested'
    const markets = await contracts(ctx.formats).list('market@1', { limit: 100 }).catch(() => ({ items: [], next: null }))
    return {
      apollo: { keySaved: Boolean(cfg?.apolloApiKey), approval: originStatus(APOLLO_ORIGIN) },
      bouncer: { keySaved: Boolean(cfg?.bouncerApiKey), approval: originStatus(BOUNCER_ORIGIN) },
      dailyLookupBudget: cfg?.dailyLookupBudget ?? 0,
      usedToday: await lookupsUsedToday(ctx),
      markets: markets.items.map((m) => ({
        value: m.ref,
        label: textOf(m.name) ?? 'Market',
        consentRequired: m.contactBasis === 'consent_required',
        hasProfile: textOf(m.icpSummary) !== null,
      })),
    }
  },
)

async function readMarket(ctx: ActionContext<typeof app.collections>, ref: string) {
  const market = await contracts(ctx.formats).get(ref)
  if (!market || market.format !== 'market@1') throw new OpenBaseError(404, 'market_not_found', 'This market cannot be found in Playbooks.')
  return market
}

const saveLeadSourcing = defineAction(
  app,
  {
    effect: 'write',
    title: 'Save lead sourcing',
    description:
      'Sets whom lead sourcing looks for in a market (job titles, seniority, industries, regions, company size), how many fresh leads to keep ready and what to do with addresses the email check cannot confirm. Active sourcing runs every morning as the person who saves it.',
    input: {
      market: f.string({ required: true, maxLength: 300, label: 'Market' }),
      ...criteriaInput,
      dailyTarget: f.number({ required: true, min: 1, max: 500, integer: true, label: 'Fresh leads to keep ready' }),
      uncertainEmails: f.enum(UNCERTAIN_EMAIL_POLICIES, { required: true, label: 'Addresses the check cannot confirm' }),
      active: f.boolean({ label: 'Run every morning' }),
    },
  },
  async (input, ctx) => {
    await requireAnalystOrAdmin(ctx.user.role, ctx.access)
    const market = await readMarket(ctx, input.market)
    const criteria = normalizeCriteria(input)
    if (!hasCriteria(criteria)) throw new OpenBaseError(400, 'criteria_missing', 'Say whom to look for: at least one job title or seniority.')

    const [existing] = await ctx.db.collection('sourcingPlans').list({ where: { marketRef: market.ref }, limit: 1 })
    const searchChanged = !existing || describeSearch(criteriaOf(existing)) !== describeSearch(criteria)
    const status = input.active === false ? 'paused' : input.active ? 'active' : (existing?.status ?? 'active')
    const data = {
      marketRef: market.ref,
      marketName: (textOf(market.name) ?? 'Market').slice(0, 160),
      ...criteria,
      dailyTarget: input.dailyTarget,
      uncertainEmails: input.uncertainEmails,
      status,
      runsAs: ctx.user.id,
      ...(searchChanged ? { nextPage: 1 } : {}),
    }
    const plan = existing
      ? await ctx.db.collection('sourcingPlans').update(existing.id, data)
      : await ctx.db.collection('sourcingPlans').insert({ ...data, nextPage: 1 })
    if (status === 'active') await armDaily(ctx, plan.id)
    else await disarmDaily(ctx, plan.id)
    return { plan, description: describeSearch(criteria) }
  },
)

const setLeadSourcingActive = defineAction(
  app,
  {
    effect: 'write',
    title: 'Pause or resume lead sourcing',
    description: 'Pauses or resumes the morning lead sourcing of a market. Resumed sourcing runs as the person who resumes it.',
    input: {
      plan: f.string({ required: true, maxLength: 100, label: 'Market lead sourcing' }),
      active: f.boolean({ required: true, label: 'Run every morning' }),
    },
  },
  async (input, ctx) => {
    await requireAnalystOrAdmin(ctx.user.role, ctx.access)
    const plan = await ctx.db.collection('sourcingPlans').get(input.plan)
    if (!plan) throw new OpenBaseError(404, 'not_found', 'This market has no lead sourcing yet.')
    const updated = await ctx.db.collection('sourcingPlans').update(plan.id, { status: input.active ? 'active' : 'paused', ...(input.active ? { runsAs: ctx.user.id } : {}) })
    if (input.active) await armDaily(ctx, plan.id)
    else await disarmDaily(ctx, plan.id)
    return { plan: updated }
  },
)

const runLeadSourcing = defineAction(
  app,
  {
    effect: 'write',
    title: 'Find leads now',
    description: 'Starts a lead sourcing run for a market now: tops its fresh leads in Pipeline up to the target, within today’s budget of paid lookups. The run goes on in the background.',
    input: {
      plan: f.string({ required: true, maxLength: 100, label: 'Market lead sourcing' }),
    },
  },
  async (input, ctx) => {
    await requireAnalystOrAdmin(ctx.user.role, ctx.access)
    const plan = await ctx.db.collection('sourcingPlans').get(input.plan)
    if (!plan) throw new OpenBaseError(404, 'not_found', 'This market has no lead sourcing yet.')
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
    description: 'Proposes whom to look for in a market (job titles, seniority, industries, regions, company size) from the customer profile Playbooks holds for it. Nothing is saved.',
    input: {
      market: f.string({ required: true, maxLength: 300, label: 'Market' }),
    },
  },
  async (input, ctx) => {
    await requireAnalystOrAdmin(ctx.user.role, ctx.access)
    const market = await readMarket(ctx, input.market)
    const profile = textOf(market.icpSummary) ?? ''
    if (!profile) throw new OpenBaseError(400, 'no_profile', 'This market has no customer profile in Playbooks yet. Fill in whom to look for by hand, or describe the customers in Playbooks first.')

    const { json } = await ctx.ai.text({
      model: MODEL,
      system: [
        'You turn a description of a company’s ideal customers into the filters of a B2B people search.',
        'Use only what the description says or clearly implies; leave a list empty rather than guess.',
        'Job titles: the titles of the people who buy or decide, in the language they use on their profiles (English titles also when the market is not English-speaking), short and without company names.',
        `Seniorities: only these values: ${SENIORITIES.join(', ')}.`,
        `Industries: only names from this list, written exactly as listed: ${INDUSTRIES.join('; ')}.`,
        'Locations: countries or regions in English, as people write them on profiles (for example "Germany", "Bavaria, Germany").',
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
    description: 'Every morning, tops up a market’s fresh leads in Pipeline as the person who turned its sourcing on, and sets the next morning’s run.',
  },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const data = event.data && typeof event.data === 'object' ? (event.data as Record<string, unknown>) : {}
    const planId = typeof data.plan === 'string' ? data.plan : null
    if (!planId) return
    const plan = await ctx.db.collection('sourcingPlans').get(planId)
    if (!plan || plan.status !== 'active') return
    // Set tomorrow's run first: a run that fails must not end the daily chain.
    await armDaily(ctx, plan.id)
    await startRun(ctx, plan.id, 'daily')
  },
)

const sourcingStep = defineTrigger(
  app,
  {
    on: { timer: true },
    as: 'actor',
    description: 'Does one step of a lead sourcing run (one search page, up to ten people revealed, checked and handed to Pipeline) and sets the next step.',
  },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const data = event.data && typeof event.data === 'object' ? (event.data as Record<string, unknown>) : {}
    if (typeof data.run === 'string') await runStep(ctx, data.run)
  },
)

export const sourcingActions = {
  configureLeadSourcing,
  leadSourcingSetup,
  saveLeadSourcing,
  setLeadSourcingActive,
  runLeadSourcing,
  suggestLeadSearch,
}

export const sourcingTriggers = {
  dailySourcing,
  sourcingStep,
} satisfies Record<typeof DAILY_TRIGGER | typeof STEP_TRIGGER, unknown>
