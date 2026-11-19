// Pure page logic: slugs, sections, wikilinks, provenance markers and the
// normalization of ingest decisions. No data access here.

export const MAX_CONTRIBUTION_CHARS = 12_000
export const MIN_CAPTURE_CHARS = 80
export const PAGE_MATCH_TOP_K = 12
export const SEMANTIC_QUERY_CHARS = 600
export const SECTION_HEADING_FALLBACK = 'Notes'
export const CANDIDATE_BODY_PER_PAGE_CHARS = 4_000
export const CANDIDATE_BODY_TOTAL_CHARS = 16_000
export const MAX_ALIASES = 32
export const SUMMARY_REGEN_GROWTH_RATIO = 1.5
export const CONSOLIDATE_MAX_SHRINK_RATIO = 0.4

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

export function mergeAliases(existing: string[], incoming: string[]): string[] {
  const seen = new Set(existing.map(normalizeAlias))
  const out = [...existing]
  for (const candidate of incoming) {
    const norm = normalizeAlias(candidate)
    if (!norm || seen.has(norm)) continue
    seen.add(norm)
    out.push(candidate.trim())
    if (out.length >= MAX_ALIASES) break
  }
  return out
}

export function contributionTitle(kind: string, title: string | null | undefined): string {
  const trimmed = (title ?? '').trim().slice(0, 200)
  return trimmed || `${kind.replace(/_/g, ' ')} contribution`
}

export type CaptureEvaluation = { accepted: boolean; reason: string }

/**
 * The only gates at the door: empty, raw connector context, obvious secrets,
 * and trivially short passive captures. Nothing is refused for its topic.
 */
export function evaluateCapture(args: { sourceKind: string; content: string; metadata?: Record<string, unknown> | null }): CaptureEvaluation {
  const content = args.content.trim()
  if (!content) return { accepted: false, reason: 'empty_content' }
  if (args.metadata?.connectorSourced === true) return { accepted: false, reason: 'connector_raw_context_not_public' }
  if (/\b(password|api[ -]?key|secret[_ -]?key|bearer\s+[a-z0-9]|ssn|iban\s*[a-z0-9]{6,})\b/i.test(content)) {
    return { accepted: false, reason: 'sensitive_pattern_detected' }
  }
  if (args.sourceKind === 'decision_record' || args.sourceKind === 'manual_correction' || args.sourceKind === 'document') {
    return { accepted: true, reason: 'explicit_knowledge_event' }
  }
  if (content.length < MIN_CAPTURE_CHARS) return { accepted: false, reason: 'too_short' }
  return { accepted: true, reason: 'substantive_output' }
}

export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

type SectionBlock = { heading: string; body: string }

function parseSections(body: string): SectionBlock[] {
  if (!body.trim()) return []
  const sections: SectionBlock[] = []
  let current: SectionBlock | null = null
  for (const line of body.split('\n')) {
    const match = line.match(/^##\s+(.+?)\s*$/)
    if (match) {
      if (current) sections.push(current)
      current = { heading: match[1]!.trim(), body: '' }
      continue
    }
    if (!current) current = { heading: '', body: '' }
    current.body += (current.body ? '\n' : '') + line
  }
  if (current) sections.push(current)
  return sections
}

function renderSections(sections: SectionBlock[]): string {
  return sections
    .map((section) => {
      const body = section.body.trim()
      if (!section.heading) return body
      return body ? `## ${section.heading}\n\n${body}` : `## ${section.heading}`
    })
    .filter((s) => s.length > 0)
    .join('\n\n')
}

const sameHeading = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'accent' }) === 0

// ---------------------------------------------------------------------------
// Full pages
// ---------------------------------------------------------------------------

// A page is one record of at most 64 KB with its title, summary and aliases.
export const MAX_PAGE_BODY_CHARS = 50_000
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

/** A full page ends with a line linking the page it continues on. */
export function withContinuation(body: string, slug: string): string {
  return `${body.trimEnd()}\n\n→ [[${slug}]]`
}

