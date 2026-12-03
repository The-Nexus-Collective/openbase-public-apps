import { describe, expect, it } from 'vitest'
import { checkEmail, isPersonalMailbox, mapMillionVerifierResponse, revealPeople, searchPeople } from '../server/providers'
import { admits, dropReasonFor, leadBasisFor, leadsNeeded, nextMorning, revealCount } from '../server/sourcing'
import { describeSearch, INDUSTRIES, industrySpellings, matchesAnyIndustry, matchesAnyTitle, normalizeCriteria, normalizeIndustry } from '../shared/people-search'

type Sent = { connector: string; account: string; method?: string; url: string; headers?: Record<string, string>; body?: string; timeoutMs?: number }

function stubConnectors(status: number, body: unknown, shouldThrow = false) {
  const sent: Sent[] = []
  return {
    sent,
    connectors: {
      request: async (req: Sent) => {
        sent.push(req)
        if (shouldThrow) throw new Error('timeout')
        return { status, headers: {}, body: typeof body === 'string' ? body : JSON.stringify(body) }
      },
    },
  }
}

describe('people search vocabulary', () => {
  it('keeps only known seniorities, industries and sizes, and caps the lists', () => {
    const c = normalizeCriteria({
      titles: ['Head of Operations', ' head of operations ', 'COO', ...Array.from({ length: 40 }, (_, i) => `Title ${i}`)],
      seniorities: ['head', 'C-Level', 'wizard'],
      industries: ['logistics', 'Logistics & Supply Chain', 'Underwater basket weaving'],
      locations: 'Germany, Austria',
      companySizes: ['s51_200', 'huge'],
    })
    expect(c.titles.slice(0, 2)).toEqual(['Head of Operations', 'COO'])
    expect(c.titles).toHaveLength(25)
    expect(c.seniorities).toEqual(['head', 'c_suite'])
    expect(c.industries).toEqual(['Logistics and Supply Chain'])
    expect(c.locations).toEqual(['Germany', 'Austria'])
    expect(c.companySizes).toEqual(['s51_200'])
  })

  it('maps every alias onto an industry of the list', () => {
    for (const alias of ['saas', 'fintech', 'logistics', 'healthcare', 'manufacturing', 'consulting', 'ecommerce', 'pharma', 'telecom', 'energy', 'it']) {
      const label = normalizeIndustry(alias)
      expect(label && (INDUSTRIES as readonly string[]).includes(label)).toBe(true)
    }
  })

  it('sends both spellings of an industry and matches either', () => {
    expect(industrySpellings('Information Technology and Services')).toEqual(['information technology and services', 'information technology & services'])
    expect(matchesAnyIndustry('information technology & services', ['Information Technology and Services'])).toBe(true)
    expect(matchesAnyIndustry('retail', ['Information Technology and Services'])).toBe(false)
  })

  it('matches titles on whole words and expands executive abbreviations', () => {
    expect(matchesAnyTitle('Chief Operating Officer', ['COO'])).toBe(true)
    expect(matchesAnyTitle('Director of Finance', ['Finance Director'])).toBe(true)
    expect(matchesAnyTitle('Office Manager', ['Head of Operations'])).toBe(false)
    expect(matchesAnyTitle('Ahead of Curve Coach', ['Head'])).toBe(false)
  })

  it('describes the search in plain words', () => {
    const c = normalizeCriteria({ titles: ['Head of Operations', 'COO'], seniorities: ['head'], industries: ['Logistics and Supply Chain'], locations: ['Germany'], companySizes: ['s51_200', 's201_500'] })
    expect(describeSearch(c)).toBe(
      'People working as Head of Operations or COO (heads of department) at companies with 51–200 or 201–500 employees in Logistics and Supply Chain, based in Germany, with a business email address.',
    )
  })
})

