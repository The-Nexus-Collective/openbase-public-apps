import { f, type Where } from '@openbase/app-sdk'
import {
  createWorker,
  defineAction,
  defineTrigger,
  OpenBaseError,
  widget,
} from '@openbase/app-sdk/server'
import app, { ACCOUNT_TIERS, MODEL, STREAM_SOURCES } from '../openbase.app'
import { PIPELINE_CRM_REQUIRED_HINT } from '../shared/crm-hints'
import { contracts, textOf } from './contracts'
import { requireAdminOnly, requireAnalystOrAdmin } from './guards'
import { sourcingActions, sourcingTriggers } from './lead-sourcing'
import {
  buildProviderStatus,
  ENRICHMENT_PURPOSE,
  failureFromConnectorError,
  listHttpApiAccounts,
  providerConnectStep,
  providerFailureFromHttp,
  selectHttpApiAccount,
  SIGNAL_PROVIDERS,
} from './providers'

const BATCH = 20

type RawFormatsBridge = {
  call: (
    format: string,
    action: string,
    input: Record<string, unknown>,
    options?: { idempotencyKey?: string },
  ) => Promise<{ status: string; result?: unknown }>
}

function isAmbiguousPersonConflict(err: unknown): boolean {
  if (!(err instanceof OpenBaseError) || err.code !== 'conflict') return false
  if (err.details?.reason === 'ambiguous') return true
  if (err.issues?.some((issue) => issue.toLowerCase().includes('ambiguous'))) return true
  return err.message.toLowerCase().includes('ambiguous')
}

async function callContract<T = Record<string, unknown>>(
  formats: unknown,
  contract: string,
  action: string,
  input: Record<string, unknown>,
  options?: { idempotencyKey?: string },
): Promise<T | null> {
  const bridge = formats as RawFormatsBridge
  const res = await bridge.call(contract, action, input, options)
  if (res.status === 'none') return null
  return (res.result ?? null) as T | null
}

function normalizeDomain(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .split('/')[0]!
    .split(':')[0]!
}

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase()
}

function safeKey(raw: string): string {
  return raw.replace(/[^A-Za-z0-9._:-]/g, '-').slice(0, 120)
}

function safeJsonParse<T>(raw: string, fallback: T): T {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
  try {
    return JSON.parse(cleaned) as T
  } catch {
    return fallback
  }
}

const configureSignals = defineAction(
  app,
  {
    effect: 'write',
    title: 'Configure signal enrichment and webhooks',
    description:
      'Saves optional company-enrichment API URL (and requests its origin for Admin → Outgoing requests), sets up product-milestone and session-replay webhook links, and installs website statistics consent snippets (admin only). API keys are never action inputs — connect the enrichment API key via the assistant’s secure key card or Settings → Connections → REST API (auth style bearer) and grant it to Signals. Use configureLeadSourcing instead for Google Places, MillionVerifier and Apollo.',
    input: {
      enrichmentEndpointUrl: f.string({ maxLength: 500, label: 'Company enrichment API URL' }),
      replayBaseUrl: f.string({ maxLength: 500, label: 'Session replay base URL' }),
      consentDomains: f.string({
        maxLength: 500,
        label: 'Public website domains for statistics consent snippet (comma-separated)',
      }),
      replayScriptUrl: f.string({ maxLength: 500, label: 'Privacy-masked session replay script URL' }),
    },
  },
  async (input, ctx) => {
    requireAdminOnly(ctx.user.role)

    const [existing] = await ctx.db.collection('providerConfig').list({ where: { scope: 'workspace' }, limit: 1 })

    if (input.enrichmentEndpointUrl) {
      const origin = new URL(input.enrichmentEndpointUrl).origin
      await ctx.http.origins.request({
        origin,
        purpose: ENRICHMENT_PURPOSE,
      })
    }

    let plgHookUrl = existing?.plgHookUrl ?? null
    let plgHookId = existing?.plgHookId ?? null
    const existingPlg = (await ctx.hooks.list({ target: 'plg-events' }))[0]
    if (!existingPlg || !plgHookUrl) {
      if (existingPlg) await ctx.hooks.revoke(existingPlg.id)
      const created = await ctx.hooks.create({
        action: 'handleSignalWebhook',
        target: 'plg-events',
        name: 'PLG Product-Qualified-Account Milestones',
      })
      plgHookId = created.hook.id
      plgHookUrl = created.url
    }

    let replayHookUrl = existing?.replayHookUrl ?? null
    let replayHookId = existing?.replayHookId ?? null
    const existingReplay = (await ctx.hooks.list({ target: 'replay-events' }))[0]
    if (!existingReplay || !replayHookUrl) {
      if (existingReplay) await ctx.hooks.revoke(existingReplay.id)
      const created = await ctx.hooks.create({
        action: 'handleSignalWebhook',
        target: 'replay-events',
        name: 'Privacy-Masked Session Replay Friction',
      })
      replayHookId = created.hook.id
      replayHookUrl = created.url
    }

    let snippetKey: string | null = null
    const domainList = (input.consentDomains ?? '')
      .split(',')
      .map((d: string) => normalizeDomain(d))
      .filter((d: string) => d.length >= 3)

    if (domainList.length > 0 && input.replayScriptUrl) {
      const existingDomains = await ctx.hosting.domains.list()
      const existingHostnames = new Set(existingDomains.map((d) => d.domain))
      for (const dom of domainList) {
        if (!existingHostnames.has(dom)) {
          await ctx.hosting.domains.add(dom)
        }
      }
      const replayOrigin = new URL(input.replayScriptUrl).origin
      const snippet = await ctx.hosting.snippets.set({
        key: 'opengtm-signals-replay',
        vendor: 'OpenGTM Signals Replay Bridge',
        purpose: 'First-party product analytics and input-masked session friction markers after statistics consent.',
        category: 'statistics',
        position: 'head',
        src: input.replayScriptUrl,
        origins: [replayOrigin],
        domains: domainList,
      })
      snippetKey = snippet.key
    }

    const patch = {
      scope: 'workspace' as const,
      enrichmentEndpointUrl: input.enrichmentEndpointUrl ?? existing?.enrichmentEndpointUrl ?? null,
      replayBaseUrl: input.replayBaseUrl ?? existing?.replayBaseUrl ?? null,
      consentDomains: domainList.length > 0 ? domainList.join(', ') : (existing?.consentDomains ?? null),
      snippetKey: snippetKey ?? existing?.snippetKey ?? null,
      plgHookId,
      plgHookUrl,
      replayHookId,
      replayHookUrl,
    }

    if (existing) {
      await ctx.db.collection('providerConfig').update(existing.id, patch)
    } else {
      await ctx.db.collection('providerConfig').insert(patch)
    }

    return {
      configured: true,
      plgHookUrl: plgHookUrl!,
      replayHookUrl: replayHookUrl!,
      snippetKey,
    }
  },
)

