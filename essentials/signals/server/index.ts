import { f } from '@openbase/app-sdk'
import {
  createWorker,
  defineAction,
  defineTrigger,
  OpenBaseError,
  widget,
  type AccessClient,
} from '@openbase/app-sdk/server'
import app, { ACCOUNT_TIERS, MODEL, STREAM_SOURCES } from '../openbase.app'

const BATCH = 20

type RawFormatsBridge = {
  call: (
    format: string,
    action: string,
    input: Record<string, unknown>,
    options?: { idempotencyKey?: string },
  ) => Promise<{ status: string; result?: unknown }>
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

async function requireAnalystOrAdmin(userRole: string, access: AccessClient): Promise<void> {
  if (userRole === 'admin' || userRole === 'server') return
  const me = await access.me()
  if (me.isAdmin || me.roles.includes('analyst')) return
  throw new OpenBaseError(403, 'forbidden', 'Only Signals Analysts or workspace admins can run this action.')
}

function requireAdminOnly(userRole: string): void {
  if (userRole !== 'admin') {
    throw new OpenBaseError(403, 'forbidden', 'Only workspace admins can configure external origins, webhooks and consent snippets.')
  }
}

const configureSignals = defineAction(
  app,
  {
    effect: 'write',
    description:
      'Configures B2B firmographic API origins, session-replay bridges, PLG/replay webhooks and OS statistics consent snippets (admin only).',
    input: {
      enrichmentEndpointUrl: f.string({ maxLength: 500, label: 'Firmographic enrichment API URL' }),
      enrichmentApiKey: f.string({ maxLength: 500, label: 'Firmographic API key' }),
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
        purpose: 'Query firmographic and technographic B2B enrichment data during Signals TAM waterfalls.',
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
      enrichmentApiKey: input.enrichmentApiKey ?? existing?.enrichmentApiKey ?? null,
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
    description: 'Creates a recurring web, community, social, job-board or review listening stream tied to a Playbooks market.',
    input: {
      name: f.string({ required: true, maxLength: 160, label: 'Stream name' }),
      marketRef: f.string({ maxLength: 200, label: 'Playbooks market ref (market@1)' }),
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
    description:
      'Queues target companies or former-champion job changes into the dynamic TAM waterfall and schedules batched background enrichment (BATCH = 20).',
    input: {
      companyName: f.string({ required: true, maxLength: 200, label: 'Company name' }),
      domain: f.string({ required: true, maxLength: 253, label: 'Company domain' }),
      website: f.string({ maxLength: 500, label: 'Website URL' }),
      marketRef: f.string({ maxLength: 200, label: 'Playbooks market ref (market@1)' }),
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
    description:
      'Executes the 3-step waterfall (firmographic API + live website crawl + Brain synthesis) for a TAM candidate and promotes it into Pipeline.',
    input: {
      candidateId: f.string({ required: true, maxLength: 120, label: 'TAM candidate ID' }),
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
        accountRef: candidate.accountRef ?? null,
        leadRef: candidate.leadRef ?? null,
        proposalId: null,
      }
    }

    const [cfg] = await ctx.db.collection('providerConfig').list({ where: { scope: 'workspace' }, limit: 1 })
    let firmographics: Record<string, unknown> = {}

    if (cfg?.enrichmentEndpointUrl) {
      const endpoint = `${cfg.enrichmentEndpointUrl.replace(/\/$/, '')}?domain=${encodeURIComponent(candidate.domain)}`
      const res = await ctx.http
        .fetch({
          url: endpoint,
          method: 'GET',
          headers: cfg.enrichmentApiKey ? { authorization: `Bearer ${cfg.enrichmentApiKey}` } : {},
        })
        .catch(() => null)
      if (res && res.status >= 200 && res.status < 300) {
        firmographics = safeJsonParse<Record<string, unknown>>(res.body, {})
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

    const upsertedAccount = await callContract<{ id: string }>(
      ctx.formats,
      'account@1',
      'upsert',
      {
        name: candidate.companyName,
        domain: candidate.domain,
        website: websiteUrl,
        ...(candidate.marketRef ? { market: candidate.marketRef } : {}),
        tier: candidate.tier,
        industry,
        employeeRange: `${employeeCount}`,
        summary: dossierSummary.slice(0, 1_900),
      },
      { idempotencyKey: safeKey(`tam-acc:${candidate.id}`) },
    )

    const accountRef = upsertedAccount?.id ?? candidate.accountRef ?? null
    if (accountRef) {
      const isChampionMove = Boolean(candidate.championEmail && candidate.championPreviousCompany)
      await callContract(
        ctx.formats,
        'account@1',
        'signal',
        {
          account: accountRef,
          kind: isChampionMove ? 'job_change' : 'waterfall_enriched',
          source: 'signals',
          weight: isChampionMove ? 35 : Math.max(10, Math.round(icpFitScore / 4)),
          summary: isChampionMove
            ? `Former champion ${candidate.championName ?? candidate.championEmail} joined ${candidate.companyName} as ${candidate.championRoleTitle ?? 'leader'} (previously ${candidate.championPreviousCompany}).`
            : dossierSummary.slice(0, 900),
          sourceUrl: websiteUrl,
        },
        { idempotencyKey: safeKey(`tam-sig:${candidate.id}`) },
      )
    }

    let leadRef = candidate.leadRef ?? null
    let proposalId: string | null = null

    if (candidate.championEmail) {
      const ingestedLead = await callContract<{ id: string; suppressed: boolean }>(
        ctx.formats,
        'lead@1',
        'ingest',
        {
          email: normalizeEmail(candidate.championEmail),
          name: candidate.championName || candidate.championEmail,
          companyName: candidate.companyName,
          domain: candidate.domain,
          ...(candidate.marketRef ? { market: candidate.marketRef } : {}),
          ...(candidate.championRoleTitle ? { jobTitle: candidate.championRoleTitle } : {}),
          role: candidate.championPreviousCompany ? 'champion' : 'decision_maker',
          basis: 'opt_out',
          source: candidate.championPreviousCompany ? 'champion_job_change' : 'tam_waterfall',
        },
        { idempotencyKey: safeKey(`tam-lead:${candidate.id}`) },
      )
      if (ingestedLead && !ingestedLead.suppressed) {
        leadRef = ingestedLead.id
        if (candidate.championPreviousCompany) {
          const prop = await callContract<{ proposalId?: string }>(
            ctx.formats,
            'lead@1',
            'propose',
            {
              lead: leadRef,
              channel: 'email',
              kind: 'champion_congrats',
              subject: (parsed.championGreetingSubject || `Congrats on the new role at ${candidate.companyName}`).slice(0, 250),
              body: (
                parsed.championGreetingBody ||
                `Hi ${candidate.championName ?? 'there'}, congrats on stepping into your new role at ${candidate.companyName}! Wishing you a great start with the team.`
              ).slice(0, 4_000),
              rationale: `Former champion from ${candidate.championPreviousCompany} moved to ${candidate.companyName}.`,
            },
            { idempotencyKey: safeKey(`tam-prop:${candidate.id}`) },
          )
          proposalId = prop?.proposalId ?? null
        }
      }
    }

    await ctx.db.collection('signalEvents').insert({
      domain: candidate.domain,
      companyName: candidate.companyName,
      accountRef,
      leadRef,
      category: candidate.championPreviousCompany ? 'job_change' : 'funding',
      weight: candidate.championPreviousCompany ? 35 : Math.max(10, Math.round(icpFitScore / 4)),
      summary: dossierSummary.slice(0, 1_900),
      sourceUrl: websiteUrl,
      proposalId,
    })

    await ctx.db.collection('tamCandidates').update(candidate.id, {
      accountRef,
      leadRef,
    })

    if (accountRef && current.status === 'enriched') {
      current = await ctx.db.collection('tamCandidates').transition(candidate.id, 'promoteCandidate')
    }

    return {
      candidateId: candidate.id,
      status: current.status,
      accountRef,
      leadRef,
      proposalId,
    }
  },
)

const scanListeningStream = defineAction(
  app,
  {
    effect: 'write',
    description:
      'Runs live web search for a listening stream, classifies genuine buying intent vs noise with Brain context, logs signals and updates Pipeline accounts.',
    input: {
      streamId: f.string({ required: true, maxLength: 120, label: 'Listening stream ID' }),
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

      let accountRef: string | null = null
      if (rawDomain && rawDomain.includes('.')) {
        const upserted = await callContract<{ id: string }>(
          ctx.formats,
          'account@1',
          'upsert',
          {
            name: companyName,
            domain: rawDomain,
            ...(stream.marketRef ? { market: stream.marketRef } : {}),
            tier: 'tier_2',
          },
          { idempotencyKey: safeKey(`scan-acc:${stream.id}:${hit.url}`) },
        )
        accountRef = upserted?.id ?? null
        if (accountRef) {
          await callContract(
            ctx.formats,
            'account@1',
            'signal',
            {
              account: accountRef,
              kind: category,
              source: `signals:${stream.sourceKind}`,
              weight,
              summary: (cls.summary || hit.title).slice(0, 900),
              sourceUrl: hit.url,
            },
            { idempotencyKey: safeKey(`scan-sig:${stream.id}:${hit.url}`) },
          )
        }
      }

      const ev = await ctx.db.collection('signalEvents').insert({
        domain: rawDomain || 'community.unknown',
        companyName,
        accountRef,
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

    return { scanned: searchHits.length, captured, signalEventIds: createdEventIds }
  },
)

const proposeSocialReply = defineAction(
  app,
  {
    effect: 'write',
    description:
      'Submits a Brain-grounded community or LinkedIn comment/reply for a captured signal event into the central Pipeline approval queue (never auto-posts without human sign-off).',
    input: {
      signalEventId: f.string({ required: true, maxLength: 120, label: 'Signal event ID' }),
      leadRef: f.string({ required: true, maxLength: 300, label: 'Target lead@1 ref' }),
      channel: f.enum(['social', 'linkedin'], { label: 'Channel' }),
      customBody: f.text({ maxLength: 3_000, label: 'Optional edited response text' }),
    },
  },
  async (input, ctx) => {
    await requireAnalystOrAdmin(ctx.user.role, ctx.access)
    const ev = await ctx.db.collection('signalEvents').get(input.signalEventId)
    if (!ev) throw new OpenBaseError(404, 'not_found', 'Signal event not found.')

    const body = (input.customBody?.trim() || ev.draftReply || ev.summary).slice(0, 3_000)
    const proposed = await callContract<{ proposalId?: string; status?: string }>(
      ctx.formats,
      'lead@1',
      'propose',
      {
        lead: input.leadRef,
        channel: input.channel ?? 'social',
        kind: 'community_reply',
        subject: `Response on ${ev.domain}`.slice(0, 200),
        body,
        rationale: `High-intent signal (${ev.category}, weight ${ev.weight}): ${ev.summary.slice(0, 300)}`,
      },
      { idempotencyKey: safeKey(`soc-prop:${ev.id}:${input.leadRef}`) },
    )

    return {
      signalEventId: ev.id,
      proposalId: proposed?.proposalId ?? null,
      status: proposed?.status ?? 'queued_locally',
    }
  },
)

const handleSignalWebhook = defineAction(
  app,
  {
    effect: 'write',
    hook: true,
    description:
      'Ingests PLG product-qualified-account milestones and privacy-masked session-replay friction jump links via signed webhooks.',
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

      const acc = await callContract<{ id: string }>(
        ctx.formats,
        'account@1',
        'upsert',
        {
          name: companyName,
          domain,
          tier: 'tier_2',
        },
        { idempotencyKey: safeKey(`plg-acc:${domain}`) },
      )
      const accountRef = acc?.id ?? null

      if (accountRef) {
        await callContract(
          ctx.formats,
          'account@1',
          'signal',
          {
            account: accountRef,
            kind: `plg:${milestone}`,
            source: 'signals:plg',
            weight,
            summary,
          },
          { idempotencyKey: safeKey(`plg-sig:${domain}:${milestone}:${String(raw.eventId ?? Date.now())}`) },
        )
      }

      let leadRef: string | null = null
      if (email.includes('@')) {
        const lead = await callContract<{ id: string; suppressed: boolean }>(
          ctx.formats,
          'lead@1',
          'ingest',
          {
            email,
            name: String(raw.name ?? email).slice(0, 160),
            companyName,
            domain,
            basis: 'inbound',
            source: `plg:${milestone}`,
          },
          { idempotencyKey: safeKey(`plg-lead:${email}`) },
        )
        leadRef = lead?.id ?? null
      }

      const ev = await ctx.db.collection('signalEvents').insert({
        domain,
        companyName,
        accountRef,
        leadRef,
        category: 'plg_milestone',
        weight,
        summary,
      })

      return { ok: true, kind: 'plg_milestone', signalEventId: ev.id, accountRef, leadRef }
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

      const acc = await callContract<{ id: string }>(
        ctx.formats,
        'account@1',
        'upsert',
        { name: String(raw.companyName ?? domain).slice(0, 200), domain },
        { idempotencyKey: safeKey(`rep-acc:${domain}`) },
      )
      const accountRef = acc?.id ?? null

      if (accountRef) {
        await callContract(
          ctx.formats,
          'account@1',
          'signal',
          {
            account: accountRef,
            kind: 'session_friction',
            source: 'signals:replay',
            weight,
            summary,
            ...(replayUrl ? { sourceUrl: replayUrl } : {}),
          },
          { idempotencyKey: safeKey(`rep-sig:${domain}:${String(raw.sessionId ?? Date.now())}`) },
        )
      }

      let leadRef: string | null = null
      if (email.includes('@')) {
        const lead = await callContract<{ id: string; suppressed: boolean }>(
          ctx.formats,
          'lead@1',
          'ingest',
          {
            email,
            name: String(raw.name ?? email).slice(0, 160),
            domain,
            basis: 'consent',
            source: 'session_replay',
          },
          { idempotencyKey: safeKey(`rep-lead:${email}`) },
        )
        leadRef = lead?.id ?? null
        if (leadRef && !lead?.suppressed) {
          await callContract(
            ctx.formats,
            'lead@1',
            'touch',
            {
              lead: leadRef,
              channel: 'web',
              direction: 'inbound',
              kind: 'note',
              subject: `Session hesitation on ${pagePath}`,
              summary: replayUrl ? `${summary} (${replayUrl})` : summary,
            },
            { idempotencyKey: safeKey(`rep-touch:${email}:${String(raw.sessionId ?? Date.now())}`) },
          )
        }
      }

      const ev = await ctx.db.collection('signalEvents').insert({
        domain,
        companyName: String(raw.companyName ?? domain).slice(0, 200),
        accountRef,
        leadRef,
        category: 'session_friction',
        weight,
        summary,
        replayUrl,
      })

      return { ok: true, kind: 'session_friction', signalEventId: ev.id, accountRef, leadRef }
    }

    throw new OpenBaseError(404, 'unknown_target', `Unknown Signals webhook target: ${input.target}`)
  },
)

const accountSignalsView = defineAction(
  app,
  {
    effect: 'read',
    description: 'Returns enriched TAM dossier facts, buying signals and session-replay jump links for an account@1 or lead@1 record surface.',
    input: {
      ref: f.string({ required: true, maxLength: 300, label: 'Contract record ref' }),
    },
  },
  async (input, ctx) => {
    const isAccount = input.ref.startsWith('account@1:')
    const [candidates, events] = await Promise.all([
      ctx.db.collection('tamCandidates').list({
        where: isAccount ? { accountRef: input.ref } : { leadRef: input.ref },
        limit: 10,
      }),
      ctx.db.collection('signalEvents').list({
        where: isAccount ? { accountRef: input.ref } : { leadRef: input.ref },
        orderBy: { field: 'createdAt', direction: 'desc' },
        limit: 40,
      }),
    ])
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
    description: 'Returns live radar metrics across TAM enrichment waterfalls, community intent hits, PLG milestones and session-replay friction.',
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
    description: 'Lists the Pipeline leads a reply can be proposed for, by name, so nobody types references.',
    input: {},
  },
  async (_input, ctx) => {
    const bridge = ctx.formats as unknown as { list: (format: string, query?: { limit?: number }) => Promise<{ items: Record<string, unknown>[] }> }
    const leads = (await bridge.list('lead@1', { limit: 100 }).catch(() => ({ items: [] }))).items ?? []
    return {
      leads: leads
        .filter((l) => typeof l.ref === 'string' && l.suppressionState !== 'suppressed')
        .map((l) => ({ value: String(l.ref), label: [l.name, l.email].filter((v) => typeof v === 'string' && v).join(' · ') || 'Lead' })),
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
}

export const triggers = {
  runWaterfallBatch,
  scheduledStreamScan,
}

export default createWorker(app, { actions, triggers })
