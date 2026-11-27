import { OpenBaseError, type ActionContext } from '@openbase/app-sdk/server'
import type { RecordOf } from '@openbase/app-sdk'
import app, { MODEL, SOURCE_KINDS, type contributions, type history, type sources, type topics } from '../openbase.app'
import {
  annotate,
  bodyFits,
  CONSOLIDATE_MAX_SHRINK_RATIO,
  continuationTitle,
  continuedOn,
  contributionIdsIn,
  contributionTitle,
  evaluateCapture,
  fitBody,
  MAX_CONTRIBUTION_CHARS,
  mergeAliases,
  normalizeAlias,
  normalizeDecisions,
  PAGE_MATCH_TOP_K,
  parseWikiLinks,
  replaceSection,
  REVERT_PREFIX,
  revertedTo,
  SEMANTIC_QUERY_CHARS,
  sha256,
  shouldRegenerateSummary,
  slugify,
  snippetSummary,
  stripComments,
  stripFence,
  upsertSection,
  withContinuation,
  type CandidatePage,
  type Demotion,
  type IngestDecision,
  type RawDecision,
} from './wiki'
import {
  consolidationPrompts,
  digestPrompts,
  DIGEST_MAX_INPUT_CHARS,
  DIGEST_MAX_PAGE_CONTENT_CHARS,
  DIGEST_MAX_PAGES,
  DIGEST_MIN_INPUT_CHARS,
  IDENTITY_CARD_MAX_CHARS,
  candidateViews,
  identityCardPrompts,
  ingestPrompts,
} from './prompts'

export type Ctx = ActionContext<(typeof app)['collections']>
export type SourceKind = (typeof SOURCE_KINDS)[number]
type PageRecord = RecordOf<typeof topics>
type RevisionRecord = RecordOf<typeof history>
type ContributionRecord = RecordOf<typeof contributions>
type SourceRecord = RecordOf<typeof sources>
type RevisionKind = RevisionRecord['kind']
type ActorKind = RevisionRecord['actorKind']

export type PageState = {
  id: string
  slug: string
  title: string
  summary: string
  body: string
  aliases: string[]
  status: 'active' | 'archived'
  summaryBodyLength: number
  version: number
  shared: boolean
  privateOf: string[]
}

export function pageState(r: PageRecord): PageState {
  return {
    id: r.id,
    slug: r.slug,
    title: r.title,
    summary: r.summary ?? '',
    body: r.body ?? '',
    aliases: Array.isArray(r.aliases) ? r.aliases.filter((a): a is string => typeof a === 'string') : [],
    status: r.status,
    summaryBodyLength: r.summaryBodyLength ?? 0,
    version: r.version,
    shared: r.shared === true,
    privateOf: r.privateOf ?? [],
  }
}

export const isConflict = (err: unknown) => err instanceof OpenBaseError && err.status === 409

export const notFound = (what: string) => new OpenBaseError(404, 'not_found', `${what} not found`)
export const refused = (code: string, message: string) => new OpenBaseError(409, 'conflict', message, [code])

export const forbidden = (message: string) => new OpenBaseError(403, 'forbidden', message)

export const blankPage = (title: string, slug: string) => ({
  title,
  slug,
  summary: '',
  body: '',
  aliases: [title],
  status: 'active' as const,
  summaryBodyLength: 0,
})

export const slugsFor = (base: string) => [base, ...Array.from({ length: 3 }, () => `${base.slice(0, 75)}-${crypto.randomUUID().slice(0, 4)}`)]

export async function canWrite(ctx: Ctx, id: string): Promise<boolean> {
  return (await ctx.db.collection('topics').can(id)).write
}

export async function requireChange(ctx: Ctx, page: PageState): Promise<void> {
  if (!(await canWrite(ctx, page.id))) throw forbidden('You may not change this page')
}

export type Scope = { kind: 'shared' } | { kind: 'private'; person: string }

const inScope = (scope: Scope, page: PageState) => (scope.kind === 'shared' ? page.shared : !page.shared && page.privateOf.includes(scope.person))

const scopeFields = (scope: Scope) =>
  scope.kind === 'shared' ? { shared: true, privateOf: [], visibility: 'shared' as const } : { shared: false, privateOf: [scope.person], visibility: 'private' as const }

export async function scopeOf(ctx: Ctx, of: { metadata?: Record<string, unknown> | null; adminVisible?: boolean | null }): Promise<Scope> {
  const pageId = typeof of.metadata?.pageId === 'string' ? of.metadata.pageId : null
  if (pageId) {
    const target = await pageById(ctx, pageId)
    if (!target) throw refused('page_gone', 'The page this was aimed at no longer exists in this Brain, so it is not sorted in')
    return target.shared ? { kind: 'shared' } : { kind: 'private', person: target.privateOf[0] ?? ctx.user.id }
  }
  return of.metadata?.private === true || of.adminVisible === false ? { kind: 'private', person: ctx.user.id } : { kind: 'shared' }
}

// ---------------------------------------------------------------------------
// Pages and revisions
// ---------------------------------------------------------------------------

export async function pageById(ctx: Ctx, id: string): Promise<PageState | null> {
  const r = await ctx.db.collection('topics').get(id)
  return r ? pageState(r) : null
}

export async function pageBySlug(ctx: Ctx, slug: string): Promise<PageState | null> {
  if (!slug) return null
  const [r] = await ctx.db.collection('topics').list({ where: { slug }, limit: 1 })
  return r ? pageState(r) : null
}

