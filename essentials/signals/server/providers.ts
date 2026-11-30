import type { HttpClient } from '@openbase/app-sdk/server'
import { employeeRange, industrySpellings, type SearchCriteria } from '../shared/people-search'

export const APOLLO_ORIGIN = 'https://api.apollo.io'
export const BOUNCER_ORIGIN = 'https://api.usebouncer.com'

export const APOLLO_PURPOSE = 'Finds people who fit a market’s customer profile and reveals their business email (Apollo people search)'
export const BOUNCER_PURPOSE = 'Checks that a business email address exists before a lead goes to Pipeline (Bouncer email verification)'

export const SEARCH_PAGE_SIZE = 25
// Apollo serves at most 500 pages of a search.
export const SEARCH_LAST_PAGE = 500
// Apollo reveals at most 10 people per bulk call.
export const REVEAL_BATCH = 10

type Http = Pick<HttpClient, 'fetch'>

export type ProviderFailure = { ok: false; reason: 'key' | 'rate_limited' | 'credits' | 'unavailable'; status: number }

export type FoundPerson = { id: string; title: string | null; hasEmail: boolean }

export type RevealedPerson = {
  id: string
  name: string | null
  title: string | null
  email: string | null
  linkedinUrl: string | null
  seniority: string | null
  companyName: string | null
  domain: string | null
  website: string | null
  industry: string | null
  employees: number | null
}

export type EmailVerdict = 'valid' | 'catch_all' | 'risky' | 'invalid' | 'unknown'

