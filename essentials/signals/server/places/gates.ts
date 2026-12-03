import type { NormalizedPlace } from './client'

export const PLATFORM_DOMAINS = [
  'facebook.com',
  'instagram.com',
  'linktr.ee',
  'google.com',
  'wa.me',
  'whatsapp.com',
  'linkedin.com',
  'tiktok.com',
  'youtube.com',
  'x.com',
  'twitter.com',
  'yelp.com',
] as const

export type PlaceGateFailureReason = 'closed' | 'no_website' | 'platform_domain' | 'blocked'

export type PlaceGateResult =
  | { pass: true; domain: string }
  | { pass: false; reason: PlaceGateFailureReason; domain: string | null }

export type PlaceBlocklist = {
  domains?: readonly string[]
  placeTypes?: readonly string[]
}

export type DomainCheckResponse =
  | { status: 'ok'; result: { eligible: boolean; reason: string | null } }
  | { status: 'none' }
  | { status: 'error' }

export type DomainCheckDecision =
  | { decision: 'pass' }
  | { decision: 'drop'; dropReason: 'already_in_pipeline' | 'cooldown' | 'contacted_90d' | 'blocked' | 'suppressed' }
  | { decision: 'hold'; reason: 'check_unavailable' }

export function normalizeHost(host: string): string {
  return host
    .trim()
    .toLowerCase()
    .replace(/^www\./, '')
    .replace(/\.$/, '')
}

const MULTI_PART_PUBLIC_SUFFIXES = new Set([
  'co.uk',
  'org.uk',
  'ac.uk',
  'gov.uk',
  'com.au',
  'net.au',
  'org.au',
  'co.nz',
  'com.br',
  'com.mx',
  'com.tr',
  'co.jp',
  'co.kr',
  'co.za',
  'com.sg',
  'com.pl',
  'net.pl',
  'org.pl',
  'com.es',
  'nom.es',
  'org.es',
  'co.at',
  'or.at',
  'co.in',
  'com.ar',
])

/**
 * Shared hosting / multi-tenant suffixes treated as private suffixes:
 * different subdomains belong to unrelated businesses, so only the exact host
 * counts as the same business.
 */
export const SHARED_HOSTING_SUFFIXES = [
  'github.io',
  'wixsite.com',
  'wix.com',
  'business.site',
  'jimdosite.com',
  'jimdofree.com',
  'webnode.page',
  'squarespace.com',
  'wordpress.com',
  'blogspot.com',
  'netlify.app',
  'vercel.app',
  'pages.dev',
  'myshopify.com',
  'weebly.com',
  'site123.me',
  'strikingly.com',
  'mystrikingly.com',
  'carrd.co',
  'webflow.io',
  'framer.website',
  'framer.app',
  'godaddysites.com',
  'hubspotpagebuilder.com',
  'ueniweb.com',
  'onepage.website',
  'odoo.com',
  'square.site',
  'ionos.de',
  'web.app',
  'firebaseapp.com',
  'herokuapp.com',
  'azurewebsites.net',
  'wpengine.com',
] as const

const SHARED_HOSTING_SUFFIX_SET = new Set<string>(SHARED_HOSTING_SUFFIXES)

export function isSharedHostingDomain(host: string): boolean {
  const normalized = normalizeHost(host)
  if (!normalized) return false
  for (const suffix of SHARED_HOSTING_SUFFIX_SET) {
    if (normalized === suffix || normalized.endsWith(`.${suffix}`)) return true
  }
  return false
}

/**
 * Computes the registrable domain (eTLD+1) for a public host so `www.` and same-business
 * subdomains match while redirects to another company's domain are detected.
 * Under shared hosting suffixes, returns the exact normalized host so unrelated tenants
 * on the same hosting suffix never match each other.
 */