/** A slug, a `.md` path or a title the model passed, as the slug it means. */
export function cleanSlug(raw: string): string {
  return slugify(raw.replace(/\.md$/, '').replace(/^pages\//, ''))
}

export type RevisionArgs = { kind: RevisionKind; actorKind: ActorKind; actor: string | null; contribution: string | null; source?: SourceKind | null; changeSummary: string }

/**
 * Keeps the page as it was before a change; every revision can be restored.
 * Revision 0 is the creation; every later one is numbered by the page
 * version the change replaced, which no other change can replace too.
 */
export async function snapshot(ctx: Ctx, page: PageState, number: number, args: RevisionArgs): Promise<void> {
  await ctx.db.collection('history').insert({
    topic: page.id,
    number,
    kind: args.kind,
    actorKind: args.actorKind,
    actor: args.actor,
    contribution: args.contribution,
    source: args.source ?? null,
    title: page.title,
    summary: page.summary,
    body: fitBody(page.body),
    changeSummary: args.changeSummary.slice(0, 500),
  })
}

/** The links collection mirrors the [[slug]] links of active pages. */
async function syncLinks(ctx: Ctx, pageId: string, body: string, active: boolean): Promise<void> {
  const col = ctx.db.collection('topicLinks')
  const want = new Set(active ? parseWikiLinks(body).map((l) => l.slug) : [])
  const have = await col.list({ where: { topic: pageId }, limit: 500 })
  for (const link of have) {
    if (want.has(link.target)) want.delete(link.target)
    else await col.delete(link.id)
  }
  for (const target of want) {
    await col.insert({ topic: pageId, target }).catch((err: unknown) => {
      if (!isConflict(err)) throw err
    })
  }
}

type PagePatch = Partial<Pick<PageState, 'title' | 'summary' | 'body' | 'aliases' | 'status' | 'summaryBodyLength'>>

/** Writes over exactly the state `page` holds; a page someone changed meanwhile answers 409. */
async function writePage(ctx: Ctx, page: PageState, patch: PagePatch): Promise<PageState> {
  const updated = pageState(await ctx.db.collection('topics').update(page.id, patch, { expectedVersion: page.version }))
  if (patch.body !== undefined || patch.status !== undefined) await syncLinks(ctx, updated.id, updated.body, updated.status === 'active')
  return updated
}

/** A change and its revision, written over the state it was computed from, then kept as that state's revision. */
export async function commit(ctx: Ctx, page: PageState, patch: PagePatch, revision: RevisionArgs): Promise<{ page: PageState; revision: number }> {
  const updated = await writePage(ctx, page, patch)
  await snapshot(ctx, page, page.version, revision)
  return { page: updated, revision: page.version }
}

type Change = { patch: PagePatch; revision: RevisionArgs } | null

/**
 * Changes a page the ingest decided on. Ingests run side by side, so when
 * another one changed the page meanwhile, the change is computed again from
 * the page as it left it; nothing written is overwritten. `revision` null:
 * the change found nothing to do.
 */
async function changePage(ctx: Ctx, start: PageState, change: (page: PageState) => Promise<Change>): Promise<{ page: PageState; revision: number | null } | null> {
  let page: PageState | null = start
  for (let attempt = 0; page; attempt++) {
    const next = await change(page)
    if (!next) return { page, revision: null }
    try {
      return await commit(ctx, page, next.patch, next.revision)
    } catch (err) {
      if (!isConflict(err) || attempt >= 4) throw err
    }
    page = await pageById(ctx, page.id)
  }
  return null
}

/** Three to four sentences on what the page is about; the first paragraph when the model fails. */
async function identityCard(ctx: Ctx, title: string, body: string): Promise<string> {
  if (!body.trim()) return title
  const { system, user } = identityCardPrompts({ title, body })
  try {
    const res = await ctx.ai.text({ model: MODEL, system, prompt: user, temperature: 0.2, maxTokens: 300 })
    return res.text.trim().slice(0, IDENTITY_CARD_MAX_CHARS) || snippetSummary(body, title)
  } catch {
    return snippetSummary(body, title)
  }
}

async function summaryFor(ctx: Ctx, title: string, newBody: string, current: { summary: string; summaryBodyLength: number }): Promise<{ summary: string; summaryBodyLength: number }> {
  if (!shouldRegenerateSummary(newBody.length, current.summaryBodyLength)) return { summary: current.summary, summaryBodyLength: current.summaryBodyLength }
  return { summary: await identityCard(ctx, title, newBody), summaryBodyLength: newBody.length }
}

/**
 * The page for a title: its slug is the topic key, so a title whose slug
 * exists lands on that page (an archived one comes back) instead of a sibling.
 */
async function createPage(ctx: Ctx, args: { title: string; scope: Scope; actor: string | null; contribution: string | null; source?: SourceKind | null }): Promise<PageState> {
  const base = slugify(args.title) || crypto.randomUUID().slice(0, 8)
  const col = ctx.db.collection('topics')
  const revision = (changeSummary: string): RevisionArgs => ({
    kind: 'create',
    actorKind: args.contribution ? 'llm_ingest' : 'user',
    actor: args.actor,
    contribution: args.contribution,
    source: args.source,
    changeSummary,
  })
  const usable = async (p: PageState) => inScope(args.scope, p) && (await canWrite(ctx, p.id))
  const known = [await pageBySlug(ctx, base), ...(await col.list({ where: { title: args.title }, limit: 20 })).map(pageState)]
  for (const p of known) {
    if (!p || !(await usable(p))) continue
    if (p.status === 'active') return p
    try {
      return await restorePage(ctx, p, revision(`Re-activated archived page "${p.title}"`))
    } catch (err) {
      if (!isConflict(err)) throw err
    }
  }
  for (const slug of slugsFor(base)) {
    try {
      const created = pageState(await col.insert({ ...blankPage(args.title, slug), ...scopeFields(args.scope) }))
      await snapshot(ctx, created, 0, revision(`Created "${args.title}"`))
      return created
    } catch (err) {
      if (!isConflict(err)) throw err
    }
    const raced = await pageBySlug(ctx, slug)
    if (raced && raced.status === 'active' && (await usable(raced))) return raced
  }
  throw refused('no_place', `No page could be made for "${args.title}"`)
}

export async function restorePage(ctx: Ctx, page: PageState, revision: RevisionArgs): Promise<PageState> {
  if (page.status === 'active') throw refused('not_archived', 'The page is not archived')
  await requireChange(ctx, page)
  return (await commit(ctx, page, { status: 'active' }, revision)).page
}

export async function trashPage(ctx: Ctx, page: PageState, revision: RevisionArgs): Promise<{ page: PageState; revision: number }> {
  if (page.status !== 'active') throw refused('already_archived', 'The page is already archived')
  await requireChange(ctx, page)
  return commit(ctx, page, { status: 'archived' }, revision)
}

// ---------------------------------------------------------------------------
// Capture
// ---------------------------------------------------------------------------

export type CaptureInput = {
  sourceKind: SourceKind
  sourceRef?: string | null
  conversation?: string | null
  message?: string | null
  title?: string | null
  content: string
  provenance?: Record<string, unknown> | null
  metadata?: Record<string, unknown> | null
  explicit?: boolean
}

export type CaptureResult = { id: string; created: boolean } | { id: null; declined: string }

/**
 * Keeps knowledge to be sorted onto pages; the ingest trigger picks it up.
 * `explicit` (a person asked for it) skips the gates. The same content from
 * the same source and person is kept once.
 */
export async function capture(ctx: Ctx, input: CaptureInput): Promise<CaptureResult> {
  const content = input.content.trim()
  if (!content) return { id: null, declined: 'empty_content' }
  const connector = input.metadata?.connectorSourced === true || input.provenance?.connectorSourced === true
  const evaluation = evaluateCapture({ sourceKind: input.sourceKind, content, metadata: connector ? { connectorSourced: true } : input.metadata })
  if (!evaluation.accepted && !input.explicit) return { id: null, declined: evaluation.reason }

  const truncated = content.slice(0, MAX_CONTRIBUTION_CHARS)
  const scope = await scopeOf(ctx, { metadata: input.metadata })
  const contentHash = await sha256([input.sourceKind, input.sourceRef ?? '', ctx.user.id, ...(scope.kind === 'private' ? ['private'] : []), truncated].join('\n'))
  const col = ctx.db.collection('contributions')
  const find = async () => (await col.list({ where: { contentHash }, limit: 1 }))[0] ?? null
  const existing = await find()
  if (existing) return { id: existing.id, created: false }
  try {
    const created = await col.insert({
      sourceKind: input.sourceKind,
      sourceRef: input.sourceRef ?? null,
      conversation: input.conversation ?? null,
      message: input.message ?? null,
      title: contributionTitle(input.sourceKind, input.title),
      content: truncated,
      contentHash,
      provenance: {
        ...(input.conversation ? { conversation: input.conversation } : {}),
        sourceKind: input.sourceKind,
        ...(input.sourceRef ? { sourceRef: input.sourceRef } : {}),
        captureReason: evaluation.reason,
        ...(input.explicit ? { explicit: true } : {}),
        ...(input.provenance ?? {}),
      },
      metadata: input.metadata ?? null,
      explicit: Boolean(input.explicit),
      status: 'pending',
      capturedBy: ctx.user.id,
      adminVisible: scope.kind === 'shared',
    })
    return { id: created.id, created: true }
  } catch (err) {
    if (!isConflict(err)) throw err
    const raced = await find()
    if (raced) return { id: raced.id, created: false }
    throw err
  }
}

// ---------------------------------------------------------------------------
// Ingest
// ---------------------------------------------------------------------------

async function candidatePages(ctx: Ctx, contribution: ContributionRecord, scope: Scope): Promise<CandidatePage[]> {
  const col = ctx.db.collection('topics')
  const query = `${contribution.title}\n\n${contribution.content.slice(0, SEMANTIC_QUERY_CHARS)}`
  const out = new Map<string, CandidatePage>()
  const states = new Map<string, PageState>()
  const add = (r: PageRecord, similarity: number | null) => {
    if (r.status !== 'active' || out.has(r.id)) return
    const p = pageState(r)
    states.set(p.id, p)
    out.set(r.id, { id: p.id, slug: p.slug, title: p.title, summary: p.summary, body: p.body, aliases: p.aliases, similarity })
  }
  const hits = await col.search({ semantic: query, where: { status: 'active' }, limit: PAGE_MATCH_TOP_K })
  for (const hit of hits.items) add(hit.record, Math.min(1, hit.score))
  if (out.size < PAGE_MATCH_TOP_K) {
    for (const r of await col.list({ where: { status: 'active' }, orderBy: { field: 'updatedAt', direction: 'desc' }, limit: PAGE_MATCH_TOP_K })) {
      if (out.size >= PAGE_MATCH_TOP_K) break
      add(r, null)
    }
  }
  // A page whose slug is the contribution's own topic key, and the page a
  // correction names, are always candidates, however the search ranked them.
  const hinted = [await pageBySlug(ctx, slugify(contribution.title))]
  const target = typeof contribution.metadata?.pageId === 'string' ? contribution.metadata.pageId : null
  if (target) hinted.push(await pageById(ctx, target))
  for (const p of hinted) {
    if (!p || p.status !== 'active' || out.has(p.id)) continue
    states.set(p.id, p)
    out.set(p.id, { ...p, similarity: null })
  }
  const kept = await Promise.all(
    [...out.values()].map(async (c) => {
      const state = states.get(c.id)
      if (!state || !inScope(scope, state) || !(await canWrite(ctx, c.id))) return null
      return c
    }),
  )
  return kept.filter((c): c is CandidatePage => c !== null)
}

type Extraction = { raw: RawDecision[]; normalized: IngestDecision[]; demotions: Demotion[]; fallback?: { reason: string; attempts: number } }

async function extractDecisions(ctx: Ctx, contribution: ContributionRecord, candidates: CandidatePage[]): Promise<Extraction> {
  const { system, user } = ingestPrompts({ content: contribution.content, sourceKind: contribution.sourceKind, candidates })
  try {
    const res = await ctx.ai.text({ model: MODEL, system, prompt: user, output: 'json', temperature: 0.1, maxTokens: 4_000 })
    const envelope = (res.json ?? {}) as { decisions?: unknown }
    const raw = Array.isArray(envelope.decisions) ? (envelope.decisions as RawDecision[]) : []
    const demotions: Demotion[] = []
    return { raw, normalized: normalizeDecisions(raw, candidates, demotions), demotions }
  } catch (err) {
    // No guessing a page from the contribution's title: it stays failed until someone runs it again.
    return { raw: [], normalized: [], demotions: [], fallback: { reason: err instanceof Error ? err.message.slice(0, 300) : 'failed', attempts: 1 } }
  }
}

type ApplyArgs = { contribution: ContributionRecord; scope: Scope; shown: Map<string, string> }

async function applyDecision(ctx: Ctx, decision: IngestDecision, { contribution, scope, shown }: ApplyArgs): Promise<string[]> {
  const actor = contribution.capturedBy ?? null
  const source = contribution.sourceKind
  if (decision.action === 'skip_redundant') {
    const page = decision.targetPageSlug ? await pageBySlug(ctx, decision.targetPageSlug) : null
    return page ? [page.id] : []
  }
  if (decision.action === 'merge_pages') return mergePages(ctx, decision, contribution, shown)

  let target = decision.targetPageSlug ? await pageBySlug(ctx, decision.targetPageSlug) : null
  if (!target && decision.newPageTitle) target = await createPage(ctx, { title: decision.newPageTitle, scope, actor, contribution: contribution.id, source })
  if (!target) return []
  const rewrite = decision.action === 'rewrite_section'
  const block = annotate(rewrite ? decision.sectionRewrite ?? '' : decision.markdown ?? '', contribution.id)
  if (!block) return []
  const touched: string[] = []
  for (let hop = 0; target && hop < MAX_CONTINUATIONS; hop++) {
    let full = false
    const changed = await changePage(ctx, target, async (page) => {
      const body = rewrite ? replaceSection(page.body, decision.sectionHeading, block) : upsertSection(page.body, decision.sectionHeading, block)
      if (!bodyFits(body)) {
        full = true
        return null
      }
      const summary = await summaryFor(ctx, page.title, body, page)
      return {
        patch: { ...summary, body, aliases: mergeAliases(page.aliases, decision.aliases ?? []) },
        revision: {
          kind: rewrite ? 'correction' : 'ingest',
          actorKind: 'llm_ingest',
          actor,
          contribution: contribution.id,
          source,
          changeSummary: rewrite
            ? `Rewrote §${decision.sectionHeading} to reconcile (${page.body.length} → ${body.length} chars)`
            : `Updated §${decision.sectionHeading} from ${page.body.length} chars`,
        },
      }
    })
    if (!changed) break
    if (!full) return [...touched, changed.page.id]
    touched.push(changed.page.id)
    target = await continuation(ctx, changed.page, { scope, actor, contribution: contribution.id, source })
  }
  return touched
}

const MAX_CONTINUATIONS = 20

/**
 * The page a full page continues on, created and linked from the full page
 * on first need. A link to a page that is gone or archived is replaced.
 */
async function continuation(ctx: Ctx, full: PageState, args: { scope: Scope; actor: string | null; contribution: string; source: SourceKind }): Promise<PageState | null> {
  const linked = continuedOn(full.body)
  const existing = linked ? await pageBySlug(ctx, linked) : null
  if (existing?.status === 'active' && inScope(args.scope, existing) && (await canWrite(ctx, existing.id))) return existing
  let next: PageState | null = null
  for (let n = 2; !next && n < 2 + MAX_CONTINUATIONS; n++) {
    const title = continuationTitle(full.title, n)
    const slug = slugify(title)
    if (!slug || slug === full.slug) continue
    try {
      next = pageState(await ctx.db.collection('topics').insert({ ...blankPage(title, slug), ...scopeFields(args.scope) }))
    } catch (err) {
      if (!isConflict(err)) throw err
    }
  }
  if (!next) return null
  await snapshot(ctx, next, 0, { kind: 'create', actorKind: 'llm_ingest', actor: args.actor, contribution: args.contribution, source: args.source, changeSummary: `Continues "${full.title}"` })
  const slug = next.slug
  await changePage(ctx, full, async (page) =>
    continuedOn(page.body) === slug
      ? null
      : {
          patch: { body: withContinuation(page.body, slug) },
          revision: { kind: 'ingest', actorKind: 'llm_ingest', actor: args.actor, contribution: args.contribution, source: args.source, changeSummary: `Continued on ${slug}` },
        },
  )
  return next
}

/** Folds sibling pages into the target: the target is rewritten, each source archived, both with a revision. */
async function mergePages(ctx: Ctx, decision: IngestDecision, contribution: ContributionRecord, shown: Map<string, string>): Promise<string[]> {
  const target = decision.targetPageSlug ? await pageBySlug(ctx, decision.targetPageSlug) : null
  if (!target) return []
  const asShown = (p: PageState) => p.body === shown.get(p.id)
  const sources: PageState[] = []
  for (const slug of decision.mergeFromSlugs ?? []) {
    if (slug === target.slug) continue
    const src = await pageBySlug(ctx, slug)
    if (src && src.status === 'active' && src.shared === target.shared && src.privateOf.join() === target.privateOf.join() && asShown(src)) sources.push(src)
  }
  if (!sources.length || !asShown(target)) return [target.id]
  const actor = contribution.capturedBy ?? null
  const source = contribution.sourceKind
  const body = annotate(decision.mergedBody ?? '', contribution.id)
  const merged = await changePage(ctx, target, async (page) => page.body !== shown.get(page.id) ? null : ({
    patch: {
      ...(await summaryFor(ctx, page.title, body, { summary: page.summary, summaryBodyLength: 0 })),
      body,
      aliases: mergeAliases(page.aliases, sources.flatMap((s) => [s.title, ...s.aliases]).concat(decision.aliases ?? [])),
    },
    revision: {
      kind: 'correction',
      actorKind: 'llm_ingest',
      actor,
      contribution: contribution.id,
      source,
      changeSummary: `Merged ${sources.length} page(s) into ${page.slug}: ${sources.map((s) => s.slug).join(', ')}`,
    },
  }))
  if (!merged) return []
  if (merged.revision === null) return [target.id]
  for (const src of sources) {
    await changePage(ctx, src, async (page) =>
      page.status === 'active'
        ? { patch: { status: 'archived' }, revision: { kind: 'retract', actorKind: 'llm_ingest', actor, contribution: contribution.id, source, changeSummary: `Merged into ${target.slug}` } }
        : null,
    )
  }
  return [target.id, ...sources.map((s) => s.id)]
}

const clip = (v: unknown): unknown => {
  if (typeof v === 'string') return v.length > 500 ? `${v.slice(0, 500)}…` : v
  if (Array.isArray(v)) return v.slice(0, 16).map(clip)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clip(x)]))
  return v
}