export type EmailCheck =
  | { ok: true; verdict: EmailVerdict; detail: string }
  | ProviderFailure

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function parseBody(raw: string): Record<string, unknown> {
  try {
    return record(JSON.parse(raw))
  } catch {
    return {}
  }
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function bareDomain(raw: string | null): string | null {
  if (!raw) return null
  const host = raw.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/:?#]/)[0] ?? ''
  return host.includes('.') ? host : null
}

function failure(status: number, body: string): ProviderFailure {
  if (status === 401 || status === 403) return { ok: false, reason: 'key', status }
  if (status === 429) return { ok: false, reason: 'rate_limited', status }
  if (status === 402 || /credit/i.test(body.slice(0, 500))) return { ok: false, reason: 'credits', status }
  return { ok: false, reason: 'unavailable', status }
}

async function send(http: Http, request: Parameters<Http['fetch']>[0]): Promise<{ status: number; body: string } | ProviderFailure> {
  try {
    const res = await http.fetch(request)
    return { status: res.status, body: res.body }
  } catch {
    return { ok: false, reason: 'unavailable', status: 0 }
  }
}

function apolloHeaders(apiKey: string): Record<string, string> {
  return { 'x-api-key': apiKey, 'content-type': 'application/json', 'cache-control': 'no-cache' }
}

/** Apollo People API Search: free, answers who matches and whether Apollo holds an email, never the email itself. */
export async function searchPeople(
  http: Http,
  apiKey: string,
  criteria: SearchCriteria,
  page: number,
): Promise<{ ok: true; people: FoundPerson[]; total: number } | ProviderFailure> {
  const body: Record<string, unknown> = { page, per_page: SEARCH_PAGE_SIZE }
  if (criteria.titles.length > 0) body.person_titles = criteria.titles
  if (criteria.seniorities.length > 0) body.person_seniorities = criteria.seniorities
  if (criteria.locations.length > 0) body.person_locations = criteria.locations
  if (criteria.industries.length > 0) body.organization_industries = criteria.industries.flatMap(industrySpellings)
  if (criteria.companySizes.length > 0) body.organization_num_employees_ranges = criteria.companySizes.map(employeeRange)

  const res = await send(http, {
    method: 'POST',
    url: `${APOLLO_ORIGIN}/api/v1/mixed_people/api_search`,
    headers: apolloHeaders(apiKey),
    body: JSON.stringify(body),
    timeoutMs: 20_000,
  })
  if ('ok' in res) return res
  if (res.status < 200 || res.status >= 300) return failure(res.status, res.body)

  const raw = parseBody(res.body)
  const people: FoundPerson[] = []
  for (const item of Array.isArray(raw.people) ? raw.people : []) {
    const p = record(item)
    const id = text(p.id)
    if (id) people.push({ id, title: text(p.title), hasEmail: p.has_email === true })
  }
  // api_search answers total_entries at the top level; pagination is the shape of other Apollo searches.
  const total = count(raw.total_entries) ?? count(record(raw.pagination).total_entries) ?? people.length
  return { ok: true, people, total }
}

/** Apollo Bulk People Enrichment: reveals up to 10 people by id, business email only; costs credits for each person it finds data for. */
export async function revealPeople(
  http: Http,
  apiKey: string,
  ids: readonly string[],
): Promise<{ ok: true; people: Map<string, RevealedPerson>; credits: number } | ProviderFailure> {
  const res = await send(http, {
    method: 'POST',
    url: `${APOLLO_ORIGIN}/api/v1/people/bulk_match?reveal_personal_emails=false&reveal_phone_number=false`,
    headers: apolloHeaders(apiKey),
    body: JSON.stringify({ details: ids.slice(0, REVEAL_BATCH).map((id) => ({ id })) }),
    timeoutMs: 25_000,
  })
  if ('ok' in res) return res
  if (res.status < 200 || res.status >= 300) return failure(res.status, res.body)

  const raw = parseBody(res.body)
  const people = new Map<string, RevealedPerson>()
  for (const item of Array.isArray(raw.matches) ? raw.matches : []) {
    const p = record(item)
    const id = text(p.id)
    if (!id) continue
    const org = record(p.organization)
    const domain = bareDomain(text(org.primary_domain) ?? text(org.website_url))
    people.set(id, {
      id,
      name: text(p.name) ?? ([text(p.first_name), text(p.last_name)].filter(Boolean).join(' ') || null),
      title: text(p.title),
      email: text(p.email)?.toLowerCase() ?? null,
      linkedinUrl: text(p.linkedin_url),
      seniority: text(p.seniority),
      companyName: text(org.name) ?? text(p.organization_name),
      domain,
      website: text(org.website_url),
      industry: text(org.industry),
      employees: count(org.estimated_num_employees),
    })
  }
  const withData = [...people.values()].filter((p) => p.email).length
  const credits = count(raw.credits_consumed)
  return { ok: true, people, credits: credits === null ? withData : Math.ceil(credits) }
}

/** Bouncer real-time verification of one address. The key goes in a header, never into the address. */
export async function checkEmail(http: Http, apiKey: string, email: string): Promise<EmailCheck> {
  const res = await send(http, {
    method: 'GET',
    url: `${BOUNCER_ORIGIN}/v1.1/email/verify?email=${encodeURIComponent(email)}&timeout=10`,
    headers: { 'x-api-key': apiKey, accept: 'application/json' },
    timeoutMs: 20_000,
  })
  if ('ok' in res) return res
  if (res.status < 200 || res.status >= 300) return failure(res.status, res.body)

  const raw = parseBody(res.body)
  const status = (text(raw.status) ?? '').toLowerCase()
  const reason = (text(raw.reason) ?? '').toLowerCase().replace(/[^a-z_]/g, '').slice(0, 40)
  const domain = record(raw.domain)
  const detail = reason || status || 'no_answer'
  if (text(domain.disposable) === 'yes') return { ok: true, verdict: 'invalid', detail: 'disposable' }
  switch (status) {
    case 'deliverable':
      return { ok: true, verdict: 'valid', detail }
    case 'undeliverable':
      return { ok: true, verdict: 'invalid', detail }
    case 'risky':
      return { ok: true, verdict: text(domain.acceptAll) === 'yes' ? 'catch_all' : 'risky', detail }
    case 'unknown':
      return { ok: true, verdict: 'unknown', detail }
    default:
      return { ok: false, reason: 'unavailable', status: res.status }
  }
}

const FREEMAIL = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.de', 'yahoo.co.uk', 'hotmail.com', 'hotmail.de', 'outlook.com', 'outlook.de',
  'live.com', 'msn.com', 'icloud.com', 'me.com', 'mac.com', 'proton.me', 'protonmail.com', 'gmx.de', 'gmx.net', 'gmx.at', 'gmx.ch',
  'web.de', 't-online.de', 'freenet.de', 'aol.com', 'mail.com', 'yandex.com', 'zoho.com', 'online.no', 'wp.pl', 'onet.pl', 'o2.pl', 'interia.pl',
])

const EMAIL = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/

export function isEmailAddress(email: string): boolean {
  return email.length <= 254 && EMAIL.test(email)
}

export function isPersonalMailbox(email: string): boolean {
  return FREEMAIL.has(email.slice(email.lastIndexOf('@') + 1))
}
