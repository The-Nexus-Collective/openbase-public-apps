import { describe, expect, it } from 'vitest'
import { checkEmail, isPersonalMailbox, revealPeople, searchPeople } from '../server/providers'
import { admits, dropReasonFor, leadBasisFor, leadsNeeded, nextMorning, revealCount } from '../server/sourcing'
import { describeSearch, INDUSTRIES, industrySpellings, matchesAnyIndustry, matchesAnyTitle, normalizeCriteria, normalizeIndustry } from '../shared/people-search'

type Sent = { method?: string; url: string; headers?: Record<string, string>; body?: string }

function stubHttp(status: number, body: unknown) {
  const sent: Sent[] = []
  return {
    sent,
    http: {
      fetch: async (req: Sent) => {
        sent.push(req)
        return { status, headers: {}, body: JSON.stringify(body) }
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

  it('takes the legal basis from the market and refuses consent markets', () => {
    expect(leadBasisFor('opt_out')).toBe('opt_out')
    expect(leadBasisFor('legitimate_interest')).toBe('legitimate_interest')
    expect(leadBasisFor('consent_required')).toBeNull()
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

describe('provider requests', () => {
  it('searches Apollo with the documented filters and reads total_entries at the top level', async () => {
    const { http, sent } = stubHttp(200, { total_entries: 42, people: [{ id: 'p1', title: 'COO', has_email: true }, { id: 'p2', has_email: false }] })
    const c = normalizeCriteria({ titles: ['COO'], seniorities: ['c_suite'], industries: ['Logistics and Supply Chain'], locations: ['Germany'], companySizes: ['s10001_plus'] })
    const res = await searchPeople(http, 'key-1', c, 3)
    expect(res).toEqual({ ok: true, total: 42, people: [{ id: 'p1', title: 'COO', hasEmail: true }, { id: 'p2', title: null, hasEmail: false }] })
    expect(sent[0]!.url).toBe('https://api.apollo.io/api/v1/mixed_people/api_search')
    expect(sent[0]!.headers?.['x-api-key']).toBe('key-1')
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

  it('reveals business emails only and counts the credits Apollo reports', async () => {
    const { http, sent } = stubHttp(200, {
      credits_consumed: 1.5,
      matches: [{ id: 'p1', name: 'Anna Nord', email: 'Anna@NordLogistik.de', organization: { name: 'Nord Logistik', primary_domain: 'nordlogistik.de', industry: 'logistics & supply chain', estimated_num_employees: 120 } }, null],
    })
    const res = await revealPeople(http, 'key-1', ['p1', 'p2'])
    expect(res.ok && res.credits).toBe(2)
    expect(res.ok && res.people.get('p1')).toMatchObject({ email: 'anna@nordlogistik.de', domain: 'nordlogistik.de', employees: 120 })
    expect(sent[0]!.url).toContain('reveal_personal_emails=false')
    expect(JSON.parse(sent[0]!.body!)).toEqual({ details: [{ id: 'p1' }, { id: 'p2' }] })
  })

  it('maps Bouncer answers and keeps the key out of the address', async () => {
    const deliverable = stubHttp(200, { status: 'deliverable', reason: 'accepted_email', domain: { acceptAll: 'no', disposable: 'no' } })
    expect(await checkEmail(deliverable.http, 'secret-key', 'anna@nordlogistik.de')).toEqual({ ok: true, verdict: 'valid', detail: 'accepted_email' })
    expect(deliverable.sent[0]!.url).not.toContain('secret-key')
    expect(deliverable.sent[0]!.headers?.['x-api-key']).toBe('secret-key')

    const catchAll = stubHttp(200, { status: 'risky', reason: 'low_deliverability', domain: { acceptAll: 'yes' } })
    expect(await checkEmail(catchAll.http, 'k', 'x@catchall.de')).toMatchObject({ verdict: 'catch_all' })
    const disposable = stubHttp(200, { status: 'deliverable', domain: { disposable: 'yes' } })
    expect(await checkEmail(disposable.http, 'k', 'x@trash.example')).toMatchObject({ verdict: 'invalid' })
    expect(await checkEmail(stubHttp(402, {}).http, 'k', 'x@a.de')).toMatchObject({ ok: false, reason: 'credits' })
    expect(await checkEmail(stubHttp(401, {}).http, 'k', 'x@a.de')).toMatchObject({ ok: false, reason: 'key' })
    expect(await checkEmail(stubHttp(503, {}).http, 'k', 'x@a.de')).toMatchObject({ ok: false, reason: 'unavailable' })
  })
})
