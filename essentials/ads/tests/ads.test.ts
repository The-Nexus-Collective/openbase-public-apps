import { createApiTestClient, createTestClient, fakeHolder, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import app from '../openbase.app'
import { currencyFractionDigits, hashEmail, metaFbc, minorUnitsToMajorAmount } from '../server/networks'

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

    const orgUuid = '33333333-3333-4333-8333-333333333330'
    const personClearUuid = '33333333-3333-4333-8333-333333333331'
    const personSupUuid = '33333333-3333-4333-8333-333333333332'
    const targetAccUuid = '33333333-3333-4333-8333-333333333333'
    const leadClearUuid = '44444444-4444-4444-8444-444444444444'
    const leadSupUuid = '55555555-5555-4555-8555-555555555555'
    const markets = await fakeHolder('market@1', { records: [{ code: 'US', name: 'United States', language: 'en', contactBasis: 'opt_out' }] }, adm)
    const market = markets.refs[0]!
    const orgs = await fakeHolder(
      'organization@1',
      { records: [{ id: orgUuid, name: 'VaultLedger Inc', domain: 'vaultledger.io' }] },
      adm,
    )
    const people = await fakeHolder(
      'person@1',
      {
        records: [
          { id: personClearUuid, name: 'Maya Patel', email: 'Maya@VaultLedger.io', organization: orgs.refs[0]! },
          { id: personSupUuid, name: 'Opted Out Buyer', email: 'donottrack@vaultledger.io', organization: orgs.refs[0]! },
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
            market,
            tier: 'tier_1',
            outboundStatus: 'qualified',
          },
        ],
      },
      adm,
    )
    const leads = (suppressedNow: boolean) =>
      fakeHolder(
        'lead@2',
        {
          records: [
            {
              id: leadClearUuid,
              person: people.refs[0]!,
              organization: orgs.refs[0]!,
              targetAccount: targetAccounts.refs[0]!,
              email: 'Maya@VaultLedger.io',
              market,
              stage: 'new',
              legalBasis: 'legitimate_interest',
              suppression: 'active',
            },
            {
              id: leadSupUuid,
              person: people.refs[1]!,
              organization: orgs.refs[0]!,
              targetAccount: targetAccounts.refs[0]!,
              email: 'donottrack@vaultledger.io',
              market,
              stage: 'suppressed',
              legalBasis: 'opt_out',
              suppression: 'suppressed',
            },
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

    const orgUuid = '66666666-6666-4666-8666-666666666660'
    const personUuid = '66666666-6666-4666-8666-666666666661'
    const targetAccUuid = '66666666-6666-4666-8666-666666666666'
    const leadUuid = '77777777-7777-4777-8777-777777777777'
    const dealUuid = '88888888-8888-4888-8888-888888888888'
    const markets = await fakeHolder('market@1', { records: [{ code: 'US-ENT', name: 'US Enterprise', language: 'en', contactBasis: 'opt_out' }] }, adm)
    const orgs = await fakeHolder(
      'organization@1',
      { records: [{ id: orgUuid, name: 'Helios Cloud', domain: 'helioscloud.io' }] },
      adm,
    )
    const people = await fakeHolder(
      'person@1',
      { records: [{ id: personUuid, name: 'Samira Khan', email: 'samira@helioscloud.io', organization: orgs.refs[0]! }] },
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
        answers: { signal: { result: { id: targetAccUuid, intentScore: 92 } } },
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
            email: 'samira@helioscloud.io',
            market: markets.refs[0]!,
            stage: 'new',
            legalBasis: 'consent',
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
            title: 'Helios Cloud Enterprise Annual',
            organization: orgs.refs[0]!,
            person: people.refs[0]!,
            pipeline: 'sales',
            stage: 'won',
            amount: 4_800_000,
            currency: 'USD',
          },
        ],
      },
      adm,
    )

    const hook = createApiTestClient({ hook: meta.clickHookUrl })
    expect((await hook.deliver({ email: 'samira@helioscloud.io', name: 'Samira Khan', companyName: 'Helios Cloud', fbclid: 'IwAR_helios_99' })).status).toBe(200)
    expect((await hook.deliver({ email: 'not-an-email', fbclid: 'IwAR_x' })).status).toBe(400)
    expect((await leads.calls()).some((c) => c.action === 'ingest' && c.input.clickId === 'IwAR_helios_99')).toBe(true)
    expect((await targetAccounts.calls()).some((c) => c.action === 'signal' && c.input.kind === 'paid_ad_conversion')).toBe(true)

    type Row = { id: string; conversionStage: string; syncState: string | null; syncError: string | null; externalReceiptId: string | null; eventId: string | null; valueMinor: number }
    const wonRows = async () =>
      ((await buy.action('accountAdsView', { ref: orgs.refs[0]! })) as { conversions: Row[] }).conversions.filter((c) => c.conversionStage === 'won')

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

  it('[S10] [S11] reconciles won deal@2 once (B2B + B2C), converts currency minor units by fraction digits, and returns 4-language hints without holders', async () => {
    const adm = admin()
    const buy = buyer()
    const emp = employee()

    // Currency fraction digit conversion (0, 2, 3 decimals)
    expect(currencyFractionDigits('USD')).toBe(2)
    expect(currencyFractionDigits('JPY')).toBe(0)
    expect(currencyFractionDigits('KWD')).toBe(3)
    expect(minorUnitsToMajorAmount(4_800_000, 'USD')).toEqual({ major: 48000, formatted: '48000.00' })
    expect(minorUnitsToMajorAmount(500_000, 'JPY')).toEqual({ major: 500000, formatted: '500000' })
    expect(minorUnitsToMajorAmount(10_500, 'KWD')).toEqual({ major: 10.5, formatted: '10.500' })

    // Employee without buyer role cannot call reconcileWonDeals
    await expect(emp.action('reconcileWonDeals', {})).rejects.toThrow()

    // Remove CRM / Pipeline fake holders to verify no-holder 4-language hints without crashing
    for (const k of ['deal@2', 'organization@1', 'person@1', 'target-account@1', 'lead@2']) {
      await adm.fakeHolders.remove(k).catch(() => null)
    }

    const noCrm = (await buy.action('reconcileWonDeals', {})) as {
      scanned: number
      recorded: number
      hint: string | null
      hintMessages: Record<'en' | 'de' | 'pl' | 'nb', string> | null
    }
    expect(noCrm.recorded).toBe(0)
    expect(noCrm.hint).toBe('install_opencrm')
    expect(noCrm.hintMessages?.en).toContain('OpenCRM')
    expect(noCrm.hintMessages?.de).toContain('OpenCRM')
    expect(noCrm.hintMessages?.pl).toContain('OpenCRM')
    expect(noCrm.hintMessages?.nb).toContain('OpenCRM')

    const noPipeAud = (await buy.action('syncAbmAudience', { name: 'No Pipeline List', network: 'google' })) as {
      hashedMemberCount: number
      hint?: string
      hintMessages?: Record<'en' | 'de' | 'pl' | 'nb', string>
    }
    expect(noPipeAud.hashedMemberCount).toBe(0)
    expect(noPipeAud.hint).toBe('install_pipeline')
    expect(noPipeAud.hintMessages?.de).toContain('Pipeline')

    const choicesNoHolders = (await buy.action('formChoices', {})) as {
      hasAccounts: boolean
      hints: Array<{ code: string; messages: Record<'en' | 'de' | 'pl' | 'nb', string> }>
    }
    expect(choicesNoHolders.hasAccounts).toBe(false)
    expect(choicesNoHolders.hints.some((h) => h.code === 'install_opencrm')).toBe(true)
    expect(choicesNoHolders.hints.some((h) => h.code === 'install_pipeline')).toBe(true)

    // B2C deal@2 without organization -> attributed via person@1 -> lead@2 (clickId + clickNetwork) with JPY amount!
    await chooseMeta()
    const b2cPersonUuid = '99999999-9999-4999-8999-999999999901'
    const b2cLeadUuid = '99999999-9999-4999-8999-999999999902'
    const b2cDealUuid = '99999999-9999-4999-8999-999999999903'
    const openDealUuid = '99999999-9999-4999-8999-999999999904'
    const unreadableDealUuid = '99999999-9999-4999-8999-999999999905'

    const b2cPeople = await fakeHolder(
      'person@1',
      { records: [{ id: b2cPersonUuid, name: 'Kenji Sato', email: 'kenji@consumer.jp' }] },
      adm,
    )
    const b2cLeads = await fakeHolder(
      'lead@2',
      {
        records: [
          {
            id: b2cLeadUuid,
            person: b2cPeople.refs[0]!,
            email: 'kenji@consumer.jp',
            stage: 'qualified',
            clickId: 'fb_b2c_kenji_77',
            clickNetwork: 'meta',
          },
        ],
      },
      adm,
    )
    const b2cDeals = await fakeHolder(
      'deal@2',
      {
        records: [
          {
            id: b2cDealUuid,
            title: 'B2C Annual Pro Plan',
            person: b2cPeople.refs[0]!,
            pipeline: 'b2c',
            stage: 'closed_won',
            amount: 500_000,
            currency: 'JPY',
          },
          {
            id: openDealUuid,
            title: 'Still Open Deal',
            person: b2cPeople.refs[0]!,
            pipeline: 'b2c',
            stage: 'trial',
            amount: 100_000,
            currency: 'JPY',
          },
          {
            id: unreadableDealUuid,
            title: 'No Reader Access Deal',
            person: b2cPeople.refs[0]!,
            pipeline: 'b2c',
            stage: 'closed_won',
            amount: 99_000,
            currency: 'JPY',
            readable: false,
          },
        ],
        answers: {
          pipelines: {
            result: {
              pipelines: [{ key: 'b2c', isDefault: true, labels: { en: 'B2C', de: 'B2C', pl: 'B2C', nb: 'B2C' } }],
              stages: [
                { pipeline: 'b2c', key: 'trial', order: 10, probability: 30, kind: 'open', labels: { en: 'Trial', de: 'Test', pl: 'Test', nb: 'Prøve' } },
                { pipeline: 'b2c', key: 'closed_won', order: 20, probability: 100, kind: 'won', labels: { en: 'Won', de: 'Gewonnen', pl: 'Wygrana', nb: 'Vunnet' } },
              ],
            },
          },
        },
      },
      adm,
    )

    try {
      // Unreadable deal trigger does not crash
      await b2cDeals.raise('won', b2cDeals.refs[2]!)
      await adm.triggers.settle()

      // Reconcile catches the won B2C deal (skips the open deal and unreadable deal) and sends JPY 500000
      await adm.http.script(
        [answer(`POST ${GRAPH}/v23.0/987654321/events`, 200, { events_received: 1, fbtrace_id: 'JpyTrace1' })],
        { reset: true },
      )
      const rec1 = (await buy.action('reconcileWonDeals', {})) as { scanned: number; recorded: number; skipped: number }
      expect(rec1).toMatchObject({ scanned: 2, recorded: 1, skipped: 1 })

      const b2cRows = await buy.collection('offlineConversions').list({ where: { dealRef: b2cDeals.refs[0]! } })
      expect(b2cRows).toHaveLength(1)
      expect(b2cRows[0]).toMatchObject({
        personRef: b2cPeople.refs[0]!,
        clickId: 'fb_b2c_kenji_77',
        network: 'meta',
        valueMinor: 500_000,
        currency: 'JPY',
        syncState: 'transferred',
        externalReceiptId: 'JpyTrace1',
      })

      // Running reconcile again AND raising the won trigger sends NOTHING a second time (won deal sent once!)
      const rec2 = (await buy.action('reconcileWonDeals', {})) as { recorded: number }
      expect(rec2.recorded).toBe(0)
      await b2cDeals.raise('won', b2cDeals.refs[0]!)
      await adm.triggers.settle()
      const b2cRowsAfter = await buy.collection('offlineConversions').list({ where: { dealRef: b2cDeals.refs[0]! } })
      expect(b2cRowsAfter).toHaveLength(1)
    } finally {
      await Promise.all([b2cDeals.remove(), b2cLeads.remove(), b2cPeople.remove()])
    }
  })
})