const createListeningStream = defineAction(
  app,
  {
    effect: 'write',
    title: 'Add web listening stream',
    description:
      'Adds a recurring web, community, social, job-board or review search stream in Signals to watch for buying-intent mentions tied to an existing market (does not create a market). Get market refs from leadSourcingSetup.',
    input: {
      name: f.string({ required: true, maxLength: 160, label: 'Stream name' }),
      marketRef: f.string({ maxLength: 200, label: 'Market', description: 'Optional Playbooks market ref (from leadSourcingSetup).' }),
      sourceKind: f.enum(STREAM_SOURCES, { required: true, label: 'Source kind' }),
      query: f.string({ required: true, maxLength: 400, label: 'Search query' }),
      minIntentWeight: f.number({ min: 1, max: 100, integer: true, label: 'Minimum intent weight (default 20)' }),
    },
  },
  async (input, ctx) => {
    await requireAnalystOrAdmin(ctx.user.role, ctx.access)
    if (input.marketRef) {
      const m = await ctx.formats.get(input.marketRef)
      if (!m) throw new OpenBaseError(404, 'market_not_found', 'Playbooks market@1 reference not found.')
    }
    const stream = await ctx.db.collection('listeningStreams').insert({
      name: input.name.trim(),
      marketRef: input.marketRef ?? null,
      sourceKind: input.sourceKind,
      query: input.query.trim(),
      minIntentWeight: input.minIntentWeight ?? 20,
      status: 'active',
    })
    return { stream }
  },
)

const queueTamAccounts = defineAction(
  app,
  {
    effect: 'write',
    title: 'Queue company for enrichment',
    description:
      'Adds a target company or former-champion job change to the Signals enrichment queue for background research. Use enrichCandidate to enrich one queued company right away.',
    input: {
      companyName: f.string({ required: true, maxLength: 200, label: 'Company name' }),
      domain: f.string({ required: true, maxLength: 253, label: 'Company domain' }),
      website: f.string({ maxLength: 500, label: 'Website URL' }),
      marketRef: f.string({ maxLength: 200, label: 'Market', description: 'Optional Playbooks market ref (from leadSourcingSetup).' }),
      tier: f.enum(ACCOUNT_TIERS, { label: 'Target tier' }),
      source: f.string({ maxLength: 80, label: 'Discovery source' }),
      championName: f.string({ maxLength: 160, label: 'Former champion / contact name' }),
      championEmail: f.string({ maxLength: 254, label: 'Former champion / contact email' }),
      championRoleTitle: f.string({ maxLength: 160, label: 'New role title' }),
      championPreviousCompany: f.string({ maxLength: 200, label: 'Previous customer company' }),
    },
  },
  async (input, ctx) => {
    await requireAnalystOrAdmin(ctx.user.role, ctx.access)
    const domain = normalizeDomain(input.domain)
    if (domain.length < 3 || !domain.includes('.')) {
      throw new OpenBaseError(400, 'invalid_domain', 'Provide a valid company domain.')
    }

    const candidate = await ctx.db.collection('tamCandidates').insert({
      companyName: input.companyName.trim(),
      domain,
      website: input.website ?? `https://${domain}`,
      marketRef: input.marketRef ?? null,
      source: (input.source ?? 'tam_discovery').trim(),
      tier: input.tier ?? 'tier_2',
      championName: input.championName?.trim() ?? null,
      championEmail: input.championEmail ? normalizeEmail(input.championEmail) : null,
      championRoleTitle: input.championRoleTitle?.trim() ?? null,
      championPreviousCompany: input.championPreviousCompany?.trim() ?? null,
      status: 'queued',
    })

    await ctx.timers.set({
      trigger: 'runWaterfallBatch',
      key: `waterfall-batch:${candidate.id}`,
      at: new Date(Date.now() + 60_000),
      data: { batchSize: BATCH },
    })

    return { candidate }
  },
)