export type IngestResult = { status: ContributionRecord['status']; decisions: number; pagesTouched: number; redundant: number; demotions: number; consolidationsApplied: number }

/**
 * Sorts one contribution onto pages: candidates by meaning plus the slug
 * hint, one model call for the decisions, the decisions applied, the source
 * file attached, then every touched page consolidated once.
 */
export async function ingest(ctx: Ctx, contributionId: string): Promise<IngestResult | null> {
  const col = ctx.db.collection('contributions')
  const contribution = await col.get(contributionId)
  if (!contribution || contribution.status === 'retracted') return null
  try {
    const scope = await scopeOf(ctx, contribution)
    if (scope.kind !== 'shared' && contribution.adminVisible !== false) await col.update(contribution.id, { adminVisible: false })
    const candidates = await candidatePages(ctx, contribution, scope)
    const whole = new Set(candidateViews(candidates).flatMap((view) => (view.whole ? [view.id] : [])))
    const shown = new Map(candidates.flatMap((c) => (whole.has(c.id) ? [[c.id, c.body] as const] : [])))
    const extraction = await extractDecisions(ctx, contribution, candidates)
    const touched = new Set<string>()
    const redundant: { pageSlug: string; sectionHeading: string; reason: string }[] = []
    let mutating = 0
    for (const decision of extraction.normalized) {
      if (decision.action === 'skip_redundant') {
        redundant.push({ pageSlug: decision.targetPageSlug ?? '', sectionHeading: decision.sectionHeading, reason: decision.redundantReason ?? 'Already on the page.' })
        continue
      }
      mutating += 1
      for (const id of await applyDecision(ctx, decision, { contribution, scope, shown })) touched.add(id)
    }

    const file = typeof contribution.metadata?.file === 'string' ? contribution.metadata.file : null
    if (file && touched.size) {
      const name = typeof contribution.metadata?.fileName === 'string' ? contribution.metadata.fileName.slice(0, 300) : file
      for (const page of touched) {
        await ctx.db
          .collection('sources')
          .insert({ topic: page, file, name, contribution: contribution.id })
          .catch((err: unknown) => {
            if (!isConflict(err)) throw err
          })
      }
    }

    // Pages created by this very contribution have nothing to consolidate yet.
    const consolidations: { pageId: string; outcome: Record<string, unknown> }[] = []
    for (const pageId of touched) {
      const revisionCount = await ctx.db.collection('history').count({ topic: pageId })
      if (revisionCount <= 2) {
        consolidations.push({ pageId, outcome: { ok: false, reason: 'page_empty' } })
        continue
      }
      const page = await pageById(ctx, pageId)
      const result = page && page.status === 'active' ? await consolidatePage(ctx, page, null) : ({ ok: false, reason: 'page_archived' } as const)
      consolidations.push({
        pageId,
        outcome: result.ok ? { ok: true, changed: result.changed, bytesBefore: result.bytesBefore, bytesAfter: result.bytesAfter, revisionNumber: result.revisionNumber } : result,
      })
    }

    const status: IngestResult['status'] = extraction.fallback ? 'failed' : extraction.normalized.length > 0 && mutating === 0 ? 'redundant' : 'processed'
    await col.update(contribution.id, {
      status,
      audit: {
        candidateSlugs: candidates.map((c) => c.slug),
        raw: clip(extraction.raw),
        normalized: clip(extraction.normalized),
        demotions: extraction.demotions,
        fallback: extraction.fallback ?? null,
        consolidations,
        ...(redundant.length ? { redundant } : {}),
        processedAt: new Date().toISOString(),
      },
    })
    return {
      status,
      decisions: extraction.normalized.length,
      pagesTouched: touched.size,
      redundant: redundant.length,
      demotions: extraction.demotions.length,
      consolidationsApplied: consolidations.filter((c) => c.outcome.ok === true && c.outcome.changed === true).length,
    }
  } catch (err) {
    const issues = err instanceof OpenBaseError && err.issues?.length ? `: ${err.issues.join('; ')}` : ''
    await col.update(contribution.id, { status: 'failed', audit: { error: `${err instanceof Error ? err.message : 'failed'}${issues}`.slice(0, 500), processedAt: new Date().toISOString() } }).catch(() => {})
    throw err
  }
}

