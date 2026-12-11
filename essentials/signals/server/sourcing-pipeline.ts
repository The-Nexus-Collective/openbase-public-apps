import type { InputOf, RecordOf } from '@openbase/app-sdk'
import { OpenBaseError, type ActionContext } from '@openbase/app-sdk/server'
import type app from '../openbase.app'
import {
  FAST_MODEL,
  TALLY_AMOUNTS,
  type DROP_REASONS,
  type EMAIL_VERDICTS,
  type RUN_STATUSES,
  type sourcedPeople,
  type sourcingPlans,
} from '../openbase.app'
import type { CONTACT_BASES, DossierFact, LEAD_BASES } from '../shared/contracts'
import { companySizeOf, COMPANY_SIZE_LABELS } from '../shared/people-search'
import {
  estimateAiCallUpperBoundCents,
  formatEurCents,
  reserveMarketBudget,
  resolveReservationBoundCents,
  settleGatewayFailure,
  settleMarketBudget,
} from './budget'
import { contracts, textOf } from './contracts'
import {
  advanceDossierStep,
  formatUntrustedWebPage,
  partitionDossierFacts,
  type DossierWorkState,
  type GroundedSeedFact,
} from './dossier'
import {
  buildContactCandidateUrls,
  CONTACT_LINK_PATTERN,
  defaultOwnerRole,
  extractCompactContactLines,
  extractEmailsFromMarkdown,
  MAX_CONTACT_PAGES,
  MAX_SITE_PAGES,
  OWNER_EXTRACTION_SCHEMA,
  OWNER_EXTRACTION_SYSTEM_PROMPT,
  parseOwnerExtraction,
  pickBestEmail,
  resolveLinkedOwner,
} from './places/contact-extraction'
import {
  domainFromUrl,
  evaluateDomainCheck,
  isPlatformDomain,
  isSameBusinessDomain,
  normalizeHost,
  type DomainCheckDecision,
} from './places/gates'
import {
  checkEmail,
  MILLIONVERIFIER_MAX_PER_TICK,
  providerConnectStep,
  SIGNAL_PROVIDERS,
  type EmailVerdict,
  type ProviderFailure,
} from './providers'

export type Ctx = ActionContext<typeof app.collections>
export type RunStatus = (typeof RUN_STATUSES)[number]
export type DropReason = (typeof DROP_REASONS)[number]
export type Verdict = (typeof EMAIL_VERDICTS)[number]
export type Plan = RecordOf<typeof sourcingPlans>
export type PersonRow = InputOf<typeof sourcedPeople>
export type SourcedPersonRecord = RecordOf<typeof sourcedPeople>
export type Tally = Record<(typeof TALLY_AMOUNTS)[number], number>

export type StepResult = {
  tally: Tally
  goal?: number
  nextPage?: number
  /** Public, non-personal run summary stored in `sourcingRuns.runState` (phase, counts, non-personal status). */
  runState?: Record<string, unknown>
  /** Restricted temporary working data stored in `sourcingRunWorkspaces` (admin/app-only, expires, cleared on terminal status). */
  workingData?: Record<string, unknown> | null
  planPatch?: Partial<InputOf<typeof sourcingPlans>>
} & ({ next: true } | { next: false; status: Exclude<RunStatus, 'running'>; message: string })

export const MAX_CHECK_ATTEMPTS = 3
export const MAX_READ_ATTEMPTS = 2

export const zeroTally = (): Tally => ({
  found: 0,
  gatesPassed: 0,
  emailsFound: 0,
  verified: 0,
  dossiersReady: 0,
  dropped: 0,
  added: 0,
  lookups: 0,
  pages: 0,
  steps: 0,
})

export function plusTally(a: Tally, b: Tally): Tally {
  return Object.fromEntries(TALLY_AMOUNTS.map((k) => [k, a[k] + b[k]])) as Tally
}

export function stopStep(
  tally: Tally,
  status: Exclude<RunStatus, 'running'>,
  message: string,
  extra: Pick<StepResult, 'goal' | 'nextPage' | 'runState' | 'workingData' | 'planPatch'> = {},
): StepResult {
  return { tally, next: false, status, message, ...extra }
}

export function providerStop(
  tally: Tally,
  provider: 'Apollo' | 'Google Places' | 'MillionVerifier',
  f: ProviderFailure,
  extra: Pick<StepResult, 'goal' | 'nextPage' | 'runState' | 'workingData' | 'planPatch'> = {},
): StepResult {
  const spec =
    provider === 'Google Places'
      ? SIGNAL_PROVIDERS.googlePlaces
      : provider === 'MillionVerifier'
        ? SIGNAL_PROVIDERS.millionVerifier
        : SIGNAL_PROVIDERS.apollo
  switch (f.reason) {
    case 'not_connected':
      return stopStep(
        tally,
        'needs_setup',
        providerConnectStep(spec, { originRequested: true, connectionGranted: false, originApproved: false }) ??
          `${provider} is not connected to Signals yet.`,
        extra,
      )
    case 'key':
      return stopStep(
        tally,
        'needs_setup',
        `${provider} did not accept the connected API key. Update the ${provider} REST API connection under Settings → Connections (or ask the assistant to reconnect it).`,
        extra,
      )
    case 'credits':
      return stopStep(tally, 'budget_reached', `The ${provider} account has no credits left. The next run continues once it has.`, extra)
    case 'rate_limited':
      return stopStep(tally, 'stopped', `${provider} asked to slow down. The next run continues where this one stopped.`, extra)
    default:
      return stopStep(tally, 'failed', `${provider} did not answer. The next run tries again.`, extra)
  }
}