const enrichCandidate = defineAction(
  app,
  {
    effect: 'write',
    title: 'Enrich queued company now',
    description:
      'Runs company research right now (enrichment API, live website read and Company Brain notes) for one queued company and pushes the enriched account and optional champion lead into Pipeline.',
    input: {
      candidateId: f.string({
        required: true,
        maxLength: 120,
        label: 'Queued company ID',
        description: 'Candidate ID returned by queueTamAccounts (or from reading tamCandidates).',
      }),
    },
  },
  async (input, ctx) => {
    await requireAnalystOrAdmin(ctx.user.role, ctx.access)
    const candidate = await ctx.db.collection('tamCandidates').get(input.candidateId)
    if (!candidate) throw new OpenBaseError(404, 'not_found', 'TAM candidate not found.')
    if (candidate.status === 'promoted' || candidate.status === 'discarded') {
      return {
        candidateId: candidate.id,
        status: candidate.status,
        organizationRef: candidate.organizationRef ?? null,
        personRef: candidate.personRef ?? null,
        targetAccountRef: candidate.targetAccountRef ?? null,
        leadV2Ref: candidate.leadV2Ref ?? null,
        accountRef: candidate.accountRef ?? null,
        leadRef: candidate.leadRef ?? null,
        proposalId: null,
      }
    }

    const [cfg] = await ctx.db.collection('providerConfig').list({ where: { scope: 'workspace' }, limit: 1 })
    let firmographics: Record<string, unknown> = {}
    let enrichmentProvider:
      | { status: 'not_configured' }
      | { status: 'ok'; httpStatus: number }
      | { status: 'needs_setup'; reason: string; nextStep: string | null }
      | { status: 'failed'; reason: string; httpStatus: number } = { status: 'not_configured' }

    if (cfg?.enrichmentEndpointUrl) {
      let enrichmentOrigin: string | null = null
      let enrichmentBaseUrl: string | null = null
      let enrichmentPath: string | null = null
      try {
        const parsedUrl = new URL(cfg.enrichmentEndpointUrl)
        enrichmentOrigin = parsedUrl.origin
        enrichmentPath = parsedUrl.pathname || '/'
        enrichmentBaseUrl = `${parsedUrl.origin}${parsedUrl.pathname}`.replace(/\/+$/, '') || parsedUrl.origin
      } catch {
        enrichmentOrigin = null
        enrichmentBaseUrl = null
        enrichmentPath = null
      }
      if (enrichmentOrigin && enrichmentBaseUrl && enrichmentPath) {
        const [accounts, origins] = await Promise.all([listHttpApiAccounts(ctx.connectors), ctx.http.origins.list()])
        const providerStatus = buildProviderStatus(SIGNAL_PROVIDERS.enrichment, {
          origin: enrichmentOrigin,
          baseUrl: enrichmentBaseUrl,
          requiredPaths: [enrichmentPath],
          origins,
          accounts,
          requestAction: 'configureSignals',
        })
        const account = selectHttpApiAccount(accounts, enrichmentOrigin, [enrichmentPath])
        if (!account || !providerStatus.originApproved) {
          enrichmentProvider = {
            status: 'needs_setup',
            reason: !account ? 'not_connected' : 'not_approved',
            nextStep: providerStatus.nextStep,
          }
        } else {
          const endpoint = `${cfg.enrichmentEndpointUrl.replace(/\/$/, '')}?domain=${encodeURIComponent(candidate.domain)}`
          try {
            const res = await ctx.connectors.request({
              connector: 'http_api',
              account: account.id,
              url: endpoint,
              method: 'GET',
            })
            if (res.status >= 200 && res.status < 300) {
              firmographics = safeJsonParse<Record<string, unknown>>(res.body, {})
              enrichmentProvider = { status: 'ok', httpStatus: res.status }
            } else {
              const failure = providerFailureFromHttp(res.status, res.body)
              enrichmentProvider = { status: 'failed', reason: failure.reason, httpStatus: res.status }
            }
          } catch (err) {
            const failure = failureFromConnectorError(err)
            if (failure.reason === 'not_connected') {
              enrichmentProvider = {
                status: 'needs_setup',
                reason: 'not_connected',
                nextStep: providerConnectStep(
                  {
                    name: SIGNAL_PROVIDERS.enrichment.name,
                    origin: enrichmentOrigin,
                    baseUrl: enrichmentBaseUrl,
                    authStyle: SIGNAL_PROVIDERS.enrichment.authStyle,
                    authName: SIGNAL_PROVIDERS.enrichment.authName,
                  },
                  { originRequested: providerStatus.originRequested, connectionGranted: false, originApproved: providerStatus.originApproved },
                  'configureSignals',
                ),
              }
            } else {
              enrichmentProvider = { status: 'failed', reason: failure.reason, httpStatus: failure.status }
            }
          }
        }
      } else {
        enrichmentProvider = { status: 'failed', reason: 'invalid_endpoint', httpStatus: 0 }
      }
    }

    const websiteUrl = candidate.website ?? `https://${candidate.domain}`
    const page = await ctx.web.read({ url: websiteUrl }).catch(() => null)

    const brainRes = await callContract<{ hits?: Array<{ title: string; excerpt?: string }> }>(
      ctx.formats,
      'knowledge@1',
      'search',
      { query: `${candidate.companyName} ${candidate.industry ?? ''}`.trim(), limit: 3 },
    )
    const brainSnippet = (brainRes?.hits ?? [])
      .map((h) => `${h.title}: ${h.excerpt ?? ''}`)
      .join('\n')
      .slice(0, 1_200)

    const aiRes = await ctx.ai.text({
      model: MODEL,
      system: [
        'You synthesize account dossiers from structured firmographic API data, live website text, and verified Company Brain context.',
        'Rely strictly on the supplied evidence; do not invent funding amounts, employee counts, or product capabilities.',
        'Return JSON with keys: industry (string), employeeCount (integer >= 0), fundingStage (string), techStack (string), icpFitScore (integer 0..100), dossierSummary (string), championGreetingSubject (string), championGreetingBody (string).',
      ].join(' '),
      prompt: JSON.stringify({
        companyName: candidate.companyName,
        domain: candidate.domain,
        championName: candidate.championName ?? null,
        championRoleTitle: candidate.championRoleTitle ?? null,
        championPreviousCompany: candidate.championPreviousCompany ?? null,
        firmographics,
        websiteExcerpt: page?.markdown?.slice(0, 2_000) ?? '',
        brainContext: brainSnippet,
      }),
      output: 'json',
      temperature: 0.2,
      maxTokens: 700,
    })

    const parsed = safeJsonParse<{
      industry?: string
      employeeCount?: number
      fundingStage?: string
      techStack?: string
      icpFitScore?: number
      dossierSummary?: string
      championGreetingSubject?: string
      championGreetingBody?: string
    }>(aiRes.text, {})

    const industry = String(parsed.industry ?? firmographics.industry ?? candidate.industry ?? 'Software').slice(0, 120)
    const employeeCount = Math.max(
      0,
      Math.round(Number(parsed.employeeCount ?? firmographics.employees ?? candidate.employeeCount ?? 50)),
    )
    const fundingStage = String(parsed.fundingStage ?? firmographics.fundingStage ?? candidate.fundingStage ?? 'Unknown').slice(0, 120)
    const techStack = String(parsed.techStack ?? firmographics.techStack ?? candidate.techStack ?? '').slice(0, 500)
    const icpFitScore = Math.max(0, Math.min(100, Math.round(Number(parsed.icpFitScore ?? 75))))
    const dossierSummary = String(
      parsed.dossierSummary || `${candidate.companyName} (${candidate.domain}) enriched across waterfall sources.`,
    ).slice(0, 3_900)

    await ctx.db.collection('tamCandidates').update(candidate.id, {
      industry,
      employeeCount,
      fundingStage,
      techStack,
      icpFitScore,
      dossierSummary,
    })

    let current = candidate
    if (current.status === 'queued') {
      current = await ctx.db.collection('tamCandidates').transition(candidate.id, 'markEnriched')
    }

    const upsertedOrg = await callContract<{ id: string }>(
      ctx.formats,
      'organization@1',
      'upsert',
      {
        name: candidate.companyName.slice(0, 200),
        domain: candidate.domain.slice(0, 253),
        website: websiteUrl.slice(0, 500),
        industry: industry.slice(0, 120),
        sizeRange: `${employeeCount}`.slice(0, 60),
      },
      { idempotencyKey: safeKey(`tam-org-v2:${candidate.id}`) },
    )

    let organizationRef = upsertedOrg?.id ?? candidate.organizationRef ?? null
    let targetAccountRef = candidate.targetAccountRef ?? null
    let holderMissing = !upsertedOrg

    if (organizationRef) {
      const upsertedTa = await callContract<{ id: string }>(
        ctx.formats,
        'target-account@1',
        'upsert',
        {
          organization: organizationRef,
          ...(candidate.marketRef ? { market: candidate.marketRef } : {}),
          tier: candidate.tier,
          summary: dossierSummary.slice(0, 1_900),
        },
        { idempotencyKey: safeKey(`tam-ta-v2:${candidate.id}`) },
      )
      if (!upsertedTa) holderMissing = true
      targetAccountRef = upsertedTa?.id ?? targetAccountRef
    }

    if (targetAccountRef) {
      const isChampionMove = Boolean(candidate.championEmail && candidate.championPreviousCompany)
      const sigRes = await callContract(
        ctx.formats,
        'target-account@1',
        'signal',
        {
          targetAccount: targetAccountRef,
          kind: isChampionMove ? 'job_change' : 'waterfall_enriched',
          source: 'signals',
          weight: isChampionMove ? 35 : Math.max(10, Math.round(icpFitScore / 4)),
          summary: isChampionMove
            ? `Former champion ${candidate.championName ?? candidate.championEmail} joined ${candidate.companyName} as ${candidate.championRoleTitle ?? 'leader'} (previously ${candidate.championPreviousCompany}).`
            : dossierSummary.slice(0, 900),
          sourceUrl: websiteUrl,
        },
        { idempotencyKey: safeKey(`tam-sig-v2:${candidate.id}`) },
      )
      if (!sigRes) holderMissing = true
    }

    let personRef = candidate.personRef ?? null
    let leadV2Ref = candidate.leadV2Ref ?? null
    let proposalId: string | null = null

    if (candidate.championEmail) {
      let ingestedLead: {
        id: string
        person?: string | null
        organization?: string | null
        targetAccount?: string | null
        suppressed: boolean
      } | null = null
      let leadAmbiguous = false
      try {
        ingestedLead = await callContract<{
          id: string
          person?: string | null
          organization?: string | null
          targetAccount?: string | null
          suppressed: boolean
        }>(
          ctx.formats,
          'lead@2',
          'ingest',
          {
            email: normalizeEmail(candidate.championEmail),
            name: (candidate.championName || candidate.championEmail).slice(0, 160),
            companyName: candidate.companyName.slice(0, 200),
            domain: candidate.domain.slice(0, 253),
            ...(candidate.marketRef ? { market: candidate.marketRef } : {}),
            ...(candidate.championRoleTitle ? { jobTitle: candidate.championRoleTitle.slice(0, 160) } : {}),
            role: candidate.championPreviousCompany ? 'champion' : 'decision_maker',
            basis: 'opt_out',
            source: candidate.championPreviousCompany ? 'champion_job_change' : 'tam_waterfall',
          },
          { idempotencyKey: safeKey(`tam-lead-v2:${candidate.id}`) },
        )
      } catch (err) {
        if (isAmbiguousPersonConflict(err)) leadAmbiguous = true
        else throw err
      }
      if (!ingestedLead) {
        if (!leadAmbiguous) holderMissing = true
      } else {
        personRef = textOf(ingestedLead.person) ?? personRef
        organizationRef = textOf(ingestedLead.organization) ?? organizationRef
        targetAccountRef = textOf(ingestedLead.targetAccount) ?? targetAccountRef
        if (!ingestedLead.suppressed) {
          leadV2Ref = ingestedLead.id
          if (candidate.championPreviousCompany) {
            const prop = await callContract<{ proposalId?: string }>(
              ctx.formats,
              'lead@2',
              'propose',
              {
                lead: leadV2Ref,
                channel: 'email',
                kind: 'champion_congrats',
                subject: (parsed.championGreetingSubject || `Congrats on the new role at ${candidate.companyName}`).slice(0, 250),
                body: (
                  parsed.championGreetingBody ||
                  `Hi ${candidate.championName ?? 'there'}, congrats on stepping into your new role at ${candidate.companyName}! Wishing you a great start with the team.`
                ).slice(0, 4_000),
                rationale: `Former champion from ${candidate.championPreviousCompany} moved to ${candidate.companyName}.`,
              },
              { idempotencyKey: safeKey(`tam-prop-v2:${candidate.id}`) },
            )
            if (!prop) holderMissing = true
            proposalId = prop?.proposalId ?? null
          }
        }
      }
    }

    await ctx.db.collection('signalEvents').insert({
      domain: candidate.domain,
      companyName: candidate.companyName,
      organizationRef,
      personRef,
      targetAccountRef,
      leadV2Ref,
      category: candidate.championPreviousCompany ? 'job_change' : 'funding',
      weight: candidate.championPreviousCompany ? 35 : Math.max(10, Math.round(icpFitScore / 4)),
      summary: dossierSummary.slice(0, 1_900),
      sourceUrl: websiteUrl,
      proposalId,
    })

    await ctx.db.collection('tamCandidates').update(candidate.id, {
      organizationRef,
      personRef,
      targetAccountRef,
      leadV2Ref,
    })

    if (targetAccountRef && current.status === 'enriched') {
      current = await ctx.db.collection('tamCandidates').transition(candidate.id, 'promoteCandidate')
    }

    return {
      candidateId: candidate.id,
      status: current.status,
      organizationRef,
      personRef,
      targetAccountRef,
      leadV2Ref,
      accountRef: candidate.accountRef ?? null,
      leadRef: candidate.leadRef ?? null,
      proposalId,
      enrichmentProvider,
      ...(holderMissing ? { holderMissing: true, hint: PIPELINE_CRM_REQUIRED_HINT } : {}),
    }
  },
)