export function continuedOn(body: string): string | null {
  const lines = [...body.matchAll(/^→ \[\[([a-z0-9-]+)\]\]$/gm)]
  return lines.at(-1)?.[1] ?? null
}

/** The title of the next page a page continues on: `Title (2)`, `Title (3)`, ... */
export function continuationTitle(title: string, n: number): string {
  return `${title.replace(/ \(\d+\)$/, '')} (${n})`
}

/**
 * A body too long for one page as parts that each fit with a continuation
 * line: cut between sections, a section too long between paragraphs, a
 * paragraph too long by length.
 */
export function splitBody(body: string): string[] {
  const fits = (s: string) => bodyFits(withContinuation(s, 'x'.repeat(80)))
  const pieces: string[] = []
  for (const section of parseSections(body)) {
    const rendered = renderSections([section])
    if (fits(rendered)) {
      pieces.push(rendered)
      continue
    }
    for (const paragraph of rendered.split(/\n{2,}/)) {
      if (fits(paragraph)) pieces.push(paragraph)
      else for (let i = 0; i < paragraph.length; i += MAX_PAGE_BODY_CHARS / 4) pieces.push(paragraph.slice(i, i + MAX_PAGE_BODY_CHARS / 4))
    }
  }
  const parts: string[] = []
  let current = ''
  for (const piece of pieces) {
    const next = current ? `${current}\n\n${piece}` : piece
    if (fits(next)) current = next
    else {
      if (current) parts.push(current)
      current = piece
    }
  }
  if (current) parts.push(current)
  return parts
}

/** Appends `block` to the H2 section `heading`, creating the section when it is missing. */
export function upsertSection(body: string, heading: string, block: string): string {
  const clean = heading.trim()
  const sections = parseSections(body)
  const at = sections.findIndex((s) => sameHeading(s.heading, clean))
  if (at === -1) sections.push({ heading: clean, body: block })
  else {
    const existing = sections[at]!.body.trim()
    sections[at] = { heading: clean, body: existing ? `${existing}\n\n${block}` : block }
  }
  return renderSections(sections)
}

/** Replaces the body of the H2 section `heading`; a missing section is added. */
export function replaceSection(body: string, heading: string, block: string): string {
  const clean = heading.trim()
  const sections = parseSections(body)
  const at = sections.findIndex((s) => sameHeading(s.heading, clean))
  if (at === -1) sections.push({ heading: clean, body: block })
  else sections[at] = { heading: clean, body: block }
  return renderSections(sections)
}

// ---------------------------------------------------------------------------
// Provenance markers, summaries, wikilinks
// ---------------------------------------------------------------------------

export function annotate(markdown: string, contributionId: string): string {
  const trimmed = markdown.trim()
  return trimmed ? `${trimmed}\n<!-- contrib:${contributionId} -->` : ''
}