export function capStopMessage(reason: 'daily_cap' | 'monthly_cap', remainingDailyCents: number, remainingMonthlyCents: number): string {
  return reason === 'monthly_cap'
    ? `This market’s monthly spend cap is reached (${formatEurCents(remainingMonthlyCents)} remaining). Sourcing resumes next month or when the cap is raised.`
    : `This market’s daily spend cap is reached (${formatEurCents(remainingDailyCents)} remaining). Sourcing resumes tomorrow or when the cap is raised.`
}

export const VERDICT_LABELS: Record<Verdict, string> = {
  valid: 'Email confirmed',
  catch_all: 'Domain accepts every address (catch-all)',
  risky: 'Email may bounce',
  invalid: 'Email does not exist',
  unknown: 'Email could not be checked',
}

export function leadBasisFor(contactBasis: string | null | undefined): (typeof LEAD_BASES)[number] | null {
  const basis = contactBasis as (typeof CONTACT_BASES)[number] | null | undefined
  if (basis === 'opt_out') return 'opt_out'
  if (basis === 'legitimate_interest') return 'legitimate_interest'
  // LEAD_BASES has no consent_required value; keep a non-consented basis (never upgraded to consent).
  // Pipeline enforces cold-email blocking and task conversion for consent_required markets.
  if (basis === 'consent_required') return 'legitimate_interest'
  return null
}

export function admits(verdict: Verdict, uncertainEmails: 'skip' | 'add'): boolean {
  if (verdict === 'valid') return true
  return (verdict === 'catch_all' || verdict === 'risky') && uncertainEmails === 'add'
}

export function dropReasonFor(verdict: Verdict): DropReason {
  if (verdict === 'invalid') return 'invalid'
  if (verdict === 'catch_all') return 'catch_all'
  if (verdict === 'risky') return 'risky'
  return 'unverifiable'
}

export function buyingRoleFor(seniority: string | null): 'decision_maker' | 'champion' | 'influencer' | 'unknown' {
  switch ((seniority ?? '').toLowerCase()) {
    case 'owner':
    case 'founder':
    case 'c_suite':
    case 'partner':
    case 'vp':
      return 'decision_maker'
    case 'head':
    case 'director':
      return 'champion'
    case 'manager':
    case 'senior':
      return 'influencer'
    default:
      return 'unknown'
  }
}

export async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export function safeUrl(raw: string | null | undefined): string | null {
  if (!raw) return null
  try {
    const url = new URL(raw.startsWith('http') ? raw : `https://${raw}`)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href.slice(0, 500) : null
  } catch {
    return null
  }
}

/**
 * Shared domain eligibility gate via Pipeline's `lead@2.checkDomain`.
 * Unavailable (`none`) or error -> hold, never pass.
 */
export async function checkDomainEligibility(
  ctx: Ctx,
  marketRef: string,
  domain: string,
  placeTypes: readonly string[] = [],
): Promise<DomainCheckDecision> {
  try {
    const res = await contracts(ctx.formats).call('lead@2', 'checkDomain', {
      market: marketRef,
      domain,
      ...(placeTypes.length > 0 ? { placeTypes: placeTypes.slice(0, 50) } : {}),
    })
    if (res.status === 'none') return evaluateDomainCheck({ status: 'none' })
    const eligible = res.result.eligible === true
    const reason = typeof res.result.reason === 'string' ? res.result.reason : null
    return evaluateDomainCheck({ status: 'ok', result: { eligible, reason } })
  } catch {
    return evaluateDomainCheck({ status: 'error' })
  }
}

/**
 * Compact extraction state kept inside `sourcedPeople.workState` (`sensitive: 'personal'`).
 * Stores ONLY what the next step needs (never full raw page text) and is cleared on settle.
 */
export type ExtractionWorkState = {
  websiteUri: string
  businessDomain: string
  pagesRead: number
  pendingUrls: string[]
  visitedUrls: string[]
  readUrls?: string[]
  extractedEmails: string[]
  contactPageUrl: string | null
  contactSnippet: string | null
  contactPageEmails: string[]
  contactPageIsContact: boolean
  readAttempts?: number
  blockedDomains?: string[]
  primaryType?: string | null
  locality?: string | null
  countryName?: string | null
  phone?: string | null
  rating?: number | null
  userRatingCount?: number | null
  formattedAddress?: string | null
}

function errorCodeOf(err: unknown): string | null {
  if (err instanceof OpenBaseError) return err.code
  if (err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string') {
    return (err as { code: string }).code
  }
  return null
}

function isBlockedDomain(domain: string, blockedDomains: readonly string[]): boolean {
  const normalized = normalizeHost(domain)
  return blockedDomains.some((b) => {
    const entry = normalizeHost(b)
    return Boolean(entry) && (normalized === entry || normalized.endsWith(`.${entry}`))
  })
}

export type ContactReadStepResult =
  | { transitioned: 'extracting' | 'ai_extract' | 'dropped' | 'deferred' }
  | { transitioned: 'halt'; haltStatus: Exclude<RunStatus, 'running'>; haltMessage: string }

/**
 * Performs ONE `ctx.web.read({ url, mainContent: false })` call for a candidate in stage `extracting`.
 * - Reserves per-market EUR budget atomically BEFORE calling `ctx.web.read` and settles AFTER.
 * - Enforces same-business registrable domain on homepage AND every contact subpage finalUrl.
 * - Halts (never drops) on `limit` / `forbidden`; retries transient homepage failures later.
 * - Stores only compact contact lines (no raw page text) inside the `sensitive: 'personal'` state.
 */