const scanListeningStream = defineAction(
  app,
  {
    effect: 'write',
    title: 'Scan listening stream now',
    description:
      'Searches the web right now for one active listening stream, filters genuine buying intent from chatter using Company Brain notes, logs signal events and updates Pipeline accounts.',
    input: {
      streamId: f.string({
        required: true,
        maxLength: 120,
        label: 'Listening stream ID',
        description: 'Stream ID returned by createListeningStream (or from reading listeningStreams).',
      }),
    },
  },
  async (input, ctx) => {
    await requireAnalystOrAdmin(ctx.user.role, ctx.access)
    const stream = await ctx.db.collection('listeningStreams').get(input.streamId)
    if (!stream) throw new OpenBaseError(404, 'not_found', 'Listening stream not found.')
    if (stream.status !== 'active') {
      throw new OpenBaseError(409, 'stream_inactive', `Stream "${stream.name}" is ${stream.status}.`)
    }

    const searchRes = await ctx.web.search({ query: stream.query, recency: 'day', limit: 5 })
    const searchHits = searchRes.results
    const brainRes = await callContract<{ hits?: Array<{ title: string; excerpt?: string }> }>(
      ctx.formats,
      'knowledge@1',
      'search',
      { query: stream.query, limit: 3 },
    )
    const brainContext = (brainRes?.hits ?? []).map((h) => `${h.title}: ${h.excerpt ?? ''}`).join('\n').slice(0, 1_000)

    let captured = 0
    let holderMissing = false
    const createdEventIds: string[] = []

    for (const hit of searchHits) {
      const aiRes = await ctx.ai.text({
        model: MODEL,
        system: [
          'You evaluate public web, community, social and job-board mentions to separate genuine B2B buying or evaluation intent from unrelated chatter.',
          'Ground any suggested helpful response strictly in the supplied Company Brain context without promotional hype.',
          'Return JSON: { relevant: boolean, weight: integer 0..100, companyDomain: string, companyName: string, summary: string, draftReply: string }.',
        ].join(' '),
        prompt: JSON.stringify({
          streamSource: stream.sourceKind,
          hit,
          brainContext,
        }),
        output: 'json',
        temperature: 0.1,
        maxTokens: 450,
      })

      const cls = safeJsonParse<{
        relevant?: boolean
        weight?: number
        companyDomain?: string
        companyName?: string
        summary?: string
        draftReply?: string
      }>(aiRes.text, {})

      const weight = Math.max(0, Math.min(100, Math.round(Number(cls.weight ?? 0))))
      if (!cls.relevant || weight < stream.minIntentWeight) continue

      const rawDomain = cls.companyDomain ? normalizeDomain(cls.companyDomain) : normalizeDomain(hit.url)
      const companyName = (cls.companyName || rawDomain).slice(0, 200)
      const category = stream.sourceKind === 'jobs' ? 'hiring_signal' : 'community_intent'

      let organizationRef: string | null = null
      let targetAccountRef: string | null = null
      if (rawDomain && rawDomain.includes('.')) {
        const upsertedOrg = await callContract<{ id: string }>(
          ctx.formats,
          'organization@1',
          'upsert',
          {
            name: companyName,
            domain: rawDomain,
          },
          { idempotencyKey: safeKey(`scan-org-v2:${stream.id}:${hit.url}`) },
        )
        organizationRef = upsertedOrg?.id ?? null
        if (!upsertedOrg) holderMissing = true
        if (organizationRef) {
          const upsertedTa = await callContract<{ id: string }>(
            ctx.formats,
            'target-account@1',
            'upsert',
            {
              organization: organizationRef,
              ...(stream.marketRef ? { market: stream.marketRef } : {}),
              tier: 'tier_2',
            },
            { idempotencyKey: safeKey(`scan-ta-v2:${stream.id}:${hit.url}`) },
          )
          targetAccountRef = upsertedTa?.id ?? null
          if (!upsertedTa) holderMissing = true
          if (targetAccountRef) {
            const sigRes = await callContract(
              ctx.formats,
              'target-account@1',
              'signal',
              {
                targetAccount: targetAccountRef,
                kind: category,
                source: `signals:${stream.sourceKind}`,
                weight,
                summary: (cls.summary || hit.title).slice(0, 900),
                sourceUrl: hit.url,
              },
              { idempotencyKey: safeKey(`scan-sig-v2:${stream.id}:${hit.url}`) },
            )
            if (!sigRes) holderMissing = true
          }
        }
      }

      const ev = await ctx.db.collection('signalEvents').insert({
        domain: rawDomain || 'community.unknown',
        companyName,
        organizationRef,
        targetAccountRef,
        stream: stream.id,
        category,
        weight,
        summary: (cls.summary || `${hit.title} — ${hit.snippet}`).slice(0, 1_900),
        sourceUrl: hit.url,
        draftReply: cls.draftReply ? cls.draftReply.slice(0, 2_900) : null,
      })
      createdEventIds.push(ev.id)
      captured++
    }

    await ctx.db.collection('listeningStreams').update(stream.id, {
      lastScannedAt: new Date().toISOString(),
    })

    return {
      scanned: searchHits.length,
      captured,
      signalEventIds: createdEventIds,
      ...(holderMissing ? { holderMissing: true, hint: PIPELINE_CRM_REQUIRED_HINT } : {}),
    }
  },
)