export function registrableDomain(host: string): string {
  const normalized = normalizeHost(host)
  if (!normalized) return ''
  if (isSharedHostingDomain(normalized)) return normalized
  const parts = normalized.split('.').filter(Boolean)
  if (parts.length <= 2) return normalized
  const lastTwo = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`
  if (MULTI_PART_PUBLIC_SUFFIXES.has(lastTwo) && parts.length >= 3) {
    return `${parts[parts.length - 3]}.${lastTwo}`
  }
  return lastTwo
}

/** True when two public domains belong to the same business (exact host under shared hosting suffixes; same registrable domain otherwise). */
export function isSameBusinessDomain(expectedDomain: string, finalDomain: string): boolean {
  const normA = normalizeHost(expectedDomain)
  const normB = normalizeHost(finalDomain)
  if (!normA || !normB) return false
  if (isSharedHostingDomain(normA) || isSharedHostingDomain(normB)) {
    return normA === normB
  }
  const a = registrableDomain(normA)
  const b = registrableDomain(normB)
  return Boolean(a && b && a === b)
}

/** Extracts a bare public hostname from a URL string, stripping `www.`. */
export function domainFromUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim()
  if (!trimmed) return null
  try {
    const parsed = new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    const host = normalizeHost(parsed.hostname)
    if (!host || !host.includes('.') || isBlockedHost(host)) return null
    return host
  } catch {
    return null
  }
}

/** True when the domain belongs to a social or directory platform rather than the business itself. */
export function isPlatformDomain(domain: string): boolean {
  const normalized = normalizeHost(domain)
  return PLATFORM_DOMAINS.some(
    (platform) => normalized === platform || normalized.endsWith(`.${platform}`),
  )
}

/** Refuses loopback, private, link-local, and internal-suffix hosts. */
export function isBlockedHost(hostname: string): boolean {
  const host = hostname
    .toLowerCase()
    .replace(/\.$/, '')
    .replace(/^\[|\]$/g, '')
  if (!host) return true
  if (host === 'localhost' || /\.(?:localhost|local|internal)$/.test(host)) return true
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])]
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    )
  }
  if (host.includes(':')) {
    return host === '::1' || host === '::' || /^(?:fc|fd|fe[89ab])/.test(host)
  }
  return false
}

/** Extracts the city name from a formatted street address when possible. */
export function cityFromAddress(address: string | null): string | null {
  if (!address) return null
  const parts = address
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
  for (const part of parts) {
    const match = part.match(/\b\d{4,6}\s+(.+)$/)
    if (match?.[1]) return match[1].trim()
  }
  return parts.length >= 2 ? parts[parts.length - 2]! : null
}

/**
 * Evaluates deterministic per-place gates in required order:
 * 1. business operational
 * 2. has valid public website
 * 3. not a platform domain (facebook, instagram, linktr.ee, ...)
 * 4. not blocked by domain or place type
 */
export function evaluatePlaceGates(
  place: Pick<NormalizedPlace, 'businessStatus' | 'websiteUri' | 'primaryType' | 'placeTypes'>,
  blocklist: PlaceBlocklist = {},
): PlaceGateResult {
  if (place.businessStatus !== 'OPERATIONAL') {
    return { pass: false, reason: 'closed', domain: null }
  }
  if (!place.websiteUri) {
    return { pass: false, reason: 'no_website', domain: null }
  }
  const domain = domainFromUrl(place.websiteUri)
  if (!domain) {
    return { pass: false, reason: 'no_website', domain: null }
  }
  if (isPlatformDomain(domain)) {
    return { pass: false, reason: 'platform_domain', domain }
  }

  const blockedDomains = new Set((blocklist.domains ?? []).map(normalizeHost).filter(Boolean))
  if (blockedDomains.has(domain) || [...blockedDomains].some((b) => domain.endsWith(`.${b}`))) {
    return { pass: false, reason: 'blocked', domain }
  }

  const blockedTypes = (blocklist.placeTypes ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean)
  if (blockedTypes.length > 0) {
    const candidateTypes = [
      ...(place.primaryType ? [place.primaryType.toLowerCase()] : []),
      ...place.placeTypes.map((t) => t.toLowerCase()),
    ]
    if (candidateTypes.some((ct) => blockedTypes.some((bt) => ct === bt || ct.includes(bt)))) {
      return { pass: false, reason: 'blocked', domain }
    }
  }

  return { pass: true, domain }
}

/**
 * Interprets the answer from W0's `lead@1.checkDomain`.
 * If Pipeline is unavailable (`none`) or errored, the candidate is HELD, never passed.
 */
export function evaluateDomainCheck(response: DomainCheckResponse): DomainCheckDecision {
  if (response.status !== 'ok') {
    return { decision: 'hold', reason: 'check_unavailable' }
  }
  if (response.result.eligible === true) {
    return { decision: 'pass' }
  }
  switch (response.result.reason) {
    case 'in_pipeline':
      return { decision: 'drop', dropReason: 'already_in_pipeline' }
    case 'cooldown':
      return { decision: 'drop', dropReason: 'cooldown' }
    case 'contacted_90d':
      return { decision: 'drop', dropReason: 'contacted_90d' }
    case 'blocked':
      return { decision: 'drop', dropReason: 'blocked' }
    case 'suppressed':
      return { decision: 'drop', dropReason: 'suppressed' }
    default:
      return { decision: 'hold', reason: 'check_unavailable' }
  }
}

export type IcpGateInput = {
  employees: number | null
  country: string | null
  industry?: string | null
}

export type IcpGateAudience = {
  companySize: readonly string[]
  geography: readonly string[]
}

export type IcpGateResult = {
  pass: boolean
  reason?: string
  failedCheck?: 'size' | 'geo' | 'industry'
}

export function parseRange(raw: string): { min: number; max: number } | null {
  const cleaned = raw.replace(/\s+/g, '')
  let m = cleaned.match(/^(\d+),(\d+)$/)
  if (m) return { min: Number(m[1]), max: Number(m[2]) }
  m = cleaned.match(/^(\d+),$/)
  if (m) return { min: Number(m[1]), max: 100_000_000 }
  m = cleaned.match(/^(\d+)-(\d+)$/)
  if (m) return { min: Number(m[1]), max: Number(m[2]) }
  m = cleaned.match(/^(\d+)\+$/)
  if (m) return { min: Number(m[1]), max: 100_000_000 }
  return null
}

/** Deterministic ICP gate ported from Jordan; lenient when optional data is missing. */
export function passesIcp(
  org: IcpGateInput,
  audience: IcpGateAudience,
  industryBlocklist: readonly string[] = [],
): IcpGateResult {
  if (audience.companySize.length > 0 && org.employees !== null) {
    const matched = audience.companySize.some((band) => {
      const range = parseRange(band)
      return range !== null && org.employees! >= range.min && org.employees! <= range.max
    })
    if (!matched) {
      return { pass: false, reason: `size mismatch (${org.employees})`, failedCheck: 'size' }
    }
  }

  if (audience.geography.length > 0 && org.country) {
    const haystack = org.country.toLowerCase()
    const matched = audience.geography.some((g) => haystack.includes(g.toLowerCase()))
    if (!matched) {
      return { pass: false, reason: `geo mismatch (${org.country})`, failedCheck: 'geo' }
    }
  }

  if (org.industry && industryBlocklist.length > 0) {
    const haystack = org.industry.toLowerCase()
    const match = industryBlocklist.find((entry) => {
      const needle = entry.trim().toLowerCase()
      return needle.length > 0 && haystack.includes(needle)
    })
    if (match) {
      return { pass: false, reason: `industry blocked (${org.industry})`, failedCheck: 'industry' }
    }
  }

  return { pass: true }
}

export type ScorableCompany = {
  domain?: string | null
  websiteUrl?: string | null
  linkedinUrl?: string | null
  employees?: number | null
  shortDescription?: string | null
  industry?: string | null
  city?: string | null
  country?: string | null
  foundedYear?: number | null
  technologies?: readonly string[] | null
  keywords?: readonly string[] | null
}

/** Deterministic 0–100 company score ported from Jordan. */
export function scoreCompany(
  org: ScorableCompany,
  opts?: { targetBands?: readonly string[] },
): number {
  let score = 0
  if (org.domain || org.websiteUrl) score += 25
  if (org.linkedinUrl) score += 15

  const employees = org.employees ?? null
  if (employees !== null) {
    const targetRanges = opts?.targetBands?.length
      ? opts.targetBands.map(parseRange).filter((r): r is { min: number; max: number } => r !== null)
      : []
    if (targetRanges.length > 0) {
      const inBand = targetRanges.some((r) => employees >= r.min && employees <= r.max)
      if (inBand) {
        score += 20
      } else {
        const overallMin = Math.min(...targetRanges.map((r) => r.min))
        const overallMax = Math.max(...targetRanges.map((r) => r.max))
        if (employees >= Math.floor(overallMin / 2) && employees <= overallMax * 2) score += 10
      }
    } else if (employees >= 5 && employees <= 500) {
      score += 20
    } else if (employees > 500 && employees <= 5000) {
      score += 10
    } else if (employees >= 1 && employees < 5) {
      score += 5
    }
  }

  if (org.shortDescription && org.shortDescription.trim().length > 40) score += 15
  if (org.city || org.country) score += 5
  if (org.industry) score += 5
  const meta = (org.keywords?.length ?? 0) + (org.technologies?.length ?? 0)
  if (meta >= 5) score += 10
  else if (meta >= 1) score += 5
  if (org.foundedYear) score += 5

  return Math.max(0, Math.min(100, score))
}