export async function stepContactExtractionRead(
  ctx: Ctx,
  row: SourcedPersonRecord,
  state: ExtractionWorkState,
  tally: Tally,
  budget?: { marketRef: string; marketName?: string | null; runId?: string | null },
): Promise<ContactReadStepResult> {
  const visited = new Set(state.visitedUrls)
  const remaining = state.pendingUrls.filter((u) => !visited.has(u))
  const nextUrl = remaining[0]
  const restUrls = remaining.slice(1)

  if (!nextUrl || state.pagesRead >= MAX_SITE_PAGES) {
    await ctx.db.collection('sourcedPeople').update(row.id, {
      stage: 'ai_extract',
      outcome: 'pending',
      workState: state as unknown as Record<string, unknown>,
    })
    return { transitioned: 'ai_extract' }
  }

  let reservation = null
  if (budget) {
    const reserved = await reserveMarketBudget(ctx, {
      marketRef: budget.marketRef,
      marketName: budget.marketName,
      stepKind: 'web_read',
      gatewayPriceCents: resolveReservationBoundCents({ stepKind: 'web_read' }),
      runRef: budget.runId,
    })
    if (!reserved.ok) {
      return {
        transitioned: 'halt',
        haltStatus: 'budget_reached',
        haltMessage: capStopMessage(reserved.reason, reserved.remainingDailyCents, reserved.remainingMonthlyCents),
      }
    }
    reservation = reserved.reservation
  }

  const isHomepage = state.pagesRead === 0
  let page: Awaited<ReturnType<Ctx['web']['read']>> | null = null
  let readErrCode: string | null = null
  try {
    page = await ctx.web.read({ url: nextUrl, mainContent: false })
    if (reservation) {
      await settleMarketBudget(ctx, reservation, { kind: 'settled', actualCents: page.costCents })
    }
  } catch (err) {
    readErrCode = errorCodeOf(err)
    if (reservation) {
      await settleGatewayFailure(ctx, reservation, err)
    }
    page = null
  }

  if (!page) {
    if (readErrCode === 'limit') {
      return {
        transitioned: 'halt',
        haltStatus: 'budget_reached',
        haltMessage: 'Web reading reached the workspace credit or budget limit. Pending candidates were kept for the next run.',
      }
    }
    if (readErrCode === 'forbidden') {
      return {
        transitioned: 'halt',
        haltStatus: 'needs_setup',
        haltMessage: 'Web reading is not enabled for this workspace. Allow AI and web in apps under Admin, then run again.',
      }
    }
    if (isHomepage) {
      if (readErrCode === 'invalid') {
        tally.dropped += 1
        await ctx.db.collection('sourcedPeople').update(row.id, {
          outcome: 'dropped',
          stage: 'done',
          dropReason: 'no_website',
          email: null,
          name: null,
          workState: null,
        })
        return { transitioned: 'dropped' }
      }
      const attempts = (state.readAttempts ?? 0) + 1
      if (attempts < MAX_READ_ATTEMPTS) {
        await ctx.db.collection('sourcedPeople').update(row.id, {
          outcome: 'retry',
          stage: 'extracting',
          workState: { ...state, readAttempts: attempts } as unknown as Record<string, unknown>,
        })
        return { transitioned: 'deferred' }
      }
      tally.dropped += 1
      await ctx.db.collection('sourcedPeople').update(row.id, {
        outcome: 'dropped',
        stage: 'done',
        dropReason: 'read_failed',
        email: null,
        name: null,
        workState: null,
      })
      return { transitioned: 'dropped' }
    }
    // Non-homepage contact subpage failed transiently: skip subpage and continue.
    const nextVisited = [...state.visitedUrls, nextUrl]
    const nextPagesRead = state.pagesRead + 1
    const doneReading = restUrls.length === 0 || nextPagesRead >= MAX_SITE_PAGES
    await ctx.db.collection('sourcedPeople').update(row.id, {
      stage: doneReading ? 'ai_extract' : 'extracting',
      outcome: 'pending',
      workState: {
        ...state,
        pagesRead: nextPagesRead,
        pendingUrls: restUrls,
        visitedUrls: nextVisited,
      } as unknown as Record<string, unknown>,
    })
    return { transitioned: doneReading ? 'ai_extract' : 'extracting' }
  }

  const nextVisited = [...state.visitedUrls, nextUrl]
  let pendingUrls = restUrls
  let extractedEmails = [...state.extractedEmails]
  let readUrls = [...(state.readUrls ?? [])]
  let contactPageUrl = state.contactPageUrl
  let contactSnippet = state.contactSnippet
  let contactPageEmails = [...state.contactPageEmails]
  let contactPageIsContact = state.contactPageIsContact

  const finalUrl = page.finalUrl || page.url || nextUrl
  if (finalUrl !== nextUrl && !nextVisited.includes(finalUrl)) nextVisited.push(finalUrl)
  const finalDomain = domainFromUrl(finalUrl)

  if (isHomepage) {
    if (!finalDomain) {
      tally.dropped += 1
      await ctx.db.collection('sourcedPeople').update(row.id, {
        outcome: 'dropped',
        stage: 'done',
        dropReason: 'no_website',
        email: null,
        name: null,
        workState: null,
      })
      return { transitioned: 'dropped' }
    }
    if (isPlatformDomain(finalDomain)) {
      tally.dropped += 1
      await ctx.db.collection('sourcedPeople').update(row.id, {
        outcome: 'dropped',
        stage: 'done',
        dropReason: 'platform_domain',
        domain: finalDomain.slice(0, 253),
        email: null,
        name: null,
        workState: null,
      })
      return { transitioned: 'dropped' }
    }
    if (!isSameBusinessDomain(state.businessDomain, finalDomain)) {
      const dropReason: DropReason = isBlockedDomain(finalDomain, state.blockedDomains ?? [])
        ? 'blocked'
        : 'redirected_domain'
      tally.dropped += 1
      await ctx.db.collection('sourcedPeople').update(row.id, {
        outcome: 'dropped',
        stage: 'done',
        dropReason,
        domain: finalDomain.slice(0, 253),
        email: null,
        name: null,
        workState: null,
      })
      return { transitioned: 'dropped' }
    }
    const discovered = buildContactCandidateUrls(page.links ?? [], finalUrl, page.markdown ?? '', MAX_CONTACT_PAGES)
    pendingUrls = [...new Set([...pendingUrls, ...discovered])].filter((u) => !nextVisited.includes(u)).slice(0, MAX_CONTACT_PAGES)
  }

  // Enforce the approved business domain on every contact subpage finalUrl too.
  const sameApprovedDomain = Boolean(finalDomain && isSameBusinessDomain(state.businessDomain, finalDomain))
  if (sameApprovedDomain) {
    if (!readUrls.includes(finalUrl)) readUrls = [...readUrls, finalUrl]

    const pageEmails = extractEmailsFromMarkdown(page.markdown ?? '', page.links ?? [])
    if (pageEmails.length > 0) {
      extractedEmails = [...new Set([...extractedEmails, ...pageEmails])]
    }

    const isContactPage =
      CONTACT_LINK_PATTERN.test(finalUrl) || CONTACT_LINK_PATTERN.test((page.markdown ?? '').slice(0, 600))
    const compact = extractCompactContactLines(page.markdown ?? '', pageEmails)
    const shouldReplaceContext =
      compact !== null &&
      pageEmails.length > 0 &&
      (!contactSnippet ||
        contactPageEmails.length === 0 ||
        (isContactPage && !contactPageIsContact))

    if (shouldReplaceContext) {
      contactPageUrl = finalUrl
      contactSnippet = compact
      contactPageEmails = pageEmails
      contactPageIsContact = isContactPage
    }
  }

  const nextPagesRead = state.pagesRead + 1
  const nextState: ExtractionWorkState = {
    ...state,
    pagesRead: nextPagesRead,
    pendingUrls,
    visitedUrls: nextVisited,
    readUrls,
    extractedEmails,
    contactPageUrl,
    contactSnippet,
    contactPageEmails,
    contactPageIsContact,
  }

  const doneReading = pendingUrls.length === 0 || nextPagesRead >= MAX_SITE_PAGES
  await ctx.db.collection('sourcedPeople').update(row.id, {
    stage: doneReading ? 'ai_extract' : 'extracting',
    outcome: 'pending',
    workState: nextState as unknown as Record<string, unknown>,
  })
  return { transitioned: doneReading ? 'ai_extract' : 'extracting' }
}

