import type { ConnectorAccount, ConnectorRequest, ConnectorsClient } from '@openbase/app-sdk/server'
import { employeeRange, industrySpellings, type SearchCriteria } from '../shared/people-search'

export const PLACES_ORIGIN = 'https://places.googleapis.com'
export const MILLIONVERIFIER_ORIGIN = 'https://api.millionverifier.com'
export const APOLLO_ORIGIN = 'https://api.apollo.io'

export const PLACES_PURPOSE = 'Finds local businesses in a market by search term and locality (Google Places Text Search)'
export const MILLIONVERIFIER_PURPOSE = 'Checks that a business email address exists before a lead goes to Pipeline (MillionVerifier email verification)'
export const APOLLO_PURPOSE = 'Finds people who fit a market’s customer profile and reveals their business email (Apollo people search)'
export const ENRICHMENT_PURPOSE = 'Query firmographic and technographic B2B enrichment data during Signals TAM waterfalls.'

export type ProviderAuthStyle = 'bearer' | 'header' | 'query'

export type ProviderConnectionSpec = {
  id: 'googlePlaces' | 'millionVerifier' | 'apollo' | 'enrichment'
  name: string
  origin: string | null
  baseUrl: string | null
  /** Route pathnames this integration calls; the selected `http_api` account's base path must cover every one. */
  requiredPaths: readonly string[]
  authStyle: ProviderAuthStyle
  authName: string | null
  purpose: string
  optional: boolean
}

/**
 * Single source of truth for the REST API (`http_api`) connection settings a person
 * enters on the assistant's secure key card or under Settings → Connections → REST API.
 */
export const SIGNAL_PROVIDERS = {
  googlePlaces: {
    id: 'googlePlaces',
    name: 'Google Places',
    origin: PLACES_ORIGIN,
    baseUrl: PLACES_ORIGIN,
    requiredPaths: ['/v1/places:searchText'],
    authStyle: 'header',
    authName: 'X-Goog-Api-Key',
    purpose: PLACES_PURPOSE,
    optional: false,
  },
  millionVerifier: {
    id: 'millionVerifier',
    name: 'MillionVerifier',
    origin: MILLIONVERIFIER_ORIGIN,
    baseUrl: MILLIONVERIFIER_ORIGIN,
    requiredPaths: ['/api/v3/'],
    authStyle: 'query',
    authName: 'api',
    purpose: MILLIONVERIFIER_PURPOSE,
    optional: false,
  },
  apollo: {
    id: 'apollo',
    name: 'Apollo',
    origin: APOLLO_ORIGIN,
    baseUrl: APOLLO_ORIGIN,
    requiredPaths: ['/api/v1/mixed_people/api_search', '/api/v1/people/bulk_match'],
    authStyle: 'header',
    authName: 'x-api-key',
    purpose: APOLLO_PURPOSE,
    optional: true,
  },
  enrichment: {
    id: 'enrichment',
    name: 'Firmographic enrichment API',
    origin: null,
    baseUrl: null,
    requiredPaths: [],
    authStyle: 'bearer',
    authName: null,
    purpose: ENRICHMENT_PURPOSE,
    optional: true,
  },
} as const satisfies Record<string, ProviderConnectionSpec>

export type OriginApproval = 'approved' | 'pending' | 'rejected' | 'not_requested'

export type ProviderConnectionStatus = {
  id: ProviderConnectionSpec['id']
  name: string
  origin: string | null
  baseUrl: string | null
  authStyle: ProviderAuthStyle
  authName: string | null
  optional: boolean
  originRequested: boolean
  connectionGranted: boolean
  originApproved: boolean
  approval: OriginApproval
  ready: boolean
  nextStep: string | null
}

export function formatAuthDetails(spec: { baseUrl: string; authStyle: ProviderAuthStyle; authName: string | null }): string {
  if (spec.authStyle === 'header') {
    return `base URL ${spec.baseUrl}, auth style header, header name ${spec.authName}`
  }
  if (spec.authStyle === 'query') {
    return `base URL ${spec.baseUrl}, auth style query, parameter name ${spec.authName}`
  }
  return `base URL ${spec.baseUrl}, auth style bearer`
}

export function hostOf(origin: string): string {
  try {
    return new URL(origin).host
  } catch {
    return origin
  }
}