// ---------------------------------------------------------------------------
// Consolidation
// ---------------------------------------------------------------------------

export type ConsolidateResult =
  | { ok: true; slug: string; revisionNumber: number; body: string; bytesBefore: number; bytesAfter: number; changed: boolean }
  | { ok: false; reason: 'page_not_found' | 'page_archived' | 'page_empty' | 'page_changed' | 'llm_failed' | 'output_unsafe' }

/**
 * One model pass that deduplicates and reorganises a page. Refused when the
 * answer is empty, shrinks the page below 40% or drops a provenance marker.
 * `actor` null: the ingest ran it.
 */
export async function consolidatePage(ctx: Ctx, stored: PageState, actor: string | null): Promise<ConsolidateResult> {
  if (actor) await requireChange(ctx, stored)
  const page = stored
  const original = page.body
  if (!original.trim()) return { ok: false, reason: 'page_empty' }
  const { system, user } = consolidationPrompts({ title: page.title, summary: page.summary, body: original })
  let body: string
  try {
    body = stripFence((await ctx.ai.text({ model: MODEL, system, prompt: user, temperature: 0.1, maxTokens: 8_000 })).text)
  } catch {
    return { ok: false, reason: 'llm_failed' }
  }
  const kept = new Set(contributionIdsIn(body))
  const dropped = contributionIdsIn(original).some((id) => !kept.has(id))
  if (!body.trim() || body.length < original.length * CONSOLIDATE_MAX_SHRINK_RATIO || dropped) return { ok: false, reason: 'output_unsafe' }
  if (body === original) return { ok: true, slug: page.slug, revisionNumber: -1, body, bytesBefore: original.length, bytesAfter: original.length, changed: false }
  let revisionNumber: number
  try {
    // The identity card no longer fits the new body: a snippet until the next change writes a new one.
    ;({ revision: revisionNumber } = await commit(
      ctx,
      page,
      { body, summary: snippetSummary(body, page.title), summaryBodyLength: 0 },
      { kind: 'consolidate', actorKind: actor ? 'user' : 'system', actor, contribution: null, changeSummary: `Consolidated ${original.length} → ${body.length} bytes` },
    ))
  } catch (err) {
    if (isConflict(err)) return { ok: false, reason: 'page_changed' }
    throw err
  }
  return { ok: true, slug: page.slug, revisionNumber, body, bytesBefore: original.length, bytesAfter: body.length, changed: true }
}