/**
 * Performs ONE cheap AI call (`openbase:fast`) to identify a linked owner/role from compact
 * contact lines, then ranks source-evidenced emails with `pickBestEmail` (never accepting
 * AI-only addresses) and attaches a named owner only when the fetched page links them to
 * the picked email.
 */
export async function stepOwnerExtractionAi(
  ctx: Ctx,
  row: SourcedPersonRecord,
  state: ExtractionWorkState,
  language: string,
  tally: Tally,
  budget?: { marketRef: string; marketName?: string | null; runId?: string | null },
): Promise<{ status: 'verifying' | 'dropped' | 'no_pipeline' | 'budget_reached'; message?: string }> {
  let ownerName: string | null = null
  let ownerRole: string | null = null
  let llmEmail: string | null = null

  if (state.contactSnippet && state.extractedEmails.length > 0) {
    const ownerPrompt = formatUntrustedWebPage(
      { url: state.contactPageUrl ?? state.websiteUri, text: state.contactSnippet.slice(0, 600) },
      600,
    )
    let reservation = null
    if (budget) {
      const upperBound = await estimateAiCallUpperBoundCents(ctx, {
        model: FAST_MODEL,
        stepKind: 'ai_fast',
        system: OWNER_EXTRACTION_SYSTEM_PROMPT,
        prompt: ownerPrompt,
        maxTokens: 250,
      })
      const reserved = await reserveMarketBudget(ctx, {
        marketRef: budget.marketRef,
        marketName: budget.marketName,
        stepKind: 'ai_fast',
        gatewayPriceCents: upperBound,
        runRef: budget.runId,
      })
      if (!reserved.ok) {
        return {
          status: 'budget_reached',
          message: capStopMessage(reserved.reason, reserved.remainingDailyCents, reserved.remainingMonthlyCents),
        }
      }
      reservation = reserved.reservation
    }

    try {
      const res = await ctx.ai.text({
        model: FAST_MODEL,
        system: OWNER_EXTRACTION_SYSTEM_PROMPT,
        prompt: ownerPrompt,
        output: { schema: OWNER_EXTRACTION_SCHEMA },
        temperature: 0,
        maxTokens: 250,
      })
      if (reservation) {
        await settleMarketBudget(ctx, reservation, { kind: 'settled', actualCents: res.costCents })
      }
      const parsed = parseOwnerExtraction(res.json ?? res.text)
      ownerName = parsed.ownerName
      ownerRole = parsed.ownerRole
      llmEmail = parsed.email
    } catch (err) {
      const code = errorCodeOf(err)
      if (reservation) {
        await settleGatewayFailure(ctx, reservation, err)
      }
      if (code === 'limit') {
        return {
          status: 'budget_reached',
          message: 'AI extraction reached the workspace credit or budget limit. Pending candidates were kept.',
        }
      }
      // Otherwise fall back to regex-only email ranking without failing the run.
    }
  }

  const bestEmail = pickBestEmail(state.extractedEmails, state.businessDomain, llmEmail)
  if (!bestEmail) {
    tally.dropped += 1
    await ctx.db.collection('sourcedPeople').update(row.id, {
      outcome: 'dropped',
      stage: 'done',
      dropReason: 'no_email',
      email: null,
      name: null,
      workState: null,
    })
    return { status: 'dropped' }
  }

  const linked = resolveLinkedOwner({
    ownerName,
    ownerRole,
    llmEmail,
    bestEmail,
    contactSnippet: state.contactSnippet,
    contactPageEmails: state.contactPageEmails,
  })

  const emailHash = await sha256(bestEmail)
  const known = await contracts(ctx.formats).list('lead@2', { where: { email: bestEmail }, limit: 1 })
  if (known.items.length > 0) {
    const existingLead = known.items[0]!
    tally.dropped += 1
    await ctx.db.collection('sourcedPeople').update(row.id, {
      outcome: 'dropped',
      stage: 'done',
      dropReason: 'already_in_pipeline',
      emailHash,
      leadV2Ref: existingLead.ref,
      personRef: textOf(existingLead.person),
      organizationRef: textOf(existingLead.organization),
      targetAccountRef: textOf(existingLead.targetAccount),
      email: null,
      name: null,
      workState: null,
    })
    return { status: 'dropped' }
  }

  const suppression = await contracts(ctx.formats).call('lead@2', 'checkSuppression', { email: bestEmail })
  if (suppression.status === 'none') return { status: 'no_pipeline' }
  if (suppression.result.suppressed === true) {
    tally.dropped += 1
    await ctx.db.collection('sourcedPeople').update(row.id, {
      outcome: 'dropped',
      stage: 'done',
      dropReason: 'suppressed',
      emailHash,
      email: null,
      name: null,
      workState: null,
    })
    return { status: 'dropped' }
  }

  tally.emailsFound += 1
  const fallbackName = (row.companyName ?? state.businessDomain).slice(0, 160)
  const role = linked.ownerName ? (linked.ownerRole ?? defaultOwnerRole(language)).slice(0, 160) : null
  const existingWs = (row.workState && typeof row.workState === 'object' ? row.workState : {}) as Record<string, unknown>
  await ctx.db.collection('sourcedPeople').update(row.id, {
    stage: 'verifying',
    outcome: 'pending',
    email: bestEmail,
    emailHash,
    name: (linked.ownerName ?? fallbackName).slice(0, 160),
    jobTitle: role,
    domain: state.businessDomain.slice(0, 253),
    workState: {
      websiteUri: state.websiteUri,
      readUrls: state.readUrls ?? (state.contactPageUrl ? [state.contactPageUrl] : []),
      contactPageUrl: state.contactPageUrl,
      contactSnippet: state.contactSnippet,
      linkedOwnerName: linked.ownerName,
      linkedOwnerRole: role,
      primaryType: state.primaryType ?? null,
      locality: state.locality ?? null,
      countryName: state.countryName ?? null,
      rating: state.rating ?? null,
      userRatingCount: state.userRatingCount ?? null,
      ...(Array.isArray(existingWs.seedFacts) ? { seedFacts: existingWs.seedFacts } : {}),
      ...(Array.isArray(existingWs.pageExcerpts) ? { pageExcerpts: existingWs.pageExcerpts } : {}),
    },
  })
  return { status: 'verifying' }
}