export function providerConnectStep(
  spec: {
    name: string
    origin: string
    baseUrl: string
    authStyle: ProviderAuthStyle
    authName: string | null
  },
  state: {
    originRequested: boolean
    connectionGranted: boolean
    originApproved: boolean
    basePathMismatch?: boolean
  },
  requestAction = 'configureLeadSourcing',
): string | null {
  const host = hostOf(spec.origin)
  const authDetails = formatAuthDetails(spec)
  if (!state.originRequested) {
    return `Connect ${spec.name}: first run ${requestAction} to request ${host}, then in the chat ask the assistant to connect it (it opens a secure key card), or Settings → Connections → REST API with ${authDetails}; then give it to Signals (its creator or an admin); then an admin approves ${host} under Admin → Outgoing requests.`
  }
  if (!state.connectionGranted) {
    const mismatchNote = state.basePathMismatch
      ? `The granted connection on ${host} does not cover all required ${spec.name} routes — `
      : ''
    return `Connect ${spec.name}: ${mismatchNote}in the chat ask the assistant to connect it (it opens a secure key card), or Settings → Connections → REST API with ${authDetails}; then give it to Signals (its creator or an admin)${state.originApproved ? '' : `; then an admin approves ${host} under Admin → Outgoing requests`}.`
  }
  if (!state.originApproved) {
    return `Approve ${spec.name}: an admin must approve ${host} for Signals under Admin → Outgoing requests.`
  }
  return null
}

function pathCoveredByBase(basePath: string, routePath: string): boolean {
  if (!basePath) return true
  const normalizedRoute = routePath.startsWith('/') ? routePath : `/${routePath}`
  return normalizedRoute === basePath || normalizedRoute.startsWith(`${basePath}/`)
}

/**
 * Selects the granted `http_api` account matching `origin` whose base path covers
 * EVERY route in `requiredPaths`. When multiple accounts qualify, prefers the most
 * specific base path (most path segments, then longest path), then the newest.
 */
export function selectHttpApiAccount(
  accounts: readonly ConnectorAccount[],
  origin: string,
  requiredPaths: readonly string[],
): ConnectorAccount | null {
  const candidates: Array<{
    account: ConnectorAccount
    segments: number
    length: number
    createdMs: number
    index: number
  }> = []

  accounts.forEach((account, index) => {
    if (!account.origins.includes(origin)) return
    let basePath = ''
    if (typeof account.baseUrl === 'string' && account.baseUrl.trim()) {
      let parsed: URL
      try {
        parsed = new URL(account.baseUrl)
      } catch {
        return
      }
      if (parsed.origin !== origin) return
      basePath = parsed.pathname.replace(/\/+$/, '')
    }
    if (!requiredPaths.every((route) => pathCoveredByBase(basePath, route))) return
    const segments = basePath ? basePath.split('/').filter(Boolean).length : 0
    const parsedCreated = typeof account.createdAt === 'string' ? Date.parse(account.createdAt) : Number.NaN
    candidates.push({
      account,
      segments,
      length: basePath.length,
      createdMs: Number.isFinite(parsedCreated) ? parsedCreated : Number.NEGATIVE_INFINITY,
      index,
    })
  })

  if (candidates.length === 0) return null
  candidates.sort((a, b) => {
    if (b.segments !== a.segments) return b.segments - a.segments
    if (b.length !== a.length) return b.length - a.length
    if (b.createdMs !== a.createdMs) return b.createdMs - a.createdMs
    return b.index - a.index
  })
  return candidates[0]!.account
}

export function selectProviderAccount(
  accounts: readonly ConnectorAccount[],
  spec: ProviderConnectionSpec,
  override?: { origin?: string | null; requiredPaths?: readonly string[] },
): ConnectorAccount | null {
  const origin = override?.origin !== undefined ? override.origin : spec.origin
  if (!origin) return null
  const requiredPaths = override?.requiredPaths !== undefined ? override.requiredPaths : spec.requiredPaths
  return selectHttpApiAccount(accounts, origin, requiredPaths)
}

