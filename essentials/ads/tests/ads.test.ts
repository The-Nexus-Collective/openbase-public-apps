import { createApiTestClient, createTestClient, fakeHolder, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import app from '../openbase.app'
import { hashEmail, metaFbc } from '../server/networks'

// Workspace admins hold buyer from the start; the tests give it to the manager persona, as an admin does (ADR 0062).
beforeAll(async () => {
  await createTestClient(app, { as: 'admin' }).assignRole('buyer', TEST_PEOPLE.manager.id)
})

const admin = () => createTestClient(app, { as: 'admin' })
const buyer = () => createTestClient(app, { as: 'manager' })
const employee = () => createTestClient(app, { as: 'employee' })

const GRAPH = 'https://graph.facebook.com'
const LINKEDIN = 'https://api.linkedin.com'
const answer = (match: string, status: number, body: unknown) => ({ match, status, body: JSON.stringify(body) })

/** The admin chooses a Meta ad account and pixel for a market; Ads asked for graph.facebook.com and the admin allowed it. */
async function chooseMeta(market?: string) {
  const adm = admin()
  const res = (await adm.action('configureAdNetwork', {
    network: 'meta',
    ...(market ? { market } : {}),
    connectorAccountId: 'test-meta-workspace',
    adAccountId: 'act_1234567',
    adAccountName: 'Acme EU',
    adAccountCurrency: 'EUR',
    conversionTargetId: '987654321',
    conversionTargetName: 'Acme pixel',
  })) as { clickHookUrl: string }
  await adm.http.decide(GRAPH, 'approved')
  return res
}

describe('Ads (campaigns, hashed audiences, ad clicks and won deals sent through connected accounts)', () => {
  it('[S1] [S2] admins choose connected Meta ad accounts and pixels per market; networks without a connector stay in Ads', async () => {
    const adm = admin()
    const buy = buyer()
    const emp = employee()

    await expect(emp.action('listNetworkAccounts', { network: 'meta' })).rejects.toThrow()
    await expect(buy.action('listNetworkAccounts', { network: 'meta' })).rejects.toThrow()
    await expect(buy.action('listConversionTargets', { network: 'meta', connectorAccountId: 'test-meta', adAccountId: '1234567' })).rejects.toThrow()
    await expect(
      buy.action('configureAdNetwork', { network: 'meta', connectorAccountId: 'test-meta', adAccountId: '1234567' }),
    ).rejects.toThrow()

    type Listed = {
      supported: boolean
      originStatus: string | null
      originNote: string | null
      reason: string | null
      accounts: Array<{ id: string; scope: string; adAccounts: Array<{ id: string; name: string; currency: string | null }>; error: string | null }>
    }
    await adm.http.decide(GRAPH, 'pending').catch(() => null)
    const waiting = (await adm.action('listNetworkAccounts', { network: 'meta' })) as Listed
    expect(waiting.originStatus).toBe('pending')
    expect(waiting.originNote).toMatch(/workspace admin to allow Ads to talk to Meta/)
    expect(waiting.accounts.map((a) => [a.id, a.scope, a.adAccounts.length, a.error])).toEqual([
      ['test-meta', 'personal', 0, null],
      ['test-meta-workspace', 'workspace', 0, null],
    ])

    await adm.http.decide(GRAPH, 'approved')
    await adm.http.script(
      [
        answer(`GET ${GRAPH}/v23.0/me/permissions`, 200, { data: [{ permission: 'ads_management', status: 'granted' }] }),
        answer(`GET ${GRAPH}/v23.0/me/adaccounts`, 200, { data: [{ id: 'act_1234567', account_id: '1234567', name: 'Acme EU', currency: 'EUR' }] }),
        answer(`GET ${GRAPH}/v23.0/me/permissions`, 200, {
          data: [
            { permission: 'pages_show_list', status: 'granted' },
            { permission: 'ads_management', status: 'declined' },
          ],
        }),
      ],
      { reset: true },
    )
    const listed = (await adm.action('listNetworkAccounts', { network: 'meta' })) as Listed
    expect(listed.originStatus).toBe('approved')
    expect(listed.accounts[0]?.adAccounts).toEqual([{ id: '1234567', name: 'Acme EU', currency: 'EUR' }])
    expect(listed.accounts[1]?.adAccounts).toEqual([])
    expect(listed.accounts[1]?.error).toMatch(/does not include permission to manage ads/)

    await adm.http.script([answer(`GET ${GRAPH}/v23.0/act_1234567/adspixels`, 200, { data: [{ id: '987654321', name: 'Acme pixel' }] })], { reset: true })
    const targets = (await adm.action('listConversionTargets', { network: 'meta', connectorAccountId: 'test-meta', adAccountId: '1234567' })) as {
      targets: Array<{ id: string; name: string }>
      error: string | null
    }
    expect(targets).toEqual({ targets: [{ id: '987654321', name: 'Acme pixel' }], error: null })

    await expect(
      adm.action('configureAdNetwork', { network: 'meta', connectorAccountId: 'someone-elses-account', adAccountId: '1234567' }),
    ).rejects.toThrow()
    await expect(adm.action('configureAdNetwork', { network: 'meta', connectorAccountId: 'test-meta', adAccountId: 'not-an-id' })).rejects.toThrow()

    const meta = (await adm.action('configureAdNetwork', {
      network: 'meta',
      connectorAccountId: 'test-meta-workspace',
      adAccountId: 'act_1234567',
      adAccountName: 'Acme EU',
      adAccountCurrency: 'eur',
      conversionTargetId: '987654321',
      conversionTargetName: 'Acme pixel',
    })) as { configured: boolean; supported: boolean; notice: string | null; clickHookUrl: string; config: Record<string, unknown> }
    expect(meta).toMatchObject({ configured: true, supported: true, notice: null })
    expect(meta.clickHookUrl).toMatch(/\/_hooks\//)
    expect(meta.config).toMatchObject({
      connectorAccountId: 'test-meta-workspace',
      connectorScope: 'workspace',
      adAccountId: '1234567',
      adAccountCurrency: 'EUR',
      conversionTargetId: '987654321',
    })
    expect(meta.config.market).toBeUndefined()
    expect(Object.keys(meta.config)).not.toContain('apiToken')

    const google = (await adm.action('configureAdNetwork', { network: 'google' })) as { supported: boolean; notice: string; clickHookUrl: string }
    expect(google.supported).toBe(false)
    expect(google.notice).toMatch(/cannot connect Google Ads/)
    expect(google.clickHookUrl).toMatch(/\/_hooks\//)
    const googleList = (await adm.action('listNetworkAccounts', { network: 'google' })) as Listed
    expect(googleList).toMatchObject({ supported: false, accounts: [] })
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

    await expect(emp.action('syncCampaignPerformance', {})).rejects.toThrow()
    await adm.action('configureAdNetwork', {
      network: 'linkedin',
      connectorAccountId: 'test-linkedin',
      adAccountId: '508812345',
      adAccountName: 'Acme LinkedIn',
      adAccountCurrency: 'USD',
    })
    await adm.http.decide(LINKEDIN, 'approved')
    await adm.http.script(
      [
        answer('GET https://api.linkedin.com/rest/adAnalytics', 200, {
          elements: [
            { pivotValues: ['urn:li:sponsoredCampaign:7001'], impressions: 5400, clicks: 88, costInLocalCurrency: '412.37', externalWebsiteConversions: 2 },
            { pivotValues: ['urn:li:sponsoredCampaign:7002'], impressions: 900, clicks: 4, costInLocalCurrency: '35.00', externalWebsiteConversions: 0 },
          ],
        }),
        answer('GET https://api.linkedin.com/rest/adAccounts/508812345/adCampaigns', 200, {
          elements: [
            { id: 7001, name: 'FinTech CISO Zero-Egress ABM' },
            { id: 7002, name: 'Brand awareness test' },
          ],
        }),
      ],
      { reset: true },
    )
    const perf = (await buy.action('syncCampaignPerformance', { network: 'linkedin', reportDate: '2026-11-29' })) as {
      results: Array<{ syncState: string; recordedCount: number; unmatchedCampaigns: string[] }>
    }
    expect(perf.results).toEqual([expect.objectContaining({ syncState: 'transferred', recordedCount: 1, unmatchedCampaigns: ['Brand awareness test'] })])
    const imported = await buy.collection('spendJournal').list({ where: { campaign: campaign.id, source: 'connector' } })
    expect(imported).toEqual([
      expect.objectContaining({ reportDate: '2026-11-29', spendMinor: 41_237, clicks: 88, impressions: 5400, conversionsCount: 2, currency: 'USD' }),
    ])
    expect((await buy.collection('campaigns').get(campaign.id))?.externalCampaignId).toBe('7001')

    await adm.http.script(
      [
        answer('GET https://api.linkedin.com/rest/adAnalytics', 200, {
          elements: [{ pivotValues: ['urn:li:sponsoredCampaign:7001'], impressions: 5400, clicks: 88, costInLocalCurrency: '412.37' }],
        }),
        answer('GET https://api.linkedin.com/rest/adAccounts/508812345/adCampaigns', 200, { elements: [] }),
      ],
      { reset: true },
    )
    const again = (await buy.action('syncCampaignPerformance', { network: 'linkedin', reportDate: '2026-11-29' })) as {
      results: Array<{ recordedCount: number }>
    }
    expect(again.results[0]?.recordedCount).toBe(0)
    expect(await buy.collection('spendJournal').list({ where: { campaign: campaign.id, source: 'connector' } })).toHaveLength(1)

    // The daily run acts as the app, which reaches only workspace connections granted to it.
    await adm.http.script([], { reset: true })
    await adm.triggers.fire('syncDailyPerformance')
    await adm.triggers.settle()
    const [liCfg] = await adm.collection('networkConfig').list({ where: { network: 'linkedin', market: null } })
    expect(liCfg?.lastPerformanceSyncState).toBe('not_connected')
    expect(liCfg?.lastPerformanceSyncError).toMatch(/workspace connection/)

    expect((await buy.collection('campaigns').transition(campaign.id, 'endCampaign')).status).toBe('ended')
    await expect(buy.collection('campaigns').transition(campaign.id, 'pauseCampaign')).rejects.toThrow()
  })

  it('[S5] [S6] sends audiences to Meta only as hashed emails, leaves out and removes suppressed contacts, and says why when nothing was sent', async () => {
    const adm = admin()
    const buy = buyer()
    const emp = employee()

    expect(await hashEmail('  Maya@VaultLedger.io ')).toBe('3122d70512ff6f673340bc91cb3134dbb05ff9afd4f2e500daa55c18a84966b2')
    expect(metaFbc('IwAR2abc', 1_764_000_000_000)).toBe('fb.1.1764000000000.IwAR2abc')
    expect(metaFbc('fb.1.1764000000000.IwAR2abc', 1)).toBe('fb.1.1764000000000.IwAR2abc')

    const accUuid = '33333333-3333-4333-8333-333333333333'
    const leadClearUuid = '44444444-4444-4444-8444-444444444444'
    const leadSupUuid = '55555555-5555-4555-8555-555555555555'
    const markets = await fakeHolder('market@1', { records: [{ code: 'US', name: 'United States', language: 'en', contactBasis: 'opt_out' }] }, adm)
    const market = markets.refs[0]!
    const accounts = await fakeHolder(
      'account@1',
      { records: [{ id: accUuid, name: 'VaultLedger Inc', domain: 'vaultledger.io', market, tier: 'tier_1' }] },
      adm,
    )
    const leads = (suppressedNow: boolean) =>
      fakeHolder(
        'lead@1',
        {
          records: [
            { id: leadClearUuid, name: 'Maya Patel', email: 'Maya@VaultLedger.io', account: accounts.refs[0]!, market, basis: 'legitimate_interest', suppressionState: 'active' },
            { id: leadSupUuid, name: 'Opted Out Buyer', email: 'donottrack@vaultledger.io', account: accounts.refs[0]!, market, basis: 'opt_out', suppressionState: 'suppressed' },
          ],
          answers: { checkSuppression: { result: { suppressed: suppressedNow, reason: null } } },
        },
        adm,
      )
    await leads(false)
    await chooseMeta(market)

    type Synced = {
      audience: { id: string; externalAudienceId: string | null; syncState: string; syncError: string | null; lastSyncedAt: string | null }
      syncState: string
      hashedMemberCount: number
      excludedSuppressedCount: number
    }
    await adm.http.decide(GRAPH, 'pending')
    const waiting = (await buy.action('syncAbmAudience', { name: 'US Tier-1 FinTech', network: 'meta', market, tierFilter: 'tier_1' })) as Synced
    expect(waiting.syncState).toBe('pending')
    expect(waiting.audience.externalAudienceId).toBeUndefined()
    expect(waiting.audience.syncError).toMatch(/Waiting for a workspace admin/)
    expect(waiting).toMatchObject({ hashedMemberCount: 1, excludedSuppressedCount: 1 })

    await adm.http.decide(GRAPH, 'approved')
    await adm.http.script(
      [
        answer(`POST ${GRAPH}/v23.0/act_1234567/customaudiences`, 200, { id: '23851234567890' }),
        answer(`POST ${GRAPH}/v23.0/23851234567890/users`, 200, { audience_id: '23851234567890', num_received: 1, num_invalid_entries: 0 }),
      ],
      { reset: true },
    )
    const sent = (await buy.action('syncAbmAudience', { audienceId: waiting.audience.id, network: 'meta' })) as Synced
    expect(sent.syncState).toBe('transferred')
    expect(sent.audience.externalAudienceId).toBe('23851234567890')
    expect(sent.audience.syncError).toBeUndefined()
    expect(sent.audience.lastSyncedAt).toBeTruthy()
    expect(JSON.stringify(sent)).not.toMatch(/vaultledger/i)

    // Maya opted out since: the refresh adds nobody and takes both contacts out at Meta.
    await leads(true)
    await adm.http.script([answer(`DELETE ${GRAPH}/v23.0/23851234567890/users`, 429, { error: { message: 'Too many calls', code: 17 } })], { reset: true })
    const limited = (await buy.action('syncAbmAudience', { audienceId: waiting.audience.id, network: 'meta' })) as Synced
    expect(limited.syncState).toBe('failed')
    expect(limited.audience.syncError).toMatch(/Meta asked Ads to slow down/)
    expect(limited.audience.externalAudienceId).toBe('23851234567890')
    await adm.http.script([answer(`DELETE ${GRAPH}/v23.0/23851234567890/users`, 200, { audience_id: '23851234567890', num_received: 2 })], { reset: true })
    const refreshed = (await buy.action('syncAbmAudience', { audienceId: waiting.audience.id, network: 'meta' })) as Synced
    expect(refreshed).toMatchObject({ syncState: 'transferred', hashedMemberCount: 0, excludedSuppressedCount: 2 })
    expect(refreshed.audience.externalAudienceId).toBe('23851234567890')
    await leads(false)

    await adm.http.script(
      [answer(`POST ${GRAPH}/v23.0/act_1234567/customaudiences`, 403, { error: { message: '(#200) Requires ads_management permission', code: 200 } })],
      { reset: true },
    )
    const refused = (await buy.action('syncAbmAudience', { name: 'Second audience', network: 'meta', market, tierFilter: 'tier_1' })) as Synced
    expect(refused.syncState).toBe('failed')
    expect(refused.audience.externalAudienceId).toBeUndefined()
    expect(refused.audience.syncError).toMatch(/does not include permission to manage ads/)

    const google = (await buy.action('syncAbmAudience', { name: 'Google list', network: 'google', market, tierFilter: 'tier_1' })) as Synced
    expect(google.syncState).toBe('not_connected')
    expect(google.audience.externalAudienceId).toBeUndefined()
    expect(google.audience.syncError).toMatch(/cannot connect Google Ads/)

    await expect(emp.action('syncAbmAudience', { name: 'Blocked Audience', network: 'linkedin' })).rejects.toThrow()
    const id = sent.audience.id
    await expect(emp.collection('abmAudiences').transition(id, 'pauseAudience')).rejects.toThrow()
    await expect(emp.collection('abmAudiences').transition(id, 'archiveAudience')).rejects.toThrow()
    expect((await buy.collection('abmAudiences').transition(id, 'pauseAudience')).status).toBe('paused')
    await expect(emp.collection('abmAudiences').transition(id, 'resumeAudience')).rejects.toThrow()
    expect((await buy.collection('abmAudiences').transition(id, 'resumeAudience')).status).toBe('active')
    expect((await buy.collection('abmAudiences').transition(id, 'archiveAudience')).status).toBe('archived')
    await expect(buy.collection('abmAudiences').transition(id, 'pauseAudience')).rejects.toThrow()
  })

  it('[S7] [S8] sends a won deal from an ad click to the Meta pixel, retries it under the same event ID and counts it once', async () => {
    const adm = admin()
    const buy = buyer()
    const emp = employee()

    await expect(buy.action('handleClickWebhook', { target: 'clicks:meta', payload: { email: 'a@b.co', fbclid: 'x' } })).rejects.toThrow()
    await expect(emp.action('uploadOfflineConversion', { network: 'meta', clickId: 'blocked', conversionStage: 'won', valueMinor: 100 })).rejects.toThrow()

    const meta = await chooseMeta()

    const accUuid = '66666666-6666-4666-8666-666666666666'
    const leadUuid = '77777777-7777-4777-8777-777777777777'
    const dealUuid = '88888888-8888-4888-8888-888888888888'
    const markets = await fakeHolder('market@1', { records: [{ code: 'US-ENT', name: 'US Enterprise', language: 'en', contactBasis: 'opt_out' }] }, adm)
    const accounts = await fakeHolder(
      'account@1',
      {
        records: [{ id: accUuid, name: 'Helios Cloud', domain: 'helioscloud.io', tier: 'tier_1' }],
        answers: { signal: { result: { id: accUuid, intentScore: 92 } } },
      },
      adm,
    )
    const leads = await fakeHolder(
      'lead@1',
      {
        records: [{ id: leadUuid, name: 'Samira Khan', email: 'samira@helioscloud.io', basis: 'consent', suppressionState: 'active' }],
        answers: { ingest: { result: { id: leadUuid, account: accounts.refs[0]!, suppressed: false } } },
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

    const hook = createApiTestClient({ hook: meta.clickHookUrl })
    expect((await hook.deliver({ email: 'samira@helioscloud.io', name: 'Samira Khan', companyName: 'Helios Cloud', fbclid: 'IwAR_helios_99' })).status).toBe(200)
    expect((await hook.deliver({ email: 'not-an-email', fbclid: 'IwAR_x' })).status).toBe(400)
    expect((await leads.calls()).some((c) => c.action === 'ingest' && c.input.clickId === 'IwAR_helios_99')).toBe(true)

    type Row = { id: string; conversionStage: string; syncState: string | null; syncError: string | null; externalReceiptId: string | null; eventId: string | null; valueMinor: number }
    const wonRows = async () =>
      ((await buy.action('accountAdsView', { ref: accounts.refs[0]! })) as { conversions: Row[] }).conversions.filter((c) => c.conversionStage === 'won')

    await adm.http.script(
      [answer(`POST ${GRAPH}/v23.0/987654321/events`, 400, { error: { message: 'Invalid parameter', code: 100, error_user_msg: 'The event time is invalid' } })],
      { reset: true },
    )
    await deals.raise('won', deals.refs[0]!)
    await adm.triggers.settle()
    const [failed] = await wonRows()
    expect(failed).toMatchObject({ syncState: 'failed', syncError: 'Meta refused: The event time is invalid', valueMinor: 4_800_000 })
    expect(failed?.externalReceiptId).toBeUndefined()

    await expect(emp.action('retryConversion', { id: failed!.id })).rejects.toThrow()
    await adm.http.script([answer(`POST ${GRAPH}/v23.0/987654321/events`, 200, { events_received: 1, fbtrace_id: 'AbCdTrace42' })], { reset: true })
    const retried = (await buy.action('retryConversion', { id: failed!.id })) as { conversion: Row }
    expect(retried.conversion).toMatchObject({ syncState: 'transferred', externalReceiptId: 'AbCdTrace42', eventId: failed!.eventId })
    await expect(buy.action('retryConversion', { id: failed!.id })).rejects.toThrow()
    await expect(buy.action('retryConversion', { id: retried.conversion.id })).rejects.toThrow()

    await deals.raise('won', deals.refs[0]!)
    await adm.triggers.settle()
    expect(await wonRows()).toEqual([expect.objectContaining({ id: retried.conversion.id, syncState: 'transferred' })])

    const linkedin = (await buy.action('uploadOfflineConversion', { network: 'linkedin', clickId: 'li-fat-1', conversionStage: 'won', valueMinor: 250_000 })) as { conversion: Row }
    expect(linkedin.conversion.syncState).toBe('not_connected')
    expect(linkedin.conversion.externalReceiptId).toBeUndefined()
    expect(linkedin.conversion.syncError).toMatch(/LinkedIn/)
    const google = (await buy.action('uploadOfflineConversion', { network: 'google', clickId: 'gclid_manual_1', conversionStage: 'meeting', valueMinor: 10_000 })) as { conversion: Row }
    expect(google.conversion.syncState).toBe('not_connected')
    expect(google.conversion.externalReceiptId).toBeUndefined()
    expect(google.conversion.syncError).toMatch(/cannot connect Google Ads/)

    const overview = (await buy.action('adsOverview', {})) as {
      wonConversionsCount: number
      attributedRevenueMinor: number
      transferredConversionsCount: number
      failedConversionsCount: number
    }
    expect(overview).toMatchObject({ wonConversionsCount: 2, attributedRevenueMinor: 4_800_000 + 250_000, transferredConversionsCount: 1, failedConversionsCount: 0 })
  })
})
