export function slugify(title: string): string {
  return title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
}

export function normalizeAlias(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

// A page is one record of at most 64 KB with its title, summary and aliases.
export const MAX_PAGE_BODY_CHARS = 50_000
export const MAX_PAGE_CHARS = 1_000_000
const MAX_PAGE_BODY_BYTES = 54_000
const utf8 = new TextEncoder()

export function bodyFits(body: string): boolean {
  return body.length <= MAX_PAGE_BODY_CHARS && utf8.encode(JSON.stringify(body)).length <= MAX_PAGE_BODY_BYTES
}

export function fitBody(body: string): string {
  if (bodyFits(body)) return body
  let fit = 0
  let over = Math.min(body.length, MAX_PAGE_BODY_CHARS + 1)
  while (over - fit > 1) {
    const mid = (fit + over) >> 1
    if (bodyFits(body.slice(0, mid))) fit = mid
    else over = mid
  }
  const last = body.charCodeAt(fit - 1)
  return body.slice(0, last >= 0xd800 && last <= 0xdbff ? fit - 1 : fit)
}

export function stripComments(body: string): string {
  return body.replace(/<!--[\s\S]*?-->/g, '').trim()
}

export function snippetSummary(body: string, title: string): string {
  const first = body
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .find((p) => p.length > 0 && !p.startsWith('#'))
  const cut = first ? first.replace(/<!--[\s\S]*?-->/g, '').trim().slice(0, 280) : title
  const last = cut.charCodeAt(cut.length - 1)
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut
}

export type WikiLink = { slug: string; display?: string }

/** `[[slug]]` and `[[slug|display]]`, first occurrence of each slug. Only slugs as `slugify` makes them count. */
export function parseWikiLinks(markdown: string): WikiLink[] {
  const seen = new Map<string, WikiLink>()
  for (const m of (markdown ?? '').matchAll(/\[\[([a-z0-9-]+)(?:\\?\|([^\]\n]+))?\]\]/g)) {
    const slug = m[1]
    if (!slug || seen.has(slug)) continue
    const display = m[2]?.trim().replace(/\\([!-/:-@[-`{-~])/g, '$1')
    seen.set(slug, display ? { slug, display } : { slug })
  }
  return [...seen.values()]
}

/** A revert writes `revert_to:<n>` as its change, so the history can show what it went back to. */
export const REVERT_PREFIX = 'revert_to:'

export async function mapLimited<T, R>(items: readonly T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = []
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await run(items[i]!)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return out
}