// ---------------------------------------------------------------------------
// People changing pages
// ---------------------------------------------------------------------------

export async function archivePage(ctx: Ctx, page: PageState): Promise<PageState> {
  return (await trashPage(ctx, page, { kind: 'retract', actorKind: 'user', actor: ctx.user.id, contribution: null, changeSummary: 'Page deleted by user' })).page
}

/**
 * Restores the state a revision kept, as a new revision. Going back to the
 * creation (revision 0) archives the page.
 */
export async function revertPage(ctx: Ctx, page: PageState, number: number): Promise<{ archived: boolean; revision: number }> {
  if (page.status !== 'active') throw refused('page_archived', 'An archived page cannot be reverted')
  await requireChange(ctx, page)
  const [target] = await ctx.db.collection('history').list({ where: { topic: page.id, number }, limit: 1 })
  if (!target) throw notFound('Revision')
  if (target.number === 0 && target.kind === 'create') {
    const { revision } = await trashPage(ctx, page, { kind: 'retract', actorKind: 'user', actor: ctx.user.id, contribution: null, changeSummary: `${REVERT_PREFIX}0 (archive)` })
    return { archived: true, revision }
  }
  const { revision } = await commit(
    ctx,
    page,
    { title: target.title, summary: target.summary ?? '', body: target.body ?? '' },
    { kind: 'manual_edit', actorKind: 'user', actor: ctx.user.id, contribution: null, changeSummary: `${REVERT_PREFIX}${target.number}` },
  )
  return { archived: false, revision }
}