const proposeSocialReply = defineAction(
  app,
  {
    effect: 'write',
    title: 'Propose community or LinkedIn reply',
    description:
      'Submits a draft community or LinkedIn reply for a captured buying signal into the Pipeline approval queue so a person can review and approve it before posting.',
    input: {
      signalEventId: f.string({
        required: true,
        maxLength: 120,
        label: 'Signal event ID',
        description: 'Signal event ID returned by scanListeningStream (or from reading signalEvents).',
      }),
      leadRef: f.string({
        required: true,
        maxLength: 300,
        label: 'Lead ref',
        description: 'Pipeline lead ref (from formChoices).',
      }),
      channel: f.enum(['social', 'linkedin'], { label: 'Channel' }),
      customBody: f.text({ maxLength: 3_000, label: 'Optional edited reply text' }),
    },
  },
  async (input, ctx) => {
    await requireAnalystOrAdmin(ctx.user.role, ctx.access)
    const ev = await ctx.db.collection('signalEvents').get(input.signalEventId)
    if (!ev) throw new OpenBaseError(404, 'not_found', 'Signal event not found.')

    let targetLeadRef = input.leadRef
    if (targetLeadRef.startsWith('lead@1:')) {
      const mapped = await contracts(ctx.formats)
        .list('lead@2', { where: { legacyLead: targetLeadRef }, limit: 1 })
        .catch(() => null)
      if (mapped?.items[0]?.ref) targetLeadRef = mapped.items[0].ref
    }

    const body = (input.customBody?.trim() || ev.draftReply || ev.summary).slice(0, 3_000)
    const proposed = await callContract<{ proposalId?: string; status?: string }>(
      ctx.formats,
      'lead@2',
      'propose',
      {
        lead: targetLeadRef,
        channel: input.channel ?? 'social',
        kind: 'community_reply',
        subject: `Response on ${ev.domain}`.slice(0, 200),
        body,
        rationale: `High-intent signal (${ev.category}, weight ${ev.weight}): ${ev.summary.slice(0, 300)}`,
      },
      { idempotencyKey: safeKey(`soc-prop-v2:${ev.id}:${targetLeadRef}`) },
    )

    return {
      signalEventId: ev.id,
      proposalId: proposed?.proposalId ?? null,
      status: proposed?.status ?? 'queued_locally',
      ...(!proposed ? { holderMissing: true, hint: PIPELINE_CRM_REQUIRED_HINT } : {}),
    }
  },
)