export function contributionIdsIn(body: string): string[] {
  const ids = new Set<string>()
  for (const m of body.matchAll(/<!--\s*contrib:([0-9a-f-]{36})\s*-->/gi)) if (m[1]) ids.add(m[1])
  return [...ids]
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

export function shouldRegenerateSummary(newBodyLength: number, summaryBodyLength: number): boolean {
  if (newBodyLength <= 0) return false
  if (summaryBodyLength === 0) return true
  return newBodyLength >= summaryBodyLength * SUMMARY_REGEN_GROWTH_RATIO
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

export function revertedTo(changeSummary: string | null | undefined): number | null {
  if (!changeSummary?.startsWith(REVERT_PREFIX)) return null
  const n = parseInt(changeSummary.slice(REVERT_PREFIX.length).trim(), 10)
  return Number.isFinite(n) ? n : null
}

export function stripFence(text: string): string {
  const trimmed = text.trim()
  const m = trimmed.match(/^```(?:markdown|md)?\s*\n?([\s\S]*?)\n?\s*```\s*$/)
  return m ? m[1]!.trim() : trimmed
}

// ---------------------------------------------------------------------------
// Ingest decisions
// ---------------------------------------------------------------------------

export type CandidatePage = { id: string; slug: string; title: string; summary: string; body: string; aliases: string[]; similarity: number | null }

export type IngestAction = 'insert' | 'rewrite_section' | 'skip_redundant' | 'merge_pages'

export type RawDecision = {
  action?: unknown
  targetPageSlug?: unknown
  newPageTitle?: unknown
  sectionHeading?: unknown
  markdown?: unknown
  sectionRewrite?: unknown
  redundantReason?: unknown
  mergeFromSlugs?: unknown
  mergedBody?: unknown
  aliases?: unknown
}

export type IngestDecision = {
  action: IngestAction
  targetPageSlug: string | null
  newPageTitle?: string
  sectionHeading: string
  markdown?: string
  sectionRewrite?: string
  redundantReason?: string
  mergeFromSlugs?: string[]
  mergedBody?: string
  aliases?: string[]
}

export type Demotion = {
  proposedAction: 'insert' | 'rewrite_section'
  proposedTitle: string | null
  proposedTargetSlug: string | null
  resolvedTargetSlug: string
  reason: 'title-token' | 'content-mention'
  matchedNeedle?: string
}

/** Distinctive title tokens: lowercase, accents folded, at least three characters. */
export function titleTokens(s: string): string[] {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3)
}

export function asciiFold(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * A proposed new page whose title holds every distinctive token of an
 * existing candidate and more is an aspect of that candidate: it belongs on
 * the candidate's page. Candidates with fewer than five distinctive
 * characters never match.
 */
export function entityForAspectTitle(newPageTitle: string, candidates: CandidatePage[]): CandidatePage | null {
  const newTokens = titleTokens(newPageTitle)
  if (!newTokens.length) return null
  const newSet = new Set(newTokens)
  const ranked = [...candidates].sort((a, b) => titleTokens(b.title).length - titleTokens(a.title).length)
  for (const candidate of ranked) {
    const tokens = titleTokens(candidate.title)
    if (!tokens.length || tokens.join('').length < 5) continue
    if (!tokens.every((t) => newSet.has(t))) continue
    if (!newTokens.some((t) => !tokens.includes(t))) continue
    return candidate
  }
  return null
}

/** Markdown naming a candidate's title or alias verbatim (folded, at least five characters) belongs on that page; the longest name wins. */
export function entityForAspectContent(markdown: string, candidates: CandidatePage[]): { candidate: CandidatePage; needle: string } | null {
  if (!markdown.trim()) return null
  const haystack = asciiFold(markdown)
  let best: { candidate: CandidatePage; needle: string } | null = null
  for (const candidate of candidates) {
    for (const needle of [candidate.title, ...candidate.aliases].map(asciiFold).filter((s) => s.length >= 5)) {
      if (haystack.includes(needle) && (!best || needle.length > best.needle.length)) best = { candidate, needle }
    }
  }
  return best
}

const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/**
 * Turns what the model proposed into decisions that are safe to apply: only
 * candidate slugs, no sibling pages for an aspect of an existing subject, at
 * most four page changes and one merge per contribution.
 */
export function normalizeDecisions(raw: RawDecision[], candidates: CandidatePage[], demotions: Demotion[] = []): IngestDecision[] {
  const slugs = new Set(candidates.map((c) => c.slug))
  const out: IngestDecision[] = []
  for (const d of raw.slice(0, 16)) {
    if (!d || typeof d !== 'object') continue
    const rawAction = typeof d.action === 'string' ? d.action : 'insert'
    const action: IngestAction = rawAction === 'rewrite_section' || rawAction === 'skip_redundant' || rawAction === 'merge_pages' ? rawAction : 'insert'
    const slug = typeof d.targetPageSlug === 'string' ? d.targetPageSlug.trim() : null
    const safeSlug = slug && slugs.has(slug) ? slug : null
    const heading = text(d.sectionHeading, 120) || SECTION_HEADING_FALLBACK
    const aliases = Array.isArray(d.aliases)
      ? d.aliases.filter((a): a is string => typeof a === 'string' && a.trim().length > 0).map((a) => a.trim().slice(0, 120)).slice(0, 6)
      : undefined
    const proposedTitle = text(d.newPageTitle, 180) || null

    if (action === 'insert') {
      const md = text(d.markdown, Number.MAX_SAFE_INTEGER)
      if (!md) continue
      let resolved = safeSlug
      if (!resolved && proposedTitle) {
        const byTitle = entityForAspectTitle(proposedTitle, candidates)
        if (byTitle) {
          resolved = byTitle.slug
          demotions.push({ proposedAction: 'insert', proposedTitle, proposedTargetSlug: slug, resolvedTargetSlug: byTitle.slug, reason: 'title-token' })
        }
      }
      if (!resolved) {
        const byContent = entityForAspectContent(md, candidates)
        if (byContent) {
          resolved = byContent.candidate.slug
          demotions.push({ proposedAction: 'insert', proposedTitle, proposedTargetSlug: slug, resolvedTargetSlug: resolved, reason: 'content-mention', matchedNeedle: byContent.needle })
        }
      }
      out.push({
        action: 'insert',
        targetPageSlug: resolved,
        ...(resolved ? {} : { newPageTitle: proposedTitle ?? 'Untitled' }),
        sectionHeading: heading,
        markdown: md.slice(0, 4_000),
        ...(aliases ? { aliases } : {}),
      })
      continue
    }

    if (action === 'rewrite_section') {
      const rewrite = text(d.sectionRewrite, Number.MAX_SAFE_INTEGER)
      if (!rewrite) continue
      if (!safeSlug) {
        const byTitle = proposedTitle ? entityForAspectTitle(proposedTitle, candidates) : null
        const byContent = byTitle ? null : entityForAspectContent(rewrite, candidates)
        const resolved = byTitle ?? byContent?.candidate ?? null
        if (resolved) {
          demotions.push({
            proposedAction: 'rewrite_section',
            proposedTitle,
            proposedTargetSlug: slug,
            resolvedTargetSlug: resolved.slug,
            reason: byTitle ? 'title-token' : 'content-mention',
            ...(byContent ? { matchedNeedle: byContent.needle } : {}),
          })
        }
        out.push({
          action: 'insert',
          targetPageSlug: resolved?.slug ?? null,
          ...(resolved ? {} : { newPageTitle: proposedTitle ?? 'Untitled' }),
          sectionHeading: heading,
          markdown: rewrite.slice(0, 4_000),
          ...(aliases ? { aliases } : {}),
        })
        continue
      }
      out.push({ action: 'rewrite_section', targetPageSlug: safeSlug, sectionHeading: heading, sectionRewrite: rewrite.slice(0, 6_000), ...(aliases ? { aliases } : {}) })
      continue
    }

    if (action === 'merge_pages') {
      if (!safeSlug) continue
      const merged = text(d.mergedBody, Number.MAX_SAFE_INTEGER)
      if (!merged) continue
      const rawSources = Array.isArray(d.mergeFromSlugs) ? d.mergeFromSlugs : []
      const sources = [
        ...new Set(
          rawSources
            .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
            .map((s) => s.trim())
            .filter((s) => slugs.has(s) && s !== safeSlug),
        ),
      ]
      if (!sources.length) continue
      out.push({ action: 'merge_pages', targetPageSlug: safeSlug, sectionHeading: heading, mergeFromSlugs: sources, mergedBody: merged.slice(0, 24_000), ...(aliases ? { aliases } : {}) })
      continue
    }

    if (!safeSlug) continue
    out.push({
      action: 'skip_redundant',
      targetPageSlug: safeSlug,
      sectionHeading: heading,
      redundantReason: text(d.redundantReason, 240) || 'Already on the page.',
      ...(aliases ? { aliases } : {}),
    })
  }
  let mutating = 0
  let merges = 0
  return out.filter((d) => {
    if (d.action === 'skip_redundant') return true
    if (d.action === 'merge_pages') {
      merges += 1
      mutating += 1
      return merges <= 1 && mutating <= 4
    }
    mutating += 1
    return mutating <= 4
  })
}