export type IngestCandidate = {
  rowId: string
  email: string
  emailHash: string
  name: string | null
  jobTitle: string | null
  companyName: string | null
  domain: string | null
  website: string | null
  industry: string | null
  employees: number | null
  linkedinUrl: string | null
  seniority: string | null
  attempts: number
  summary?: string | null
  preVerifiedVerdict?: EmailVerdict | null
  dossier?: DossierFact[]
}

function isAmbiguousPersonConflict(err: unknown): boolean {
  if (!(err instanceof OpenBaseError) || err.code !== 'conflict') return false
  if (err.details?.reason === 'ambiguous') return true
  if (err.issues?.some((issue) => issue.toLowerCase().includes('ambiguous'))) return true
  return err.message.toLowerCase().includes('ambiguous')
}

/** Hands one verified lead to OpenCRM + Pipeline via `organization@1.upsert`, `target-account@1.upsert`, optional `target-account@1.addFacts`, and `lead@2.ingest`. */
export async function handOverVerifiedLead(
  ctx: Ctx,
  input: {
    plan: Plan
    basis: (typeof LEAD_BASES)[number]
    sourceTag: string
    sourceLabel: string
  },
  c: IngestCandidate,
  verdict: EmailVerdict,
): Promise<
  | {
      ref: string
      personRef: string | null
      organizationRef: string | null
      targetAccountRef: string | null
      suppressed: boolean
    }
  | 'no_pipeline'
  | 'ambiguous_person'
