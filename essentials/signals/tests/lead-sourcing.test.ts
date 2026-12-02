import { createTestClient, fakeHolder, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import app from '../openbase.app'

// Workspace admins hold analyst from the start; the tests give it to the manager persona, as an admin does (ADR 0062).
beforeAll(async () => {
  await createTestClient(app, { as: 'admin' }).assignRole('analyst', TEST_PEOPLE.manager.id)
})

const admin = () => createTestClient(app, { as: 'admin' })
const analyst = () => createTestClient(app, { as: 'manager' })
const employee = () => createTestClient(app, { as: 'employee' })

const APOLLO = 'https://api.apollo.io'
const BOUNCER = 'https://api.usebouncer.com'
const SEARCH = `POST ${APOLLO}/api/v1/mixed_people/api_search`
const REVEAL = `POST ${APOLLO}/api/v1/people/bulk_match`
const check = (email: string) => `GET ${BOUNCER}/v1.1/email/verify?email=${encodeURIComponent(email)}`

const LEAD_ID = '44444444-4444-4444-8444-444444444444'
const ACCOUNT_ID = '55555555-5555-4555-8555-555555555555'

type Setup = { apollo: { keySaved: boolean; approval: string }; bouncer: { keySaved: boolean; approval: string }; dailyLookupBudget: number; usedToday: number; markets: { value: string; label: string; consentRequired: boolean }[] }
type Run = { id: string; status: string; goal: number; found: number; verified: number; dropped: number; added: number; lookups: number; started: string; message?: string | null }

const person = (id: string, title: string, hasEmail = true) => ({ id, first_name: id, last_name_obfuscated: 'X.', title, has_email: hasEmail })
const searchAnswer = (people: ReturnType<typeof person>[], total = people.length) => ({ match: SEARCH, status: 200, body: JSON.stringify({ total_entries: total, people }) })
const revealed = (id: string, email: string, company: string, domain: string, seniority = 'head', industry = 'logistics and supply chain') => ({
  id,
  name: `Person ${id}`,
  title: 'Head of Operations',
  email,
  seniority,
  linkedin_url: `https://www.linkedin.com/in/${id}`,
  organization: { name: company, primary_domain: domain, website_url: `https://${domain}`, industry, estimated_num_employees: 140 },
})
const revealAnswer = (matches: unknown[], credits: number) => ({ match: REVEAL, status: 200, body: JSON.stringify({ credits_consumed: credits, matches }) })
const bouncerAnswer = (email: string, status: string, extra: Record<string, unknown> = {}) => ({
  match: check(email),
  status: 200,
  body: JSON.stringify({ email, status, reason: status === 'deliverable' ? 'accepted_email' : 'rejected_email', domain: { acceptAll: 'no', disposable: 'no' }, ...extra }),
})

async function connect(budget: number) {
  const adm = admin()
  await adm.action('configureLeadSourcing', { apolloApiKey: 'apollo-test-key', bouncerApiKey: 'bouncer-test-key', dailyLookupBudget: budget })
  await adm.http.decide(APOLLO, 'approved')
  await adm.http.decide(BOUNCER, 'approved')
  return adm
}

async function holders(adm: ReturnType<typeof admin>, opts: { contactBasis?: string; knownEmail?: string; suppressed?: boolean } = {}) {
  const market = await fakeHolder(
    'market@1',
    { records: [{ name: 'DACH Logistics', code: 'DE-LOG', language: 'de', contactBasis: opts.contactBasis ?? 'opt_out', icpSummary: 'Operations leaders at mid-sized logistics companies in Germany.' }] },
    adm,
  )
  const leads = await fakeHolder(
    'lead@1',
    {
      records: opts.knownEmail ? [{ email: opts.knownEmail, name: 'Known Lead', basis: 'opt_out', suppressionState: 'active' }] : [],
      answers: {
        ingest: { result: { id: LEAD_ID, account: ACCOUNT_ID, suppressed: false } },
        checkSuppression: { result: { suppressed: opts.suppressed ?? false, reason: opts.suppressed ? 'unsubscribe' : null } },
      },
    },
    adm,
  )
  await fakeHolder('account@1', { records: [{ id: ACCOUNT_ID, name: 'Nord Logistik', domain: 'nordlogistik.de' }], answers: { upsert: { result: { id: ACCOUNT_ID, created: true } } } }, adm)
  return { marketRef: market.refs[0]!, leads }
}

async function plan(marketRef: string, extra: Record<string, unknown> = {}) {
  const res = (await analyst().action('saveLeadSourcing', {
    market: marketRef,
    titles: ['Head of Operations', 'COO'],
    seniorities: ['head', 'c_suite'],
    industries: ['Logistics and Supply Chain'],
    locations: ['Germany'],
    companySizes: ['s51_200', 's201_500'],
    dailyTarget: 5,
    uncertainEmails: 'skip',
    active: true,
    ...extra,
  })) as { plan: { id: string; status: string }; description: string }
  return res
}

async function withTotals(adm: ReturnType<typeof admin>, run: Record<string, unknown>): Promise<Run> {
  const [row] = await adm.collection('sourcingTally').balance({ sum: ['found', 'verified', 'dropped', 'added', 'lookups'], where: { run: String(run.id) } })
  return { ...run, found: 0, verified: 0, dropped: 0, added: 0, lookups: 0, ...row?.sums } as unknown as Run
}

async function runToEnd(adm: ReturnType<typeof admin>, planId: string): Promise<Run> {
  const started = (await analyst().action('runLeadSourcing', { plan: planId })) as { run: { id: string } }
  await adm.triggers.settle()
  return withTotals(adm, (await adm.collection('sourcingRuns').get(started.run.id)) as unknown as Record<string, unknown>)
}

describe('Lead sourcing (Apollo people search, Bouncer email check, Pipeline lead@1)', () => {
  it('[S9] an admin connects Apollo and Bouncer; the keys stay hidden and both services wait for approval', async () => {
    const adm = admin()
    await adm.action('configureLeadSourcing', { apolloApiKey: 'apollo-secret', bouncerApiKey: 'bouncer-secret', dailyLookupBudget: 10_000 })
    const setup = (await analyst().action('leadSourcingSetup', {})) as Setup
    expect(setup.apollo).toEqual({ keySaved: true, approval: 'pending' })
    expect(setup.bouncer).toEqual({ keySaved: true, approval: 'pending' })
    expect(setup.dailyLookupBudget).toBe(10_000)
    expect(JSON.stringify(setup)).not.toContain('secret')

    await adm.http.decide(APOLLO, 'approved')
    await adm.http.decide(BOUNCER, 'approved')
    const approved = (await analyst().action('leadSourcingSetup', {})) as Setup
    expect(approved.apollo.approval).toBe('approved')
    expect(await employee().collection('providerConfig').list()).toHaveLength(0)
  })

  it('[S10] analysts and employees cannot connect lead sourcing, and employees cannot set up or run a market', async () => {
    const adm = await connect(10_000)
    const { marketRef } = await holders(adm)
    await expect(analyst().action('configureLeadSourcing', { apolloApiKey: 'stolen' })).rejects.toThrow()
    await expect(employee().action('configureLeadSourcing', { bouncerApiKey: 'stolen' })).rejects.toThrow()
    await expect(employee().action('saveLeadSourcing', { market: marketRef, titles: ['COO'], dailyTarget: 5, uncertainEmails: 'skip' })).rejects.toThrow()
    await expect(analyst().action('saveLeadSourcing', { market: marketRef, titles: [], seniorities: [], dailyTarget: 5, uncertainEmails: 'skip' })).rejects.toThrow(/whom to look for/)
    const { plan: saved } = await plan(marketRef)
    await expect(employee().action('runLeadSourcing', { plan: saved.id })).rejects.toThrow()
  })

  it('[S11] finds people, checks their email and adds only confirmed, new business addresses to Pipeline with the market’s basis', async () => {
    const adm = await connect(10_000)
    const { marketRef, leads } = await holders(adm, { knownEmail: 'ben@kunde.de' })
    const saved = await plan(marketRef)
    expect(saved.description).toContain('People working as Head of Operations or COO')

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
        bouncerAnswer('anna@nordlogistik.de', 'deliverable'),
        bouncerAnswer('cara@catchall-spedition.de', 'risky', { reason: 'low_deliverability', domain: { acceptAll: 'yes', disposable: 'no' } }),
        bouncerAnswer('eva@gone-freight.de', 'undeliverable'),
        searchAnswer([person('p1', 'Head of Operations'), person('p2', 'Head of Operations'), person('p3', 'Chief Operating Officer'), person('p6', 'Head of Operations'), person('p7', 'COO')]),
      ],
      { reset: true },
    )

    const run = await runToEnd(adm, saved.plan.id)
    expect(run).toMatchObject({ status: 'exhausted', goal: 5, found: 5, verified: 1, dropped: 4, added: 1, lookups: 8 })

    const ingests = (await leads.calls()).filter((c) => c.action === 'ingest')
    expect(ingests).toHaveLength(1)
    expect(ingests[0]!.input).toMatchObject({ email: 'anna@nordlogistik.de', basis: 'opt_out', market: marketRef, role: 'champion', source: 'signals_sourcing', domain: 'nordlogistik.de' })

    const rows = await adm.collection('sourcedPeople').list({ where: { plan: saved.plan.id } })
    const byKey = Object.fromEntries(rows.map((r) => [r.personKey, r]))
    expect(byKey.p1).toMatchObject({ outcome: 'added', emailVerdict: 'valid' })
    expect(byKey.p2).toMatchObject({ outcome: 'dropped', dropReason: 'already_in_pipeline' })
    expect(byKey.p3).toMatchObject({ outcome: 'dropped', dropReason: 'catch_all', emailVerdict: 'catch_all' })
    expect(byKey.p6).toMatchObject({ outcome: 'dropped', dropReason: 'personal_address' })
    expect(byKey.p7).toMatchObject({ outcome: 'dropped', dropReason: 'invalid', emailVerdict: 'invalid' })
    expect(rows.every((r) => !r.email && !r.name)).toBe(true)

    const signals = await adm.collection('signalEvents').list({ where: { category: 'lead_sourced' } })
    const sourced = signals.find((s) => s.leadRef?.endsWith(LEAD_ID))
    expect(sourced).toMatchObject({ emailVerdict: 'valid', domain: 'nordlogistik.de' })
    expect(sourced!.summary).not.toContain('anna')

    const view = (await employee().action('accountSignalsView', { ref: sourced!.leadRef! })) as { events: { emailVerdict?: string }[] }
    expect(view.events[0]!.emailVerdict).toBe('valid')
  })

  it('[S12] never hands over suppressed people, and sources nothing for a market that needs consent', async () => {
    const adm = await connect(10_000)
    const suppressedSetup = await holders(adm, { suppressed: true })
    const suppressedPlan = await plan(suppressedSetup.marketRef)
    await adm.http.script(
      [searchAnswer([person('s1', 'Head of Operations')]), revealAnswer([revealed('s1', 'opted-out@nordlogistik.de', 'Nord Logistik', 'nordlogistik.de')], 1), searchAnswer([person('s1', 'Head of Operations')])],
      { reset: true },
    )
    const run = await runToEnd(adm, suppressedPlan.plan.id)
    expect(run).toMatchObject({ added: 0, dropped: 1, lookups: 1 })
    expect((await suppressedSetup.leads.calls()).some((c) => c.action === 'ingest')).toBe(false)
    expect((await adm.collection('sourcedPeople').list({ where: { personKey: 's1' } }))[0]).toMatchObject({ dropReason: 'suppressed' })

    const consent = await holders(adm, { contactBasis: 'consent_required' })
    const consentPlan = await plan(consent.marketRef)
    await adm.http.script([], { reset: true })
    const blocked = await runToEnd(adm, consentPlan.plan.id)
    expect(blocked.status).toBe('needs_setup')
    expect(blocked.message).toMatch(/consent/)
  })

  it('[S13] stops at the daily budget of paid lookups and checks the addresses it could not check first in the next run', async () => {
    const adm = admin()
    const used = ((await analyst().action('leadSourcingSetup', {})) as Setup).usedToday
    await connect(used + 4)
    const { marketRef, leads } = await holders(adm)
    const saved = await plan(marketRef, { uncertainEmails: 'add' })

    await adm.http.script(
      [
        searchAnswer([person('b1', 'Head of Operations'), person('b2', 'Head of Operations'), person('b3', 'Head of Operations')], 60),
        revealAnswer([revealed('b1', 'b1@nordlogistik.de', 'Nord Logistik', 'nordlogistik.de'), revealed('b2', 'b2@catchall-spedition.de', 'Catchall Spedition', 'catchall-spedition.de')], 2),
        bouncerAnswer('b1@nordlogistik.de', 'deliverable'),
        { match: check('b2@catchall-spedition.de'), status: 503, body: '{}' },
      ],
      { reset: true },
    )
    const first = await runToEnd(adm, saved.plan.id)
    expect(first).toMatchObject({ status: 'budget_reached', found: 2, added: 1, lookups: 3 })
    const pending = (await adm.collection('sourcedPeople').list({ where: { personKey: 'b2' } }))[0]!
    expect(pending).toMatchObject({ outcome: 'retry', email: 'b2@catchall-spedition.de', attempts: 1 })

    await connect(used + 5)
    await adm.http.script([bouncerAnswer('b2@catchall-spedition.de', 'risky', { reason: 'low_deliverability', domain: { acceptAll: 'yes' } })], { reset: true })
    const second = await runToEnd(adm, saved.plan.id)
    expect(second).toMatchObject({ status: 'budget_reached', added: 1, lookups: 1 })
    const settled = await adm.collection('sourcedPeople').get(pending.id)
    expect(settled).toMatchObject({ outcome: 'added', emailVerdict: 'catch_all' })
    expect(settled?.email ?? null).toBeNull()
    expect((await leads.calls()).filter((c) => c.action === 'ingest')).toHaveLength(2)
    const signal = (await adm.collection('signalEvents').list({ where: { category: 'lead_sourced', emailVerdict: 'catch_all' } }))[0]
    expect(signal?.summary).toContain('catch-all')
  })

  it('[S14] suggests whom to look for from the market profile, runs every morning as the person who turned it on, and pauses', async () => {
    const adm = await connect(10_000)
    const { marketRef } = await holders(adm)
    await adm.ai.script(
      [{ json: { titles: ['Head of Operations', 'Leiter Logistik'], seniorities: ['head', 'director'], industries: ['logistics', 'Basket weaving'], locations: ['Germany'], companySizes: ['s51_200'] } }],
      { reset: true },
    )
    const suggestion = (await analyst().action('suggestLeadSearch', { market: marketRef })) as { criteria: { industries: string[]; titles: string[] }; description: string }
    expect(suggestion.criteria.industries).toEqual(['Logistics and Supply Chain'])
    expect(suggestion.description).toContain('Leiter Logistik')

    const saved = await plan(marketRef, suggestion.criteria)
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
})