describe('sourcing rules', () => {
  it('tops the fresh pool up to the target and reveals only what the budget pays for', () => {
    expect(leadsNeeded(25, 30)).toBe(0)
    expect(leadsNeeded(25, 10)).toBe(15)
    expect(revealCount(25, 15, 100)).toBe(10)
    expect(revealCount(25, 3, 100)).toBe(3)
    expect(revealCount(25, 15, 7)).toBe(3)
    expect(revealCount(25, 15, 1)).toBe(0)
  })

  it('admits confirmed addresses, and uncertain ones only when the market says so', () => {
    expect(admits('valid', 'skip')).toBe(true)
    expect(admits('catch_all', 'skip')).toBe(false)
    expect(admits('risky', 'add')).toBe(true)
    expect(admits('invalid', 'add')).toBe(false)
    expect(admits('unknown', 'add')).toBe(false)
    expect(dropReasonFor('catch_all')).toBe('catch_all')
    expect(dropReasonFor('unknown')).toBe('unverifiable')
  })

  it('preserves market legal basis for opt_out, legitimate_interest and consent_required without upgrading to consent', () => {
    expect(leadBasisFor('opt_out')).toBe('opt_out')
    expect(leadBasisFor('legitimate_interest')).toBe('legitimate_interest')
    expect(leadBasisFor('consent_required')).toBe('legitimate_interest')
    expect(leadBasisFor('consent_required')).not.toBe('consent')
    expect(leadBasisFor(null)).toBeNull()
  })

  it('plans the next morning run at 05:00 UTC', () => {
    expect(nextMorning(new Date('2026-11-30T04:00:00Z'))).toBe('2026-11-30T05:00:00.000Z')
    expect(nextMorning(new Date('2026-11-30T09:00:00Z'))).toBe('2026-12-01T05:00:00.000Z')
  })

  it('tells personal mailboxes from business ones', () => {
    expect(isPersonalMailbox('dan@gmail.com')).toBe(true)
    expect(isPersonalMailbox('dan@nordlogistik.de')).toBe(false)
  })
})

