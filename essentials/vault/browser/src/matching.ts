import { parse as parseDomain } from 'tldts'
import type { Contents, FillRule } from '../../src/item'
import { website } from './website'

export type ServiceKind = 'domain' | 'url'
export type Site = { secure: boolean; host: string; port: number; domain: string | null }

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/

function registrable(host: string): string | null {
  const found = parseDomain(host, { allowPrivateDomains: true, extractHostname: false })
  return found.domain && (found.isIcann || found.isPrivate) ? found.domain : null
}

function fromUrl(url: URL): Site | null {
  const secure = url.protocol === 'https:' ? true : url.protocol === 'http:' ? false : null
  if (secure === null) return null
  const host = url.hostname.replace(/\.+$/, '').toLowerCase()
  if (!host) return null
  const ip = host.startsWith('[') || IPV4.test(host)
  return { secure, host, port: url.port ? Number(url.port) : secure ? 443 : 80, domain: ip ? null : registrable(host) }
}

function parseUrl(text: string): URL | null {
  try {
    return new URL(text)
  } catch {
    return null
  }
}

// Display only. Matching and saved origins keep their own port handling.
export function siteLabel(url: string): string | null {
  return parseUrl(url)?.hostname || null
}

export function savedFillDestination(contents: Pick<Contents, 'kind' | 'url' | 'urls' | 'urlMatch' | 'username' | 'password'>): URL | null {
  if (contents.kind !== 'login' || !(contents.username || contents.password)) return null
  for (const [raw, rule] of [[contents.url, contents.urlMatch], ...contents.urls.map((link) => [link.url, link.match] as const)] as const) {
    if (rule === 'never') continue
    const target = website(raw)
    if (target) return target
  }
  return null
}

export function site(input: string): Site | null {
  const text = input.trim()
  if (!text) return null
  if (text.includes('://')) {
    const url = parseUrl(text)
    return url ? fromUrl(url) : null
  }
  const url = parseUrl(`https://${text}`)
  if (!url || url.username || url.password) return null
  return fromUrl(url)
}

export function service(kind: ServiceKind, identifier: string): Site | null {
  if (kind === 'domain') {
    if (identifier.includes('://') || identifier.includes('/')) return null
    const found = site(identifier)
    return found?.secure ? found : null
  }
  return identifier.includes('://') ? site(identifier) : null
}

export function matches(item: Site, page: Site): boolean {
  if (item.secure !== page.secure) return false
  if (item.domain && page.domain) return item.domain === page.domain
  return item.host === page.host && item.port === page.port
}

const same = (a: Site, b: Site) => a.secure === b.secure && a.host === b.host && a.port === b.port && a.domain === b.domain

function ruled(text: string, rule: FillRule | undefined): Site | null {
  if (rule === 'never') return null
  const found = site(text)
  return found && rule === 'host' ? { ...found, domain: null } : found
}

export function sites(contents: Pick<Contents, 'url' | 'urls' | 'urlMatch'>): Site[] {
  const found: Site[] = []
  for (const [text, rule] of [[contents.url, contents.urlMatch], ...contents.urls.map((link) => [link.url, link.match] as const)] as const) {
    const s = ruled(text, rule)
    if (s && !found.some((f) => same(f, s))) found.push(s)
  }
  return found
}

export function fits(contents: Pick<Contents, 'kind' | 'url' | 'urls' | 'urlMatch'>, pages: Site[]): boolean {
  return contents.kind === 'login' && sites(contents).some((item) => pages.some((page) => matches(item, page)))
}