> {
  const domain = c.domain ?? c.email.slice(c.email.lastIndexOf('@') + 1)
  const companyName = (c.companyName ?? domain).slice(0, 200)
  const size = companySizeOf(c.employees)
  const website = safeUrl(c.website)
  const client = contracts(ctx.formats)

  const orgRes = await client.call(
    'organization@1',
    'upsert',
    {
      name: companyName,
      domain,
      ...(website ? { website } : {}),
      ...(c.industry ? { industry: c.industry.slice(0, 120) } : {}),
      ...(size ? { sizeRange: COMPANY_SIZE_LABELS[size] } : {}),
    },
    { idempotencyKey: `signals-sourcing:org-v2:${input.plan.id}:${domain}`.slice(0, 200) },
  )
  if (orgRes.status === 'none') return 'no_pipeline'
  const upsertedOrgRef = textOf(orgRes.result.id)

  let upsertedTargetAccountRef: string | null = null
  if (upsertedOrgRef) {
    const taRes = await client.call(
      'target-account@1',
      'upsert',
      {
        organization: upsertedOrgRef,
        market: input.plan.marketRef,
        ...(c.summary ? { summary: c.summary.slice(0, 2_000) } : {}),
      },
      { idempotencyKey: `signals-sourcing:ta-v2:${input.plan.id}:${domain}`.slice(0, 200) },
    )
    if (taRes.status === 'none') return 'no_pipeline'
    upsertedTargetAccountRef = textOf(taRes.result.id)
  }

  const dossierFacts = c.dossier && c.dossier.length > 0 ? c.dossier.slice(0, 50) : undefined
  // Contact-specific/personal facts go ONLY to the lead so lead erasure leaves no second copy on the target account.
  const companyFacts = dossierFacts
    ? partitionDossierFacts(dossierFacts, {
        contactName: c.name,
        companyName,
        email: c.email,
      }).companyFacts
    : []
  if (upsertedTargetAccountRef && companyFacts.length > 0) {
    await client
      .call(
        'target-account@1',
        'addFacts',
        { targetAccount: upsertedTargetAccountRef, facts: companyFacts },
        { idempotencyKey: `signals-sourcing:facts-v2:${c.emailHash}`.slice(0, 200) },
      )
      .catch(() => null)
  }

  const linkedinUrl = safeUrl(c.linkedinUrl)
  let res: { status: 'none' } | { status: 'ok'; result: Record<string, unknown> }
  try {
    res = await client.call(
      'lead@2',
      'ingest',
      {
        email: c.email,
        name: (c.name ?? companyName).slice(0, 160),
        companyName,
        domain,
        market: input.plan.marketRef,
        ...(input.plan.messageRef ? { message: input.plan.messageRef } : {}),
        ...(c.jobTitle ? { jobTitle: c.jobTitle.slice(0, 160) } : {}),
        role: buyingRoleFor(c.seniority),
        ...(linkedinUrl ? { linkedinUrl } : {}),
        basis: input.basis,
        source: input.sourceTag,
        ...(dossierFacts ? { dossier: dossierFacts } : {}),
      },
      { idempotencyKey: `signals-sourcing:lead-v2:${c.emailHash}` },
    )
  } catch (err) {
    if (isAmbiguousPersonConflict(err)) return 'ambiguous_person'
    throw err
  }
  if (res.status === 'none') return 'no_pipeline'
  const ref = textOf(res.result.id)
  if (!ref) return 'no_pipeline'
  const personRef = textOf(res.result.person)
  const organizationRef = textOf(res.result.organization) ?? upsertedOrgRef
  const targetAccountRef = textOf(res.result.targetAccount) ?? upsertedTargetAccountRef

  await ctx.db.collection('signalEvents').insert({
    domain,
    companyName,
    organizationRef,
    personRef,
    targetAccountRef,
    leadV2Ref: ref,
    category: 'lead_sourced',
    weight: verdict === 'valid' ? 15 : 8,
    emailVerdict: verdict,
    summary: `Found by ${input.sourceLabel} for ${input.plan.marketName}${c.jobTitle ? ` (${c.jobTitle})` : ''}. ${VERDICT_LABELS[verdict]} (MillionVerifier).`.slice(
      0,
      2_000,
    ),
  })
  return { ref, personRef, organizationRef, targetAccountRef, suppressed: res.result.suppressed === true }
}

export type CandidateDossierEnvelope = {
  dossierState: DossierWorkState
  candidateMeta: {
    website: string | null
    industry: string | null
    employees: number | null
    linkedinUrl: string | null
    seniority: string | null
    summary: string | null
    sourceTag: string
    sourceLabel: string
  }
  builtFacts?: DossierFact[]
}

/**
 * Verifies AT MOST ONE (`MILLIONVERIFIER_MAX_PER_TICK === 1`) candidate per tick via MillionVerifier
 * (reserving per-market EUR budget atomically before the call) and persists the verification verdict
 * into `stage: 'dossier'` BEFORE dossier building and Pipeline ingest so crashes never repeat a paid check.
 * Callers re-arm the timer for the next candidate.
 */