const handleSignalWebhook = defineAction(
  app,
  {
    effect: 'write',
    hook: true,
    description:
      'Receives signed webhook events for product milestones (plg-events) or session-replay friction (replay-events) and logs them onto Pipeline accounts and leads.',
    input: {
      target: f.string({ required: true, maxLength: 120, label: 'Webhook target' }),
      payload: f.json({
        label: 'Webhook payload',
        description:
          'PLG milestone payload ({ event, domain, companyName, email, name, weight }) or session-replay friction payload ({ domain, email, pagePath, frictionSummary, replayUrl, weight }).',
      }),
    },
  },
  async (input, ctx) => {
    const raw = (input.payload && typeof input.payload === 'object' ? input.payload : {}) as Record<string, unknown>

    if (input.target === 'plg-events') {
      const email = raw.email ? normalizeEmail(String(raw.email)) : ''
      const domain = normalizeDomain(String(raw.domain ?? (email.includes('@') ? email.split('@')[1] : '') ?? ''))
      if (!domain.includes('.')) {
        throw new OpenBaseError(400, 'invalid_payload', 'PLG webhook requires a valid domain or work email.')
      }
      const milestone = String(raw.event ?? 'workspace_milestone').slice(0, 120)
      const companyName = String(raw.companyName ?? domain).slice(0, 200)
      const weight = Math.max(5, Math.min(100, Math.round(Number(raw.weight ?? 30))))
      const summary = String(raw.summary ?? `PLG milestone: ${milestone} at ${companyName}`).slice(0, 1_800)

      const org = await callContract<{ id: string }>(
        ctx.formats,
        'organization@1',
        'upsert',
        {
          name: companyName,
          domain,
        },
        { idempotencyKey: safeKey(`plg-org-v2:${domain}`) },
      )
      let organizationRef = org?.id ?? null
      let targetAccountRef: string | null = null
      let holderMissing = !org

      if (organizationRef) {
        const ta = await callContract<{ id: string }>(
          ctx.formats,
          'target-account@1',
          'upsert',
          {
            organization: organizationRef,
            tier: 'tier_2',
          },
          { idempotencyKey: safeKey(`plg-ta-v2:${domain}`) },
        )
        targetAccountRef = ta?.id ?? null
        if (!ta) holderMissing = true
      }

      if (targetAccountRef) {
        const sigRes = await callContract(
          ctx.formats,
          'target-account@1',
          'signal',
          {
            targetAccount: targetAccountRef,
            kind: `plg:${milestone}`,
            source: 'signals:plg',
            weight,
            summary,
          },
          { idempotencyKey: safeKey(`plg-sig-v2:${domain}:${milestone}:${String(raw.eventId ?? Date.now())}`) },
        )
        if (!sigRes) holderMissing = true
      }

      let personRef: string | null = null
      let leadV2Ref: string | null = null
      if (email.includes('@')) {
        let lead: {
          id: string
          person?: string | null
          organization?: string | null
          targetAccount?: string | null
          suppressed: boolean
        } | null = null
        let leadAmbiguous = false
        try {
          lead = await callContract<{
            id: string
            person?: string | null
            organization?: string | null
            targetAccount?: string | null
            suppressed: boolean
          }>(
            ctx.formats,
            'lead@2',
            'ingest',
            {
              email,
              name: String(raw.name ?? email).slice(0, 160),
              companyName,
              domain,
              basis: 'inbound',
              source: `plg:${milestone}`,
            },
            { idempotencyKey: safeKey(`plg-lead-v2:${email}`) },
          )
        } catch (err) {
          if (isAmbiguousPersonConflict(err)) leadAmbiguous = true
          else throw err
        }
        if (!lead) {
          if (!leadAmbiguous) holderMissing = true
        } else {
          leadV2Ref = lead.id
          personRef = textOf(lead.person)
          organizationRef = textOf(lead.organization) ?? organizationRef
          targetAccountRef = textOf(lead.targetAccount) ?? targetAccountRef
        }
      }

      const ev = await ctx.db.collection('signalEvents').insert({
        domain,
        companyName,
        organizationRef,
        personRef,
        targetAccountRef,
        leadV2Ref,
        category: 'plg_milestone',
        weight,
        summary,
      })

      return {
        ok: true,
        kind: 'plg_milestone',
        signalEventId: ev.id,
        organizationRef,
        personRef,
        targetAccountRef,
        leadV2Ref,
        ...(holderMissing ? { holderMissing: true, hint: PIPELINE_CRM_REQUIRED_HINT } : {}),
      }
    }

    if (input.target === 'replay-events') {
      const email = raw.email ? normalizeEmail(String(raw.email)) : ''
      const domain = normalizeDomain(String(raw.domain ?? (email.includes('@') ? email.split('@')[1] : '') ?? ''))
      if (!domain.includes('.')) {
        throw new OpenBaseError(400, 'invalid_payload', 'Replay webhook requires a company domain or visitor email.')
      }
      const replayUrl = typeof raw.replayUrl === 'string' && raw.replayUrl.startsWith('http') ? raw.replayUrl : null
      const pagePath = String(raw.pagePath ?? '/pricing').slice(0, 200)
      const weight = Math.max(5, Math.min(100, Math.round(Number(raw.weight ?? 25))))
      const summary = String(
        raw.frictionSummary ?? `Repeated pricing/security hesitation on ${pagePath}`,
      ).slice(0, 1_800)

      const org = await callContract<{ id: string }>(
        ctx.formats,
        'organization@1',
        'upsert',
        { name: String(raw.companyName ?? domain).slice(0, 200), domain },
        { idempotencyKey: safeKey(`rep-org-v2:${domain}`) },
      )
      let organizationRef = org?.id ?? null
      let targetAccountRef: string | null = null
      let holderMissing = !org

      if (organizationRef) {
        const ta = await callContract<{ id: string }>(
          ctx.formats,
          'target-account@1',
          'upsert',
          { organization: organizationRef },
          { idempotencyKey: safeKey(`rep-ta-v2:${domain}`) },
        )
        targetAccountRef = ta?.id ?? null
        if (!ta) holderMissing = true
      }

      if (targetAccountRef) {
        const sigRes = await callContract(
          ctx.formats,
          'target-account@1',
          'signal',
          {
            targetAccount: targetAccountRef,
            kind: 'session_friction',
            source: 'signals:replay',
            weight,
            summary,
            ...(replayUrl ? { sourceUrl: replayUrl } : {}),
          },
          { idempotencyKey: safeKey(`rep-sig-v2:${domain}:${String(raw.sessionId ?? Date.now())}`) },
        )
        if (!sigRes) holderMissing = true
      }

      let personRef: string | null = null
      let leadV2Ref: string | null = null
      if (email.includes('@')) {
        let lead: {
          id: string
          person?: string | null
          organization?: string | null
          targetAccount?: string | null
          suppressed: boolean
        } | null = null
        let leadAmbiguous = false
        try {
          lead = await callContract<{
            id: string
            person?: string | null
            organization?: string | null
            targetAccount?: string | null
            suppressed: boolean
          }>(
            ctx.formats,
            'lead@2',
            'ingest',
            {
              email,
              name: String(raw.name ?? email).slice(0, 160),
              domain,
              basis: 'consent',
              source: 'session_replay',
            },
            { idempotencyKey: safeKey(`rep-lead-v2:${email}`) },
          )
        } catch (err) {
          if (isAmbiguousPersonConflict(err)) leadAmbiguous = true
          else throw err
        }
        if (!lead) {
          if (!leadAmbiguous) holderMissing = true
        } else {
          leadV2Ref = lead.id
          personRef = textOf(lead.person)
          organizationRef = textOf(lead.organization) ?? organizationRef
          targetAccountRef = textOf(lead.targetAccount) ?? targetAccountRef
          if (leadV2Ref && !lead.suppressed) {
            const touchRes = await callContract(
              ctx.formats,
              'lead@2',
              'touch',
              {
                lead: leadV2Ref,
                channel: 'web',
                direction: 'inbound',
                kind: 'note',
                subject: `Session hesitation on ${pagePath}`,
                summary: replayUrl ? `${summary} (${replayUrl})` : summary,
              },
              { idempotencyKey: safeKey(`rep-touch-v2:${email}:${String(raw.sessionId ?? Date.now())}`) },
            )
            if (!touchRes) holderMissing = true
          }
        }
      }

      const ev = await ctx.db.collection('signalEvents').insert({
        domain,
        companyName: String(raw.companyName ?? domain).slice(0, 200),
        organizationRef,
        personRef,
        targetAccountRef,
        leadV2Ref,
        category: 'session_friction',
        weight,
        summary,
        replayUrl,
      })

      return {
        ok: true,
        kind: 'session_friction',
        signalEventId: ev.id,
        organizationRef,
        personRef,
        targetAccountRef,
        leadV2Ref,
        ...(holderMissing ? { holderMissing: true, hint: PIPELINE_CRM_REQUIRED_HINT } : {}),
      }
    }

    throw new OpenBaseError(404, 'unknown_target', `Unknown Signals webhook target: ${input.target}`)
  },
)