export async function regenerateSummary(ctx: Ctx, stored: PageState): Promise<string> {
  if (stored.status !== 'active') throw refused('page_archived', 'The page is archived')
  await requireChange(ctx, stored)
  const page = stored
  if (!page.body.trim()) throw refused('page_empty', 'The page has no body yet')
  const summary = await identityCard(ctx, page.title, page.body)
  await commit(ctx, page, { summary, summaryBodyLength: page.body.length }, { kind: 'manual_edit', actorKind: 'user', actor: ctx.user.id, contribution: null, changeSummary: 'Summary rewritten' })
  return summary
}

/**
 * Takes a contribution back. The text stays where it was written in; every
 * page it changed records the retraction, and a correction changes the text.
 */
export async function retract(ctx: Ctx, contributionId: string): Promise<{ id: string; retracted: boolean; pagesAffected: number }> {
  const col = ctx.db.collection('contributions')
  const contribution = await col.get(contributionId)
  if (!contribution) throw notFound('Contribution')
  if (contribution.status === 'retracted') return { id: contribution.id, retracted: false, pagesAffected: 0 }
  await col.update(contribution.id, { status: 'retracted' })
  const touched = await ctx.db.collection('history').list({ where: { contribution: contribution.id }, limit: 500 })
  const pageIds = [...new Set(touched.map((r) => r.topic))]
  let recorded = 0
  for (const id of pageIds) {
    const page = await pageById(ctx, id)
    if (!page || !(await canWrite(ctx, id))) continue
    recorded += 1
    // The page text stays; writing its status again records the retraction in line with every other change.
    await changePage(ctx, page, async (current) => ({
      patch: { status: current.status },
      revision: { kind: 'retract', actorKind: 'system', actor: null, contribution: contribution.id, source: contribution.sourceKind, changeSummary: `Contribution ${contribution.id} retracted` },
    }))
  }
  return { id: contribution.id, retracted: true, pagesAffected: recorded }
}

/** A page named by id, slug, title or another name of it. */
export async function findPage(ctx: Ctx, by: { page?: string | null; title?: string | null; private?: boolean | null }): Promise<PageState | null> {
  const side = (p: PageState | null) => (p && (by.private == null || by.private === !p.shared) ? p : null)
  if (by.page) return side(await pageById(ctx, by.page))
  const title = by.title?.trim()
  if (!title) return null
  const bySlug = side(await pageBySlug(ctx, cleanSlug(title)))
  if (bySlug && (!bySlug.shared || by.private === false)) return bySlug
  const titled = (await ctx.db.collection('topics').list({ where: { title, status: 'active' }, limit: 20 })).map(pageState).map(side)
  const own = titled.find((p) => p && !p.shared)
  if (own) return own
  if (bySlug) return bySlug
  const wanted = normalizeAlias(title)
  const active = (await ctx.db.collection('topics').list({ where: { status: 'active' }, limit: 500 })).map(pageState)
  const named = [
    ...active.filter((p) => normalizeAlias(p.title) === wanted).map(side),
    ...active.filter((p) => p.aliases.some((a) => normalizeAlias(a) === wanted)).map(side),
  ].filter((p): p is PageState => p !== null)
  return named.find((p) => !p.shared) ?? named[0] ?? null
}