export async function verifyCandidatesForDossier(
  ctx: Ctx,
  input: {
    plan: Plan
    runId: string
    language: string
    millionVerifierAccountId: string
    lookupsLeft: number
    sourceTag: string
    sourceLabel: string
    tally: Tally
  },
  rows: readonly SourcedPersonRecord[],
): Promise<{
  verifiedCount: number
  deferredIds: string[]
  halt: StepResult | null
}> {
  const maxPaidChecks = Math.min(1, MILLIONVERIFIER_MAX_PER_TICK)
  const deferredIds: string[] = []
  let halt: StepResult | null = null
  let verifiedCount = 0
  let paidChecksThisTick = 0
  let lookupsRemaining = Math.max(0, input.lookupsLeft)

  for (const r of rows) {
    if (paidChecksThisTick >= maxPaidChecks) break
    const email = (r.email ?? '').trim().toLowerCase()
    if (!email) {
      input.tally.dropped += 1
      await ctx.db.collection('sourcedPeople').update(r.id, {
        run: input.runId,
        outcome: 'dropped',
        stage: 'done',
        dropReason: 'no_email',
        email: null,
        name: null,
        workState: null,
      })
      continue
    }
    const emailHash = r.emailHash ?? (await sha256(email))

    if (lookupsRemaining < 1) {
      halt ??= stopStep(input.tally, 'budget_reached', 'Today’s budget of paid lookups is used up. The next run continues.')
      break
    }
    const reserved = await reserveMarketBudget(ctx, {
      marketRef: input.plan.marketRef,
      marketName: input.plan.marketName,
      stepKind: 'millionverifier',
      runRef: input.runId,
    })
    if (!reserved.ok) {
      halt ??= stopStep(
        input.tally,
        'budget_reached',
        capStopMessage(reserved.reason, reserved.remainingDailyCents, reserved.remainingMonthlyCents),
      )
      break
    }

    paidChecksThisTick += 1
    const check = await checkEmail(ctx.connectors, input.millionVerifierAccountId, email)
    const attempts = (r.attempts ?? 0) + 1

    if (!check.ok) {
      const release = check.reason === 'key' || check.reason === 'not_connected' || check.reason === 'credits' || check.reason === 'rate_limited'
      await settleMarketBudget(ctx, reserved.reservation, { kind: release ? 'released' : 'uncertain' })

      if (check.reason === 'key' || check.reason === 'not_connected' || check.reason === 'credits' || check.reason === 'rate_limited') {
        halt ??= providerStop(input.tally, 'MillionVerifier', check)
        await ctx.db.collection('sourcedPeople').update(r.id, {
          run: input.runId,
          outcome: 'retry',
          stage: 'verifying',
          emailHash,
          email,
          name: r.name?.slice(0, 160) ?? null,
          attempts: r.attempts ?? 0,
        })
        deferredIds.push(r.id)
        break
      }
      if (attempts >= MAX_CHECK_ATTEMPTS) {
        input.tally.dropped += 1
        await ctx.db.collection('sourcedPeople').update(r.id, {
          run: input.runId,
          outcome: 'dropped',
          stage: 'done',
          dropReason: 'unverifiable',
          emailHash,
          emailVerdict: 'unknown',
          verdictDetail: 'mv_timeout',
          attempts,
          email: null,
          name: null,
          workState: null,
        })
      } else {
        await ctx.db.collection('sourcedPeople').update(r.id, {
          run: input.runId,
          outcome: 'retry',
          stage: 'verifying',
          emailHash,
          email,
          name: r.name?.slice(0, 160) ?? null,
          attempts,
        })
        deferredIds.push(r.id)
      }
      break
    }

    await settleMarketBudget(ctx, reserved.reservation, { kind: 'settled' })
    lookupsRemaining -= 1
    input.tally.lookups += 1

    const checkedPatch = {
      emailHash,
      emailVerdict: check.verdict,
      verdictDetail: check.detail.slice(0, 60),
      checkedAt: new Date().toISOString(),
      attempts,
    }
    if (!admits(check.verdict, input.plan.uncertainEmails)) {
      input.tally.dropped += 1
      await ctx.db.collection('sourcedPeople').update(r.id, {
        run: input.runId,
        outcome: 'dropped',
        stage: 'done',
        dropReason: dropReasonFor(check.verdict),
        email: null,
        name: null,
        workState: null,
        ...checkedPatch,
      })
      break
    }

    input.tally.verified += 1
    verifiedCount += 1

    const ws = (r.workState && typeof r.workState === 'object' ? r.workState : {}) as Record<string, unknown>
    const domain = r.domain ?? email.slice(email.lastIndexOf('@') + 1)
    const websiteUri =
      (typeof ws.websiteUri === 'string' && ws.websiteUri) ||
      (typeof ws.website === 'string' && ws.website) ||
      `https://${domain}`
    const primaryType =
      (typeof ws.primaryType === 'string' && ws.primaryType) ||
      (typeof ws.industry === 'string' && ws.industry) ||
      null
    const locality = typeof ws.locality === 'string' ? ws.locality : null
    const rating = typeof ws.rating === 'number' ? ws.rating : null
    const ratingCount = typeof ws.userRatingCount === 'number' ? ws.userRatingCount : null
    const ratingPart = rating === null ? '' : `; rating ${rating}${ratingCount === null ? '' : ` (${ratingCount} reviews)`}`
    const readUrls = Array.isArray(ws.readUrls) ? ws.readUrls.filter((u): u is string => typeof u === 'string') : []
    const seedFacts = Array.isArray(ws.seedFacts) ? (ws.seedFacts as GroundedSeedFact[]) : []
    const pageExcerpts: DossierWorkState['pageExcerpts'] = Array.isArray(ws.pageExcerpts)
      ? [...(ws.pageExcerpts as DossierWorkState['pageExcerpts'])]
      : []
    const contactPageUrl = typeof ws.contactPageUrl === 'string' ? ws.contactPageUrl : null
    const contactSnippet = typeof ws.contactSnippet === 'string' ? ws.contactSnippet : null
    if (contactPageUrl && contactSnippet && !pageExcerpts.some((p) => p.url === contactPageUrl)) {
      pageExcerpts.push({ url: contactPageUrl, title: 'Contact', excerpt: contactSnippet })
    }

    const envelope: CandidateDossierEnvelope = {
      dossierState: {
        phase: pageExcerpts.length > 0 && readUrls.length > 0 ? 'synthesize' : 'read_home',
        companyName: (r.companyName ?? domain).slice(0, 200),
        domain: domain.slice(0, 253),
        websiteUrl: safeUrl(websiteUri) ?? `https://${domain}`,
        language: input.language,
        marketRef: input.plan.marketRef,
        marketName: input.plan.marketName,
        ownerName: typeof ws.linkedOwnerName === 'string' ? ws.linkedOwnerName : null,
        ownerRole: typeof ws.linkedOwnerRole === 'string' ? ws.linkedOwnerRole : (r.jobTitle ?? null),
        ownerSourceUrl: contactPageUrl ?? (readUrls[0] ?? null),
        primaryType,
        locality,
        readUrls,
        pageExcerpts,
        seedFacts,
        pendingReadUrl: null,
        rounds: 0,
        spentCents: 0,
      },
      candidateMeta: {
        website: websiteUri,
        industry: primaryType,
        employees: typeof ws.employees === 'number' ? ws.employees : null,
        linkedinUrl: typeof ws.linkedinUrl === 'string' ? ws.linkedinUrl : null,
        seniority: typeof ws.seniority === 'string' ? ws.seniority : (input.sourceTag === 'signals_places' ? 'owner' : null),
        summary:
          typeof ws.summary === 'string'
            ? ws.summary
            : locality
              ? `${primaryType ?? 'Local business'} in ${locality}${ratingPart}`
              : null,
        sourceTag: input.sourceTag,
        sourceLabel: input.sourceLabel,
      },
    }

    await ctx.db.collection('sourcedPeople').update(r.id, {
      run: input.runId,
      outcome: 'pending',
      stage: 'dossier',
      dossierStatus: 'building',
      workState: envelope as unknown as Record<string, unknown>,
      ...checkedPatch,
    })
    break
  }

  return { verifiedCount, deferredIds, halt }
}