describe('provider requests (Apollo + MillionVerifier via OS http_api connections)', () => {
  it('searches Apollo via ctx.connectors.request without sending x-api-key and reads total_entries at the top level', async () => {
    const { connectors, sent } = stubConnectors(200, { total_entries: 42, people: [{ id: 'p1', title: 'COO', has_email: true }, { id: 'p2', has_email: false }] })
    const c = normalizeCriteria({ titles: ['COO'], seniorities: ['c_suite'], industries: ['Logistics and Supply Chain'], locations: ['Germany'], companySizes: ['s10001_plus'] })
    const res = await searchPeople(connectors, 'acc-apollo', c, 3)
    expect(res).toEqual({ ok: true, total: 42, people: [{ id: 'p1', title: 'COO', hasEmail: true }, { id: 'p2', title: null, hasEmail: false }] })
    expect(sent[0]!.connector).toBe('http_api')
    expect(sent[0]!.account).toBe('acc-apollo')
    expect(sent[0]!.url).toBe('https://api.apollo.io/api/v1/mixed_people/api_search')
    expect(sent[0]!.headers?.['x-api-key']).toBeUndefined()
    expect(JSON.parse(sent[0]!.body!)).toEqual({
      page: 3,
      per_page: 25,
      person_titles: ['COO'],
      person_seniorities: ['c_suite'],
      person_locations: ['Germany'],
      organization_industries: ['logistics and supply chain', 'logistics & supply chain'],
      organization_num_employees_ranges: ['10001,1000000'],
    })
  })

  it('reveals business emails only through the granted Apollo connection and counts the credits Apollo reports', async () => {
    const { connectors, sent } = stubConnectors(200, {
      credits_consumed: 1.5,
      matches: [{ id: 'p1', name: 'Anna Nord', email: 'Anna@NordLogistik.de', organization: { name: 'Nord Logistik', primary_domain: 'nordlogistik.de', industry: 'logistics & supply chain', estimated_num_employees: 120 } }, null],
    })
    const res = await revealPeople(connectors, 'acc-apollo', ['p1', 'p2'])
    expect(res.ok && res.credits).toBe(2)
    expect(res.ok && res.people.get('p1')).toMatchObject({ email: 'anna@nordlogistik.de', domain: 'nordlogistik.de', employees: 120 })
    expect(sent[0]!.connector).toBe('http_api')
    expect(sent[0]!.account).toBe('acc-apollo')
    expect(sent[0]!.headers?.['x-api-key']).toBeUndefined()
    expect(sent[0]!.url).toContain('reveal_personal_emails=false')
    expect(JSON.parse(sent[0]!.body!)).toEqual({ details: [{ id: 'p1' }, { id: 'p2' }] })
  })

  it('verifies via MillionVerifier v3 without api= in the app URL (valid, invalid, disposable, catch_all, unknown, 429, timeout, 3xx redirect)', async () => {
    const ok = stubConnectors(200, { result: 'ok', resultcode: 1 })
    expect(await checkEmail(ok.connectors, 'acc-mv', 'anna@nordlogistik.de')).toEqual({ ok: true, verdict: 'valid', detail: 'mv_ok' })
    expect(ok.sent[0]!.connector).toBe('http_api')
    expect(ok.sent[0]!.account).toBe('acc-mv')
    expect(ok.sent[0]!.url).toBe('https://api.millionverifier.com/api/v3/?email=anna%40nordlogistik.de&timeout=10')
    expect(ok.sent[0]!.url).not.toContain('api=')
    expect(ok.sent[0]!.timeoutMs).toBe(15_000)

    expect(await checkEmail(stubConnectors(200, { result: 'invalid', subresult: 'mailbox_not_found' }).connectors, 'acc-mv', 'x@a.de')).toMatchObject({
      ok: true,
      verdict: 'invalid',
    })
    expect(await checkEmail(stubConnectors(200, { result: 'disposable' }).connectors, 'acc-mv', 'x@trash.de')).toMatchObject({
      ok: true,
      verdict: 'invalid',
      detail: 'mv_disposable',
    })
    expect(await checkEmail(stubConnectors(200, { result: 'catch_all' }).connectors, 'acc-mv', 'x@catchall.de')).toEqual({
      ok: true,
      verdict: 'catch_all',
      detail: 'mv_catch_all',
    })
    expect(await checkEmail(stubConnectors(200, { result: 'unknown' }).connectors, 'acc-mv', 'x@slow.de')).toEqual({
      ok: true,
      verdict: 'unknown',
      detail: 'mv_unknown',
    })

    // 429 and timeout return retryable failures, never "invalid"
    expect(await checkEmail(stubConnectors(429, {}).connectors, 'acc-mv', 'x@a.de')).toEqual({ ok: false, reason: 'rate_limited', status: 429 })
    expect(await checkEmail(stubConnectors(0, {}, true).connectors, 'acc-mv', 'x@a.de')).toEqual({ ok: false, reason: 'unavailable', status: 0 })
    // 3xx redirect is never followed on credentialed requests
    expect(await checkEmail(stubConnectors(302, '').connectors, 'acc-mv', 'x@a.de')).toEqual({ ok: false, reason: 'unavailable', status: 302 })

    // Error payloads map key / credits / rate-limit cleanly
    expect(mapMillionVerifierResponse({ result: 'error', error: 'Invalid API key' })).toEqual({ ok: false, reason: 'key', status: 200 })
    expect(mapMillionVerifierResponse({ result: 'error', subresult: 'Insufficient credits' })).toEqual({ ok: false, reason: 'credits', status: 200 })
    expect(mapMillionVerifierResponse({ result: 'error', subresult: 'Too many requests' })).toEqual({ ok: false, reason: 'rate_limited', status: 429 })
  })
})
