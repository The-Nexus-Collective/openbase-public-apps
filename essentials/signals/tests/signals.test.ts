import { createApiTestClient, createTestClient, fakeHolder, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import app from '../openbase.app'

// Workspace admins hold analyst from the start; the tests give it to the manager persona, as an admin does (ADR 0062).
beforeAll(async () => {
  await createTestClient(app, { as: 'admin' }).assignRole('analyst', TEST_PEOPLE.manager.id)
})

const admin = () => createTestClient(app, { as: 'admin' })
const analyst = () => createTestClient(app, { as: 'manager' })
const employee = () => createTestClient(app, { as: 'employee' })

beforeAll(async () => {
  const heard = (companyDomain: string) => ({
    text: JSON.stringify({
      relevant: true,
      weight: 40,
      companyDomain,
      companyName: companyDomain,
      summary: 'Evaluating governed internal app platforms.',
      draftReply: '',
    }),
  })
  const { stream } = (await analyst().action('createListeningStream', {
    name: 'Platform Evaluations',
    sourceKind: 'community',
    query: 'governed internal app platforms',
  })) as { stream: { id: string } }
  await admin().ai.script([heard('lumenworks.example'), heard('tidalgrid.example')], { reset: true })
  await analyst().action('scanListeningStream', { streamId: stream.id })
})

describe('Signals (Waterfall TAM, Community/Job Listening, PLG & Session Replay)', () => {
  it('[S1] [S2] configures enrichment origins, PLG/replay webhooks and statistics consent snippets (admin only)', async () => {
    const adm = admin()
    const ana = analyst()
    const emp = employee()

    await expect(
      emp.action('configureSignals', { enrichmentEndpointUrl: 'https://api.firmographics.example/v1/enrich' }),
    ).rejects.toThrow()
    await expect(
      ana.action('configureSignals', { enrichmentEndpointUrl: 'https://api.firmographics.example/v1/enrich' }),
    ).rejects.toThrow()

    const cfg = (await adm.action('configureSignals', {
      enrichmentEndpointUrl: 'https://api.firmographics.example/v1/enrich',
      replayBaseUrl: 'https://replay-eu.example',
      consentDomains: 'signals-test-site.example',
      replayScriptUrl: 'https://replay-eu.example/static/recorder.js',
    })) as {
      configured: boolean
      plgHookUrl: string
      replayHookUrl: string
      snippetKey: string | null
    }

    expect(cfg.configured).toBe(true)
    expect(cfg.plgHookUrl).toMatch(/\/_hooks\//)
    expect(cfg.replayHookUrl).toMatch(/\/_hooks\//)
    expect(cfg.snippetKey).toBe('opengtm-signals-replay')

    expect(await emp.collection('providerConfig').list()).toHaveLength(0)
    const visibleToAnalyst = await ana.collection('providerConfig').list()
    expect(visibleToAnalyst).toHaveLength(1)
  })

  it('[S3] [S4] queues TAM accounts & champion job changes, runs 3-step waterfall enrichment, promotes to Pipeline and enforces analyst role', async () => {
    const adm = admin()
    const ana = analyst()
    const emp = employee()

    await adm.action('configureSignals', {
      enrichmentEndpointUrl: 'https://api.firmographics.example/v1/enrich',
    })
    await adm.http.decide('https://api.firmographics.example', 'approved')

    const orgUuid = '11111111-1111-4111-8111-111111111101'
    const personUuid = '11111111-1111-4111-8111-111111111102'
    const taUuid = '11111111-1111-4111-8111-111111111111'
    const leadUuid = '22222222-2222-4222-8222-222222222222'
    const kbUuid = '33333333-3333-4333-8333-333333333333'

    const markets = await fakeHolder(
      'market@1',
      { records: [{ code: 'US', name: 'United States', language: 'en', contactBasis: 'opt_out' }] },
      adm,
    )
    const orgs = await fakeHolder(
      'organization@1',
      {
        records: [{ id: orgUuid, name: 'Northstar Freight', domain: 'northstarfreight.com' }],
        answers: {
          upsert: { result: { id: orgUuid, created: true } },
        },
      },
      adm,
    )
    const people = await fakeHolder(
      'person@1',
      {
        records: [{ id: personUuid, name: 'Maya Lin', email: 'maya@northstarfreight.com', organization: orgs.refs[0]! }],
      },
      adm,
    )
    const targetAccounts = await fakeHolder(
      'target-account@1',
      {
        records: [{ id: taUuid, organization: orgs.refs[0]!, market: markets.refs[0]!, tier: 'tier_1', outboundStatus: 'prospect' }],
        answers: {
          upsert: { result: { id: taUuid, created: true } },
          signal: { result: { id: taUuid, intentScore: 65 } },
        },
      },
      adm,
    )
    const leads = await fakeHolder(
      'lead@2',
      {
        records: [
          {
            id: leadUuid,
            person: people.refs[0]!,
            organization: orgs.refs[0]!,
            targetAccount: targetAccounts.refs[0]!,
            email: 'maya@northstarfreight.com',
            stage: 'new',
            legalBasis: 'opt_out',
            suppression: 'active',
          },
        ],
        answers: {
          ingest: {
            result: {
              id: leadUuid,
              person: people.refs[0]!,
              organization: orgs.refs[0]!,
              targetAccount: targetAccounts.refs[0]!,
              suppressed: false,
            },
          },
          propose: { result: { id: leadUuid, proposalId: 'prop_champ_1', status: 'pending', reason: null } },
        },
      },
      adm,
    )
    await fakeHolder(
      'knowledge@1',
      {
        records: [{ id: kbUuid, title: 'Multi-Warehouse Dispatch', summary: 'Real-time dispatch controls across regions.' }],
        answers: {
          search: {
            result: {
              hits: [{ page: kbUuid, title: 'Multi-Warehouse Dispatch', excerpt: 'Zero-downtime multi-depot dispatch.' }],
            },
          },
        },
      },
      adm,
    )

    await expect(
      emp.action('queueTamAccounts', { companyName: 'Blocked Co', domain: 'blocked.com' }),
    ).rejects.toThrow()

    const queuedChamp = (await ana.action('queueTamAccounts', {
      companyName: 'Northstar Freight',
      domain: 'northstarfreight.com',
      marketRef: markets.refs[0],
      tier: 'tier_1',
      championName: 'Maya Lin',
      championEmail: 'maya@northstarfreight.com',
      championRoleTitle: 'VP Operations',
      championPreviousCompany: 'Cascade Logistics',
    })) as { candidate: { id: string; status: string } }
    expect(queuedChamp.candidate.status).toBe('queued')

    const queuedDiscard = (await ana.action('queueTamAccounts', {
      companyName: 'Out-of-ICP Co',
      domain: 'outoficp.example',
      tier: 'tier_3',
    })) as { candidate: { id: string } }

    await expect(emp.action('enrichCandidate', { candidateId: queuedChamp.candidate.id })).rejects.toThrow()
    await expect(emp.collection('tamCandidates').transition(queuedChamp.candidate.id, 'markEnriched')).rejects.toThrow()
    await expect(emp.collection('tamCandidates').transition(queuedDiscard.candidate.id, 'discardCandidate')).rejects.toThrow()

    const discarded = await ana.collection('tamCandidates').transition(queuedDiscard.candidate.id, 'discardCandidate')
    expect(discarded.status).toBe('discarded')

    await adm.http.script(
      [
        {
          match: 'api.firmographics.example/v1/enrich',
          status: 200,
          body: JSON.stringify({
            industry: 'Freight & Supply Chain',
            employees: 420,
            fundingStage: 'Series B',
            techStack: 'Snowflake, Postgres, React',
          }),
        },
      ],
      { reset: true },
    )

    await adm.ai.script(
      [
        {
          text: JSON.stringify({
            industry: 'Freight & Supply Chain',
            employeeCount: 420,
            fundingStage: 'Series B',
            techStack: 'Snowflake, Postgres, React',
            icpFitScore: 92,
            dossierSummary: '420-person freight operator scaling multi-warehouse dispatch; former power user Maya Lin joined as VP Ops.',
            championGreetingSubject: 'Congrats on the VP Operations role at Northstar',
            championGreetingBody: 'Hi Maya, congrats on joining Northstar Freight as VP Operations! Wishing you a great first month.',
          }),
        },
      ],
      { reset: true },
    )

    const enriched = (await ana.action('enrichCandidate', {
      candidateId: queuedChamp.candidate.id,
    })) as {
      status: string
      organizationRef: string | null
      personRef: string | null
      targetAccountRef: string | null
      leadV2Ref: string | null
      proposalId: string | null
      enrichmentProvider: { status: string; httpStatus?: number; reason?: string; nextStep?: string | null }
    }
    expect(enriched.status).toBe('promoted')
    expect(enriched.organizationRef).toContain(orgUuid)
    expect(enriched.personRef).toContain(personUuid)
    expect(enriched.targetAccountRef).toContain(taUuid)
    expect(enriched.leadV2Ref).toContain(leadUuid)
    expect(enriched.proposalId).toBe('prop_champ_1')
    expect(enriched.enrichmentProvider).toEqual({ status: 'ok', httpStatus: 200 })

    // Rejected or unapproved enrichment provider calls are reported in the run status instead of being silently dropped.
    await adm.ai.script(
      [
        {
          text: JSON.stringify({
            industry: 'Logistics',
            employeeCount: 100,
            fundingStage: 'Series A',
            techStack: 'Postgres',
            icpFitScore: 70,
            dossierSummary: 'Fallback website summary.',
          }),
        },
        {
          text: JSON.stringify({
            industry: 'Logistics',
            employeeCount: 100,
            fundingStage: 'Series A',
            techStack: 'Postgres',
            icpFitScore: 70,
            dossierSummary: 'Fallback website summary 2.',
          }),
        },
      ],
      { reset: true },
    )
    const queuedRejected = (await ana.action('queueTamAccounts', {
      companyName: 'Rejected Enrich Co',
      domain: 'rejected-enrich.example',
      tier: 'tier_2',
    })) as { candidate: { id: string } }
    await adm.http.script(
      [{ match: 'api.firmographics.example/v1/enrich', status: 403, body: JSON.stringify({ error: 'forbidden' }) }],
      { reset: true },
    )
    const rejectedHttp = (await ana.action('enrichCandidate', {
      candidateId: queuedRejected.candidate.id,
    })) as { enrichmentProvider: { status: string; reason?: string; httpStatus?: number } }
    expect(rejectedHttp.enrichmentProvider).toEqual({ status: 'failed', reason: 'key', httpStatus: 403 })

    const queuedRevoked = (await ana.action('queueTamAccounts', {
      companyName: 'Revoked Enrich Co',
      domain: 'revoked-enrich.example',
      tier: 'tier_2',
    })) as { candidate: { id: string } }
    await adm.http.decide('https://api.firmographics.example', 'rejected')
    try {
      const revokedRes = (await ana.action('enrichCandidate', {
        candidateId: queuedRevoked.candidate.id,
      })) as { enrichmentProvider: { status: string; reason?: string; nextStep?: string | null } }
      expect(revokedRes.enrichmentProvider.status).toBe('needs_setup')
      expect(revokedRes.enrichmentProvider.reason).toBe('not_connected')
      expect(revokedRes.enrichmentProvider.nextStep).toContain('https://api.firmographics.example/v1/enrich')
    } finally {
      await adm.http.decide('https://api.firmographics.example', 'approved')
    }

    const queuedTimerCandidate = (await ana.action('queueTamAccounts', {
      companyName: 'Batch Enrich Co',
      domain: 'batchenrich.example',
      tier: 'tier_2',
    })) as { candidate: { id: string } }
    await adm.triggers.fire('runWaterfallBatch', `waterfall-batch:${queuedTimerCandidate.candidate.id}`)
    await adm.triggers.settle()
    const afterTimer = await ana.collection('tamCandidates').get(queuedTimerCandidate.candidate.id)
    expect(afterTimer?.status).toBe('enriched')
    await expect(emp.collection('tamCandidates').transition(queuedTimerCandidate.candidate.id, 'promoteCandidate')).rejects.toThrow()
    const promotedManual = await ana.collection('tamCandidates').transition(queuedTimerCandidate.candidate.id, 'promoteCandidate')
    expect(promotedManual.status).toBe('promoted')

    const orgCalls = await orgs.calls()
    expect(orgCalls.some((c) => c.action === 'upsert')).toBe(true)

    const taCalls = await targetAccounts.calls()
    expect(taCalls.some((c) => c.action === 'upsert' && c.input.organization === orgs.refs[0])).toBe(true)
    expect(taCalls.some((c) => c.action === 'signal' && c.input.kind === 'job_change')).toBe(true)

    const leadCalls = await leads.calls()
    expect(leadCalls.some((c) => c.action === 'propose' && c.input.kind === 'champion_congrats')).toBe(true)
  })

  it('[S5] [S6] creates & scans community/job listening streams, filters noise, proposes social replies to Pipeline and enforces stream transitions', async () => {
    const adm = admin()
    const ana = analyst()
    const emp = employee()

    const orgUuid = '44444444-4444-4444-8444-444444444401'
    const personUuid = '44444444-4444-4444-8444-444444444402'
    const taUuid = '44444444-4444-4444-8444-444444444444'
    const leadUuid = '55555555-5555-4555-8555-555555555555'

    const orgs = await fakeHolder(
      'organization@1',
      {
        records: [{ id: orgUuid, name: 'Orbit Manufacturing', domain: 'orbitmanufacturing.com' }],
        answers: {
          upsert: { result: { id: orgUuid, created: true } },
        },
      },
      adm,
    )
    const people = await fakeHolder(
      'person@1',
      {
        records: [{ id: personUuid, name: 'Elena Rostova', email: 'cto@orbitmanufacturing.com', organization: orgs.refs[0]! }],
      },
      adm,
    )
    const targetAccounts = await fakeHolder(
      'target-account@1',
      {
        records: [{ id: taUuid, organization: orgs.refs[0]!, tier: 'tier_2', outboundStatus: 'prospect' }],
        answers: {
          upsert: { result: { id: taUuid, created: true } },
          signal: { result: { id: taUuid, intentScore: 45 } },
        },
      },
      adm,
    )
    const leads = await fakeHolder(
      'lead@2',
      {
        records: [
          {
            id: leadUuid,
            person: people.refs[0]!,
            organization: orgs.refs[0]!,
            targetAccount: targetAccounts.refs[0]!,
            email: 'cto@orbitmanufacturing.com',
            stage: 'new',
            legalBasis: 'opt_out',
            suppression: 'active',
          },
        ],
        answers: {
          propose: { result: { id: leadUuid, proposalId: 'prop_social_1', status: 'pending', reason: null } },
        },
      },
      adm,
    )

    const choices = (await ana.action('formChoices', {})) as { leads: { value: string; label: string }[] }
    expect(choices.leads).toEqual([{ value: leads.refs[0], label: 'Elena Rostova · cto@orbitmanufacturing.com' }])

    await expect(
      emp.action('createListeningStream', { name: 'Blocked Stream', sourceKind: 'community', query: 'internal tools' }),
    ).rejects.toThrow()

    const { stream } = (await ana.action('createListeningStream', {
      name: 'Community Architecture Evaluations',
      sourceKind: 'community',
      query: 'modular internal software governance',
      minIntentWeight: 25,
    })) as { stream: { id: string; status: string } }
    expect(stream.status).toBe('active')

    await expect(emp.collection('listeningStreams').transition(stream.id, 'pauseStream')).rejects.toThrow()
    const paused = await ana.collection('listeningStreams').transition(stream.id, 'pauseStream')
    expect(paused.status).toBe('paused')
    await expect(emp.collection('listeningStreams').transition(stream.id, 'resumeStream')).rejects.toThrow()
    const resumed = await ana.collection('listeningStreams').transition(stream.id, 'resumeStream')
    expect(resumed.status).toBe('active')

    await adm.ai.script(
      [
        {
          text: JSON.stringify({
            relevant: true,
            weight: 42,
            companyDomain: 'orbitmanufacturing.com',
            companyName: 'Orbit Manufacturing',
            summary: 'Engineering lead evaluating governed internal app platforms with tenant isolation.',
            draftReply: 'Isolation at the database role level keeps domain apps safe without central IT bottlenecks.',
          }),
        },
        {
          text: JSON.stringify({
            relevant: false,
            weight: 5,
            companyDomain: '',
            companyName: '',
            summary: 'Unrelated student homework thread.',
            draftReply: '',
          }),
        },
      ],
      { reset: true },
    )

    await expect(emp.action('scanListeningStream', { streamId: stream.id })).rejects.toThrow()
    const scanRes = (await ana.action('scanListeningStream', { streamId: stream.id })) as {
      scanned: number
      captured: number
      signalEventIds: string[]
    }
    expect(scanRes.scanned).toBeGreaterThanOrEqual(1)
    expect(scanRes.captured).toBe(1)

    await expect(
      emp.action('proposeSocialReply', {
        signalEventId: scanRes.signalEventIds[0]!,
        leadRef: leads.refs[0],
        channel: 'social',
      }),
    ).rejects.toThrow()

    const socialProp = (await ana.action('proposeSocialReply', {
      signalEventId: scanRes.signalEventIds[0]!,
      leadRef: leads.refs[0],
      channel: 'social',
    })) as { proposalId: string | null }
    expect(socialProp.proposalId).toBe('prop_social_1')

    await adm.triggers.fire('scheduledStreamScan')
    await adm.triggers.settle()

    await expect(emp.collection('listeningStreams').transition(stream.id, 'archiveStream')).rejects.toThrow()
    const archived = await ana.collection('listeningStreams').transition(stream.id, 'archiveStream')
    expect(archived.status).toBe('archived')
  })

  it('[S7] [S8] ingests PLG milestones & privacy-masked session-replay friction via webhooks and renders accountSignalsView + signalsOverview', async () => {
    const adm = admin()
    const ana = analyst()

    const cfg = (await adm.action('configureSignals', {})) as {
      plgHookUrl: string
      replayHookUrl: string
    }

    const orgUuid = '66666666-6666-4666-8666-666666666601'
    const personUuid = '66666666-6666-4666-8666-666666666602'
    const taUuid = '66666666-6666-4666-8666-666666666666'
    const leadUuid = '77777777-7777-4777-8777-777777777777'

    const orgs = await fakeHolder(
      'organization@1',
      {
        records: [{ id: orgUuid, name: 'Helios Bio', domain: 'heliosbio.io' }],
        answers: {
          upsert: { result: { id: orgUuid, created: false } },
        },
      },
      adm,
    )
    const people = await fakeHolder(
      'person@1',
      {
        records: [{ id: personUuid, name: 'Dr. Ari Patel', email: 'founder@heliosbio.io', organization: orgs.refs[0]! }],
      },
      adm,
    )
    const targetAccounts = await fakeHolder(
      'target-account@1',
      {
        records: [{ id: taUuid, organization: orgs.refs[0]!, tier: 'tier_2', outboundStatus: 'prospect' }],
        answers: {
          upsert: { result: { id: taUuid, created: false } },
          signal: { result: { id: taUuid, intentScore: 80 } },
        },
      },
      adm,
    )
    const leads = await fakeHolder(
      'lead@2',
      {
        records: [
          {
            id: leadUuid,
            person: people.refs[0]!,
            organization: orgs.refs[0]!,
            targetAccount: targetAccounts.refs[0]!,
            email: 'founder@heliosbio.io',
            stage: 'new',
            legalBasis: 'inbound',
            suppression: 'active',
          },
        ],
        answers: {
          ingest: {
            result: {
              id: leadUuid,
              person: people.refs[0]!,
              organization: orgs.refs[0]!,
              targetAccount: targetAccounts.refs[0]!,
              suppressed: false,
            },
          },
          touch: { result: { id: leadUuid, touchId: 't_rep_1', suppressed: false } },
        },
      },
      adm,
    )

    await expect(
      ana.action('handleSignalWebhook', { target: 'plg-events', payload: { domain: 'heliosbio.io' } }),
    ).rejects.toThrow()

    const plgHook = createApiTestClient({ hook: cfg.plgHookUrl })
    const plgRes = await plgHook.deliver({
      event: 'third_teammate_invited',
      domain: 'heliosbio.io',
      companyName: 'Helios Bio',
      email: 'founder@heliosbio.io',
      name: 'Dr. Ari Patel',
      weight: 35,
    })
    expect(plgRes.status).toBe(200)

    const replayHook = createApiTestClient({ hook: cfg.replayHookUrl })
    const replayRes = await replayHook.deliver({
      domain: 'heliosbio.io',
      companyName: 'Helios Bio',
      email: 'founder@heliosbio.io',
      name: 'Dr. Ari Patel',
      pagePath: '/pricing/enterprise',
      frictionSummary: 'Toggled Enterprise SSO & SAML comparison 4 times over 95s',
      replayUrl: 'https://replay-eu.example/sessions/sess_99?t=42s',
      weight: 30,
    })
    expect(replayRes.status).toBe(200)

    const orgSurface = (await ana.action('accountSignalsView', { ref: orgs.refs[0] })) as {
      events: Array<{ category: string; replayUrl?: string | null }>
    }
    expect(orgSurface.events).toHaveLength(2)
    expect(orgSurface.events.some((e) => e.category === 'plg_milestone')).toBe(true)
    expect(orgSurface.events.some((e) => e.category === 'session_friction' && e.replayUrl?.includes('t=42s'))).toBe(true)

    const personSurface = (await ana.action('accountSignalsView', { ref: people.refs[0] })) as {
      events: Array<{ category: string }>
    }
    expect(personSurface.events).toHaveLength(2)

    const leadSurface = (await ana.action('accountSignalsView', { ref: leads.refs[0] })) as {
      events: Array<{ category: string }>
    }
    expect(leadSurface.events).toHaveLength(2)

    const overview = (await ana.action('signalsOverview', {})) as {
      plgCount: number
      replayCount: number
      totalSignals: number
    }
    expect(overview.plgCount).toBe(1)
    expect(overview.replayCount).toBe(1)
    // Test files share one environment; other files add signals of their own.
    expect(overview.totalSignals).toBeGreaterThanOrEqual(4)
  })
})
