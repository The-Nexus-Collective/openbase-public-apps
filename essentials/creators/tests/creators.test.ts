import { createApiTestClient, createTestClient, fakeHolder, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import app from '../openbase.app'

// Workspace admins hold partnerManager from the start; the tests give it to the manager persona, as an admin does (ADR 0062).
beforeAll(async () => {
  await createTestClient(app, { as: 'admin' }).assignRole('partnerManager', TEST_PEOPLE.manager.id)
})

const admin = () => createTestClient(app, { as: 'admin' })
const pm = () => createTestClient(app, { as: 'manager' })
const employee = () => createTestClient(app, { as: 'employee' })

beforeAll(async () => {
  const mgr = pm()
  const { creator } = (await mgr.action('enrollCreator', {
    name: 'Maya Okafor',
    email: 'maya@fieldnotes.example',
    channel: 'linkedin',
    kind: 'ugc_creator',
    referralCode: 'maya-li',
  })) as { creator: { id: string } }
  const { brief } = (await mgr.action('createCreatorBrief', {
    creatorId: creator.id,
    title: 'Field Notes: Modular Ops Software',
    payoutMinor: 180_000,
  })) as { brief: { id: string } }
  const serverApi = createApiTestClient('server')
  const issued = (await serverApi.action('issueCreatorPortalToken', { creatorId: creator.id })) as { token: string }
  const portal = createApiTestClient({ customer: issued.token })
  await admin().ai.script([{ text: JSON.stringify({ complianceScore: 96, reviewNotes: 'Clear #ad disclosure.' }) }], { reset: true })
  const sent = (await portal.action('creatorSubmitDeliverable', {
    briefId: brief.id,
    assetUrl: 'https://example.com/maya-draft-v1',
    captionText: '#ad Field notes on modular operations software.',
  })) as { deliverable: { id: string } }
  await mgr.action('reviewDeliverable', { deliverableId: sent.deliverable.id, decision: 'approve' })
})

describe('Creators (External Creator Portal, AI Compliance & Disclosure Review, UTM Commissions & Customer Advocacy)', () => {
  it('[S1] [S2] configures referral webhooks (admin only), enrolls creators, enforces roster transitions and mints server-key portal tokens', async () => {
    const adm = admin()
    const mgr = pm()
    const emp = employee()

    await expect(
      emp.action('configureCreators', { referralBaseUrl: 'https://openbase.example/try' }),
    ).rejects.toThrow()
    await expect(
      mgr.action('configureCreators', { referralBaseUrl: 'https://openbase.example/try' }),
    ).rejects.toThrow()

    const cfg = (await adm.action('configureCreators', {
      referralBaseUrl: 'https://openbase.example/try',
      defaultCommissionBps: 1_200,
    })) as { configured: boolean; referralHookUrl: string; defaultCommissionBps: number }
    expect(cfg.configured).toBe(true)
    expect(cfg.referralHookUrl).toMatch(/\/_hooks\//)
    expect(cfg.defaultCommissionBps).toBe(1_200)

    await expect(
      emp.action('enrollCreator', {
        name: 'Blocked Creator',
        email: 'blocked@creator.example',
        channel: 'youtube',
        kind: 'ugc_creator',
      }),
    ).rejects.toThrow()

    const { creator: tempCreator } = (await mgr.action('enrollCreator', {
      name: 'Liam Vance',
      email: 'liam@devtoolsweekly.io',
      handle: '@liamvance',
      channel: 'youtube',
      kind: 'affiliate',
      referralCode: 'liam-yt',
    })) as { creator: { id: string; status: string; referralCode: string } }
    expect(tempCreator.status).toBe('invited')
    expect(tempCreator.referralCode).toBe('liam-yt')

    await expect(emp.collection('creators').transition(tempCreator.id, 'activateCreator')).rejects.toThrow()
    await expect(emp.collection('creators').transition(tempCreator.id, 'archiveCreator')).rejects.toThrow()
    expect((await mgr.collection('creators').transition(tempCreator.id, 'activateCreator')).status).toBe('active')
    await expect(emp.collection('creators').transition(tempCreator.id, 'pauseCreator')).rejects.toThrow()
    expect((await mgr.collection('creators').transition(tempCreator.id, 'pauseCreator')).status).toBe('paused')
    await expect(emp.collection('creators').transition(tempCreator.id, 'resumeCreator')).rejects.toThrow()
    expect((await mgr.collection('creators').transition(tempCreator.id, 'resumeCreator')).status).toBe('active')

    const { creator: archCreator } = (await mgr.action('enrollCreator', {
      name: 'Retired Partner',
      email: 'retired@partner.example',
      channel: 'newsletter',
      kind: 'affiliate',
    })) as { creator: { id: string } }
    expect((await mgr.collection('creators').transition(archCreator.id, 'archiveCreator')).status).toBe('archived')
    await expect(mgr.collection('creators').transition(archCreator.id, 'activateCreator')).rejects.toThrow()

    // Server-key only token minting
    await expect(mgr.action('issueCreatorPortalToken', { creatorId: tempCreator.id })).rejects.toThrow()
    const serverApi = createApiTestClient('server')
    const issued = (await serverApi.action('issueCreatorPortalToken', { creatorId: tempCreator.id })) as {
      creatorId: string
      token: string
      expiresAt: string
    }
    expect(issued.token).toBeTruthy()
    expect(issued.creatorId).toBe(tempCreator.id)
  })

  it('[S3] [S4] runs external Creator Portal workflow, checks #ad disclosure & Brain compliance, enforces revision/approval & logs immutable payouts', async () => {
    const adm = admin()
    const mgr = pm()
    const emp = employee()

    const msgUuid = '11111111-1111-4111-8111-111111111111'
    const kbUuid = '22222222-2222-4222-8222-222222222222'

    const markets = await fakeHolder(
      'market@1',
      { records: [{ code: 'DACH', name: 'DACH Mid-Market', language: 'de', contactBasis: 'legitimate_interest' }] },
      adm,
    )
    const messages = await fakeHolder(
      'message@1',
      {
        records: [
          {
            id: msgUuid,
            name: 'Domain-Expert Modular Software',
            market: markets.refs[0]!,
            hypothesis: 'Operations leaders ship faster when apps share one tenant-isolated Postgres data graph.',
          },
        ],
        answers: {
          recordOutcome: { result: { id: msgUuid, outcomeId: 'out_creator_1' } },
        },
      },
      adm,
    )
    await fakeHolder(
      'knowledge@1',
      {
        records: [{ id: kbUuid, title: 'Architecture Overview', summary: 'PostgreSQL RLS per tenant and workerd isolates.' }],
        answers: {
          search: {
            result: {
              hits: [
                {
                  page: kbUuid,
                  title: 'Architecture Overview',
                  excerpt: 'Every workspace gets strict PostgreSQL RLS and zero-outbound workerd isolates.',
                },
              ],
            },
          },
        },
      },
      adm,
    )

    const { creator } = (await mgr.action('enrollCreator', {
      name: 'Nora Lindqvist',
      email: 'nora@opsarchitects.se',
      handle: '@noralindqvist',
      channel: 'linkedin',
      kind: 'ugc_creator',
      referralCode: 'nora-li',
    })) as { creator: { id: string } }

    await expect(
      emp.action('createCreatorBrief', {
        creatorId: creator.id,
        title: 'Blocked Brief',
        payoutMinor: 100_000,
      }),
    ).rejects.toThrow()

    const { brief } = (await mgr.action('createCreatorBrief', {
      creatorId: creator.id,
      title: 'LinkedIn Deep-Dive: Modular Ops Software',
      market: markets.refs[0]!,
      message: messages.refs[0]!,
      payoutMinor: 180_000,
      currency: 'USD',
      rightsMonths: 12,
    })) as { brief: { id: string; talkingPoints: string; status: string } }
    expect(brief.status).toBe('open')
    expect(brief.talkingPoints).toContain('Architecture Overview')

    // Non-customer cannot call customer: true actions
    await expect(mgr.action('creatorPortalView', {})).rejects.toThrow()
    await expect(
      mgr.action('creatorSubmitDeliverable', {
        briefId: brief.id,
        assetUrl: 'https://linkedin.com/posts/nora-draft-1',
        captionText: 'Test',
      }),
    ).rejects.toThrow()

    const serverApi = createApiTestClient('server')
    const issued = (await serverApi.action('issueCreatorPortalToken', { creatorId: creator.id })) as { token: string }
    const portal = createApiTestClient({ customer: issued.token })

    const viewBefore = (await portal.action('creatorPortalView', {})) as {
      creator: { name: string }
      referralUrl: string
      briefs: Array<{ id: string }>
    }
    expect(viewBefore.creator.name).toBe('Nora Lindqvist')
    expect(viewBefore.referralUrl).toContain('utm_content=nora-li')
    expect(viewBefore.briefs.some((b) => b.id === brief.id)).toBe(true)

    // First submission omits #ad disclosure -> flagged with capped compliance score, then rejected for revision!
    await adm.ai.script(
      [
        {
          text: JSON.stringify({
            complianceScore: 82,
            reviewNotes: 'Technical facts match Company Brain, but sponsorship disclosure is missing.',
          }),
        },
      ],
      { reset: true },
    )

    const subMissingAd = (await portal.action('creatorSubmitDeliverable', {
      briefId: brief.id,
      assetUrl: 'https://example.com/nora-draft-v1',
      captionText: 'How operations teams build modular tools on tenant-isolated Postgres.',
    })) as { deliverable: { id: string }; disclosureCheckPassed: boolean; aiComplianceScore: number }
    expect(subMissingAd.disclosureCheckPassed).toBe(false)
    expect(subMissingAd.aiComplianceScore).toBeLessThanOrEqual(45)

    await expect(
      emp.action('reviewDeliverable', { deliverableId: subMissingAd.deliverable.id, decision: 'reject' }),
    ).rejects.toThrow()
    await expect(emp.collection('deliverables').transition(subMissingAd.deliverable.id, 'rejectDeliverable')).rejects.toThrow()
    await expect(emp.collection('deliverables').transition(subMissingAd.deliverable.id, 'approveDeliverable')).rejects.toThrow()
    await expect(emp.collection('briefs').transition(brief.id, 'requestBriefRevision')).rejects.toThrow()
    await expect(emp.collection('briefs').transition(brief.id, 'approveBrief')).rejects.toThrow()

    const rejRes = (await mgr.action('reviewDeliverable', {
      deliverableId: subMissingAd.deliverable.id,
      decision: 'reject',
      reviewerNote: 'Please add #ad at the top of the caption.',
    })) as { deliverable: { status: string }; payoutId: string | null }
    expect(rejRes.deliverable.status).toBe('rejected')
    expect(rejRes.payoutId).toBeNull()

    // Second submission includes #ad and accurate Brain claims -> approved, rights window set & flat-fee payout logged!
    await adm.ai.script(
      [
        {
          text: JSON.stringify({
            complianceScore: 96,
            reviewNotes: 'Clear #ad disclosure and accurate PostgreSQL RLS claims.',
          }),
        },
      ],
      { reset: true },
    )

    const subCompliant = (await portal.action('creatorSubmitDeliverable', {
      briefId: brief.id,
      assetUrl: 'https://example.com/nora-draft-v2',
      captionText: '#ad How operations teams build modular software with strict PostgreSQL RLS per tenant.',
    })) as { deliverable: { id: string }; disclosureCheckPassed: boolean; aiComplianceScore: number }
    expect(subCompliant.disclosureCheckPassed).toBe(true)
    expect(subCompliant.aiComplianceScore).toBe(96)

    const appRes = (await mgr.action('reviewDeliverable', {
      deliverableId: subCompliant.deliverable.id,
      decision: 'approve',
      reviewerNote: 'Great technical walkthrough!',
    })) as { deliverable: { status: string }; payoutId: string; rightsExpiresAt: string }
    expect(appRes.deliverable.status).toBe('approved')
    expect(appRes.payoutId).toBeTruthy()
    expect(appRes.rightsExpiresAt).toBeTruthy()

    const msgCalls = await messages.calls()
    expect(msgCalls.some((c) => c.action === 'recordOutcome' && c.input.channel === 'creator')).toBe(true)

    await expect(adm.collection('payoutLedger').delete(appRes.payoutId)).rejects.toThrow()

    // Exercise remaining brief transitions & employee refusal
    const { brief: archiveBriefRec } = (await mgr.action('createCreatorBrief', {
      creatorId: creator.id,
      title: 'Archive Test Brief',
      payoutMinor: 50_000,
    })) as { brief: { id: string } }
    await expect(emp.collection('briefs').transition(archiveBriefRec.id, 'markBriefSubmitted')).rejects.toThrow()
    await expect(emp.collection('briefs').transition(archiveBriefRec.id, 'archiveBrief')).rejects.toThrow()
    expect((await mgr.collection('briefs').transition(archiveBriefRec.id, 'archiveBrief')).status).toBe('archived')
    await expect(mgr.collection('briefs').transition(archiveBriefRec.id, 'markBriefSubmitted')).rejects.toThrow()
  })

  it('[S5] [S6] attributes UTM referral signups & commissions via webhook and auto-invites customer champions when deal@2 raises won', async () => {
    const adm = admin()
    const mgr = pm()

    const cfg = (await adm.action('configureCreators', {
      referralBaseUrl: 'https://openbase.example/try',
      defaultCommissionBps: 1_000,
    })) as { referralHookUrl: string }

    await expect(
      mgr.action('handleReferralWebhook', {
        target: 'referrals',
        payload: { referralCode: 'liam-yt', email: 'buyer@acme.io' },
      }),
    ).rejects.toThrow()

    const { creator: affiliate } = (await mgr.action('enrollCreator', {
      name: 'Devon Park',
      email: 'devon@saasrundown.fm',
      channel: 'podcast',
      kind: 'affiliate',
      referralCode: 'devon-pod',
    })) as { creator: { id: string } }

    const orgUuid = '55555555-5555-4555-8555-555555555550'
    const champPersonUuid = '55555555-5555-4555-8555-555555555551'
    const referredPersonUuid = '55555555-5555-4555-8555-555555555552'
    const targetAccUuid = '55555555-5555-4555-8555-555555555555'
    const leadRefUuid = '66666666-6666-4666-8666-666666666666'
    const champUuid = '77777777-7777-4777-8777-777777777777'
    const dealUuid = '88888888-8888-4888-8888-888888888888'

    const markets = await fakeHolder(
      'market@1',
      { records: [{ code: 'US', name: 'United States', language: 'en', contactBasis: 'opt_out' }] },
      adm,
    )
    const orgs = await fakeHolder(
      'organization@1',
      { records: [{ id: orgUuid, name: 'Kestrel Robotics', domain: 'kestrelrobotics.com' }] },
      adm,
    )
    const people = await fakeHolder(
      'person@1',
      {
        records: [
          { id: champPersonUuid, name: 'Claire Bennett', email: 'claire@kestrelrobotics.com', organization: orgs.refs[0]! },
          { id: referredPersonUuid, name: 'Jordan Lee', email: 'ops@kestrelrobotics.com', organization: orgs.refs[0]! },
        ],
      },
      adm,
    )
    const targetAccounts = await fakeHolder(
      'target-account@1',
      {
        records: [
          {
            id: targetAccUuid,
            organization: orgs.refs[0]!,
            market: markets.refs[0]!,
            tier: 'tier_1',
            outboundStatus: 'qualified',
          },
        ],
        answers: {
          signal: { result: { id: targetAccUuid, intentScore: 88 } },
        },
      },
      adm,
    )
    const leads = await fakeHolder(
      'lead@2',
      {
        records: [
          {
            id: champUuid,
            person: people.refs[0]!,
            organization: orgs.refs[0]!,
            targetAccount: targetAccounts.refs[0]!,
            email: 'claire@kestrelrobotics.com',
            market: markets.refs[0]!,
            role: 'champion',
            stage: 'qualified',
            legalBasis: 'customer',
            suppression: 'active',
          },
        ],
        answers: {
          ingest: {
            result: {
              id: leadRefUuid,
              person: people.refs[1]!,
              organization: orgs.refs[0]!,
              targetAccount: targetAccounts.refs[0]!,
              suppressed: false,
            },
          },
        },
      },
      adm,
    )
    const deals = await fakeHolder(
      'deal@2',
      {
        records: [
          {
            id: dealUuid,
            title: 'Kestrel Robotics Global Rollout',
            organization: orgs.refs[0]!,
            person: people.refs[0]!,
            pipeline: 'sales',
            stage: 'won',
            amount: 3_600_000,
            currency: 'USD',
          },
        ],
      },
      adm,
    )

    const refHook = createApiTestClient({ hook: cfg.referralHookUrl })
    const hookRes = await refHook.deliver({
      referralCode: 'devon-pod',
      email: 'ops@kestrelrobotics.com',
      name: 'Jordan Lee',
      companyName: 'Kestrel Robotics',
      revenueMinor: 300_000,
      currency: 'USD',
    })
    expect(hookRes.status).toBe(200)

    const leadCalls = await leads.calls()
    expect(leadCalls.some((c) => c.action === 'ingest' && c.input.source === 'creator:devon-pod')).toBe(true)
    const taCalls = await targetAccounts.calls()
    expect(taCalls.some((c) => c.action === 'signal' && c.input.kind === 'creator_referral')).toBe(true)

    const affiliatePayouts = await mgr.collection('payoutLedger').list({ where: { creator: affiliate.id } })
    expect(affiliatePayouts.some((p) => p.kind === 'commission' && p.amountMinor === 30_000 && p.referredPersonRef === people.refs[1])).toBe(true)

    // Raise deal@2 won -> automatically enrolls Claire Bennett as customer_advocate on Kestrel Robotics!
    await deals.raise('won', deals.refs[0]!)
    await adm.triggers.settle()

    const advocacy = (await mgr.action('accountAdvocacyView', { ref: orgs.refs[0]! })) as {
      advocates: Array<{ id: string; name: string; email: string; kind: string; status: string; organizationRef: string | null; personRef: string | null }>
    }
    const claire = advocacy.advocates.find((a) => a.email === 'claire@kestrelrobotics.com')
    expect(claire).toMatchObject({
      name: 'Claire Bennett',
      kind: 'customer_advocate',
      organizationRef: orgs.refs[0]!,
      personRef: people.refs[0]!,
    })
    const claireBriefs = await mgr.collection('briefs').list({ where: { creator: claire!.id } })
    expect(claireBriefs).toHaveLength(1)
    expect(claireBriefs[0]).toMatchObject({
      dealRef: deals.refs[0]!,
      market: markets.refs[0]!,
    })

    // Raising deal@2 won a second time does not duplicate the advocate or brief.
    await deals.raise('won', deals.refs[0]!)
    await adm.triggers.settle()
    expect(await mgr.collection('briefs').list({ where: { dealRef: deals.refs[0]! } })).toHaveLength(1)

    const overview = (await mgr.action('creatorsOverview', {})) as {
      activeCreatorsCount: number
      advocatesCount: number
      approvedDeliverablesCount: number
      totalPayoutMinor: number
    }
    expect(overview.advocatesCount).toBeGreaterThanOrEqual(1)
    expect(overview.approvedDeliverablesCount).toBeGreaterThanOrEqual(1)
    expect(overview.totalPayoutMinor).toBeGreaterThanOrEqual(210_000)
  })

  it('[S8] [S9] reconciles won deal@2 once (incl. B2C), maps legacy refs in resumable batches, and returns 4-language hints without holders', async () => {
    const adm = admin()
    const mgr = pm()
    const emp = employee()

    // Employee without partnerManager role is refused
    await expect(emp.action('reconcileCrmSync', {})).rejects.toThrow()

    // Remove CRM / Pipeline fake holders to verify no-holder 4-language hints without crashing
    for (const k of ['deal@2', 'organization@1', 'person@1', 'target-account@1', 'lead@2']) {
      await adm.fakeHolders.remove(k).catch(() => null)
    }

    const noHolders = (await mgr.action('reconcileCrmSync', {})) as {
      deals: { scanned: number; invited: number }
      hints: Array<{ code: string; messages: Record<'en' | 'de' | 'pl' | 'nb', string> }>
    }
    expect(noHolders.deals.invited).toBe(0)
    const crmHint = noHolders.hints.find((h) => h.code === 'install_opencrm')
    const pipeHint = noHolders.hints.find((h) => h.code === 'install_pipeline')
    expect(crmHint?.messages.en).toContain('OpenCRM')
    expect(crmHint?.messages.de).toContain('OpenCRM')
    expect(crmHint?.messages.pl).toContain('OpenCRM')
    expect(crmHint?.messages.nb).toContain('OpenCRM')
    expect(pipeHint?.messages.de).toContain('Pipeline')

    // Legacy creators with account@1 refs to be migrated in resumable batches (batchSize: 1)
    const fakePipelineAppId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const legacyAcc1 = `account@1:${fakePipelineAppId}:10000000-0000-4000-8000-000000000001`
    const legacyAcc2 = `account@1:${fakePipelineAppId}:10000000-0000-4000-8000-000000000002`

    const { creator: legCreator1 } = (await mgr.action('enrollCreator', {
      name: 'Legacy Advocate One',
      email: 'leg1@legacy.example',
      channel: 'linkedin',
      kind: 'customer_advocate',
      referralCode: 'leg-adv-1',
      accountRef: legacyAcc1,
    })) as { creator: { id: string } }
    const { creator: legCreator2 } = (await mgr.action('enrollCreator', {
      name: 'Legacy Advocate Two',
      email: 'leg2@legacy.example',
      channel: 'linkedin',
      kind: 'customer_advocate',
      referralCode: 'leg-adv-2',
      accountRef: legacyAcc2,
    })) as { creator: { id: string } }

    const org1Uuid = '90000000-0000-4000-8000-000000000001'
    const org2Uuid = '90000000-0000-4000-8000-000000000002'
    const b2cPersonUuid = '90000000-0000-4000-8000-000000000003'
    const b2cDealUuid = '90000000-0000-4000-8000-000000000004'
    const ta1Uuid = '90000000-0000-4000-8000-000000000011'
    const ta2Uuid = '90000000-0000-4000-8000-000000000012'

    const orgs = await fakeHolder(
      'organization@1',
      {
        records: [
          { id: org1Uuid, name: 'Legacy One GmbH', domain: 'legacy1.example' },
          { id: org2Uuid, name: 'Legacy Two GmbH', domain: 'legacy2.example' },
        ],
      },
      adm,
    )
    const people = await fakeHolder(
      'person@1',
      {
        records: [{ id: b2cPersonUuid, name: 'Mina Solberg', email: 'mina@solo-buyer.no' }],
      },
      adm,
    )
    const targetAccounts = await fakeHolder(
      'target-account@1',
      {
        records: [
          { id: ta1Uuid, organization: orgs.refs[0]!, tier: 'tier_1', outboundStatus: 'customer', legacyAccount: legacyAcc1 },
          { id: ta2Uuid, organization: orgs.refs[1]!, tier: 'tier_2', outboundStatus: 'customer', legacyAccount: legacyAcc2 },
        ],
      },
      adm,
    )
    const leads = await fakeHolder(
      'lead@2',
      {
        records: [],
        answers: { checkSuppression: { result: { suppressed: false, reason: null } } },
      },
      adm,
    )
    const deals = await fakeHolder(
      'deal@2',
      {
        records: [
          {
            id: b2cDealUuid,
            title: 'Solo Creator Pro Plan',
            person: people.refs[0]!,
            pipeline: 'b2c',
            stage: 'won',
            amount: 120_000,
            currency: 'EUR',
          },
        ],
        answers: {
          pipelines: {
            result: {
              pipelines: [{ key: 'b2c', isDefault: true, labels: { en: 'B2C', de: 'B2C', pl: 'B2C', nb: 'B2C' } }],
              stages: [
                { pipeline: 'b2c', key: 'won', order: 20, probability: 100, kind: 'won', labels: { en: 'Won', de: 'Gewonnen', pl: 'Wygrana', nb: 'Vunnet' } },
              ],
            },
          },
        },
      },
      adm,
    )

    try {
      // First batch (batchSize: 1): invites B2C deal once AND maps 1 of 2 legacy account refs
      const batch1 = (await mgr.action('reconcileCrmSync', { batchSize: 1 })) as {
        deals: { invited: number }
        refs: { mappedAccounts: number; remainingAccounts: number; hasMore: boolean }
      }
      expect(batch1.deals.invited).toBe(1)
      expect(batch1.refs.mappedAccounts).toBe(1)
      expect(batch1.refs.remainingAccounts).toBe(1)
      expect(batch1.refs.hasMore).toBe(true)

      // Second batch (batchSize: 1): B2C deal is NOT invited again (sent once!), second legacy account ref is mapped
      const batch2 = (await mgr.action('reconcileCrmSync', { batchSize: 1 })) as {
        deals: { invited: number }
        refs: { mappedAccounts: number; remainingAccounts: number; hasMore: boolean }
      }
      expect(batch2.deals.invited).toBe(0)
      expect(batch2.refs.mappedAccounts).toBe(1)
      expect(batch2.refs.remainingAccounts).toBe(0)
      expect(batch2.refs.hasMore).toBe(false)

      // Verify both legacy creators now have organizationRef & targetAccountRef populated
      const updated1 = await mgr.collection('creators').get(legCreator1.id)
      const updated2 = await mgr.collection('creators').get(legCreator2.id)
      expect(updated1?.organizationRef).toBe(orgs.refs[0])
      expect(updated1?.targetAccountRef).toBe(targetAccounts.refs[0])
      expect(updated2?.organizationRef).toBe(orgs.refs[1])
      expect(updated2?.targetAccountRef).toBe(targetAccounts.refs[1])

      // Verify B2C advocate was invited once and raising trigger afterwards does not duplicate
      await deals.raise('won', deals.refs[0]!)
      await adm.triggers.settle()
      const b2cBriefs = await mgr.collection('briefs').list({ where: { dealRef: deals.refs[0]! } })
      expect(b2cBriefs).toHaveLength(1)
      expect(b2cBriefs[0]?.title).toContain('Solo Creator Pro Plan')
    } finally {
      await Promise.all([deals.remove(), leads.remove(), targetAccounts.remove(), people.remove(), orgs.remove()])
    }
  })

  it('[S10] forgets payoutLedger entries via ctx.db.forget and purges creator, brief & deliverable copies on person@1 erased', async () => {
    const adm = admin()
    const mgr = pm()

    const advocatePersonUuid = 'a1111111-1111-4111-8111-111111111101'
    const referredPersonUuid = 'a1111111-1111-4111-8111-111111111102'
    const leadRefUuid = 'a1111111-1111-4111-8111-111111111103'

    const people = await fakeHolder(
      'person@1',
      {
        records: [
          { id: advocatePersonUuid, name: 'Erased Advocate', email: 'erase-adv@gdpr.example' },
          { id: referredPersonUuid, name: 'Erased Referral', email: 'erase-ref@gdpr.example' },
        ],
      },
      adm,
    )
    const leads = await fakeHolder(
      'lead@2',
      {
        records: [],
        answers: {
          ingest: {
            result: {
              id: leadRefUuid,
              person: people.refs[1]!,
              organization: null,
              targetAccount: null,
              suppressed: false,
            },
          },
        },
      },
      adm,
    )

    try {
      const cfg = (await adm.action('configureCreators', {
        referralBaseUrl: 'https://openbase.example/try',
        defaultCommissionBps: 1_000,
      })) as { referralHookUrl: string }

      // 1. Advocate linked to people.refs[0] with brief, deliverable and flat-fee payout
      const { creator: adv } = (await mgr.action('enrollCreator', {
        name: 'Erased Advocate',
        email: 'erase-adv@gdpr.example',
        channel: 'linkedin',
        kind: 'customer_advocate',
        referralCode: 'erase-adv-ref',
        personRef: people.refs[0]!,
      })) as { creator: { id: string } }

      const { brief } = (await mgr.action('createCreatorBrief', {
        creatorId: adv.id,
        title: 'Case Study To Erase',
        talkingPoints: 'Share authentic outcomes.',
        payoutMinor: 50_000,
        currency: 'EUR',
      })) as { brief: { id: string } }

      const serverApi = createApiTestClient('server')
      const issued = (await serverApi.action('issueCreatorPortalToken', { creatorId: adv.id })) as { token: string }
      const portal = createApiTestClient({ customer: issued.token })
      await adm.ai.script([{ text: JSON.stringify({ complianceScore: 95, reviewNotes: 'Compliant.' }) }], { reset: true })
      const sub = (await portal.action('creatorSubmitDeliverable', {
        briefId: brief.id,
        assetUrl: 'https://example.com/erased-post',
        captionText: '#ad Authentic results.',
      })) as { deliverable: { id: string } }
      await mgr.action('reviewDeliverable', { deliverableId: sub.deliverable.id, decision: 'approve' })

      expect(await mgr.collection('payoutLedger').list({ where: { personRef: people.refs[0]! } })).toHaveLength(1)

      // 2. Separate active affiliate refers people.refs[1], creating a commission payout row containing the referred email
      const { creator: aff } = (await mgr.action('enrollCreator', {
        name: 'Keeping Affiliate',
        email: 'keep-aff@partner.example',
        channel: 'youtube',
        kind: 'affiliate',
        referralCode: 'keep-aff-ref',
      })) as { creator: { id: string } }
      const refHook = createApiTestClient({ hook: cfg.referralHookUrl })
      expect(
        (await refHook.deliver({
          referralCode: 'keep-aff-ref',
          email: 'erase-ref@gdpr.example',
          name: 'Erased Referral',
          revenueMinor: 100_000,
          currency: 'EUR',
        })).status,
      ).toBe(200)
      expect(await mgr.collection('payoutLedger').list({ where: { referredPersonRef: people.refs[1]! } })).toHaveLength(1)

      // Erase advocate person@1 -> forgets flat-fee payout and purges deliverable, brief, and creator record!
      await people.raise('erased', people.refs[0]!)
      await adm.triggers.settle()

      expect(await mgr.collection('payoutLedger').list({ where: { personRef: people.refs[0]! } })).toHaveLength(0)
      expect(await mgr.collection('deliverables').get(sub.deliverable.id)).toBeNull()
      expect(await mgr.collection('briefs').get(brief.id)).toBeNull()
      expect(await mgr.collection('creators').get(adv.id)).toBeNull()

      // Erase referred person@1 -> forgets commission payout row referencing them, while keeping the affiliate intact!
      await people.raise('erased', people.refs[1]!)
      await adm.triggers.settle()

      expect(await mgr.collection('payoutLedger').list({ where: { referredPersonRef: people.refs[1]! } })).toHaveLength(0)
      expect(await mgr.collection('creators').get(aff.id)).toBeTruthy()
    } finally {
      await Promise.all([leads.remove(), people.remove()])
    }
  })
})