export function buildProviderStatus(
  spec: ProviderConnectionSpec,
  input: {
    origin?: string | null
    baseUrl?: string | null
    requiredPaths?: readonly string[]
    origins: readonly { origin: string; status: string }[]
    accounts: readonly ConnectorAccount[]
    requestAction?: string
  },
): ProviderConnectionStatus {
  const origin = input.origin !== undefined ? input.origin : spec.origin
  const baseUrl = input.baseUrl !== undefined ? input.baseUrl : spec.baseUrl
  const requiredPaths = input.requiredPaths !== undefined ? input.requiredPaths : spec.requiredPaths
  if (!origin || !baseUrl) {
    return {
      id: spec.id,
      name: spec.name,
      origin: null,
      baseUrl: null,
      authStyle: spec.authStyle,
      authName: spec.authName,
      optional: spec.optional,
      originRequested: false,
      connectionGranted: false,
      originApproved: false,
      approval: 'not_requested',
      ready: false,
      nextStep: null,
    }
  }
  const matchedOrigin = input.origins.find((o) => o.origin === origin)
  const approval: OriginApproval =
    matchedOrigin?.status === 'approved' || matchedOrigin?.status === 'pending' || matchedOrigin?.status === 'rejected'
      ? matchedOrigin.status
      : 'not_requested'
  const originRequested = approval !== 'not_requested'
  const account = selectHttpApiAccount(input.accounts, origin, requiredPaths)
  const basePathMismatch = !account && input.accounts.some((a) => a.origins.includes(origin))
  const connectionGranted = Boolean(account)
  const originApproved = approval === 'approved'
  const ready = originRequested && connectionGranted && originApproved
  const nextStep = providerConnectStep(
    { name: spec.name, origin, baseUrl, authStyle: spec.authStyle, authName: spec.authName },
    { originRequested, connectionGranted, originApproved, basePathMismatch },
    input.requestAction ?? (spec.id === 'enrichment' ? 'configureSignals' : 'configureLeadSourcing'),
  )
  return {
    id: spec.id,
    name: spec.name,
    origin,
    baseUrl,
    authStyle: spec.authStyle,
    authName: spec.authName,
    optional: spec.optional,
    originRequested,
    connectionGranted,
    originApproved,
    approval,
    ready,
    nextStep,
  }
}

export async function listHttpApiAccounts(connectors: Pick<ConnectorsClient, 'accounts'> | undefined): Promise<ConnectorAccount[]> {
  if (!connectors) return []
  return connectors.accounts('http_api').catch(() => [])
}

export function findHttpApiAccount(
  accounts: readonly ConnectorAccount[],
  origin: string,
  requiredPaths: readonly string[] = [],
): ConnectorAccount | null {
  return selectHttpApiAccount(accounts, origin, requiredPaths)
}

export const SEARCH_PAGE_SIZE = 25
// Apollo serves at most 500 pages of a search.
export const SEARCH_LAST_PAGE = 500
// Apollo reveals at most 10 people per bulk call.
export const REVEAL_BATCH = 10
export const MILLIONVERIFIER_TIMEOUT_MS = 15_000
export const MILLIONVERIFIER_MAX_PER_TICK = 1

export type ConnectorHttp = Pick<ConnectorsClient, 'request'>

export type ProviderFailure = { ok: false; reason: 'key' | 'not_connected' | 'rate_limited' | 'credits' | 'unavailable'; status: number }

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

export function providerFailureFromHttp(status: number, body: string): ProviderFailure {
  if (status === 401 || status === 403) return { ok: false, reason: 'key', status }
  if (status === 429) return { ok: false, reason: 'rate_limited', status }
  if (status === 402 || /credit/i.test(body.slice(0, 500))) return { ok: false, reason: 'credits', status }
  return { ok: false, reason: 'unavailable', status }
}

export function failureFromConnectorError(err: unknown): ProviderFailure {
  if (err && typeof err === 'object') {
    const code = 'code' in err && typeof (err as { code?: unknown }).code === 'string' ? (err as { code: string }).code : null
    const status = 'status' in err && typeof (err as { status?: unknown }).status === 'number' ? (err as { status: number }).status : 0
    if (
      code === 'not_connected' ||
      code === 'conflict' ||
      code === 'forbidden' ||
      code === 'not_approved' ||
      status === 409 ||
      status === 403
    ) {
      return { ok: false, reason: 'not_connected', status: status || 409 }
    }
  }
  return { ok: false, reason: 'unavailable', status: 0 }
}

async function send(
  connectors: ConnectorHttp,
  accountId: string,
  request: Omit<ConnectorRequest, 'connector' | 'account'>,
): Promise<{ status: number; body: string } | ProviderFailure> {
  try {
    const res = await connectors.request({
      connector: 'http_api',
      account: accountId,
      ...request,
    })
    return { status: res.status, body: res.body }
  } catch (err) {
    return failureFromConnectorError(err)
  }
}

function apolloHeaders(): Record<string, string> {
  return { 'content-type': 'application/json', 'cache-control': 'no-cache' }
}