/**
 * Advances ONE verified candidate through dossier building (1 paid step per tick) and then
 * ingests it into OpenCRM + Pipeline via `organization@1.upsert`, `target-account@1.upsert`,
 * `target-account@1.addFacts`, and `lead@2.ingest` (with `dossier`). A lead only counts as
 * ready (`added`) once its dossier exists.
 */
export async function stepCandidateDossierAndIngest(
  ctx: Ctx,
  input: {
    plan: Plan
    runId: string
    basis: (typeof LEAD_BASES)[number]
    tally: Tally
    collectedBy?: string
  },
  row: SourcedPersonRecord,
): Promise<
  | { status: 'continue' }
  | { status: 'added' }
  | { status: 'dropped' }
  | { status: 'no_pipeline' }
  | { status: 'halt'; haltStatus: Exclude<RunStatus, 'running'>; haltMessage: string }
> {
  const email = (row.email ?? '').trim().toLowerCase()
  const verdict: EmailVerdict = row.emailVerdict ?? 'valid'
  const ws = (row.workState && typeof row.workState === 'object' ? row.workState : null) as CandidateDossierEnvelope | null

  if (!email || !ws?.dossierState || !ws.candidateMeta) {
    input.tally.dropped += 1
    await ctx.db.collection('sourcedPeople').update(row.id, {
      outcome: 'dropped',
      stage: 'done',
      dropReason: 'no_dossier',
      dossierStatus: 'failed',
      email: null,
      name: null,
      workState: null,
    })
    return { status: 'dropped' }
  }

  let facts: DossierFact[] | null = row.stage === 'ingesting' && Array.isArray(ws.builtFacts) && ws.builtFacts.length > 0 ? ws.builtFacts : null

  if (!facts) {
    const outcome = await advanceDossierStep(ctx, ws.dossierState, {
      runId: input.runId,
      collectedBy: input.collectedBy ?? 'signals/dossier',
    })
    if (outcome.status === 'continue') {
      await ctx.db.collection('sourcedPeople').update(row.id, {
        stage: 'dossier',
        dossierStatus: 'building',
        workState: { ...ws, dossierState: outcome.state } as unknown as Record<string, unknown>,
      })
      return { status: 'continue' }
    }
    if (outcome.status === 'halt') {
      await ctx.db.collection('sourcedPeople').update(row.id, {
        stage: 'dossier',
        dossierStatus: 'building',
        workState: { ...ws, dossierState: outcome.state } as unknown as Record<string, unknown>,
      })
      return { status: 'halt', haltStatus: outcome.haltStatus, haltMessage: outcome.haltMessage }
    }
    if (outcome.status === 'failed' || outcome.facts.length === 0) {
      input.tally.dropped += 1
      await ctx.db.collection('sourcedPeople').update(row.id, {
        outcome: 'dropped',
        stage: 'done',
        dropReason: 'no_dossier',
        dossierStatus: 'failed',
        email: null,
        name: null,
        workState: null,
      })
      return { status: 'dropped' }
    }
    facts = outcome.facts
    // Persist completed dossier facts before ingesting so a crash during ingest does not rebuild the dossier.
    await ctx.db.collection('sourcedPeople').update(row.id, {
      stage: 'ingesting',
      dossierStatus: 'ready',
      dossierFactsCount: facts.length,
      dossierBuiltAt: new Date().toISOString(),
      workState: { ...ws, builtFacts: facts } as unknown as Record<string, unknown>,
    })
  }

  const emailHash = row.emailHash ?? (await sha256(email))
  const lead = await handOverVerifiedLead(
    ctx,
    {
      plan: input.plan,
      basis: input.basis,
      sourceTag: ws.candidateMeta.sourceTag,
      sourceLabel: ws.candidateMeta.sourceLabel,
    },
    {
      rowId: row.id,
      email,
      emailHash,
      name: row.name ?? null,
      jobTitle: row.jobTitle ?? null,
      companyName: row.companyName ?? null,
      domain: row.domain ?? null,
      website: ws.candidateMeta.website,
      industry: ws.candidateMeta.industry,
      employees: ws.candidateMeta.employees,
      linkedinUrl: ws.candidateMeta.linkedinUrl,
      seniority: ws.candidateMeta.seniority,
      attempts: row.attempts ?? 1,
      summary: ws.candidateMeta.summary,
      preVerifiedVerdict: verdict,
      dossier: facts,
    },
    verdict,
  )

  if (lead === 'no_pipeline') return { status: 'no_pipeline' }
  if (lead === 'ambiguous_person') {
    input.tally.dropped += 1
    await ctx.db.collection('sourcedPeople').update(row.id, {
      outcome: 'dropped',
      stage: 'done',
      dropReason: 'ambiguous_person',
      email: null,
      name: null,
      workState: null,
    })
    return { status: 'dropped' }
  }
  if (lead.suppressed) {
    input.tally.dropped += 1
    await ctx.db.collection('sourcedPeople').update(row.id, {
      outcome: 'dropped',
      stage: 'done',
      dropReason: 'suppressed',
      leadV2Ref: lead.ref,
      personRef: lead.personRef,
      organizationRef: lead.organizationRef,
      targetAccountRef: lead.targetAccountRef,
      email: null,
      name: null,
      workState: null,
    })
    return { status: 'dropped' }
  }

  const nowIso = new Date().toISOString()
  input.tally.dossiersReady += 1
  input.tally.added += 1
  await ctx.db.collection('sourcedPeople').update(row.id, {
    run: input.runId,
    outcome: 'added',
    stage: 'done',
    dropReason: null,
    dossierStatus: 'ready',
    dossierFactsCount: facts.length,
    dossierBuiltAt: nowIso,
    organizationRef: lead.organizationRef,
    personRef: lead.personRef,
    targetAccountRef: lead.targetAccountRef,
    leadV2Ref: lead.ref,
    email: null,
    name: null,
    workState: null,
  })
  return { status: 'added' }
}
