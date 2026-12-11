const DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const KEY_RE = /^[a-z][a-z0-9_-]{0,59}$/
const CURRENCY_RE = /^[A-Z]{3}$/
const CUSTOMER_NUMBER_RE = /^\d{1,30}$/
const LANGUAGE_RE = /^([a-zA-Z]{2,3})(?:-([a-zA-Z]{4}))?(?:-([a-zA-Z]{2}|\d{3}))?$/
const EXTERNAL_ID_SOURCE_RE = /^[a-z0-9_-]{1,40}$/
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/
const UUID_PART = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const UUID_RE = new RegExp(`^${UUID_PART}$`, 'i')
const CONTRACT_REF_RE = new RegExp(`^(?:[a-z0-9][a-z0-9-]*\\/)?[a-z][a-z0-9-]*@\\d+:${UUID_PART}:(${UUID_PART})$`, 'i')

/**
 * The record id an input names: the id itself from OpenCRM's own screens, or
 * the record part of a ref from a contract call (`<contract>:<appId>:<recordId>`,
 * optionally namespaced). Only a contract action's `target` arrives translated;
 * other ref inputs arrive as global refs. The caller checks that the record exists here.
 */
export function ownId(value: string | null | undefined): string | null {
  if (!value) return null
  if (UUID_RE.test(value)) return value.toLowerCase()
  return CONTRACT_REF_RE.exec(value)?.[1]?.toLowerCase() ?? null
}

export function cleanText(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

export function normalizeNameKey(raw: unknown): string | null {
  const s = cleanText(raw)
  if (!s) return null
  return s.replace(/\s+/g, ' ').toLowerCase()
}

export function normalizeLinkedinKey(raw: unknown): string | null {
  const url = normalizeUrl(raw)
  if (!url) return null
  try {
    const parsed = new URL(url)
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
    const path = parsed.pathname.replace(/\/+$/, '').toLowerCase()
    return `${host}${path}`
  } catch {
    return null
  }
}

export function normalizeCustomerNumber(raw: unknown): string | null {
  const s = cleanText(raw)
  if (!s || !CUSTOMER_NUMBER_RE.test(s)) return null
  return s
}

export function normalizeDomain(raw: unknown): string | null {
  const s = cleanText(raw)
  if (!s) return null
  let host = s.toLowerCase()
  host = host.replace(/^https?:\/\//, '')
  host = host.split('/')[0] ?? host
  host = host.split('?')[0] ?? host
  host = host.split('#')[0] ?? host
  host = host.split(':')[0] ?? host
  host = host.replace(/^www\./, '').replace(/\.$/, '')
  return DOMAIN_RE.test(host) ? host : null
}

export function normalizeEmail(raw: unknown): string | null {
  const s = cleanText(raw)?.toLowerCase()
  if (!s || s.length > 320 || !EMAIL_RE.test(s)) return null
  return s
}

export function normalizePhone(raw: unknown): string | null {
  const s = cleanText(raw)
  if (!s) return null
  const leadingPlus = s.startsWith('+')
  const digits = s.replace(/\D/g, '')
  if (digits.length < 5 || digits.length > 20) return null
  return `${leadingPlus ? '+' : ''}${digits}`
}

export function normalizeUrl(raw: unknown): string | null {
  const s = cleanText(raw)
  if (!s) return null
  try {
    const parsed = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return parsed.toString()
  } catch {
    return null
  }
}

export function normalizeKey(raw: unknown): string | null {
  const s = cleanText(raw)?.toLowerCase()
  if (!s || !KEY_RE.test(s)) return null
  return s
}

export function normalizeCurrency(raw: unknown): string | null {
  const s = cleanText(raw)?.toUpperCase()
  if (!s || !CURRENCY_RE.test(s)) return null
  return s
}

export function normalizeCountry(raw: unknown): string | null {
  const s = cleanText(raw)?.toUpperCase()
  if (!s || s.length > 10) return null
  return s
}

export function normalizeLanguage(raw: unknown): string | null {
  const s = cleanText(raw)
  if (!s || s.length > 35) return null
  const match = LANGUAGE_RE.exec(s)
  if (!match) return null
  const lang = match[1]!.toLowerCase()
  const script = match[2] ? `${match[2][0]!.toUpperCase()}${match[2].slice(1).toLowerCase()}` : null
  const region = match[3] ? match[3].toUpperCase() : null
  return [lang, script, region].filter(Boolean).join('-')
}

export function normalizeExternalId(raw: unknown): string | null {
  const s = cleanText(raw)
  if (!s) return null
  const sep = s.indexOf(':')
  if (sep <= 0) return null
  const source = s.slice(0, sep).trim().toLowerCase()
  const id = s.slice(sep + 1).trim()
  if (!EXTERNAL_ID_SOURCE_RE.test(source)) return null
  if (id.length < 1 || id.length > 200 || CONTROL_CHAR_RE.test(id)) return null
  return `${source}:${id}`
}

export function derivePersonName(name: unknown, givenName?: unknown, familyName?: unknown): string | null {
  const explicit = cleanText(name)
  if (explicit) return explicit
  const parts = [cleanText(givenName), cleanText(familyName)].filter((p): p is string => p !== null)
  return parts.length ? cleanText(parts.join(' ')) : null
}

export function uniqueStrings(items: readonly (string | null | undefined)[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of items) {
    if (!item || seen.has(item)) continue
    seen.add(item)
    out.push(item)
  }
  return out
}

export function updateLocks(existing: readonly string[] | null | undefined, cleared: readonly string[], filled: readonly string[]): string[] {
  const set = new Set(existing ?? [])
  for (const field of cleared) set.add(field)
  for (const field of filled) set.delete(field)
  return [...set].sort()
}
