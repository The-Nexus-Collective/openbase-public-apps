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

  it('[S5] [S6] attributes UTM referral signups & commissions via webhook and auto-invites customer champions when deal@1 raises won', async () => {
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

    const accUuid = '55555555-5555-4555-8555-555555555555'
    const leadRefUuid = '66666666-6666-4666-8666-666666666666'
    const champUuid = '77777777-7777-4777-8777-777777777777'
    const dealUuid = '88888888-8888-4888-8888-888888888888'

    const markets = await fakeHolder(
      'market@1',
      { records: [{ code: 'US', name: 'United States', language: 'en', contactBasis: 'opt_out' }] },
      adm,
    )
    const accounts = await fakeHolder(
      'account@1',
      {
        records: [{ id: accUuid, name: 'Kestrel Robotics', domain: 'kestrelrobotics.com', tier: 'tier_1' }],
        answers: {
          signal: { result: { id: accUuid, intentScore: 88 } },
        },
      },
      adm,
    )
    const leads = await fakeHolder(
      'lead@1',
      {
        records: [
          {
            id: champUuid,
            name: 'Claire Bennett',
            email: 'claire@kestrelrobotics.com',
            account: accounts.refs[0]!,
            role: 'champion',
            basis: 'customer',
            suppressionState: 'active',
          },
        ],
        answers: {
          ingest: { result: { id: leadRefUuid, account: accounts.refs[0]!, suppressed: false } },
        },
      },
      adm,
    )
    const deals = await fakeHolder(
      'deal@1',
      {
        records: [
          {
            id: dealUuid,
            title: 'Kestrel Robotics Global Rollout',
            account: accounts.refs[0]!,
            market: markets.refs[0]!,
            amount: 36_000,
            currency: 'USD',
            stageType: 'won',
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

    const affiliatePayouts = await mgr.collection('payoutLedger').list({ where: { creator: affiliate.id } })
    expect(affiliatePayouts.some((p) => p.kind === 'commission' && p.amountMinor === 30_000)).toBe(true)

    // Raise deal@1 won -> automatically enrolls Claire Bennett as customer_advocate on Kestrel Robotics!
    await deals.raise('won', deals.refs[0]!)
    await adm.triggers.settle()

    const advocacy = (await mgr.action('accountAdvocacyView', { ref: accounts.refs[0]! })) as {
      advocates: Array<{ email: string; kind: string; status: string }>
    }
    expect(advocacy.advocates.some((a) => a.email === 'claire@kestrelrobotics.com' && a.kind === 'customer_advocate')).toBe(true)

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
})
