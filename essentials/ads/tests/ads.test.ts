import { createApiTestClient, createTestClient, fakeHolder } from '@openbase/app-sdk/testing'
import { describe, expect, it } from 'vitest'
import app from '../openbase.app'

const admin = () => createTestClient(app, { as: 'admin' })
const buyer = () => createTestClient(app, { as: 'manager' })
const employee = () => createTestClient(app, { as: 'employee' })

describe('Ads (Multi-Network Paid Campaigns, SHA-256 ABM Sync, Creatives & Offline Conversions)', () => {
  it('[S1] [S2] configures Google & LinkedIn ad network APIs and click webhooks (admin only)', async () => {
    const adm = admin()
    const buy = buyer()
    const emp = employee()

    await expect(
      emp.action('configureAdNetwork', {
        network: 'google',
        apiEndpointUrl: 'https://ads-api.mock.example',
        customerAccountId: '123-456-7890',
      }),
    ).rejects.toThrow()

    await expect(
      buy.action('configureAdNetwork', {
        network: 'google',
        apiEndpointUrl: 'https://ads-api.mock.example',
        customerAccountId: '123-456-7890',
      }),
    ).rejects.toThrow()

    const googleCfg = (await adm.action('configureAdNetwork', {
      network: 'google',
      apiEndpointUrl: 'https://ads-api.mock.example',
      customerAccountId: '123-456-7890',
      apiToken: 'tok_google_live',
    })) as { configured: boolean; clickHookUrl: string }
    expect(googleCfg.configured).toBe(true)
    expect(googleCfg.clickHookUrl).toMatch(/\/_hooks\//)

    const liCfg = (await adm.action('configureAdNetwork', {
      network: 'linkedin',
      apiEndpointUrl: 'https://ads-api.mock.example',
      customerAccountId: 'li_acct_55',
      apiToken: 'tok_li_live',
    })) as { configured: boolean }
    expect(liCfg.configured).toBe(true)
  })

  it('[S3] [S4] creates campaigns, generates Brain-grounded creatives, logs spend metrics & enforces transitions', async () => {
    const adm = admin()
    const buy = buyer()
    const emp = employee()

    const msgUuid = '11111111-1111-4111-8111-111111111111'
    const kbUuid = '22222222-2222-4222-8222-222222222222'

    const markets = await fakeHolder(
      'market@1',
      {
        records: [
          {
            code: 'US-FIN',
            name: 'US Enterprise FinTech',
            language: 'en',
            contactBasis: 'opt_out',
            currency: 'USD',
          },
        ],
      },
      adm,
    )

    const messages = await fakeHolder(
      'message@1',
      {
        records: [
          {
            id: msgUuid,
            name: 'SOC2 Zero-Outbound Isolate Guarantee',
            market: markets.refs[0]!,
            hypothesis: 'CISOs convert faster when isolate zero-egress architecture is proven upfront.',
            claims: 'globalOutbound = null on every app isolate; PostgreSQL RLS per tenant.',
          },
        ],
        answers: {
          recordOutcome: { result: { id: msgUuid, outcomeId: 'out_ads_1' } },
        },
      },
      adm,
    )

    const choices = (await buy.action('formChoices', {})) as {
      markets: { value: string; label: string; currency: string | null }[]
      messages: { value: string; label: string; market: string | null }[]
      hasAccounts: boolean
    }
    expect(choices.markets).toEqual([{ value: markets.refs[0], label: 'US Enterprise FinTech', currency: 'USD' }])
    expect(choices.messages).toEqual([{ value: messages.refs[0], label: 'SOC2 Zero-Outbound Isolate Guarantee', market: markets.refs[0] }])
    expect(choices.hasAccounts).toBe(false)

    await fakeHolder(
      'knowledge@1',
      {
        records: [{ id: kbUuid, title: 'Security Whitepaper', summary: 'Workerd zero-outbound architecture.' }],
        answers: {
          search: {
            result: {
              hits: [
                {
                  page: kbUuid,
                  title: 'Security Whitepaper',
                  excerpt: 'Every tenant app runs in an isolated workerd sandbox with globalOutbound = null.',
                },
              ],
            },
          },
        },
      },
      adm,
    )

    await expect(
      emp.action('createCampaign', {
        name: 'Blocked Campaign',
        network: 'linkedin',
        market: markets.refs[0]!,
        dailyBudgetMinor: 15_000,
      }),
    ).rejects.toThrow()

    const { campaign } = (await buy.action('createCampaign', {
      name: 'FinTech CISO Zero-Egress ABM',
      network: 'linkedin',
      market: markets.refs[0]!,
      message: messages.refs[0]!,
      dailyBudgetMinor: 35_000,
      currency: 'USD',
    })) as { campaign: { id: string; status: string } }
    expect(campaign.status).toBe('draft')

    await adm.ai.script(
      [
        {
          text: JSON.stringify({
            variants: [
              {
                headline: 'Zero-Outbound Tenant Isolates',
                primaryText: 'Every custom enterprise app runs in workerd with globalOutbound = null and PostgreSQL RLS.',
                callToAction: 'Read Security Spec',
              },
              {
                headline: 'PostgreSQL RLS Per Tenant',
                primaryText: 'Strict tenant isolation enforced at the database gateway role.',
                callToAction: 'Book Demo',
              },
            ],
          }),
        },
      ],
      { reset: true },
    )

    const genRes = (await buy.action('generateAdCreatives', {
      campaignId: campaign.id,
      landingUrl: 'https://openbase.example/security',
      variantCount: 2,
    })) as { createdCount: number; creativeIds: string[] }
    expect(genRes.createdCount).toBe(2)

    const [crA, crB] = genRes.creativeIds as [string, string]
    await expect(emp.collection('creatives').transition(crA, 'approveCreative')).rejects.toThrow()
    await expect(emp.collection('creatives').transition(crA, 'retireCreative')).rejects.toThrow()
    await expect(emp.action('generateAdCreatives', { campaignId: campaign.id })).rejects.toThrow()
    await expect(
      emp.action('recordCampaignMetrics', { campaignId: campaign.id, impressions: 10, clicks: 1, spendMinor: 100 }),
    ).rejects.toThrow()
    expect((await buy.collection('creatives').transition(crA, 'approveCreative')).status).toBe('approved')
    await expect(emp.collection('creatives').transition(crA, 'activateCreative')).rejects.toThrow()
    expect((await buy.collection('creatives').transition(crA, 'activateCreative')).status).toBe('live')
    expect((await buy.collection('creatives').transition(crA, 'retireCreative')).status).toBe('retired')
    await expect(buy.collection('creatives').transition(crA, 'approveCreative')).rejects.toThrow()

    expect((await buy.collection('creatives').transition(crB, 'retireCreative')).status).toBe('retired')

    await expect(emp.collection('campaigns').transition(campaign.id, 'launchCampaign')).rejects.toThrow()
    await expect(emp.collection('campaigns').transition(campaign.id, 'endCampaign')).rejects.toThrow()
    expect((await buy.collection('campaigns').transition(campaign.id, 'launchCampaign')).status).toBe('active')
    await expect(emp.collection('campaigns').transition(campaign.id, 'pauseCampaign')).rejects.toThrow()
    expect((await buy.collection('campaigns').transition(campaign.id, 'pauseCampaign')).status).toBe('paused')
    await expect(emp.collection('campaigns').transition(campaign.id, 'resumeCampaign')).rejects.toThrow()
    expect((await buy.collection('campaigns').transition(campaign.id, 'resumeCampaign')).status).toBe('active')

    const metRes = (await buy.action('recordCampaignMetrics', {
      campaignId: campaign.id,
      impressions: 12_400,
      clicks: 310,
      spendMinor: 120_000,
      conversionsCount: 3,
    })) as { entry: { id: string } }

    const msgCalls = await messages.calls()
    expect(msgCalls.some((c) => c.action === 'recordOutcome' && c.input.channel === 'ads')).toBe(true)
    await expect(adm.collection('spendJournal').delete(metRes.entry.id)).rejects.toThrow()

    expect((await buy.collection('campaigns').transition(campaign.id, 'endCampaign')).status).toBe('ended')
    await expect(buy.collection('campaigns').transition(campaign.id, 'pauseCampaign')).rejects.toThrow()
  })

  it('[S5] [S6] syncs SHA-256 hashed ABM audiences while strictly excluding suppressed contacts', async () => {
    const adm = admin()
    const buy = buyer()
    const emp = employee()

    await adm.action('configureAdNetwork', {
      network: 'linkedin',
      apiEndpointUrl: 'https://ads-api.mock.example',
      customerAccountId: 'li_acct_55',
      apiToken: 'tok_li_live',
    })
    await adm.http.decide('https://ads-api.mock.example', 'approved')

    const accUuid = '33333333-3333-4333-8333-333333333333'
    const leadClearUuid = '44444444-4444-4444-8444-444444444444'
    const leadSupUuid = '55555555-5555-4555-8555-555555555555'

    const markets = await fakeHolder(
      'market@1',
      { records: [{ code: 'US', name: 'United States', language: 'en', contactBasis: 'opt_out' }] },
      adm,
    )
    const accounts = await fakeHolder(
      'account@1',
      {
        records: [
          {
            id: accUuid,
            name: 'VaultLedger Inc',
            domain: 'vaultledger.io',
            market: markets.refs[0]!,
            tier: 'tier_1',
          },
        ],
      },
      adm,
    )
    await fakeHolder(
      'lead@1',
      {
        records: [
          {
            id: leadClearUuid,
            name: 'Maya Patel',
            email: 'maya@vaultledger.io',
            account: accounts.refs[0]!,
            market: markets.refs[0]!,
            basis: 'legitimate_interest',
            suppressionState: 'active',
          },
          {
            id: leadSupUuid,
            name: 'Opted Out Buyer',
            email: 'donottrack@vaultledger.io',
            account: accounts.refs[0]!,
            market: markets.refs[0]!,
            basis: 'opt_out',
            suppressionState: 'suppressed',
          },
        ],
        answers: {
          checkSuppression: { result: { suppressed: false, reason: null } },
        },
      },
      adm,
    )

    await adm.http.script(
      [
        {
          match: 'ads-api.mock.example/audiences/sync',
          status: 200,
          body: JSON.stringify({ audienceId: 'ext_aud_linkedin_901' }),
        },
      ],
      { reset: true },
    )

    const syncRes = (await buy.action('syncAbmAudience', {
      name: 'US Tier-1 FinTech Accounts',
      network: 'linkedin',
      market: markets.refs[0]!,
      tierFilter: 'tier_1',
    })) as {
      audience: { id: string; externalAudienceId: string }
      sha256SampleCount: number
      sampleSha256Hashes: string[]
      excludedSuppressedCount: number
    }

    expect(syncRes.excludedSuppressedCount).toBe(1)
    expect(syncRes.sha256SampleCount).toBe(2)
    expect(syncRes.audience.externalAudienceId).toBe('ext_aud_linkedin_901')
    expect(syncRes.sampleSha256Hashes).toHaveLength(2)
    for (const digest of syncRes.sampleSha256Hashes) {
      expect(digest).toMatch(/^[a-f0-9]{64}$/)
      expect(digest).not.toContain('maya@vaultledger.io')
      expect(digest).not.toContain('donottrack@vaultledger.io')
    }

    await expect(
      emp.action('syncAbmAudience', { name: 'Blocked Audience', network: 'linkedin' }),
    ).rejects.toThrow()
    await expect(emp.collection('abmAudiences').transition(syncRes.audience.id, 'pauseAudience')).rejects.toThrow()
    await expect(emp.collection('abmAudiences').transition(syncRes.audience.id, 'archiveAudience')).rejects.toThrow()
    expect((await buy.collection('abmAudiences').transition(syncRes.audience.id, 'pauseAudience')).status).toBe('paused')
    await expect(emp.collection('abmAudiences').transition(syncRes.audience.id, 'resumeAudience')).rejects.toThrow()
    expect((await buy.collection('abmAudiences').transition(syncRes.audience.id, 'resumeAudience')).status).toBe('active')
    expect((await buy.collection('abmAudiences').transition(syncRes.audience.id, 'archiveAudience')).status).toBe('archived')
    await expect(buy.collection('abmAudiences').transition(syncRes.audience.id, 'pauseAudience')).rejects.toThrow()
  })

  it('[S7] [S8] captures gclid via unauthenticated webhook and auto-uploads closed-won deal value when deal@1 raises won', async () => {
    const adm = admin()
    const buy = buyer()
    const emp = employee()

    await expect(
      buy.action('handleClickWebhook', { target: 'clicks:google', payload: { email: 'a@b.co', gclid: 'x' } }),
    ).rejects.toThrow()
    await expect(
      emp.action('uploadOfflineConversion', {
        network: 'google',
        clickId: 'gclid_blocked',
        conversionStage: 'won',
        valueMinor: 100,
      }),
    ).rejects.toThrow()

    const googleCfg = (await adm.action('configureAdNetwork', {
      network: 'google',
      apiEndpointUrl: 'https://ads-api.mock.example',
      customerAccountId: '123-456-7890',
      apiToken: 'tok_google_live',
    })) as { clickHookUrl: string }
    await adm.http.decide('https://ads-api.mock.example', 'approved')

    const accUuid = '66666666-6666-4666-8666-666666666666'
    const leadUuid = '77777777-7777-4777-8777-777777777777'
    const dealUuid = '88888888-8888-4888-8888-888888888888'

    const markets = await fakeHolder(
      'market@1',
      { records: [{ code: 'US-ENT', name: 'US Enterprise', language: 'en', contactBasis: 'opt_out' }] },
      adm,
    )
    const accounts = await fakeHolder(
      'account@1',
      {
        records: [{ id: accUuid, name: 'Helios Cloud', domain: 'helioscloud.io', tier: 'tier_1' }],
        answers: {
          signal: { result: { id: accUuid, intentScore: 92 } },
        },
      },
      adm,
    )
    const leads = await fakeHolder(
      'lead@1',
      {
        records: [{ id: leadUuid, name: 'Samira Khan', email: 'samira@helioscloud.io', basis: 'consent', suppressionState: 'active' }],
        answers: {
          ingest: { result: { id: leadUuid, account: accounts.refs[0]!, suppressed: false } },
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
            title: 'Helios Cloud Enterprise Annual',
            account: accounts.refs[0]!,
            market: markets.refs[0]!,
            amount: 48_000,
            currency: 'USD',
            stageType: 'won',
          },
        ],
      },
      adm,
    )

    const clickHook = createApiTestClient({ hook: googleCfg.clickHookUrl })
    const hookRes = await clickHook.deliver({
      email: 'samira@helioscloud.io',
      name: 'Samira Khan',
      companyName: 'Helios Cloud',
      domain: 'helioscloud.io',
      gclid: 'EAIaIQobChMI_helios_99',
    })
    expect(hookRes.status).toBe(200)

    const leadCalls = await leads.calls()
    expect(leadCalls.some((c) => c.action === 'ingest' && c.input.clickId === 'EAIaIQobChMI_helios_99')).toBe(true)

    await adm.http.script(
      [
        {
          match: 'ads-api.mock.example/conversions/offline',
          status: 200,
          body: JSON.stringify({ receiptId: 'ext_conv_google_777' }),
        },
      ],
      { reset: true },
    )

    await deals.raise('won', deals.refs[0]!)
    await adm.triggers.settle()

    const accAds = (await buy.action('accountAdsView', { ref: accounts.refs[0]! })) as {
      conversions: Array<{ conversionStage: string; clickId: string; valueMinor: number; externalReceiptId: string | null }>
    }
    const wonUpload = accAds.conversions.find((c) => c.conversionStage === 'won')
    expect(wonUpload).toBeDefined()
    expect(wonUpload?.clickId).toBe('EAIaIQobChMI_helios_99')
    expect(wonUpload?.valueMinor).toBe(4_800_000)
    expect(wonUpload?.externalReceiptId).toBe('ext_conv_google_777')

    const manualConv = (await buy.action('uploadOfflineConversion', {
      network: 'google',
      clickId: 'gclid_manual_meeting_1',
      conversionStage: 'meeting',
      valueMinor: 250_000,
    })) as { conversion: { id: string } }
    expect(manualConv.conversion.id).toBeTruthy()

    const overview = (await buy.action('adsOverview', {})) as {
      wonConversionsCount: number
      attributedRevenueMinor: number
    }
    expect(overview.wonConversionsCount).toBeGreaterThanOrEqual(1)
    expect(overview.attributedRevenueMinor).toBeGreaterThanOrEqual(4_800_000)
  })
})
