import sites from './watchtower-sites.json'
import type { Contents } from './item'
import { typed } from './item-types'
import { dateValid, parseExpiry } from './field-kinds'
import { passwordStrength } from './strength'

export const SOON_DAYS = 30
export const EXPIRY_IDS = ['expiry', 'expires', 'expiry_date']
export const ISSUES = ['weak', 'reused', 'unsecured', 'twoFactorAvailable', 'passkeyAvailable', 'weakBesidePasskey', 'expired', 'expiring', 'duplicates'] as const
export type Issue = (typeof ISSUES)[number]
export const ROW_ISSUES: Issue[] = ['weak', 'unsecured', 'twoFactorAvailable', 'passkeyAvailable', 'weakBesidePasskey', 'expired', 'expiring']
export type Found = { issue: Issue; link: string; date: string }
export type Watched<R> = { row: R; issue: Issue; link: string; date: string; count: number; group: number }
export type WatchView<R> = Record<Issue, Watched<R>[]> & { ignored: Watched<R>[] }

const PASSKEY_SITES = new Set(sites.passkeys.domains)
const TWO_FACTOR_SITES: Record<string, string> = sites.twoFactor.sites

export function siteHost(text: string): string | null {
  const trimmed = text.trim()
  if (!trimmed) return null
  let url: URL
  try { url = new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`) } catch { return null }
  if (!trimmed.includes('://') && (url.username || url.password)) return null
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  return url.hostname.replace(/\.+$/, '').toLowerCase() || null
}

export function hosts(content: Pick<Contents, 'url' | 'urls'>): string[] {
  return [...new Set([content.url, ...content.urls.map((link) => link.url)].map(siteHost).filter((host): host is string => !!host))]
}

export function listed<T>(host: string, find: (candidate: string) => T | undefined): T | undefined {
  let rest = host
  for (;;) {
    const found = find(rest)
    if (found !== undefined) return found
    const dot = rest.indexOf('.')
    if (dot < 0) return undefined
    const parent = rest.slice(dot + 1)
    if (!parent.includes('.')) return undefined
    rest = parent
  }
}

export const offersPasskeys = (content: Contents) => hosts(content).some((host) => listed(host, (candidate) => (PASSKEY_SITES.has(candidate) ? true : undefined)))
export const twoFactorSetup = (content: Contents): string | undefined => {
  for (const host of hosts(content)) {
    const found = listed(host, (candidate) => (Object.hasOwn(TWO_FACTOR_SITES, candidate) ? TWO_FACTOR_SITES[candidate] : undefined))
    if (found !== undefined) return found
  }
  return undefined
}
export const hasOneTimeCode = (content: Contents) => !!content.totp.trim() || typed(content).sections.some((section) => section.fields.some((field) => field.kind === 'otp' && !!field.value.trim()))
export const twoFactorAvailable = (content: Contents) => (content.kind === 'login' && !!content.password && !hasOneTimeCode(content) ? twoFactorSetup(content) : undefined)
const privateIpv4 = (a: number, b: number): boolean =>
  a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)

function localAddress(host: string | null): boolean {
  if (!host) return false
  if (host === 'localhost' || host.endsWith('.localhost') || host === '0.0.0.0' || host === '[::1]' || host === '[::]') return true
  const ipv4 = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host)
  if (ipv4) return privateIpv4(Number(ipv4[1]), Number(ipv4[2]))
  // URL.hostname serializes IPv6 literals in brackets, with IPv4-mapped
  // addresses rendered as two hexadecimal groups.
  const mapped = /^\[::ffff:([a-f0-9]{1,4}):[a-f0-9]{1,4}\]$/.exec(host)
  if (mapped) {
    const first = Number.parseInt(mapped[1]!, 16)
    return privateIpv4(first >>> 8, first & 255)
  }
  return /^\[(?:f[cd][a-f0-9]{2}|fe[89ab][a-f0-9]):/.test(host)
}

export const unsecured = (content: Contents) => [content.url, ...content.urls.map((link) => link.url)].some((url) =>
  url.trim().toLowerCase().startsWith('http://') && !localAddress(siteHost(url)))


export const days = (year: number, month: number, day: number) => Math.floor(Date.UTC(year, month - 1, day) / 86_400_000)
export const date = (count: number) => new Date(count * 86_400_000).toISOString().slice(0, 10)
export const today = () => Math.floor(Date.now() / 86_400_000)
export function parseDay(text: string): number | null {
  const trimmed = text.trim()
  return dateValid(trimmed) ? days(Number(trimmed.slice(0, 4)), Number(trimmed.slice(5, 7)), Number(trimmed.slice(8, 10))) : null
}

function lastDay(kind: string | undefined, value: string): number | null {
  if (kind === 'date') return parseDay(value)
  if (kind !== 'expiry') return null
  const expiry = parseExpiry(value)
  return expiry ? days(expiry.year, expiry.month + 1, 1) - 1 : null
}

export function expiry(content: Contents, now: number): { date: string; expired: boolean } | null {
  const ends = typed(content).sections.flatMap((section) => section.fields)
    .filter((field) => EXPIRY_IDS.includes(field.id ?? '') || field.expiryAlert === true)
    .map((field) => lastDay(field.kind, field.value))
    .filter((day): day is number => day !== null)
  if (!ends.length) return null
  const first = Math.min(...ends)
  return first <= now + SOON_DAYS ? { date: date(first), expired: first < now } : null
}

export function duplicateKey(content: Contents): string | null {
  const username = content.username.trim().toLowerCase()
  const host = content.kind === 'login' && username ? hosts(content)[0] : undefined
  return host ? `${host.replace(/^www\./, '')}\n${username}` : null
}

export function itemIssues(content: Contents, now: number): Found[] {
  const login = content.kind === 'login'
  const password = login ? content.password : ''
  const weak = !!password && passwordStrength(password).score < 2
  const passkey = login && !!content.passkey
  const found: Found[] = []
  const add = (issue: Issue, link = '', on = '') => found.push({ issue, link, date: on })
  if (weak) add('weak')
  if (login && unsecured(content)) add('unsecured')
  if (password && !passkey && offersPasskeys(content)) add('passkeyAvailable')
  if (weak && passkey) add('weakBesidePasskey')
  const setup = twoFactorAvailable(content)
  if (setup !== undefined) add('twoFactorAvailable', setup)
  const ends = expiry(content, now)
  if (ends) add(ends.expired ? 'expired' : 'expiring', '', ends.date)
  return found
}

export const ignoredAlerts = (content: Pick<Contents, 'ignoredAlerts'>): string[] => content.ignoredAlerts ?? []

export function watchtower<R>(rows: Array<{ row: R; content: Contents; title: string }>, now: number, locale: string): WatchView<R> {
  const view = Object.fromEntries([...ISSUES, 'ignored'].map((issue) => [issue, []])) as unknown as WatchView<R>
  const put = (content: Contents, watched: Watched<R>) => (ignoredAlerts(content).includes(watched.issue) ? view.ignored : view[watched.issue]).push(watched)
  for (const { row, content } of rows) {
    for (const found of itemIssues(content, now)) put(content, { row, ...found, count: 0, group: 0 })
  }
  const grouped = (issue: Issue, key: (content: Contents) => string | null) => {
    const keyed = rows.map((entry) => ({ entry, key: key(entry.content) }))
    const counts = new Map<string, number>()
    for (const { key: k } of keyed) if (k !== null) counts.set(k, (counts.get(k) ?? 0) + 1)
    const groups = new Map<string, number>()
    const shown = keyed.filter(({ key: k }) => k !== null && counts.get(k)! > 1)
      .sort((a, b) => order(a.entry.title, b.entry.title, locale))
    for (const { entry, key: k } of shown) {
      if (!ignoredAlerts(entry.content).includes(issue) && !groups.has(k!)) groups.set(k!, groups.size)
    }
    for (const { entry, key: k } of shown) put(entry.content, { row: entry.row, issue, link: '', date: '', count: counts.get(k!)!, group: groups.get(k!) ?? 0 })
    view[issue].sort((a, b) => a.group - b.group)
  }
  const titles = new Map(rows.map(({ row, title }) => [row, title]))
  const byTitle = (a: Watched<R>, b: Watched<R>) => order(titles.get(a.row) ?? '', titles.get(b.row) ?? '', locale)
  for (const issue of ROW_ISSUES) view[issue].sort(issue === 'expired' || issue === 'expiring' ? (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : byTitle(a, b)) : byTitle)
  grouped('reused', (content) => (content.kind === 'login' && content.password ? content.password : null))
  grouped('duplicates', duplicateKey)
  view.ignored.sort(byTitle)
  return view
}

const order = (a: string, b: string, locale: string) => a.localeCompare(b, locale, { sensitivity: 'base' })