function dedupeById<T extends { id: string }>(groups: readonly (readonly T[])[]): T[] {
  const seen = new Set<string>()
  const out: T[] = []
  for (const group of groups) {
    for (const item of group) {
      if (seen.has(item.id)) continue
      seen.add(item.id)
      out.push(item)
    }
  }
  return out
}

const accountSignalsView = defineAction(
  app,
  {
    effect: 'read',
    description:
      'Shows company research summaries, buying signals and session-replay links recorded in Signals for one OpenCRM organization@1 or person@1 (or Pipeline target-account@1 / lead@2).',
    input: {
      ref: f.string({
        required: true,
        maxLength: 300,
        label: 'Organization, person, target account or lead ref',
        description: 'OpenCRM organization@1 or person@1 ref (also accepts target-account@1, lead@2, or legacy refs).',
      }),
    },
  },
  async (input, ctx) => {
    const ref = input.ref.trim()
    const client = contracts(ctx.formats)

    const candidateQueries: Promise<Array<Awaited<ReturnType<ReturnType<typeof ctx.db.collection<'tamCandidates'>>['list']>>[number]>>[] = []
    const eventQueries: Promise<Array<Awaited<ReturnType<ReturnType<typeof ctx.db.collection<'signalEvents'>>['list']>>[number]>>[] = []

    const addCandidateQuery = (where: Where) => {
      candidateQueries.push(ctx.db.collection('tamCandidates').list({ where, limit: 10 }))
    }
    const addEventQuery = (where: Where) => {
      eventQueries.push(
        ctx.db.collection('signalEvents').list({
          where,
          orderBy: { field: 'createdAt', direction: 'desc' },
          limit: 40,
        }),
      )
    }

    if (ref.startsWith('organization@1:')) {
      addCandidateQuery({ organizationRef: ref })
      addEventQuery({ organizationRef: ref })
      const taRes = await client
        .list('target-account@1', { where: { organization: ref }, limit: 20 })
        .catch(() => ({ items: [], next: null }))
      const taRefs = taRes.items.map((item) => item.ref)
      const legacyAccountRefs = taRes.items
        .map((item) => textOf(item.legacyAccount))
        .filter((v): v is string => v !== null)
      if (taRefs.length > 0) {
        addCandidateQuery({ targetAccountRef: { in: taRefs } })
        addEventQuery({ targetAccountRef: { in: taRefs } })
      }
      if (legacyAccountRefs.length > 0) {
        addCandidateQuery({ accountRef: { in: legacyAccountRefs } })
        addEventQuery({ accountRef: { in: legacyAccountRefs } })
      }
    } else if (ref.startsWith('person@1:')) {
      addCandidateQuery({ personRef: ref })
      addEventQuery({ personRef: ref })
      const leadsRes = await client
        .list('lead@2', { where: { person: ref }, limit: 20 })
        .catch(() => ({ items: [], next: null }))
      const leadV2Refs = leadsRes.items.map((item) => item.ref)
      const legacyLeadRefs = leadsRes.items
        .map((item) => textOf(item.legacyLead))
        .filter((v): v is string => v !== null)
      if (leadV2Refs.length > 0) {
        addCandidateQuery({ leadV2Ref: { in: leadV2Refs } })
        addEventQuery({ leadV2Ref: { in: leadV2Refs } })
      }
      if (legacyLeadRefs.length > 0) {
        addCandidateQuery({ leadRef: { in: legacyLeadRefs } })
        addEventQuery({ leadRef: { in: legacyLeadRefs } })
      }
    } else if (ref.startsWith('target-account@1:')) {
      addCandidateQuery({ targetAccountRef: ref })
      addEventQuery({ targetAccountRef: ref })
      const ta = await client.get(ref).catch(() => null)
      const orgRef = textOf(ta?.organization)
      const legacyAcc = textOf(ta?.legacyAccount)
      if (orgRef) {
        addCandidateQuery({ organizationRef: orgRef })
        addEventQuery({ organizationRef: orgRef })
      }
      if (legacyAcc) {
        addCandidateQuery({ accountRef: legacyAcc })
        addEventQuery({ accountRef: legacyAcc })
      }
    } else if (ref.startsWith('lead@2:')) {
      addCandidateQuery({ leadV2Ref: ref })
      addEventQuery({ leadV2Ref: ref })
      const lead = await client.get(ref).catch(() => null)
      const personRef = textOf(lead?.person)
      const legacyLead = textOf(lead?.legacyLead)
      if (personRef) {
        addCandidateQuery({ personRef })
        addEventQuery({ personRef })
      }
      if (legacyLead) {
        addCandidateQuery({ leadRef: legacyLead })
        addEventQuery({ leadRef: legacyLead })
      }
    } else if (ref.startsWith('account@1:')) {
      addCandidateQuery({ accountRef: ref })
      addEventQuery({ accountRef: ref })
    } else {
      addCandidateQuery({ leadRef: ref })
      addEventQuery({ leadRef: ref })
    }

    const [candidateGroups, eventGroups] = await Promise.all([
      Promise.all(candidateQueries),
      Promise.all(eventQueries),
    ])
    const candidates = dedupeById(candidateGroups)
    const events = dedupeById(eventGroups)
      .sort((a, b) => (b.createdAt > a.createdAt ? 1 : b.createdAt < a.createdAt ? -1 : 0))
      .slice(0, 40)

    return {
      dossier: candidates[0] ?? null,
      events,
    }
  },
)