/** Apollo People API Search: free, answers who matches and whether Apollo holds an email, never the email itself. */
export async function searchPeople(
  connectors: ConnectorHttp,
  accountId: string,
  criteria: SearchCriteria,
  page: number,
): Promise<{ ok: true; people: FoundPerson[]; total: number } | ProviderFailure> {
  const body: Record<string, unknown> = { page, per_page: SEARCH_PAGE_SIZE }
  if (criteria.titles.length > 0) body.person_titles = criteria.titles
  if (criteria.seniorities.length > 0) body.person_seniorities = criteria.seniorities
  if (criteria.locations.length > 0) body.person_locations = criteria.locations
  if (criteria.industries.length > 0) body.organization_industries = criteria.industries.flatMap(industrySpellings)
  if (criteria.companySizes.length > 0) body.organization_num_employees_ranges = criteria.companySizes.map(employeeRange)

  const res = await send(connectors, accountId, {
    method: 'POST',
    url: `${APOLLO_ORIGIN}/api/v1/mixed_people/api_search`,
    headers: apolloHeaders(),
    body: JSON.stringify(body),
    timeoutMs: 20_000,
  })
  if ('ok' in res) return res
  if (res.status < 200 || res.status >= 300) return providerFailureFromHttp(res.status, res.body)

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
  connectors: ConnectorHttp,
  accountId: string,
  ids: readonly string[],
): Promise<{ ok: true; people: Map<string, RevealedPerson>; credits: number } | ProviderFailure> {
  const res = await send(connectors, accountId, {
    method: 'POST',
    url: `${APOLLO_ORIGIN}/api/v1/people/bulk_match?reveal_personal_emails=false&reveal_phone_number=false`,
    headers: apolloHeaders(),
    body: JSON.stringify({ details: ids.slice(0, REVEAL_BATCH).map((id) => ({ id })) }),
    timeoutMs: 25_000,
  })
  if ('ok' in res) return res
  if (res.status < 200 || res.status >= 300) return providerFailureFromHttp(res.status, res.body)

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

/**
 * Maps a parsed MillionVerifier v3 payload to EmailCheck.
 * Pure helper exported for unit testing.
 */
export function mapMillionVerifierResponse(raw: Record<string, unknown>, httpStatus = 200): EmailCheck {
  const result = (text(raw.result) ?? '').toLowerCase()
  const subresult = (text(raw.subresult) ?? '').toLowerCase().replace(/[^a-z0-9_:-]/g, '_').slice(0, 40)
  const errText = text(raw.error) ?? text(raw.subresult) ?? ''

  if (result === 'ok') return { ok: true, verdict: 'valid', detail: subresult ? `mv_${subresult}`.slice(0, 60) : 'mv_ok' }
  if (result === 'catch_all') return { ok: true, verdict: 'catch_all', detail: 'mv_catch_all' }
  if (result === 'invalid') return { ok: true, verdict: 'invalid', detail: subresult ? `mv_${subresult}`.slice(0, 60) : 'mv_invalid' }
  if (result === 'disposable') return { ok: true, verdict: 'invalid', detail: 'mv_disposable' }
  if (result === 'unknown') return { ok: true, verdict: 'unknown', detail: subresult ? `mv_${subresult}`.slice(0, 60) : 'mv_unknown' }
  if (result === 'error' || errText) {
    if (/invalid.*key|api.*key|unauthoriz/i.test(errText)) return { ok: false, reason: 'key', status: httpStatus }
    if (/credit|balance|exhaust/i.test(errText)) return { ok: false, reason: 'credits', status: httpStatus }
    if (/rate|too\s+many|429/i.test(errText)) return { ok: false, reason: 'rate_limited', status: 429 }
    return { ok: false, reason: 'unavailable', status: httpStatus }
  }
  return { ok: false, reason: 'unavailable', status: httpStatus }
}

/**
 * MillionVerifier real-time verification of one address.
 * The OS appends the reserved `api` query parameter from the granted `http_api` connection;
 * the app never puts `api=` into the URL.
 */
export async function checkEmail(connectors: ConnectorHttp, accountId: string, email: string): Promise<EmailCheck> {
  const res = await send(connectors, accountId, {
    method: 'GET',
    url: `${MILLIONVERIFIER_ORIGIN}/api/v3/?email=${encodeURIComponent(email)}&timeout=10`,
    headers: { accept: 'application/json' },
    timeoutMs: MILLIONVERIFIER_TIMEOUT_MS,
  })
  if ('ok' in res) return res
  // 3xx redirects are never followed on credentialed requests; treat as unavailable for retry.
  if (res.status >= 300 && res.status < 400) return { ok: false, reason: 'unavailable', status: res.status }
  if (res.status < 200 || res.status >= 300) return providerFailureFromHttp(res.status, res.body)

  return mapMillionVerifierResponse(parseBody(res.body), res.status)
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