export type CorrectionInput = { page?: string | null; title?: string | null; private?: boolean | null; correction: string; supersedes?: string | null; reason?: string | null; sources?: string[] | null }

/** A correction is knowledge like any other, pointed at one page; the ingest rewrites what it contradicts. */
export async function correct(ctx: Ctx, input: CorrectionInput): Promise<CaptureResult> {
  const correction = input.correction.trim()
  if (!correction) return { id: null, declined: 'empty_correction' }
  const page = await findPage(ctx, input)
  if (!page) throw notFound('Page')
  const sources = (input.sources ?? []).map((s) => s.trim()).filter((s) => s.length > 0 && /^https?:\/\//i.test(s)).slice(0, 6)
  const content = [
    `Correction to ${page.title}`,
    '',
    correction,
    '',
    input.supersedes ? `Replaces: ${input.supersedes}` : '',
    input.reason ? `Reason: ${input.reason}` : '',
    sources.length ? `Sources:\n${sources.map((s) => `- ${s}`).join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n')
  return capture(ctx, {
    sourceKind: 'manual_correction',
    sourceRef: crypto.randomUUID(),
    title: `Correction: ${page.title}`,
    content,
    metadata: {
      pageId: page.id,
      pageSlug: page.slug,
      ...(input.supersedes ? { supersedesClaim: input.supersedes } : {}),
      ...(input.reason ? { reason: input.reason } : {}),
      ...(sources.length ? { sources } : {}),
    },
  })
}

// ---------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------

export type DigestResult =
  | { status: 'queued'; file: string; fileName: string; summary: string | null; digestReason?: 'llm_failed' | 'no_pages'; contributions: string[] }
  | { status: 'digest_skipped'; file: string; fileName: string; reason: 'too_short' | 'empty' | 'llm_failed' | 'no_pages'; contributions: [] }

export async function readDriveText(ctx: Ctx, file: string): Promise<{ name: string; text: string }> {
  let part = await ctx.drive.readText(file, { maxChars: DIGEST_MAX_INPUT_CHARS })
  const name = part.file.name
  if (part.status !== 'ready') throw refused(`text_${part.status}`, `The text of ${name} cannot be read yet (${part.status})`)
  let text = part.text
  while (part.status === 'ready' && part.next !== undefined && text.length <= DIGEST_MAX_INPUT_CHARS) {
    part = await ctx.drive.readText(file, { from: part.next, maxChars: DIGEST_MAX_INPUT_CHARS - text.length + 1 })
    if (part.status !== 'ready') throw refused(`text_${part.status}`, `The rest of the text of ${name} cannot be read yet (${part.status})`)
    text += part.text
  }
  return { name, text }
}

/**
 * Distils a drive file into page proposals and hands each in as an explicit
 * contribution; the file is attached to every page they change. When the
 * model cannot structure it, the raw text goes in instead.
 */
export async function digestFile(ctx: Ctx, file: string, own = false): Promise<DigestResult> {
  const { name, text: fullText } = await readDriveText(ctx, file)
  const text = fullText.trim()
  if (!text) return { status: 'digest_skipped', file, fileName: name, reason: 'empty', contributions: [] }
  if (text.length < DIGEST_MIN_INPUT_CHARS) return { status: 'digest_skipped', file, fileName: name, reason: 'too_short', contributions: [] }

  let proposals: { title: string; content: string }[] = []
  let summary: string | null = null
  let digestReason: 'llm_failed' | 'no_pages' | undefined
  try {
    const { system, user } = digestPrompts({ fileName: name, text })
    const res = await ctx.ai.text({ model: MODEL, system, prompt: user, output: 'json', temperature: 0.1, maxTokens: 12_000 })
    const parsed = (res.json ?? {}) as { summary?: unknown; pages?: unknown }
    summary = typeof parsed.summary === 'string' && parsed.summary.trim() ? parsed.summary.trim() : null
    for (const p of Array.isArray(parsed.pages) ? parsed.pages : []) {
      const { title, content } = (p ?? {}) as { title?: unknown; content?: unknown }
      if (typeof title !== 'string' || typeof content !== 'string' || !title.trim() || !content.trim()) continue
      proposals.push({ title: title.trim(), content: content.trim().slice(0, DIGEST_MAX_PAGE_CONTENT_CHARS) })
      if (proposals.length >= DIGEST_MAX_PAGES) break
    }
    if (!proposals.length) digestReason = 'no_pages'
  } catch {
    digestReason = 'llm_failed'
  }
  if (digestReason) {
    proposals = [{ title: name, content: text }]
    summary = null
  }

  const ids: string[] = []
  for (const p of proposals) {
    const res = await capture(ctx, {
      sourceKind: 'document',
      sourceRef: file,
      title: p.title,
      content: p.content,
      explicit: true,
      metadata: { file, fileName: name, ...(summary ? { digestSummary: summary } : {}), ...(own ? { private: true } : {}) },
      provenance: { file, fileName: name },
    })
    if (res.id) ids.push(res.id)
  }
  return { status: 'queued', file, fileName: name, summary, ...(digestReason ? { digestReason } : {}), contributions: ids }
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export type Backlink = { id: string; slug: string; title: string }

async function capped<T, R>(items: T[], read: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = []
  for (let i = 0; i < items.length; i += 16) out.push(...(await Promise.all(items.slice(i, i + 16).map(read))))
  return out
}

export async function backlinks(ctx: Ctx, slug: string, exclude?: string): Promise<Backlink[]> {
  const rows = await ctx.db.collection('topicLinks').list({ where: { target: slug }, limit: 200 })
  const out: Backlink[] = []
  const pages = await capped([...new Set(rows.map((r) => r.topic))].filter((id) => id !== exclude), (id) => pageById(ctx, id))
  for (const page of pages) if (page && page.status === 'active') out.push({ id: page.id, slug: page.slug, title: page.title })
  return out.sort((a, b) => a.title.localeCompare(b.title)).slice(0, 50)
}

export type Provenance = { contribution: string; source: SourceKind | null; title: string | null; status: ContributionRecord['status'] | null; retracted: boolean; at: string | null }

/** Where each marked block of a page came from. Contributions the reader may not open still show their source kind. */
export async function provenanceOf(ctx: Ctx, page: PageState): Promise<Record<string, Provenance>> {
  const ids = contributionIdsIn(page.body)
  if (!ids.length) return {}
  const shown = ids.slice(0, 100)
  const [revs, owns] = await Promise.all([
    ctx.db.collection('history').list({ where: { topic: page.id }, orderBy: { field: 'number', direction: 'asc' }, limit: 500 }),
    capped(shown, (id) => ctx.db.collection('contributions').get(id)),
  ])
  const out: Record<string, Provenance> = {}
  for (const [i, id] of shown.entries()) {
    const own = owns[i]
    const rev = revs.find((r) => r.contribution === id)
    const retracted = own ? own.status === 'retracted' : revs.some((r) => r.contribution === id && r.kind === 'retract' && r.actorKind === 'system')
    out[id] = { contribution: id, source: own?.sourceKind ?? rev?.source ?? null, title: own?.title ?? null, status: own?.status ?? null, retracted, at: own?.createdAt ?? rev?.createdAt ?? null }
  }
  return out
}

export type LinkedPage = { id: string; title: string; status: 'active' | 'archived' }

export async function linkedPages(ctx: Ctx, body: string): Promise<Record<string, LinkedPage>> {
  const out: Record<string, LinkedPage> = {}
  const slugs = parseWikiLinks(body).slice(0, 100).map((l) => l.slug)
  const found = await capped(slugs, (slug) => pageBySlug(ctx, slug))
  slugs.forEach((slug, i) => {
    const p = found[i]
    if (p) out[slug] = { id: p.id, title: p.title, status: p.status }
  })
  return out
}

export async function sourcesOf(ctx: Ctx, pageId: string): Promise<SourceRecord[]> {
  return ctx.db.collection('sources').list({ where: { topic: pageId }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 100 })
}

/** The page as the assistant reads it: provenance comments removed, links left as [[slug]]. */
export function pageMarkdown(page: PageState): string {
  return [`# ${page.title}`, '', page.summary, '', stripComments(page.body)].filter(Boolean).join('\n')
}

export type PageUpdate = {
  page: { id: string; slug: string; title: string; status: 'active' | 'archived' }
  revision: { id: string; number: number; kind: RevisionKind; changeSummary: string | null; at: string }
  contribution: { id: string; status: ContributionRecord['status'] | null; source: SourceKind | null } | null
  reversible: boolean
  revertedTo: number | null
}

export type UpdatesFilter = { contributions?: string[]; message?: string | null; conversation?: string | null; limit?: number | null }

/**
 * Page changes, newest first: of given contributions, of the contributions
 * of a message or conversation, or the latest of the workspace.
 */
export async function updates(ctx: Ctx, filter: UpdatesFilter): Promise<{ updates: PageUpdate[]; contributions: { id: string; status: ContributionRecord['status']; revisionsProduced: number }[] }> {
  const limit = Math.min(Math.max(filter.limit ?? 50, 1), 100)
  const revCol = ctx.db.collection('history')
  let ids = filter.contributions?.slice(0, 32) ?? null
  if (!ids && (filter.message || filter.conversation)) {
    const where: Record<string, string> = filter.message ? { message: filter.message } : { conversation: filter.conversation ?? '' }
    ids = (await ctx.db.collection('contributions').list({ where, limit: 100 })).map((c) => c.id)
  }
  let revs: RevisionRecord[]
  if (ids) {
    revs = []
    for (const id of ids) revs.push(...(await revCol.list({ where: { contribution: id }, limit: 100 })))
    revs.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    revs = revs.slice(0, limit)
  } else {
    revs = await revCol.list({ orderBy: { field: 'createdAt', direction: 'desc' }, limit })
  }

  const pageCache = new Map<string, PageState | null>()
  const contribCache = new Map<string, ContributionRecord | null>()
  const out: PageUpdate[] = []
  for (const r of revs) {
    if (!pageCache.has(r.topic)) pageCache.set(r.topic, await pageById(ctx, r.topic))
    const page = pageCache.get(r.topic)
    if (!page) continue
    let contribution: PageUpdate['contribution'] = null
    if (r.contribution) {
      if (!contribCache.has(r.contribution)) contribCache.set(r.contribution, await ctx.db.collection('contributions').get(r.contribution))
      const c = contribCache.get(r.contribution)
      contribution = { id: r.contribution, status: c?.status ?? null, source: c?.sourceKind ?? r.source ?? null }
    }
    out.push({
      page: { id: page.id, slug: page.slug, title: page.title, status: page.status },
      revision: { id: r.id, number: r.number, kind: r.kind, changeSummary: r.changeSummary ?? null, at: r.createdAt },
      contribution,
      reversible: page.status === 'active' && (contribution === null || contribution.status !== 'retracted'),
      revertedTo: revertedTo(r.changeSummary),
    })
  }
  const statuses = []
  for (const id of filter.contributions?.slice(0, 32) ?? (filter.message ? (ids ?? []) : [])) {
    const c = contribCache.get(id) ?? (await ctx.db.collection('contributions').get(id))
    if (c) statuses.push({ id: c.id, status: c.status, revisionsProduced: revs.filter((r) => r.contribution === c.id && r.kind !== 'retract').length })
  }
  return { updates: out, contributions: statuses }
}