const signalsOverview = defineAction(
  app,
  {
    effect: 'read',
    description:
      'Shows current Signals activity counts: active listening streams, queued and promoted companies, and captured buying, product and session signals. Use leadSourcingSetup instead to check setup progress, provider connections, approvals and market spend caps.',
    input: {},
  },
  async (_input, ctx) => {
    const [streams, candidates, events, cfgList] = await Promise.all([
      ctx.db.collection('listeningStreams').list({ limit: 100 }),
      ctx.db.collection('tamCandidates').list({ limit: 200 }),
      ctx.db.collection('signalEvents').list({ orderBy: { field: 'createdAt', direction: 'desc' }, limit: 200 }),
      ctx.db.collection('providerConfig').list({ where: { scope: 'workspace' }, limit: 1 }),
    ])

    const activeStreams = streams.filter((s) => s.status === 'active').length
    const queuedCandidates = candidates.filter((c) => c.status === 'queued').length
    const promotedCandidates = candidates.filter((c) => c.status === 'promoted').length
    const plgCount = events.filter((e) => e.category === 'plg_milestone').length
    const replayCount = events.filter((e) => e.category === 'session_friction').length
    const communityCount = events.filter((e) => e.category === 'community_intent' || e.category === 'hiring_signal').length
    const jobChangeCount = events.filter((e) => e.category === 'job_change').length

    return {
      configured: Boolean(cfgList[0]),
      activeStreams,
      queuedCandidates,
      promotedCandidates,
      totalSignals: events.length,
      plgCount,
      replayCount,
      communityCount,
      jobChangeCount,
      _widget: widget('hotSignals', {}),
    }
  },
)

const runWaterfallBatch = defineTrigger(
  app,
  {
    on: { timer: true },
    as: 'app',
    description: 'Processes up to BATCH = 20 queued TAM candidates per timer slice and schedules a continuation slice when more remain.',
  },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const queued = await ctx.db.collection('tamCandidates').list({ where: { status: 'queued' }, limit: BATCH + 1 })
    const slice = queued.slice(0, BATCH)
    for (const item of slice) {
      await ctx.db.collection('tamCandidates').update(item.id, {
        dossierSummary: item.dossierSummary ?? `${item.companyName} (${item.domain}) batch-enriched.`,
        icpFitScore: item.icpFitScore ?? 70,
      })
      await ctx.db.collection('tamCandidates').transition(item.id, 'markEnriched')
    }
    if (queued.length > BATCH) {
      await ctx.timers.set({
        trigger: 'runWaterfallBatch',
        key: `waterfall-next:${Date.now()}`,
        at: new Date(Date.now() + 30_000),
        data: { remaining: queued.length - BATCH },
      })
    }
  },
)

const scheduledStreamScan = defineTrigger(
  app,
  {
    on: { schedule: 'hourly' },
    as: 'app',
    description: 'Scans active community, social and job-board listening streams hourly in bounded batches.',
  },
  async (_event, ctx) => {
    const active = await ctx.db.collection('listeningStreams').list({ where: { status: 'active' }, limit: 10 })
    for (const stream of active) {
      const hits = (await ctx.web.search({ query: stream.query, recency: 'day', limit: 3 }).catch(() => ({ results: [] }))).results
      if (hits.length > 0) {
        await ctx.db.collection('listeningStreams').update(stream.id, { lastScannedAt: new Date().toISOString() })
      }
    }
  },
)

const formChoices = defineAction(
  app,
  {
    effect: 'read',
    description: 'Lists non-suppressed Pipeline leads (lead@2) by person name and email (with lead refs for proposeSocialReply and accountSignalsView).',
    input: {},
  },
  async (_input, ctx) => {
    const client = contracts(ctx.formats)
    const leads = (await client.list('lead@2', { limit: 100 }).catch(() => ({ items: [], next: null }))).items ?? []
    const active = leads.filter((l) => typeof l.ref === 'string' && l.suppression !== 'suppressed')

    const personRefs = [...new Set(active.map((l) => textOf(l.person)).filter((r): r is string => r !== null))]
    const nameByPerson = new Map<string, string>()
    for (let i = 0; i < personRefs.length; i += 10) {
      const batch = personRefs.slice(i, i + 10)
      const people = await Promise.all(batch.map((ref) => client.get(ref).catch(() => null)))
      for (let j = 0; j < batch.length; j += 1) {
        const name = textOf(people[j]?.name)
        if (name) nameByPerson.set(batch[j]!, name)
      }
    }

    return {
      leads: active.map((l) => {
        const personRef = textOf(l.person)
        const name = personRef ? nameByPerson.get(personRef) ?? null : null
        const email = textOf(l.email)
        return {
          value: String(l.ref),
          label: [name, email].filter((v): v is string => Boolean(v)).join(' · ') || 'Lead',
        }
      }),
    }
  },
)

export const actions = {
  configureSignals,
  createListeningStream,
  queueTamAccounts,
  enrichCandidate,
  scanListeningStream,
  proposeSocialReply,
  handleSignalWebhook,
  accountSignalsView,
  signalsOverview,
  formChoices,
  ...sourcingActions,
}

export const triggers = {
  runWaterfallBatch,
  scheduledStreamScan,
  ...sourcingTriggers,
}

export default createWorker(app, { actions, triggers })
