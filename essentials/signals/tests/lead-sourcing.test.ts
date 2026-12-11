import { APP_ACTOR_ID } from '@openbase/app-sdk'
import { OpenBaseError } from '@openbase/app-sdk/server'
import { createTestClient, fakeHolder, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import app from '../openbase.app'
import { searchPlacesPage } from '../server/places/client'
import { buildProviderStatus, checkEmail, searchPeople, selectHttpApiAccount, SIGNAL_PROVIDERS } from '../server/providers'

// Workspace admins hold analyst from the start; the tests give it to the manager persona, as an admin does (ADR 0062).
beforeAll(async () => {
  await createTestClient(app, { as: 'admin' }).assignRole('analyst', TEST_PEOPLE.manager.id)
})

const admin = () => createTestClient(app, { as: 'admin' })
const analyst = () => createTestClient(app, { as: 'manager' })
const colleague = () => createTestClient(app, { as: 'colleague' })
const employee = () => createTestClient(app, { as: 'employee' })

const APOLLO = 'https://api.apollo.io'
const PLACES = 'https://places.googleapis.com'
const MILLIONVERIFIER = 'https://api.millionverifier.com'
const SEARCH = `POST ${APOLLO}/api/v1/mixed_people/api_search`
const REVEAL = `POST ${APOLLO}/api/v1/people/bulk_match`
const PLACES_SEARCH = `POST ${PLACES}/v1/places:searchText`
const mvCheck = (email: string) => `GET ${MILLIONVERIFIER}/api/v3/?email=${encodeURIComponent(email)}`

const LEAD_ID = '44444444-4444-4444-8444-444444444444'
const TARGET_ACCOUNT_ID = '55555555-5555-4555-8555-555555555555'
const ORG_ID = '55555555-5555-4555-8555-555555555501'
const PERSON_ID = '44444444-4444-4444-8444-444444444401'

type ProviderStatus = {
  id: string
  name: string
  origin: string | null
  baseUrl: string | null
  authStyle: 'bearer' | 'header' | 'query'
  authName: string | null
  optional: boolean
  originRequested: boolean
  connectionGranted: boolean
  originApproved: boolean
  approval: string
  ready: boolean
  nextStep: string | null
}

type Setup = {
  ready: boolean
  done: string[]
  missing: string[]
  nextStep: string | null
  googlePlaces: ProviderStatus
  millionVerifier: ProviderStatus
  apollo: ProviderStatus
  enrichment: ProviderStatus & { configured: boolean }
  providers: ProviderStatus[]
  dailyLookupBudget: number
  usedToday: number
  markets: { value: string; label: string; contactBasis: string; language: string; hasProfile: boolean }[]
  messages: { value: string; label: string; marketRef: string; state: string | null }[]
}

type Run = {
  id: string
  status: string
  goal: number
  found: number
  gatesPassed: number
  emailsFound: number
  verified: number
  dropped: number
  added: number
  lookups: number
  pages: number
  started: string
  message?: string | null
}

const person = (id: string, title: string, hasEmail = true) => ({
  id,
  first_name: id,
  last_name_obfuscated: 'X.',
  title,
  has_email: hasEmail,
})
const searchAnswer = (people: ReturnType<typeof person>[], total = people.length) => ({
  match: SEARCH,
  status: 200,
  body: JSON.stringify({ total_entries: total, people }),
})
const revealed = (
  id: string,
  email: string,
  company: string,
  domain: string,
  seniority = 'head',
  industry = 'logistics and supply chain',
) => ({
  id,
  name: `Person ${id}`,
  title: 'Head of Operations',
  email,
  seniority,
  linkedin_url: `https://www.linkedin.com/in/${id}`,
  organization: { name: company, primary_domain: domain, website_url: `https://${domain}`, industry, estimated_num_employees: 140 },
})
const revealAnswer = (matches: unknown[], credits: number) => ({
  match: REVEAL,
  status: 200,
  body: JSON.stringify({ credits_consumed: credits, matches }),
})
const mvAnswer = (email: string, result: string, extra: Record<string, unknown> = {}) => ({
  match: mvCheck(email),
  status: 200,
  body: JSON.stringify({ email, result, ...extra }),
})
const placesAnswer = (places: unknown[], nextPageToken?: string) => ({
  match: PLACES_SEARCH,
  status: 200,
  body: JSON.stringify({ places, ...(nextPageToken ? { nextPageToken } : {}) }),
})

async function connect(budget: number) {
  const adm = admin()
  await adm.action('configureLeadSourcing', {
    dailyLookupBudget: budget,
  })
  await adm.http.decide(PLACES, 'approved')
  await adm.http.decide(MILLIONVERIFIER, 'approved')
  await adm.http.decide(APOLLO, 'approved')
  return adm
}

async function holders(
  adm: ReturnType<typeof admin>,
  opts: {
    contactBasis?: string
    language?: string
    marketName?: string
    knownEmail?: string
    suppressed?: boolean
    checkDomain?: 'eligible' | 'in_pipeline' | 'cooldown' | 'contacted_90d' | 'blocked' | 'none'
    sourcingHints?: string[] | 'none'
    angleState?: 'testing' | 'scaling' | 'stopped' | 'draft'
  } = {},
) {
  const market = await fakeHolder(
    'market@1',
    {
      records: [
        {
          name: opts.marketName ?? 'DACH Logistics',
          code: 'DE-LOG',
          language: opts.language ?? 'de',
          contactBasis: opts.contactBasis ?? 'opt_out',
          icpSummary: 'Operations leaders and local service providers in Germany.',
        },
      ],
    },
    adm,
  )
  const marketRef = market.refs[0]!
  const msgAnswers: Record<string, { result: Record<string, unknown> }> =
    opts.sourcingHints === 'none'
      ? {}
      : {
          getSourcingHints: {
            result: {
              id: '77777777-7777-4777-8777-777777777777',
              placesTerms: opts.sourcingHints ?? ['Physiotherapie'],
              researchHints: [],
              audienceNote: null,
            },
          },
        }
  const messages = await fakeHolder(
    'message@1',
    {
      records: [
        {
          id: '77777777-7777-4777-8777-777777777777',
          market: marketRef,
          name: 'Operations Efficiency',
          hypothesis: 'Local operations teams lose hours to manual scheduling.',
          icp: 'Independent service businesses in Germany',
          ...(opts.angleState ? { state: opts.angleState } : {}),
        },
        {
          id: '88888888-8888-4888-8888-888888888888',
          market: marketRef,
          name: 'Second Angle',
          hypothesis: 'Teams need faster intake workflows.',
        },
      ],
      answers: msgAnswers,
    },
    adm,
  )
  const orgs = await fakeHolder(
    'organization@1',
    {
      records: [{ id: ORG_ID, name: 'Nord Logistik', domain: 'nordlogistik.de' }],
      answers: { upsert: { result: { id: ORG_ID, created: true } } },
    },
    adm,
  )
  const people = await fakeHolder(
    'person@1',
    {
      records: [{ id: PERSON_ID, name: 'Known Lead', email: opts.knownEmail ?? 'known@nordlogistik.de', organization: orgs.refs[0]! }],
    },
    adm,
  )
  const targetAccounts = await fakeHolder(
    'target-account@1',
    {
      records: [{ id: TARGET_ACCOUNT_ID, organization: orgs.refs[0]!, market: marketRef, outboundStatus: 'prospect' }],
      answers: {
        upsert: { result: { id: TARGET_ACCOUNT_ID, created: true } },
        addFacts: { result: { id: TARGET_ACCOUNT_ID, added: 1 } },
      },
    },
    adm,
  )
  const leadAnswers: Record<string, { result: Record<string, unknown> }> = {
    ingest: {
      result: {
        id: LEAD_ID,
        person: people.refs[0]!,
        organization: orgs.refs[0]!,
        targetAccount: targetAccounts.refs[0]!,
        suppressed: false,
      },
    },
    checkSuppression: { result: { suppressed: opts.suppressed ?? false, reason: opts.suppressed ? 'unsubscribe' : null } },
  }
  if (opts.checkDomain !== 'none') {
    const mode = opts.checkDomain ?? 'eligible'
    leadAnswers.checkDomain = {
      result: mode === 'eligible' ? { eligible: true, reason: null } : { eligible: false, reason: mode },
    }
  }
  const leads = await fakeHolder(
    'lead@2',
    {
      records: opts.knownEmail
        ? [
            {
              person: people.refs[0]!,
              organization: orgs.refs[0]!,
              targetAccount: targetAccounts.refs[0]!,
              email: opts.knownEmail,
              stage: 'new',
              legalBasis: 'opt_out',
              suppression: 'active',
            },
          ]
        : [],
      answers: leadAnswers,
    },
    adm,
  )
  return { marketRef, messageRef: messages.refs[0]!, secondMessageRef: messages.refs[1]!, leads, targetAccounts, orgs, people }
}

async function apolloPlan(marketRef: string, messageRef: string, extra: Record<string, unknown> = {}) {
  return (await analyst().action('saveLeadSourcing', {
    market: marketRef,
    message: messageRef,
    source: 'apollo',
    titles: ['Head of Operations', 'COO'],
    seniorities: ['head', 'c_suite'],
    industries: ['Logistics and Supply Chain'],
    locations: ['Germany'],
    companySizes: ['s51_200', 's201_500'],
    dailyTarget: 5,
    uncertainEmails: 'skip',
    active: true,
    ...extra,
  })) as { plan: { id: string; status: string; source: string; messageRef: string }; description: string }
}

async function placesPlan(marketRef: string, messageRef: string, extra: Record<string, unknown> = {}) {
  return (await analyst().action('saveLeadSourcing', {
    market: marketRef,
    message: messageRef,
    source: 'places',
    dailyTarget: 5,
    uncertainEmails: 'skip',
    active: true,
    ...extra,
  })) as { plan: { id: string; status: string; source: string; messageRef: string }; description: string }
}

async function withTotals(adm: ReturnType<typeof admin>, run: Record<string, unknown>): Promise<Run> {
  const [row] = await adm.collection('sourcingTally').balance({
    sum: ['found', 'gatesPassed', 'emailsFound', 'verified', 'dropped', 'added', 'lookups', 'pages'],
    where: { run: String(run.id) },
  })
  return {
    ...run,
    found: 0,
    gatesPassed: 0,
    emailsFound: 0,
    verified: 0,
    dropped: 0,
    added: 0,
    lookups: 0,
    pages: 0,
    ...row?.sums,
  } as unknown as Run
}

async function runToEnd(adm: ReturnType<typeof admin>, planId: string): Promise<Run> {
  const started = (await analyst().action('runLeadSourcing', { plan: planId })) as { run: { id: string } }
  await adm.triggers.settle()
  return withTotals(adm, (await adm.collection('sourcingRuns').get(started.run.id)) as unknown as Record<string, unknown>)
}

describe('Lead sourcing (Google Places, optional Apollo, MillionVerifier, Pipeline lead@2)', () => {
  it('returns ordered missing items, per-provider connection state, and nextStep in leadSourcingSetup before any connections, approvals, plans, caps or active angles exist', async () => {
    const adm = admin()
    const an = analyst()

    await fakeHolder(
      'market@1',
      { records: [{ code: 'DE-SETUP', name: 'Setup DACH', language: 'de', contactBasis: 'legitimate_interest', icpSummary: 'Local clinics' }] },
      adm,
    )
    await fakeHolder('message@1', { records: [] }, adm)

    const initial = (await an.action('leadSourcingSetup', {})) as Setup
    expect(initial.ready).toBe(false)
    expect(initial.googlePlaces).toMatchObject({
      origin: PLACES,
      baseUrl: PLACES,
      authStyle: 'header',
      authName: 'X-Goog-Api-Key',
      originRequested: false,
      connectionGranted: false,
      originApproved: false,
      approval: 'not_requested',
      ready: false,
    })
    expect(initial.millionVerifier).toMatchObject({
      origin: MILLIONVERIFIER,
      baseUrl: MILLIONVERIFIER,
      authStyle: 'query',
      authName: 'api',
      originRequested: false,
      connectionGranted: false,
      originApproved: false,
      approval: 'not_requested',
      ready: false,
    })
    expect(initial.apollo).toMatchObject({
      origin: APOLLO,
      baseUrl: APOLLO,
      authStyle: 'header',
      authName: 'x-api-key',
      optional: true,
      originRequested: false,
      connectionGranted: false,
      originApproved: false,
    })
    expect(initial.googlePlaces.nextStep).toMatch(/Connect Google Places.*secure key card.*Settings → Connections → REST API.*places\.googleapis\.com.*X-Goog-Api-Key.*give it to Signals.*Admin → Outgoing requests/i)
    expect(initial.millionVerifier.nextStep).toMatch(/Connect MillionVerifier.*api\.millionverifier\.com.*query.*parameter name api.*Admin → Outgoing requests/i)
    expect(initial.missing.some((m) => /Connect Google Places/i.test(m))).toBe(true)
    expect(initial.missing.some((m) => /Connect MillionVerifier/i.test(m))).toBe(true)
    expect(initial.missing.some((m) => /Daily paid-lookup budget/i.test(m))).toBe(true)
    expect(initial.missing.some((m) => /Admin → Outgoing requests/i.test(m))).toBe(true)
    expect(initial.missing.some((m) => /No lead sourcing plan/i.test(m))).toBe(true)
    expect(initial.missing.some((m) => /No market spend cap/i.test(m))).toBe(true)
    expect(initial.missing.some((m) => /No messaging angle/i.test(m))).toBe(true)
    expect(initial.nextStep).toMatch(/Connect Google Places/i)
  })

  it('[S9] an admin configures lookup budget and requests provider origins; no key fields exist and setup reports per-provider state', async () => {
    const adm = admin()
    // API key inputs are rejected on actions (hard cut to OS key connections).
    await expect(adm.action('configureLeadSourcing', { googlePlacesApiKey: 'nope' } as never)).rejects.toThrow()
    await expect(adm.action('configureSignals', { enrichmentApiKey: 'nope' } as never)).rejects.toThrow()

    await adm.action('configureLeadSourcing', {
      dailyLookupBudget: 10_000,
    })
    const setup = (await analyst().action('leadSourcingSetup', {})) as Setup
    expect(setup.googlePlaces).toMatchObject({
      originRequested: true,
      connectionGranted: true,
      originApproved: false,
      approval: 'pending',
      ready: false,
    })
    expect(setup.millionVerifier).toMatchObject({
      originRequested: true,
      connectionGranted: true,
      originApproved: false,
      approval: 'pending',
      ready: false,
    })
    expect(setup.apollo).toMatchObject({
      originRequested: true,
      connectionGranted: true,
      originApproved: false,
      approval: 'pending',
      ready: false,
    })
    expect(setup.dailyLookupBudget).toBe(10_000)

    await adm.http.decide(PLACES, 'approved')
    await adm.http.decide(MILLIONVERIFIER, 'approved')
    await adm.http.decide(APOLLO, 'approved')
    const approved = (await analyst().action('leadSourcingSetup', {})) as Setup
    expect(approved.googlePlaces).toMatchObject({ originRequested: true, connectionGranted: true, originApproved: true, ready: true, nextStep: null })
    expect(approved.millionVerifier).toMatchObject({ originRequested: true, connectionGranted: true, originApproved: true, ready: true, nextStep: null })
    expect(approved.apollo).toMatchObject({ originRequested: true, connectionGranted: true, originApproved: true, ready: true, nextStep: null })
    expect(await employee().collection('providerConfig').list()).toHaveLength(0)
  })

  it('[S10] enforces admin/analyst access, requires active angles, and refuses duplicate (marketRef, messageRef, source) tuples', async () => {
    const adm = await connect(10_000)
    const { marketRef, messageRef, secondMessageRef } = await holders(adm)

    await expect(analyst().action('configureLeadSourcing', { dailyLookupBudget: 50 })).rejects.toThrow()
    await expect(employee().action('configureLeadSourcing', { dailyLookupBudget: 50 })).rejects.toThrow()
    await expect(
      employee().action('saveLeadSourcing', {
        market: marketRef,
        message: messageRef,
        source: 'places',
        dailyTarget: 5,
        uncertainEmails: 'skip',
      }),
    ).rejects.toThrow()
    await expect(
      analyst().action('saveLeadSourcing', {
        market: marketRef,
        message: messageRef,
        source: 'apollo',
        titles: [],
        seniorities: [],
        dailyTarget: 5,
        uncertainEmails: 'skip',
      }),
    ).rejects.toThrow(/whom to look for/)

    const first = await placesPlan(marketRef, messageRef)
    const second = await placesPlan(marketRef, secondMessageRef)
    expect(first.plan.id).not.toBe(second.plan.id)

    // Immutability: market, source, and already-assigned angle cannot be changed on an existing plan (W2 review #7)
    await expect(
      analyst().action('saveLeadSourcing', {
        plan: second.plan.id,
        market: marketRef,
        message: messageRef,
        source: 'places',
        dailyTarget: 5,
        uncertainEmails: 'skip',
      }),
    ).rejects.toMatchObject({ code: 'immutable_angle' })
    await expect(
      analyst().action('saveLeadSourcing', {
        plan: second.plan.id,
        market: marketRef,
        message: secondMessageRef,
        source: 'apollo',
        titles: ['COO'],
        dailyTarget: 5,
        uncertainEmails: 'skip',
      }),
    ).rejects.toMatchObject({ code: 'immutable_source' })

    await expect(employee().action('runLeadSourcing', { plan: first.plan.id })).rejects.toThrow()
  })

  it('[S11] Apollo sourcing verifies with MillionVerifier and adds only confirmed new business addresses with angle and basis', async () => {
    const adm = await connect(10_000)
    const { marketRef, messageRef, leads } = await holders(adm, { knownEmail: 'ben@kunde.de' })
    const saved = await apolloPlan(marketRef, messageRef)
    expect(saved.description).toContain('People working as Head of Operations or COO')

    await adm.ai.script(
      [
        {
          match: 'sales research dossier',
          json: {
            facts: [
              {
                kind: 'firmographic',
                text: 'Nord Logistik operates freight services in Germany.',
                sourceUrl: 'https://nordlogistik.de',
                excerpt: 'Test page',
                confidence: 0.85,
              },
            ],
          },
        },
      ],
      { reset: true },
    )
    await adm.http.script(
      [
        searchAnswer([
          person('p1', 'Head of Operations'),
          person('p2', 'Head of Operations'),
          person('p3', 'Chief Operating Officer'),
          person('p4', 'Head of Operations', false),
          person('p5', 'Office Manager'),
          person('p6', 'Head of Operations'),
          person('p7', 'COO'),
        ]),
        revealAnswer(
          [
            revealed('p1', 'anna@nordlogistik.de', 'Nord Logistik', 'nordlogistik.de'),
            revealed('p2', 'ben@kunde.de', 'Kunde GmbH', 'kunde.de'),
            revealed('p3', 'cara@catchall-spedition.de', 'Catchall Spedition', 'catchall-spedition.de', 'c_suite'),
            revealed('p6', 'dan@gmail.com', 'Dan Transporte', 'dan-transporte.de'),
            revealed('p7', 'eva@gone-freight.de', 'Gone Freight', 'gone-freight.de', 'c_suite'),
          ],
          5,
        ),
        mvAnswer('anna@nordlogistik.de', 'ok'),
        mvAnswer('cara@catchall-spedition.de', 'catch_all'),
        mvAnswer('eva@gone-freight.de', 'invalid'),
        searchAnswer([
          person('p1', 'Head of Operations'),
          person('p2', 'Head of Operations'),
          person('p3', 'Chief Operating Officer'),
          person('p6', 'Head of Operations'),
          person('p7', 'COO'),
        ]),
      ],
      { reset: true },
    )

    const run = await runToEnd(adm, saved.plan.id)
    expect(run).toMatchObject({ status: 'exhausted', goal: 5, found: 5, gatesPassed: 3, emailsFound: 3, verified: 1, dropped: 4, added: 1, lookups: 8 })

    const ingests = (await leads.calls()).filter((c) => c.action === 'ingest')
    expect(ingests).toHaveLength(1)
    expect(ingests[0]!.input).toMatchObject({
      email: 'anna@nordlogistik.de',
      basis: 'opt_out',
      market: marketRef,
      message: messageRef,
      role: 'champion',
      source: 'signals_sourcing',
      domain: 'nordlogistik.de',
    })

    const rows = await adm.collection('sourcedPeople').list({ where: { plan: saved.plan.id } })
    const byKey = Object.fromEntries(rows.map((r) => [r.personKey, r]))
    expect(byKey.p1).toMatchObject({ outcome: 'added', emailVerdict: 'valid' })
    expect(byKey.p2).toMatchObject({ outcome: 'dropped', dropReason: 'already_in_pipeline' })
    expect(byKey.p3).toMatchObject({ outcome: 'dropped', dropReason: 'catch_all', emailVerdict: 'catch_all' })
    expect(byKey.p6).toMatchObject({ outcome: 'dropped', dropReason: 'personal_address' })
    expect(byKey.p7).toMatchObject({ outcome: 'dropped', dropReason: 'invalid', emailVerdict: 'invalid' })
    expect(rows.every((r) => !r.email && !r.name)).toBe(true)

    const signals = await adm.collection('signalEvents').list({ where: { category: 'lead_sourced' } })
    const sourced = signals.find((s) => s.leadV2Ref?.endsWith(LEAD_ID))
    expect(sourced).toMatchObject({ emailVerdict: 'valid', domain: 'nordlogistik.de' })
    expect(sourced!.summary).toContain('MillionVerifier')
    expect(sourced!.summary).not.toContain('anna')

    const view = (await employee().action('accountSignalsView', { ref: sourced!.personRef! })) as { events: { emailVerdict?: string }[] }
    expect(view.events[0]!.emailVerdict).toBe('valid')
  })

  it('[S12] blocks suppressed leads, refuses stopped angles, and holds Places candidates when checkDomain is unavailable', async () => {
    const adm = await connect(10_000)

    // 1. Suppressed person never ingested
    const suppressedSetup = await holders(adm, { suppressed: true })
    const suppressedPlan = await apolloPlan(suppressedSetup.marketRef, suppressedSetup.messageRef)
    await adm.http.script(
      [
        searchAnswer([person('s1', 'Head of Operations')]),
        revealAnswer([revealed('s1', 'opted-out@nordlogistik.de', 'Nord Logistik', 'nordlogistik.de')], 1),
        searchAnswer([person('s1', 'Head of Operations')]),
      ],
      { reset: true },
    )
    const run = await runToEnd(adm, suppressedPlan.plan.id)
    expect(run).toMatchObject({ added: 0, dropped: 1, lookups: 1 })
    expect((await suppressedSetup.leads.calls()).some((c) => c.action === 'ingest')).toBe(false)
    expect((await adm.collection('sourcedPeople').list({ where: { personKey: 's1' } }))[0]).toMatchObject({ dropReason: 'suppressed' })

    // 2. Angle belonging to another market or missing angle is refused on save
    const otherMarket = await fakeHolder(
      'market@1',
      {
        records: [
          { name: 'Market A', code: 'A', language: 'de', contactBasis: 'opt_out' },
          { name: 'Market B', code: 'B', language: 'de', contactBasis: 'opt_out' },
        ],
      },
      adm,
    )
    const msgForA = await fakeHolder(
      'message@1',
      {
        records: [
          { market: otherMarket.refs[0]!, name: 'Angle A', hypothesis: 'Only for market A' },
        ],
      },
      adm,
    )
    await expect(placesPlan(otherMarket.refs[1]!, msgForA.refs[0]!)).rejects.toThrow(/different market/i)
    await expect(placesPlan(otherMarket.refs[0]!, 'message@1:00000000-0000-4000-8000-000000000000:00000000-0000-4000-8000-000000000001')).rejects.toThrow(/cannot be found/i)

    // 3. Places checkDomain unavailable (none) -> candidates are HELD, never passed to contact extraction
    const unavail = await holders(adm, { checkDomain: 'none' })
    const heldPlan = await placesPlan(unavail.marketRef, unavail.messageRef, {
      placesQueries: ['Physiotherapie'],
      placesLocalities: ['Hamburg'],
    })
    await adm.ai.script([{ json: { localities: ['Hamburg', 'Berlin'] } }], { reset: true })
    await adm.http.script(
      [
        placesAnswer([
          {
            id: 'ChIJ-held-1',
            displayName: { text: 'Praxis Held' },
            websiteUri: 'https://praxis-held.de',
            businessStatus: 'OPERATIONAL',
            primaryType: 'physiotherapist',
            types: ['physiotherapist'],
          },
        ]),
      ],
      { reset: true },
    )
    const heldRun = await runToEnd(adm, heldPlan.plan.id)
    expect(heldRun).toMatchObject({ status: 'needs_setup', found: 1, gatesPassed: 0, added: 0 })
    const [heldRow] = await adm.collection('sourcedPeople').list({ where: { personKey: 'places:ChIJ-held-1' } })
    expect(heldRow).toMatchObject({ outcome: 'held', stage: 'discovered', domain: 'praxis-held.de' })
  })

  it('[S13] stops at daily lookup budget and retries timed-out or 429 MillionVerifier checks later (never invalid)', async () => {
    const adm = admin()
    const used = ((await analyst().action('leadSourcingSetup', {})) as Setup).usedToday
    await connect(used + 4)
    const { marketRef, messageRef, leads } = await holders(adm)
    const saved = await apolloPlan(marketRef, messageRef, { uncertainEmails: 'add' })

    await adm.ai.script(
      [
        {
          match: 'sales research dossier',
          json: {
            facts: [
              {
                kind: 'firmographic',
                text: 'Nord Logistik freight profile.',
                sourceUrl: 'https://nordlogistik.de',
                excerpt: 'Test page',
                confidence: 0.85,
              },
            ],
          },
        },
      ],
      { reset: true },
    )
    await adm.http.script(
      [
        searchAnswer([person('b1', 'Head of Operations'), person('b2', 'Head of Operations'), person('b3', 'Head of Operations')], 60),
        revealAnswer(
          [
            revealed('b1', 'b1@nordlogistik.de', 'Nord Logistik', 'nordlogistik.de'),
            revealed('b2', 'b2@catchall-spedition.de', 'Catchall Spedition', 'catchall-spedition.de'),
          ],
          2,
        ),
        mvAnswer('b1@nordlogistik.de', 'ok'),
        { match: mvCheck('b2@catchall-spedition.de'), status: 503, body: '{}' },
      ],
      { reset: true },
    )
    const first = await runToEnd(adm, saved.plan.id)
    expect(first).toMatchObject({ status: 'budget_reached', found: 2, added: 1, lookups: 3 })
    const pending = (await adm.collection('sourcedPeople').list({ where: { personKey: 'b2' } }))[0]!
    expect(pending).toMatchObject({ outcome: 'retry', email: 'b2@catchall-spedition.de', attempts: 1 })
    expect(pending.emailVerdict ?? null).not.toBe('invalid')

    // HTTP 429 also leaves it as retry (never invalid) and stops cleanly
    await connect(used + 10)
    await adm.http.script([{ match: mvCheck('b2@catchall-spedition.de'), status: 429, body: '{}' }], { reset: true })
    const rateLimited = await runToEnd(adm, saved.plan.id)
    expect(rateLimited.status).toBe('stopped')
    const after429 = await adm.collection('sourcedPeople').get(pending.id)
    expect(after429).toMatchObject({ outcome: 'retry', email: 'b2@catchall-spedition.de', attempts: 1 })

    // Next run verifies b2 as catch_all (admitted because uncertainEmails === 'add')
    await connect(used + 4)
    await adm.ai.script(
      [
        {
          match: 'sales research dossier',
          json: {
            facts: [
              {
                kind: 'firmographic',
                text: 'Catchall Spedition freight profile.',
                sourceUrl: 'https://catchall-spedition.de',
                excerpt: 'Test page',
                confidence: 0.85,
              },
            ],
          },
        },
      ],
      { reset: true },
    )
    await adm.http.script([mvAnswer('b2@catchall-spedition.de', 'catch_all')], { reset: true })
    const second = await runToEnd(adm, saved.plan.id)
    expect(second).toMatchObject({ status: 'budget_reached', added: 1, lookups: 1 })
    const settled = await adm.collection('sourcedPeople').get(pending.id)
    expect(settled).toMatchObject({ outcome: 'added', emailVerdict: 'catch_all' })
    expect(settled?.email ?? null).toBeNull()
    expect((await leads.calls()).filter((c) => c.action === 'ingest')).toHaveLength(2)
    const signal = (await adm.collection('signalEvents').list({ where: { category: 'lead_sourced', emailVerdict: 'catch_all' } }))[0]
    expect(signal?.summary).toContain('catch-all')
  })

  it('[S14] suggests Apollo filters from market profile, runs daily timer as analyst, and pauses/resumes', async () => {
    const adm = await connect(10_000)
    const { marketRef, messageRef } = await holders(adm)
    await adm.ai.script(
      [
        {
          json: {
            titles: ['Head of Operations', 'Leiter Logistik'],
            seniorities: ['head', 'director'],
            industries: ['logistics', 'Basket weaving'],
            locations: ['Germany'],
            companySizes: ['s51_200'],
          },
        },
      ],
      { reset: true },
    )
    const suggestion = (await analyst().action('suggestLeadSearch', { market: marketRef })) as {
      criteria: { industries: string[]; titles: string[] }
      description: string
    }
    expect(suggestion.criteria.industries).toEqual(['Logistics and Supply Chain'])
    expect(suggestion.description).toContain('Leiter Logistik')

    const saved = await apolloPlan(marketRef, messageRef, suggestion.criteria)
    await adm.http.script([searchAnswer([], 0)], { reset: true })
    await adm.triggers.fire('dailySourcing', `daily:${saved.plan.id}`)
    await adm.triggers.settle()
    const runs = (await adm.collection('sourcingRuns').list({ where: { plan: saved.plan.id } })) as unknown as Run[]
    expect(runs.map((r) => [r.started, r.status])).toEqual([['daily', 'exhausted']])

    const paused = (await analyst().action('setLeadSourcingActive', { plan: saved.plan.id, active: false })) as { plan: { status: string } }
    expect(paused.plan.status).toBe('paused')
    const resumed = (await analyst().action('setLeadSourcingActive', { plan: saved.plan.id, active: true })) as { plan: { status: string } }
    expect(resumed.plan.status).toBe('active')
  })

  it('[S16] runs Google Places end-to-end across opt_out, legitimate_interest and consent_required markets with gates, replay idempotency and funnel', async () => {
    const adm = await connect(10_000)

    // 1. consent_required market with getSourcingHints -> none (triggers AI query + locality derivation),
    //    tests operational/platform gates, pagination (2 pages), owner AI extraction, MillionVerifier, and non-consented basis
    const consent = await holders(adm, {
      contactBasis: 'consent_required',
      marketName: 'Germany Clinics',
      language: 'de',
      sourcingHints: 'none',
      checkDomain: 'eligible',
    })
    const pConsent = await placesPlan(consent.marketRef, consent.messageRef, { dailyTarget: 5 })

    await adm.ai.script(
      [
        { match: 'directory text search', json: { queries: ['Physiotherapie'] } },
        { match: 'population-ordered', json: { localities: ['Berlin'] } },
        { match: 'publicly stated contact facts', json: { ownerName: 'Dr. Clara Weber', ownerRole: 'Inhaberin', email: 'info@praxis-weber.de' } },
        {
          match: 'sales research dossier',
          json: {
            facts: [
              {
                kind: 'firmographic',
                text: 'Praxis Weber bietet Physiotherapie in Berlin.',
                sourceUrl: 'https://praxis-weber.de/?owner=Dr-Clara-Weber&email=info@praxis-weber.de',
                excerpt: 'Test page',
                confidence: 0.85,
              },
            ],
          },
        },
      ],
      { reset: true },
    )
    await adm.http.script(
      [
        // Page 1: 1 closed, 1 platform domain (dropped), 1 operational valid website + nextPageToken
        placesAnswer(
          [
            {
              id: 'ChIJ-closed',
              displayName: { text: 'Closed Clinic' },
              websiteUri: 'https://closed-clinic.de',
              businessStatus: 'CLOSED_PERMANENTLY',
              primaryType: 'physiotherapist',
            },
            {
              id: 'ChIJ-fb',
              displayName: { text: 'Social Only Clinic' },
              websiteUri: 'https://www.facebook.com/socialclinic',
              businessStatus: 'OPERATIONAL',
              primaryType: 'physiotherapist',
            },
            {
              id: 'ChIJ-weber',
              displayName: { text: 'Praxis Weber' },
              websiteUri: 'https://praxis-weber.de/?owner=Dr-Clara-Weber&email=info@praxis-weber.de',
              formattedAddress: 'Friedrichstr. 10, 10117 Berlin, Deutschland',
              rating: 4.9,
              userRatingCount: 88,
              businessStatus: 'OPERATIONAL',
              primaryType: 'physiotherapist',
              primaryTypeDisplayName: { text: 'Physiotherapie' },
              types: ['physiotherapist', 'health'],
            },
          ],
          'page-2-token',
        ),
        mvAnswer('info@praxis-weber.de', 'ok'),
        // Page 2 replays ChIJ-weber (must be idempotent!) and returns no new places
        placesAnswer([
          {
            id: 'ChIJ-weber',
            displayName: { text: 'Praxis Weber' },
            websiteUri: 'https://praxis-weber.de/?owner=Dr-Clara-Weber&email=info@praxis-weber.de',
            businessStatus: 'OPERATIONAL',
            primaryType: 'physiotherapist',
          },
        ]),
      ],
      { reset: true },
    )

    const consentRun = await runToEnd(adm, pConsent.plan.id)
    expect(consentRun).toMatchObject({
      status: 'done',
      found: 3, // Page 2 replay of ChIJ-weber did NOT duplicate!
      gatesPassed: 1,
      emailsFound: 1,
      verified: 1,
      dropped: 2,
      added: 1,
      pages: 2,
      lookups: 1,
    })

    // Cached localities persisted per market
    const cachedLocs = await adm.collection('marketLocalities').list({ where: { marketRef: consent.marketRef } })
    expect(cachedLocs).toHaveLength(1)
    expect(cachedLocs[0]!.localities).toEqual(['Berlin'])

    // Per-market EUR budget booked Places pages + MillionVerifier (W2 review #3)
    const [budgetRow] = await adm.collection('marketBudgets').list({ where: { marketRef: consent.marketRef }, limit: 1 })
    expect(budgetRow).toBeTruthy()
    expect(budgetRow!.daySpentCents).toBeGreaterThanOrEqual(9) // 2 Places pages (8c) + 1 MV check (1c)

    // Ingested lead carries angle and non-consented basis (never upgraded to 'consent')
    const consentIngests = (await consent.leads.calls()).filter((c) => c.action === 'ingest')
    expect(consentIngests).toHaveLength(1)
    expect(consentIngests[0]!.input).toMatchObject({
      email: 'info@praxis-weber.de',
      name: 'Dr. Clara Weber',
      jobTitle: 'Inhaberin',
      domain: 'praxis-weber.de',
      market: consent.marketRef,
      message: consent.messageRef,
      basis: 'legitimate_interest',
      source: 'signals_places',
    })
    expect(consentIngests[0]!.input.basis).not.toBe('consent')

    // Platform domain & closed dropped with exact reasons
    const consentRows = await adm.collection('sourcedPeople').list({ where: { plan: pConsent.plan.id } })
    const byKey = Object.fromEntries(consentRows.map((r) => [r.personKey, r]))
    expect(byKey['places:ChIJ-closed']).toMatchObject({ outcome: 'dropped', dropReason: 'closed' })
    expect(byKey['places:ChIJ-fb']).toMatchObject({ outcome: 'dropped', dropReason: 'platform_domain' })
    expect(byKey['places:ChIJ-weber']).toMatchObject({ outcome: 'added', emailVerdict: 'valid' })
    expect(consentRows.every((r) => !r.email && !r.name)).toBe(true)

    // Audit history must NEVER retain raw email addresses or names (W2 review #2)
    const hist = await adm.collection('sourcedPeople').history(byKey['places:ChIJ-weber']!.id)
    expect(JSON.stringify(hist)).not.toContain('info@praxis-weber.de')
    expect(JSON.stringify(hist)).not.toContain('Dr. Clara Weber')
  })

  it('runs Google Places sourcing in a legitimate_interest market using Playbooks getSourcingHints', async () => {
    const adm = await connect(10_000)

    // legitimate_interest market with getSourcingHints returning terms directly
    const li = await holders(adm, {
      contactBasis: 'legitimate_interest',
      marketName: 'Spain Clinics',
      language: 'es',
      sourcingHints: ['Fisioterapia'],
      checkDomain: 'eligible',
    })
    const pLi = await placesPlan(li.marketRef, li.messageRef, { placesLocalities: ['Madrid'], dailyTarget: 2 })
    await adm.ai.script(
      [
        { match: 'population-ordered', json: { localities: ['Madrid'] } },
        { match: 'publicly stated contact facts', json: { ownerName: 'Carlos Ruiz', ownerRole: 'Director', email: 'hola@clinica-ruiz.es' } },
        {
          match: 'sales research dossier',
          json: {
            facts: [
              {
                kind: 'firmographic',
                text: 'Clinica Ruiz fisioterapia en Madrid.',
                sourceUrl: 'https://clinica-ruiz.es/?owner=Carlos-Ruiz&email=hola@clinica-ruiz.es',
                excerpt: 'Test page',
                confidence: 0.85,
              },
            ],
          },
        },
      ],
      { reset: true },
    )
    await adm.http.script(
      [
        placesAnswer([
          {
            id: 'ChIJ-ruiz',
            displayName: { text: 'Clinica Ruiz' },
            websiteUri: 'https://clinica-ruiz.es/?owner=Carlos-Ruiz&email=hola@clinica-ruiz.es',
            businessStatus: 'OPERATIONAL',
            primaryType: 'physiotherapist',
          },
        ]),
        mvAnswer('hola@clinica-ruiz.es', 'ok'),
      ],
      { reset: true },
    )
    const liRun = await runToEnd(adm, pLi.plan.id)
    expect(liRun).toMatchObject({ status: 'done', added: 1 })
    const liIngests = (await li.leads.calls()).filter((c) => c.action === 'ingest')
    expect(liIngests[0]!.input).toMatchObject({
      email: 'hola@clinica-ruiz.es',
      basis: 'legitimate_interest',
      message: li.messageRef,
    })
  })

  it('reconsiders held Places candidates once checkDomain recovers and prevents concurrent active runs atomically', async () => {
    const adm = await connect(10_000)

    // 1. First run: checkDomain unavailable -> candidate is held
    const unavailable = await holders(adm, {
      contactBasis: 'opt_out',
      marketName: 'Held Recovery Market',
      language: 'en',
      sourcingHints: ['Dentist'],
      checkDomain: 'none',
    })
    const plan = await placesPlan(unavailable.marketRef, unavailable.messageRef, { placesLocalities: ['Boston'], dailyTarget: 2 })
    await adm.ai.script([{ match: 'population-ordered', json: { localities: ['Boston'] } }], { reset: true })
    await adm.http.script(
      [
        placesAnswer([
          {
            id: 'ChIJ-held-recovery-1',
            displayName: { text: 'Beacon Dental' },
            websiteUri: 'https://beacondental.com/?owner=Sam-Lee&email=info@beacondental.com',
            businessStatus: 'OPERATIONAL',
            primaryType: 'dentist',
          },
        ]),
      ],
      { reset: true },
    )
    const heldRun = await runToEnd(adm, plan.plan.id)
    expect(heldRun.status).toBe('needs_setup')
    const [heldRow] = await adm.collection('sourcedPeople').list({ where: { personKey: 'places:ChIJ-held-recovery-1' }, limit: 1 })
    expect(heldRow?.outcome).toBe('held')

    // 2. Now checkDomain recovers -> next run reconsiders the held candidate and ingests it without re-fetching Places!
    await fakeHolder(
      'lead@2',
      {
        records: [],
        answers: {
          ingest: {
            result: {
              id: LEAD_ID,
              person: unavailable.people.refs[0]!,
              organization: unavailable.orgs.refs[0]!,
              targetAccount: unavailable.targetAccounts.refs[0]!,
              suppressed: false,
            },
          },
          checkSuppression: { result: { suppressed: false, reason: null } },
          checkDomain: { result: { eligible: true, reason: null } },
        },
      },
      adm,
    )
    await adm.ai.script(
      [
        { match: 'publicly stated contact facts', json: { ownerName: 'Sam Lee', ownerRole: 'Owner', email: 'info@beacondental.com' } },
        {
          match: 'sales research dossier',
          json: {
            facts: [
              {
                kind: 'firmographic',
                text: 'Beacon Dental clinic in Boston.',
                sourceUrl: 'https://beacondental.com/?owner=Sam-Lee&email=info@beacondental.com',
                excerpt: 'Test page',
                confidence: 0.85,
              },
            ],
          },
        },
      ],
      { reset: true },
    )
    await adm.http.script([mvAnswer('info@beacondental.com', 'ok')], { reset: true })

    // Also race two concurrent runLeadSourcing calls -> atomic lock claims a single active run (W2 review #6)
    const [r1, r2] = (await Promise.all([
      analyst().action('runLeadSourcing', { plan: plan.plan.id }),
      analyst().action('runLeadSourcing', { plan: plan.plan.id }),
    ])) as [{ run: { id: string } }, { run: { id: string } }]
    expect(r1.run.id).toBe(r2.run.id)

    await adm.triggers.settle()
    const [afterRow] = await adm.collection('sourcedPeople').list({ where: { personKey: 'places:ChIJ-held-recovery-1' }, limit: 1 })
    expect(afterRow?.outcome).toBe('added')
  })

  it('[S17] runs weekly LLM research once per week (replay dedup), drops fabricated citations, verifies judge, and writes cited dossiers', async () => {
    const adm = await connect(100)
    const an = analyst()

    const markets = await fakeHolder(
      'market@1',
      {
        records: [
          {
            id: '11111111-1111-4111-8111-111111111111',
            name: 'Germany W3',
            code: 'DE-W3',
            language: 'de',
            contactBasis: 'legitimate_interest',
            icpSummary: 'Mid-sized German regional businesses expanding locations.',
          },
        ],
        answers: {
          getBriefing: {
            result: {
              id: '11111111-1111-4111-8111-111111111111',
              code: 'DE-W3',
              name: 'Germany W3',
              language: 'de',
              productProfileStatus: 'ready',
              facts: [],
              lessons: [],
              capacity: {
                reportedAt: '2026-06-15T06:00:00.000Z',
                mailboxes: 2,
                firstTouchSlotsPerDay: 5,
              },
            },
          },
        },
      },
      adm,
    )
    const messages = await fakeHolder(
      'message@1',
      {
        records: [
          {
            id: '22222222-2222-4222-8222-222222222222',
            market: markets.refs[0]!,
            name: 'Expansion angle W3',
            hypothesis: 'Companies opening a second location need faster operational coordination.',
          },
        ],
        answers: {
          getSourcingHints: {
            result: {
              id: '22222222-2222-4222-8222-222222222222',
              placesTerms: ['Logistik'],
              researchHints: ['neuer Standort eröffnet', 'Expansion'],
              audienceNote: 'Regional businesses expanding.',
            },
          },
        },
      },
      adm,
    )
    const orgs = await fakeHolder(
      'organization@1',
      {
        records: [{ id: ORG_ID, name: 'Nordlogistik GmbH', domain: 'nordlogistik.de' }],
        answers: { upsert: { result: { id: ORG_ID, created: true } } },
      },
      adm,
    )
    const people = await fakeHolder(
      'person@1',
      {
        records: [{ id: PERSON_ID, name: 'Anna Berger', email: 'info@nordlogistik.de', organization: orgs.refs[0]! }],
      },
      adm,
    )
    const targetAccounts = await fakeHolder(
      'target-account@1',
      {
        records: [{ id: TARGET_ACCOUNT_ID, organization: orgs.refs[0]!, market: markets.refs[0]!, outboundStatus: 'prospect' }],
        answers: {
          upsert: { result: { id: TARGET_ACCOUNT_ID, created: true } },
          addFacts: { result: { id: TARGET_ACCOUNT_ID, added: 2 } },
        },
      },
      adm,
    )
    const leads = await fakeHolder(
      'lead@2',
      {
        records: [],
        answers: {
          checkDomain: { result: { eligible: true, reason: null } },
          checkSuppression: { result: { suppressed: false, reason: null } },
          ingest: {
            result: {
              id: LEAD_ID,
              person: people.refs[0]!,
              organization: orgs.refs[0]!,
              targetAccount: targetAccounts.refs[0]!,
              suppressed: false,
            },
          },
        },
      },
      adm,
    )

    const saved = (await an.action('saveLeadSourcing', {
      market: markets.refs[0]!,
      message: messages.refs[0]!,
      source: 'llm_research',
      researchHints: ['neuer Standort'],
      researchMaxRounds: 4,
      researchRunCapCents: 500,
      dailyTarget: 10,
      uncertainEmails: 'skip',
      active: true,
    })) as { plan: { id: string; source: string } }
    expect(saved.plan.source).toBe('llm_research')

    // Evidence URL carries query params so test-mode `ctx.web.read` page markdown genuinely contains the email & owner
    const evidenceUrl = 'https://nordlogistik.de/news?owner=Anna-Berger&email=info@nordlogistik.de'

    await adm.ai.script(
      [
        {
          match: 'evidence-driven B2B research agent',
          json: { action: 'web_search', query: 'Nordlogistik neuer Standort', url: null, note: 'Find expanding businesses' },
        },
        {
          match: 'evidence-driven B2B research agent',
          json: { action: 'read_page', query: null, url: evidenceUrl, note: 'Verify expansion evidence' },
        },
        {
          match: 'evidence-driven B2B research agent',
          json: {
            action: 'emit_leads',
            query: null,
            url: null,
            note: 'Found verified lead',
            leads: [
              {
                company: 'Nordlogistik GmbH',
                domain: 'nordlogistik.de',
                contactName: 'Anna Berger',
                score: 88,
                evidence: [
                  { url: evidenceUrl, description: 'Neuer Standort in Hamburg eröffnet', excerpt: 'Test page' },
                  { url: evidenceUrl, description: 'Laundered unsupported claim', excerpt: 'nonexistent quote never on page' },
                ],
                specifics: [{ text: 'Zweiter Standort in Hamburg', sourceUrl: evidenceUrl, excerpt: 'Test page' }],
                mirroringPhrases: [{ text: 'Test page', sourceUrl: evidenceUrl }],
              },
              {
                company: 'Phantom GmbH',
                domain: 'phantom.example',
                score: 80,
                evidence: [{ url: 'https://never-read.example/fake', description: 'Fabricated event', excerpt: 'Test page' }],
              },
            ],
          },
        },
        {
          match: 'You audit candidate B2B research leads',
          json: {
            verdicts: [{ candidateId: 'cand-1', keep: true, reason: 'Verified on read page' }],
          },
        },
        {
          match: 'publicly stated contact facts',
          json: {
            email: 'info@nordlogistik.de',
            ownerName: 'Anna Berger',
            ownerRole: 'Geschäftsführerin',
          },
        },
        {
          match: 'sales research dossier',
          json: {
            facts: [
              {
                kind: 'proof_of_attention',
                text: 'Aktuelle News-Seite von Nordlogistik GmbH',
                sourceUrl: evidenceUrl,
                excerpt: 'Test page',
                confidence: 0.92,
              },
              {
                kind: 'owner',
                text: 'Anna Berger',
                sourceUrl: evidenceUrl,
                excerpt: 'Test page',
                confidence: 0.9,
              },
              {
                kind: 'specific',
                text: 'Unbelegte Behauptung auf gelesener URL',
                sourceUrl: evidenceUrl,
                excerpt: 'quote that is nowhere on the read page',
                confidence: 0.9,
              },
              {
                kind: 'specific',
                text: 'Unbelegte Behauptung',
                sourceUrl: 'https://never-read.example/hallucinated',
                excerpt: 'Test page',
                confidence: 0.9,
              },
            ],
          },
        },
      ],
      { reset: true },
    )

    await adm.http.script(
      [
        placesAnswer([
          {
            id: 'ChIJ-nordlogistik-w3',
            displayName: { text: 'Nordlogistik GmbH' },
            websiteUri: evidenceUrl,
            businessStatus: 'OPERATIONAL',
          },
        ]),
        mvAnswer('info@nordlogistik.de', 'ok'),
      ],
      { reset: true },
    )

    // Fire weekly schedule TWICE in the same week -> must only create ONE run!
    await adm.triggers.fire('weeklyLlmResearch')
    await adm.triggers.fire('weeklyLlmResearch')
    await adm.triggers.settle()

    const runs = await adm.collection('sourcingRuns').list({ where: { plan: saved.plan.id } })
    expect(runs).toHaveLength(1)
    expect(runs[0]!.started).toBe('weekly')
    expect(runs[0]!.status).toBe('done')

    // Weekly schedule runs as app (APP_ACTOR_ID) even though sourcingStep is `as: 'actor'`.
    const weeklyStepRuns = (await adm.triggers.runs({ trigger: 'sourcingStep', limit: 50 })).filter(
      (r) => (r.event as { data?: { run?: string } }).data?.run === runs[0]!.id,
    )
    expect(weeklyStepRuns.length).toBeGreaterThanOrEqual(2)
    expect(weeklyStepRuns.every((r) => r.actor === APP_ACTOR_ID && r.status === 'done')).toBe(true)

    const tally = await adm.collection('sourcingTally').balance({
      sum: ['found', 'verified', 'dossiersReady', 'added'],
      where: { run: runs[0]!.id },
    })
    expect(tally[0]!.sums.added).toBe(1)
    expect(tally[0]!.sums.dossiersReady).toBe(1)

    // Verify target-account@1.addFacts received ONLY company-scoped verified facts (no fabricated/unsupported claims, no owner/role personal facts)
    const addFactsCalls = (await targetAccounts.calls()).filter((c) => c.action === 'addFacts')
    expect(addFactsCalls.length).toBeGreaterThanOrEqual(1)
    const writtenFacts = addFactsCalls[0]!.input.facts as Array<{ kind: string; text: string; sourceUrl: string; confidence: number; collectedBy: string }>
    expect(writtenFacts.length).toBeGreaterThanOrEqual(1)
    for (const fact of writtenFacts) {
      expect(fact.sourceUrl).not.toContain('never-read.example')
      expect(fact.text).not.toContain('Unbelegte Behauptung')
      expect(fact.text).not.toContain('Laundered unsupported claim')
      expect(fact.kind).not.toBe('owner')
      expect(fact.kind).not.toBe('role')
      expect(fact.text).not.toContain('Anna Berger')
      expect(fact.confidence).toBeGreaterThanOrEqual(0)
      expect(fact.confidence).toBeLessThanOrEqual(1)
      expect(fact.collectedBy).toBeTruthy()
    }

    // Verify lead@1.ingest received full dossier (including contact-specific owner fact) and messaging angle (never Phantom GmbH)
    const ingestCalls = (await leads.calls()).filter((c) => c.action === 'ingest')
    expect(ingestCalls).toHaveLength(1)
    expect(ingestCalls[0]!.input.email).toBe('info@nordlogistik.de')
    expect(ingestCalls[0]!.input.message).toBe(messages.refs[0])
    const leadDossier = ingestCalls[0]!.input.dossier as Array<{ kind: string; text: string }>
    expect(Array.isArray(leadDossier)).toBe(true)
    expect(leadDossier.some((f) => f.kind === 'owner' && f.text === 'Anna Berger')).toBe(true)
    expect(leadDossier.some((f) => f.text.includes('Unbelegte Behauptung'))).toBe(false)

    // Finding #5: terminal run holds NO excerpts/contacts in member-readable sourcingRuns AND working data is cleared; members cannot read sourcingRunWorkspaces
    const terminalState = (runs[0]!.runState ?? {}) as Record<string, unknown>
    expect(terminalState).not.toHaveProperty('readPages')
    expect(terminalState).not.toHaveProperty('candidateLeads')
    expect(terminalState).not.toHaveProperty('searchResults')
    const terminalRunJson = JSON.stringify(terminalState)
    expect(terminalRunJson).not.toContain('Anna Berger')
    expect(terminalRunJson).not.toContain('info@nordlogistik.de')
    expect(await adm.collection('sourcingRunWorkspaces').list({ where: { runId: runs[0]!.id } })).toHaveLength(0)
    expect(await employee().collection('sourcingRunWorkspaces').list()).toHaveLength(0)
  })

  it('[S18] stops at 8-round ceiling, fails closed when judge breaks, refuses employee budget edit, and respects dossier erasure', async () => {
    const adm = await connect(100)
    const an = analyst()
    const emp = employee()

    const markets = await fakeHolder(
      'market@1',
      {
        records: [
          {
            id: '11111111-1111-4111-8111-111111111133',
            name: 'Germany Guardrails',
            code: 'DE-G',
            language: 'de',
            contactBasis: 'legitimate_interest',
            icpSummary: 'Regional B2B firms.',
          },
        ],
      },
      adm,
    )
    const messages = await fakeHolder(
      'message@1',
      {
        records: [
          {
            id: '22222222-2222-4222-8222-222222222233',
            market: markets.refs[0]!,
            name: 'Guardrail angle',
            hypothesis: 'Operational efficiency.',
          },
        ],
      },
      adm,
    )
    const orgs = await fakeHolder(
      'organization@1',
      {
        records: [
          {
            id: ORG_ID,
            name: 'Erased Dossier Co',
            domain: 'erased-co.de',
            website: 'https://erased-co.de',
          },
        ],
        answers: { upsert: { result: { id: ORG_ID, created: false } } },
      },
      adm,
    )
    const people = await fakeHolder(
      'person@1',
      {
        records: [{ id: PERSON_ID, name: 'Max Muster', email: 'contact@erased-co.de', organization: orgs.refs[0]! }],
      },
      adm,
    )
    const targetAccounts = await fakeHolder(
      'target-account@1',
      {
        records: [
          {
            id: TARGET_ACCOUNT_ID,
            organization: orgs.refs[0]!,
            market: markets.refs[0]!,
            outboundStatus: 'prospect',
          },
        ],
        answers: {
          upsert: { result: { id: TARGET_ACCOUNT_ID, created: false } },
          addFacts: { result: { id: TARGET_ACCOUNT_ID, added: 1 } },
        },
      },
      adm,
    )
    const leads = await fakeHolder(
      'lead@2',
      {
        records: [
          {
            person: people.refs[0]!,
            organization: orgs.refs[0]!,
            targetAccount: targetAccounts.refs[0]!,
            email: 'contact@erased-co.de',
            market: markets.refs[0]!,
            stage: 'new',
            dossierRequestedAt: null,
          },
        ],
        answers: {
          checkDomain: { result: { eligible: true, reason: null } },
          checkSuppression: { result: { suppressed: false, reason: null } },
          ingest: {
            result: {
              id: LEAD_ID,
              person: people.refs[0]!,
              organization: orgs.refs[0]!,
              targetAccount: targetAccounts.refs[0]!,
              suppressed: false,
            },
          },
        },
      },
      adm,
    )

    // 1. Employee is refused saveMarketBudget
    await expect(
      emp.action('saveMarketBudget', {
        market: markets.refs[0]!,
        dailyCapCents: 500,
        monthlyCapCents: 5000,
      }),
    ).rejects.toThrow()

    // 2. 8-round ceiling + fail-closed judge:
    // Script 8 rounds (hitting MAX_RESEARCH_ROUNDS = 8), then emit 1 read-URL lead,
    // then judge returns malformed JSON -> run fails and 0 leads are ingested!
    const saved = (await an.action('saveLeadSourcing', {
      market: markets.refs[0]!,
      message: messages.refs[0]!,
      source: 'llm_research',
      researchMaxRounds: 8,
      researchRunCapCents: 1000,
      dailyTarget: 10,
      uncertainEmails: 'skip',
      active: false,
    })) as { plan: { id: string } }

    const readUrl = 'https://ceiling-co.de/about'
    await adm.ai.script(
      [
        { match: 'evidence-driven B2B research agent', json: { action: 'read_page', query: null, url: readUrl, note: 'r1' } },
        { match: 'evidence-driven B2B research agent', json: { action: 'web_search', query: 'q2', url: null, note: 'r2' } },
        { match: 'evidence-driven B2B research agent', json: { action: 'web_search', query: 'q3', url: null, note: 'r3' } },
        { match: 'evidence-driven B2B research agent', json: { action: 'web_search', query: 'q4', url: null, note: 'r4' } },
        { match: 'evidence-driven B2B research agent', json: { action: 'web_search', query: 'q5', url: null, note: 'r5' } },
        { match: 'evidence-driven B2B research agent', json: { action: 'web_search', query: 'q6', url: null, note: 'r6' } },
        { match: 'evidence-driven B2B research agent', json: { action: 'web_search', query: 'q7', url: null, note: 'r7' } },
        { match: 'evidence-driven B2B research agent', json: { action: 'web_search', query: 'q8', url: null, note: 'r8' } },
        // After round 8, runner forces emit_final (never calls a 9th planning round!)
        {
          match: 'evidence-driven B2B research agent',
          json: {
            leads: [
              {
                company: 'Ceiling Co',
                domain: 'ceiling-co.de',
                evidence: [{ url: readUrl, description: 'Recent launch', excerpt: 'Test page' }],
              },
            ],
          },
        },
        // Judge returns malformed payload (missing verdicts) -> fail closed!
        {
          match: 'You audit candidate B2B research leads',
          text: 'MALFORMED_NOT_JSON',
        },
      ],
      { reset: true },
    )

    const started = (await an.action('runLeadSourcing', { plan: saved.plan.id })) as { run: { id: string } }
    await adm.triggers.settle()

    const finishedRun = await adm.collection('sourcingRuns').get(started.run.id)
    expect(finishedRun!.status).toBe('failed')
    const finishedState = (finishedRun!.runState ?? {}) as Record<string, unknown>
    expect(finishedState.rounds).toBe(8)
    expect(finishedState).not.toHaveProperty('readPages')
    expect(finishedState).not.toHaveProperty('candidateLeads')
    expect(finishedState).not.toHaveProperty('searchResults')
    expect(JSON.stringify(finishedState)).not.toContain('ceiling-co.de')
    expect(await adm.collection('sourcingRunWorkspaces').list({ where: { runId: started.run.id } })).toHaveLength(0)
    expect((await leads.calls()).filter((c) => c.action === 'ingest')).toHaveLength(0)

    // 3. Erasure rule: lead@2 changed with dossierRequestedAt: null does NOT recreate dossier
    await leads.raise('changed', leads.refs[0]!)
    await adm.triggers.settle()
    expect((await targetAccounts.calls()).filter((c) => c.action === 'addFacts')).toHaveLength(0)
  })

  it('[S19] configures market caps, surfaces capacity in setup, enforces 0-slot allocator stop, and refreshes dossier on newer dossierRequestedAt', async () => {
    const adm = await connect(100)
    const an = analyst()

    const markets = await fakeHolder(
      'market@1',
      {
        records: [
          {
            id: '11111111-1111-4111-8111-111111111122',
            name: 'Norway W3',
            code: 'NO-W3',
            language: 'nb',
            contactBasis: 'opt_out',
            icpSummary: 'Norwegian B2B companies.',
          },
        ],
        answers: {
          getBriefing: {
            result: {
              id: '11111111-1111-4111-8111-111111111122',
              code: 'NO-W3',
              name: 'Norway W3',
              language: 'nb',
              productProfileStatus: 'ready',
              facts: [],
              lessons: [],
              capacity: {
                reportedAt: '2026-06-15T06:00:00.000Z',
                mailboxes: 2,
                firstTouchSlotsPerDay: 0,
              },
            },
          },
        },
      },
      adm,
    )
    const messages = await fakeHolder(
      'message@1',
      {
        records: [
          {
            id: '22222222-2222-4222-8222-222222222229',
            market: markets.refs[0]!,
            name: 'Norway Angle',
            hypothesis: 'Operational automation.',
          },
        ],
      },
      adm,
    )
    const orgs = await fakeHolder(
      'organization@1',
      {
        records: [
          {
            id: ORG_ID,
            name: 'Fjord Tech AS',
            domain: 'fjordtech.no',
            website: 'https://fjordtech.no/about',
          },
        ],
        answers: { upsert: { result: { id: ORG_ID, created: false } } },
      },
      adm,
    )
    const people = await fakeHolder(
      'person@1',
      {
        records: [{ id: PERSON_ID, name: 'Kari Nordmann', email: 'post@fjordtech.no', organization: orgs.refs[0]! }],
      },
      adm,
    )
    const targetAccounts = await fakeHolder(
      'target-account@1',
      {
        records: [
          {
            id: TARGET_ACCOUNT_ID,
            organization: orgs.refs[0]!,
            market: markets.refs[0]!,
            outboundStatus: 'prospect',
          },
        ],
        answers: {
          upsert: { result: { id: TARGET_ACCOUNT_ID, created: false } },
          addFacts: { result: { id: TARGET_ACCOUNT_ID, added: 1 } },
        },
      },
      adm,
    )
    const leads = await fakeHolder(
      'lead@2',
      {
        records: [
          {
            person: people.refs[0]!,
            organization: orgs.refs[0]!,
            targetAccount: targetAccounts.refs[0]!,
            email: 'post@fjordtech.no',
            market: markets.refs[0]!,
            stage: 'new',
            dossierRequestedAt: '2026-06-15T12:00:00.000Z',
          },
        ],
        answers: {
          checkDomain: { result: { eligible: true, reason: null } },
          checkSuppression: { result: { suppressed: false, reason: null } },
          ingest: {
            result: {
              id: LEAD_ID,
              person: people.refs[0]!,
              organization: orgs.refs[0]!,
              targetAccount: targetAccounts.refs[0]!,
              suppressed: false,
            },
          },
        },
      },
      adm,
    )

    // Analyst sets per-market caps and buffer days
    const budgetRes = (await an.action('saveMarketBudget', {
      market: markets.refs[0]!,
      dailyCapCents: 1500,
      monthlyCapCents: 15000,
      bufferDays: 4,
    })) as { budget: { dailyCapCents: number; monthlyCapCents: number; bufferDays: number } }
    expect(budgetRes.budget.dailyCapCents).toBe(1500)
    expect(budgetRes.budget.monthlyCapCents).toBe(15000)
    expect(budgetRes.budget.bufferDays).toBe(4)

    // Setup surfaces marketBudgets and reported capacity
    const setup = (await an.action('leadSourcingSetup', {})) as {
      marketBudgets: Array<{
        marketRef: string
        dailyCapCents: number
        bufferDays: number
        capacity: { mailboxes: number; firstTouchSlotsPerDay: number } | null
      }>
    }
    const mb = setup.marketBudgets.find((row) => row.marketRef === markets.refs[0])
    expect(mb?.dailyCapCents).toBe(1500)
    expect(mb?.bufferDays).toBe(4)
    expect(mb?.capacity?.mailboxes).toBe(2)
    expect(mb?.capacity?.firstTouchSlotsPerDay).toBe(0)

    // With mailboxes=2 and firstTouchSlotsPerDay=0, allocator yields gap=0 -> pool_full without spending!
    const planRes = (await an.action('saveLeadSourcing', {
      market: markets.refs[0]!,
      message: messages.refs[0]!,
      source: 'llm_research',
      dailyTarget: 20,
      uncertainEmails: 'skip',
      active: false,
    })) as { plan: { id: string } }
    const zeroSlotRun = (await an.action('runLeadSourcing', { plan: planRes.plan.id })) as { run: { id: string } }
    await adm.triggers.settle()
    const zeroSlotStatus = await adm.collection('sourcingRuns').get(zeroSlotRun.run.id)
    expect(zeroSlotStatus!.status).toBe('pool_full')

    // Dossier refresh trigger on lead@1 changed with strictly newer dossierRequestedAt
    await adm.ai.script(
      [
        {
          match: 'sales research dossier',
          json: {
            facts: [
              {
                kind: 'firmographic',
                text: 'Fjord Tech AS nettside bekreftet.',
                sourceUrl: 'https://fjordtech.no/about',
                excerpt: 'Test page',
                confidence: 0.85,
              },
              {
                kind: 'owner',
                text: 'Kari Nordmann',
                sourceUrl: 'https://fjordtech.no/about',
                excerpt: 'Test page',
                confidence: 0.9,
              },
            ],
          },
        },
      ],
      { reset: true },
    )

    await leads.raise('changed', leads.refs[0]!)
    await adm.triggers.settle()

    const addFactsCalls = (await targetAccounts.calls()).filter((c) => c.action === 'addFacts')
    expect(addFactsCalls).toHaveLength(1)
    const facts = addFactsCalls[0]!.input.facts as Array<{ kind: string; text: string; sourceUrl: string; confidence: number; collectedBy: string }>
    expect(facts).toHaveLength(1)
    expect(facts[0]!.kind).toBe('firmographic')
    expect(facts[0]!.sourceUrl).toBe('https://fjordtech.no/about')
    expect(facts[0]!.confidence).toBe(0.85)
    expect(facts[0]!.collectedBy).toBe('signals/dossier-refresh')

    // Re-raising lead@2 changed with the SAME dossierRequestedAt must NOT trigger a second refresh
    await leads.raise('changed', leads.refs[0]!)
    await adm.triggers.settle()
    expect((await targetAccounts.calls()).filter((c) => c.action === 'addFacts')).toHaveLength(1)
  })

  it('non-admin member starts a run that progresses under actor identity while other members cannot read its workspace', async () => {
    const adm = await connect(100)
    await adm.assignRole('analyst', TEST_PEOPLE.colleague.id)
    const an = analyst()

    const markets = await fakeHolder(
      'market@1',
      {
        records: [
          {
            id: '11111111-1111-4111-8111-111111111144',
            name: 'DACH Actor Run',
            code: 'DE-ACT',
            language: 'de',
            contactBasis: 'legitimate_interest',
            icpSummary: 'Regional logistics companies.',
          },
        ],
      },
      adm,
    )
    const messages = await fakeHolder(
      'message@1',
      {
        records: [
          {
            id: '22222222-2222-4222-8222-222222222244',
            market: markets.refs[0]!,
            name: 'Actor Run Angle',
            hypothesis: 'Faster dispatch.',
          },
        ],
      },
      adm,
    )
    const orgs = await fakeHolder(
      'organization@1',
      {
        records: [{ id: ORG_ID, name: 'Actor Logistik GmbH', domain: 'actor-logistik.de' }],
        answers: { upsert: { result: { id: ORG_ID, created: true } } },
      },
      adm,
    )
    const people = await fakeHolder(
      'person@1',
      {
        records: [{ id: PERSON_ID, name: 'Lena Hahn', email: 'info@actor-logistik.de', organization: orgs.refs[0]! }],
      },
      adm,
    )
    const targetAccounts = await fakeHolder(
      'target-account@1',
      {
        records: [{ id: TARGET_ACCOUNT_ID, organization: orgs.refs[0]!, market: markets.refs[0]!, outboundStatus: 'prospect' }],
        answers: {
          upsert: { result: { id: TARGET_ACCOUNT_ID, created: true } },
          addFacts: { result: { id: TARGET_ACCOUNT_ID, added: 1 } },
        },
      },
      adm,
    )
    const leads = await fakeHolder(
      'lead@2',
      {
        records: [],
        answers: {
          checkDomain: { result: { eligible: true, reason: null } },
          checkSuppression: { result: { suppressed: false, reason: null } },
          ingest: {
            result: {
              id: LEAD_ID,
              person: people.refs[0]!,
              organization: orgs.refs[0]!,
              targetAccount: targetAccounts.refs[0]!,
              suppressed: false,
            },
          },
        },
      },
      adm,
    )

    const saved = (await an.action('saveLeadSourcing', {
      market: markets.refs[0]!,
      message: messages.refs[0]!,
      source: 'llm_research',
      researchHints: ['neuer Standort'],
      researchMaxRounds: 3,
      researchRunCapCents: 500,
      dailyTarget: 5,
      uncertainEmails: 'skip',
      active: false,
    })) as { plan: { id: string } }

    const evidenceUrl = 'https://actor-logistik.de/news?owner=Lena-Hahn&email=info@actor-logistik.de'
    await adm.ai.script(
      [
        {
          match: 'evidence-driven B2B research agent',
          json: { action: 'read_page', query: null, url: evidenceUrl, note: 'Read news page' },
        },
        {
          match: 'evidence-driven B2B research agent',
          json: {
            action: 'emit_leads',
            query: null,
            url: null,
            note: 'Emit verified lead',
            leads: [
              {
                company: 'Actor Logistik GmbH',
                domain: 'actor-logistik.de',
                contactName: 'Lena Hahn',
                score: 85,
                evidence: [{ url: evidenceUrl, description: 'Neuer Standort', excerpt: 'Test page' }],
                specifics: [{ text: 'Neuer Standort', sourceUrl: evidenceUrl, excerpt: 'Test page' }],
              },
            ],
          },
        },
        {
          match: 'You audit candidate B2B research leads',
          json: { verdicts: [{ candidateId: 'cand-1', keep: true, reason: 'Verified' }] },
        },
        {
          match: 'publicly stated contact facts',
          json: { email: 'info@actor-logistik.de', ownerName: 'Lena Hahn', ownerRole: 'Geschäftsführerin' },
        },
        {
          match: 'sales research dossier',
          json: {
            facts: [
              {
                kind: 'firmographic',
                text: 'Actor Logistik GmbH betreibt einen Standort.',
                sourceUrl: evidenceUrl,
                excerpt: 'Test page',
                confidence: 0.9,
              },
            ],
          },
        },
      ],
      { reset: true },
    )
    await adm.http.script(
      [
        placesAnswer([
          {
            id: 'ChIJ-actor-logistik-w3',
            displayName: { text: 'Actor Logistik GmbH' },
            websiteUri: evidenceUrl,
            businessStatus: 'OPERATIONAL',
          },
        ]),
        mvAnswer('info@actor-logistik.de', 'ok'),
      ],
      { reset: true },
    )

    // Non-admin member (manager with analyst role) starts the run; sourcingStep must run as manager (not APP_ACTOR_ID)
    // and progress through sourcingRunWorkspaces reads/writes to completion.
    const started = (await an.action('runLeadSourcing', { plan: saved.plan.id })) as { run: { id: string } }
    await adm.triggers.settle()

    const finished = await adm.collection('sourcingRuns').get(started.run.id)
    expect(finished!.status).toBe('done')
    expect((await leads.calls()).filter((c) => c.action === 'ingest')).toHaveLength(1)

    const actorStepRuns = (await adm.triggers.runs({ trigger: 'sourcingStep', limit: 50 })).filter(
      (r) => (r.event as { data?: { run?: string } }).data?.run === started.run.id,
    )
    expect(actorStepRuns.length).toBeGreaterThanOrEqual(3)
    expect(actorStepRuns.every((r) => r.actor === TEST_PEOPLE.manager.id && r.status === 'done')).toBe(true)

    // Another member (even another analyst) and a regular employee cannot read workspaces.
    expect(await colleague().collection('sourcingRunWorkspaces').list()).toHaveLength(0)
    expect(await employee().collection('sourcingRunWorkspaces').list()).toHaveLength(0)

    await adm.revokeRole('analyst', TEST_PEOPLE.colleague.id)
  })

  it('validates onlyThesePlaces on saveLeadSourcing and reports ready in leadSourcingSetup once configured', async () => {
    const adm = await connect(50)
    const an = analyst()

    const markets = await fakeHolder(
      'market@1',
      { records: [{ code: 'DE-READY', name: 'Setup Ready DACH', language: 'de', contactBasis: 'legitimate_interest', icpSummary: 'Local clinics' }] },
      adm,
    )
    const activeMessages = await fakeHolder(
      'message@1',
      { records: [{ name: 'Active Angle', market: markets.refs[0], hypothesis: 'Active hypothesis' }] },
      adm,
    )

    await expect(
      an.action('saveLeadSourcing', {
        market: markets.refs[0],
        message: activeMessages.refs[0],
        source: 'places',
        placesQueries: ['Zahnarzt'],
        placesLocalities: [],
        onlyThesePlaces: true,
        dailyTarget: 10,
        uncertainEmails: 'skip',
      }),
    ).rejects.toThrow(/placesLocalities/i)

    const saved = (await an.action('saveLeadSourcing', {
      market: markets.refs[0],
      message: activeMessages.refs[0],
      source: 'places',
      placesQueries: ['Zahnarzt'],
      placesLocalities: ['Freiburg'],
      onlyThesePlaces: true,
      dailyTarget: 10,
      uncertainEmails: 'skip',
    })) as { plan: { id: string; onlyThesePlaces?: boolean }; description: string }
    expect(saved.plan.onlyThesePlaces).toBe(true)
    expect(saved.description).toContain('only in Freiburg')

    await an.action('saveMarketBudget', {
      market: markets.refs[0],
      dailyCapCents: 1_500,
      monthlyCapCents: 15_000,
    })

    const complete = (await an.action('leadSourcingSetup', {})) as {
      ready: boolean
      done: string[]
      missing: string[]
      nextStep: string | null
    }
    expect(complete.ready).toBe(true)
    expect(complete.missing).toEqual([])
    expect(complete.nextStep).toBeNull()
    expect(complete.done.length).toBeGreaterThanOrEqual(6)

    // A Places plan with dailyLookupBudget === 0 is NOT ready (matches the runner's check).
    await adm.action('configureLeadSourcing', { dailyLookupBudget: 0 })
    const zeroBudget = (await an.action('leadSourcingSetup', {})) as {
      ready: boolean
      missing: string[]
      nextStep: string | null
    }
    expect(zeroBudget.ready).toBe(false)
    expect(zeroBudget.missing.some((m) => /Daily paid-lookup budget is 0/i.test(m))).toBe(true)
    expect(zeroBudget.nextStep).toMatch(/daily paid-lookup budget/i)

    // Restore budget and verify source-specific origin requirements:
    // pause active non-research plans, leave only an active llm_research plan, reject Google Places/Apollo origins -> still ready!
    await adm.action('configureLeadSourcing', { dailyLookupBudget: 50 })
    const allPlans = await adm.collection('sourcingPlans').list({ limit: 100 })
    for (const p of allPlans) {
      if (p.status === 'active') await an.action('setLeadSourcingActive', { plan: p.id, active: false })
    }
    await an.action('saveLeadSourcing', {
      market: markets.refs[0],
      message: activeMessages.refs[0],
      source: 'llm_research',
      researchHints: ['clinics expanding'],
      dailyTarget: 5,
      uncertainEmails: 'skip',
    })
    await adm.http.decide(PLACES, 'rejected')
    await adm.http.decide(APOLLO, 'rejected')

    const researchOnly = (await an.action('leadSourcingSetup', {})) as {
      ready: boolean
      missing: string[]
      nextStep: string | null
    }
    expect(researchOnly.ready).toBe(true)
    expect(researchOnly.missing).toEqual([])
    expect(researchOnly.nextStep).toBeNull()
  })

  it('pauses sourcing with needs_setup and nextStep (no error loop, zero lookups) when a required OS key connection is missing, and resumes once connected', async () => {
    const adm = await connect(50)
    const { marketRef, messageRef } = await holders(adm, { marketName: 'Pause Test DACH', language: 'de', contactBasis: 'legitimate_interest' })
    const { plan } = await placesPlan(marketRef, messageRef, {
      placesQueries: ['Physiotherapie'],
      placesLocalities: ['Freiburg'],
      onlyThesePlaces: true,
    })

    // Rejecting Places origin removes its test http_api workspace account, simulating a missing connection.
    await adm.http.decide(PLACES, 'rejected')
    const statusMissing = (await analyst().action('leadSourcingSetup', {})) as Setup
    expect(statusMissing.googlePlaces.connectionGranted).toBe(false)
    expect(statusMissing.googlePlaces.originApproved).toBe(false)
    expect(statusMissing.googlePlaces.nextStep).toMatch(/Connect Google Places.*places\.googleapis\.com.*X-Goog-Api-Key/i)

    const pausedRun = await runToEnd(adm, plan.id)
    expect(pausedRun.status).toBe('needs_setup')
    expect(pausedRun.lookups).toBe(0)
    expect(pausedRun.pages).toBe(0)
    expect(pausedRun.message).toMatch(/Connect Google Places.*places\.googleapis\.com.*X-Goog-Api-Key.*Admin → Outgoing requests/i)

    // Once re-approved (connection restored in test env), the next run reads Google Places again.
    await adm.http.decide(PLACES, 'approved')
    await adm.http.script(
      [
        placesAnswer([
          {
            id: 'ChIJ-resume-1',
            displayName: { text: 'Praxis Freiburg' },
            websiteUri: 'https://praxis-freiburg.de',
            businessStatus: 'CLOSED_PERMANENTLY',
            primaryType: 'physiotherapist',
            types: ['physiotherapist'],
          },
        ]),
      ],
      { reset: true },
    )

    const resumed = await runToEnd(adm, plan.id)
    expect(resumed).toMatchObject({ status: 'exhausted', pages: 1, found: 1, dropped: 1, lookups: 0 })
  })

  it('selects same-origin provider accounts by full route coverage, specificity and newest timestamp, and pauses on request-time revocation', async () => {
    // 1. Apollo calls both /api/v1/mixed_people/api_search and /api/v1/people/bulk_match:
    //    a connection scoped only to /api/v1/mixed_people does NOT qualify.
    const apolloNarrow = [
      { id: 'apollo-narrow', label: 'Search only', scope: 'workspace' as const, origins: [APOLLO], baseUrl: `${APOLLO}/api/v1/mixed_people`, createdAt: '2026-12-03T12:00:00Z' },
    ]
    expect(selectHttpApiAccount(apolloNarrow, APOLLO, SIGNAL_PROVIDERS.apollo.requiredPaths)).toBeNull()
    const narrowStatus = buildProviderStatus(SIGNAL_PROVIDERS.apollo, {
      origins: [{ origin: APOLLO, status: 'approved' }],
      accounts: apolloNarrow,
    })
    expect(narrowStatus.connectionGranted).toBe(false)
    expect(narrowStatus.ready).toBe(false)
    expect(narrowStatus.nextStep).toContain(APOLLO)

    // 2. Among qualifying same-origin connections, most specific base path wins, then newest.
    const placesAccounts = [
      { id: 'places-root', label: 'Root', scope: 'workspace' as const, origins: [PLACES], baseUrl: PLACES, createdAt: '2026-12-03T12:00:00Z' },
      { id: 'places-v1-old', label: 'V1 old', scope: 'workspace' as const, origins: [PLACES], baseUrl: `${PLACES}/v1`, createdAt: '2026-12-03T09:00:00Z' },
      { id: 'places-v1-new', label: 'V1 new', scope: 'workspace' as const, origins: [PLACES], baseUrl: `${PLACES}/v1`, createdAt: '2026-12-03T11:00:00Z' },
      { id: 'places-v2', label: 'V2 wrong', scope: 'workspace' as const, origins: [PLACES], baseUrl: `${PLACES}/v2`, createdAt: '2026-12-03T13:00:00Z' },
    ]
    expect(selectHttpApiAccount(placesAccounts, PLACES, SIGNAL_PROVIDERS.googlePlaces.requiredPaths)?.id).toBe('places-v1-new')

    // 3. Request-time revocation (conflict / forbidden / not_connected) maps cleanly to not_connected without rethrowing.
    const revokedConnectors = (err: unknown) => ({
      request: async () => {
        throw err
      },
    })
    const conflictErr = new OpenBaseError(409, 'conflict', 'Account grant revoked')
    const forbiddenErr = new OpenBaseError(403, 'forbidden', 'Origin not allowed for account')
    expect(await searchPlacesPage(revokedConnectors(conflictErr), 'acc_1', { query: 'Praxis', locality: 'Berlin', languageCode: 'de' })).toMatchObject({
      ok: false,
      reason: 'not_connected',
    })
    expect(await checkEmail(revokedConnectors(forbiddenErr), 'acc_2', 'info@praxis.de')).toMatchObject({
      ok: false,
      reason: 'not_connected',
    })
    expect(
      await searchPeople(revokedConnectors(conflictErr), 'acc_3', { titles: ['COO'], seniorities: [], industries: [], locations: [], companySizes: [] }, 1),
    ).toMatchObject({
      ok: false,
      reason: 'not_connected',
    })

    // 4. End-to-end test-env revocation between run steps: start Places run while approved,
    //    then reject Places origin so the account disappears before search -> run pauses with needs_setup (no error loop).
    const adm = await connect(50)
    const { marketRef, messageRef } = await holders(adm, { marketName: 'Revoke Mid-Run DACH', language: 'de', contactBasis: 'legitimate_interest' })
    const { plan } = await placesPlan(marketRef, messageRef, {
      placesQueries: ['Zahnarzt'],
      placesLocalities: ['Konstanz'],
      onlyThesePlaces: true,
    })
    await adm.http.decide(PLACES, 'rejected')
    try {
      const revokedRun = await runToEnd(adm, plan.id)
      expect(revokedRun.status).toBe('needs_setup')
      expect(revokedRun.lookups).toBe(0)
      expect(revokedRun.message).toMatch(/Connect Google Places/i)
    } finally {
      await adm.http.decide(PLACES, 'approved')
    }
  })
})
