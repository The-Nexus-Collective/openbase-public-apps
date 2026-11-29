import { createApiTestClient, createTestClient, fakeHolder, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import { describe, expect, it } from 'vitest'
import app from '../openbase.app'

const admin = () => createTestClient(app, { as: 'admin' })
const operator = () => createTestClient(app, { as: 'manager' })
const employee = () => createTestClient(app, { as: 'employee' })

const ORIGINS = [
  'https://api.inboxkit.com',
  'https://oauth2.googleapis.com',
  'https://gmail.googleapis.com',
  'https://login.microsoftonline.com',
  'https://graph.microsoft.com',
]

const MSG_UUID = '11111111-1111-4111-8111-111111111111'
const LEAD_US_UUID = '22222222-2222-4222-8222-222222222222'
const LEAD_DE_UUID = '33333333-3333-4333-8333-333333333333'
const LEAD_MS_UUID = '44444444-4444-4444-8444-444444444444'
const ACC_US_UUID = '55555555-5555-4555-8555-555555555555'

async function approveAllOrigins(client: ReturnType<typeof admin>) {
  for (const origin of ORIGINS) {
    await client.http.decide(origin, 'approved')
  }
}

describe('Outreach (InboxKit + Path A Gmail/Graph HTTPS + RFC-8058)', () => {
  it('[S1] [S2] [S3] [S4] configures InboxKit, syncs Google & Microsoft pools, initiates OAuth and enforces operator/admin roles', async () => {
    const adm = admin()
    const op = operator()
    const emp = employee()

    await expect(
      emp.action('configureInboxKit', { inboxkitWorkspaceId: 'ws_us_1', inboxkitApiKey: 'ik_secret' }),
    ).rejects.toThrow()
    await expect(op.action('configureInboxKit', { inboxkitWorkspaceId: 'ws_us_1', inboxkitApiKey: 'ik_secret' })).rejects.toThrow()
    await expect(emp.action('syncInboxKitPool', {})).rejects.toThrow()

    const cfg = (await adm.action('configureInboxKit', {
      inboxkitWorkspaceId: 'ws_us_1',
      inboxkitApiKey: 'ik_live_us_test_key',
    })) as { configured: boolean; eventsHookUrl: string; unsubscribeHookUrl: string }
    expect(cfg.configured).toBe(true)
    expect(cfg.eventsHookUrl).toMatch(/\/_hooks\//)
    expect(cfg.unsubscribeHookUrl).toMatch(/\/_hooks\//)

    await approveAllOrigins(adm)

    await adm.http.script(
      [
        {
          match: '/api/domains',
          status: 200,
          body: JSON.stringify({
            domains: [
              { id: 'dom_1', domain: 'try-openbase-us.com', provider: 'GOOGLE', spf: true, dkim: true, dmarc: true, healthScore: 96 },
              { id: 'dom_2', domain: 'get-openbase-us.com', provider: 'MICROSOFT', spf: false, dkim: true, dmarc: true, healthScore: 72 },
            ],
          }),
        },
        {
          match: '/api/mailboxes/list',
          status: 200,
          body: JSON.stringify({
            mailboxes: [
              { id: 'mbx_g1', email: 'alex@try-openbase-us.com', name: 'Alex Morgan', domain: 'try-openbase-us.com', provider: 'GOOGLE', warmupScore: 92, dailyLimit: 35 },
              { id: 'mbx_m1', email: 'jordan@get-openbase-us.com', name: 'Jordan Lee', domain: 'get-openbase-us.com', provider: 'MICROSOFT', warmupScore: 65, dailyLimit: 15, status: 'warming' },
            ],
          }),
        },
      ],
      { reset: true },
    )

    const synced = (await op.action('syncInboxKitPool', {})) as { syncedDomains: number; syncedMailboxes: number }
    expect(synced).toEqual({ syncedDomains: 2, syncedMailboxes: 2 })

    const domainList = await op.collection('domains').list()
    const readyDom = domainList.find((d) => d.hostname === 'try-openbase-us.com')!
    const warmingDom = domainList.find((d) => d.hostname === 'get-openbase-us.com')!
    expect(readyDom.status).toBe('ready')
    expect(warmingDom.status).toBe('warming')

    await expect(emp.collection('domains').transition(warmingDom.id, 'startDomainWarmup')).rejects.toThrow()
    await expect(emp.collection('domains').transition(warmingDom.id, 'activateDomain')).rejects.toThrow()
    await expect(emp.collection('domains').transition(warmingDom.id, 'quarantineDomain')).rejects.toThrow()
    await op.collection('domains').transition(warmingDom.id, 'quarantineDomain')
    await expect(emp.collection('domains').transition(warmingDom.id, 'recoverDomain')).rejects.toThrow()
    const recoveredDom = await op.collection('domains').transition(warmingDom.id, 'recoverDomain')
    expect(recoveredDom.status).toBe('warming')
    await op.collection('domains').transition(warmingDom.id, 'activateDomain')

    const boxList = await op.collection('mailboxes').list()
    const googleBox = boxList.find((m) => m.address === 'alex@try-openbase-us.com')!
    const msBox = boxList.find((m) => m.address === 'jordan@get-openbase-us.com')!
    expect(googleBox.status).toBe('active')
    expect(msBox.status).toBe('warming')

    await expect(emp.collection('mailboxes').transition(msBox.id, 'activateMailbox')).rejects.toThrow()
    await expect(emp.collection('mailboxes').transition(googleBox.id, 'pauseMailbox')).rejects.toThrow()
    await expect(emp.collection('mailboxes').transition(googleBox.id, 'quarantineMailbox')).rejects.toThrow()

    await op.collection('mailboxes').transition(googleBox.id, 'pauseMailbox')
    await expect(emp.collection('mailboxes').transition(googleBox.id, 'resumeMailbox')).rejects.toThrow()
    await op.collection('mailboxes').transition(googleBox.id, 'resumeMailbox')

    await op.collection('mailboxes').transition(msBox.id, 'quarantineMailbox')
    await expect(emp.collection('mailboxes').transition(msBox.id, 'recoverMailbox')).rejects.toThrow()
    await op.collection('mailboxes').transition(msBox.id, 'recoverMailbox')
    await op.collection('mailboxes').transition(msBox.id, 'activateMailbox')

    await op.action('assignMailbox', {
      mailbox: googleBox.id,
      owner: TEST_PEOPLE.manager.id,
      dailySendCap: 2,
      signature: 'Alex Morgan — US Accounts',
    })

    await expect(
      op.action('initiateMailboxOAuth', { mailbox: googleBox.id, oauthClientId: 'google-client-id' }),
    ).rejects.toThrow()

    await adm.http.script([
      { match: '/api/mailboxes/client-id-request/initiate', status: 200, body: JSON.stringify({ status: 'approved' }) },
      { match: '/api/mailboxes/consent-request/initiate', status: 200, body: JSON.stringify({ status: 'approved' }) },
    ])

    const gOAuth = (await adm.action('initiateMailboxOAuth', {
      mailbox: googleBox.id,
      oauthClientId: 'google-oauth-client.apps.googleusercontent.com',
      oauthClientSecret: 'google-secret',
      oauthRefreshToken: '1//google-refresh-token',
    })) as { oauthStatus: string; initiatedViaInboxKit: boolean }
    expect(gOAuth).toEqual({ mailboxId: googleBox.id, oauthStatus: 'connected', initiatedViaInboxKit: true })

    const mOAuth = (await adm.action('initiateMailboxOAuth', {
      mailbox: msBox.id,
      oauthClientId: 'ms-entra-client-id',
      oauthClientSecret: 'ms-secret',
      oauthRefreshToken: '0.AX_ms_refresh_token',
      oauthTenantId: 'contoso-tenant-id',
    })) as { oauthStatus: string; initiatedViaInboxKit: boolean }
    expect(mOAuth).toEqual({ mailboxId: msBox.id, oauthStatus: 'connected', initiatedViaInboxKit: true })

    const overview = (await op.action('poolOverview', {})) as { activeMailboxesCount: number; remainingDailyCapacity: number }
    expect(overview.activeMailboxesCount).toBe(2)
    expect(overview.remainingDailyCapacity).toBe(17)
  })

  it('[S5] [S6] [S7] creates US sequences, blocks unconsented/suppressed leads, drafts 1:1 with Playbooks+Brain, and sends via Gmail & Graph within dailySendCap', async () => {
    const adm = admin()
    const op = operator()
    const emp = employee()

    await adm.action('configureInboxKit', { inboxkitWorkspaceId: 'ws_us_2', inboxkitApiKey: 'ik_key_2' })
    await approveAllOrigins(adm)

    await adm.http.script(
      [
        {
          match: '/api/domains',
          status: 200,
          body: JSON.stringify({
            domains: [{ id: 'd1', domain: 'reach-us.io', provider: 'GOOGLE', spf: true, dkim: true, dmarc: true, healthScore: 98 }],
          }),
        },
        {
          match: '/api/mailboxes/list',
          status: 200,
          body: JSON.stringify({
            mailboxes: [
              { id: 'g1', email: 'sam@reach-us.io', name: 'Sam Rivera', domain: 'reach-us.io', provider: 'GOOGLE', warmupScore: 95, dailyLimit: 2 },
              { id: 'm1', email: 'pat@reach-us.io', name: 'Pat Chen', domain: 'reach-us.io', provider: 'MICROSOFT', warmupScore: 95, dailyLimit: 10 },
            ],
          }),
        },
        { match: '/api/mailboxes/client-id-request/initiate', status: 200, body: '{}' },
        { match: '/api/mailboxes/consent-request/initiate', status: 200, body: '{}' },
      ],
      { reset: true },
    )
    await op.action('syncInboxKitPool', {})
    const boxes = await op.collection('mailboxes').list()
    const gmailBox = boxes.find((b) => b.address === 'sam@reach-us.io')!
    const graphBox = boxes.find((b) => b.address === 'pat@reach-us.io')!

    await adm.action('initiateMailboxOAuth', {
      mailbox: gmailBox.id,
      oauthClientId: 'gid',
      oauthClientSecret: 'gsec',
      oauthRefreshToken: 'gref',
    })
    await adm.action('initiateMailboxOAuth', {
      mailbox: graphBox.id,
      oauthClientId: 'mid',
      oauthClientSecret: 'msec',
      oauthRefreshToken: 'mref',
      oauthTenantId: 'common',
    })

    const markets = await fakeHolder(
      'market@1',
      {
        records: [
          { code: 'US', name: 'United States', language: 'en', contactBasis: 'opt_out', postalAddress: '548 Market St, San Francisco, CA 94104' },
          { code: 'DE', name: 'Germany', language: 'de', contactBasis: 'consent_required' },
        ],
      },
      adm,
    )

    const messages = await fakeHolder(
      'message@1',
      {
        records: [
          {
            id: MSG_UUID,
            market: markets.refs[0],
            name: 'Replace Fragmented Ops Stack',
            hypothesis: 'Mid-market COOs consolidate 6 disconnected tools onto one modular platform.',
            claims: 'Zero per-seat tax on internal records; tenant-isolated PostgreSQL.',
            avoidPhrases: 'synergy, game-changer',
          },
        ],
        answers: {
          recordOutcome: { result: { id: MSG_UUID, outcomeId: 'out_1' } },
        },
      },
      adm,
    )

    const accounts = await fakeHolder(
      'account@1',
      {
        records: [
          {
            id: ACC_US_UUID,
            name: 'Cascade Freight',
            domain: 'cascadefreight.com',
            website: 'https://cascadefreight.com',
            tier: 'tier_1',
            country: 'US',
            summary: 'US freight broker scaling multi-branch operations.',
          },
        ],
      },
      adm,
    )

    const leads = await fakeHolder(
      'lead@1',
      {
        records: [
          {
            id: LEAD_US_UUID,
            email: 'claire@cascadefreight.com',
            name: 'Claire Bennett',
            account: accounts.refs[0],
            market: markets.refs[0],
            jobTitle: 'VP Operations',
            role: 'decision_maker',
            basis: 'opt_out',
            suppressionState: 'active',
          },
          {
            id: LEAD_DE_UUID,
            email: 'hans@beispiel.de',
            name: 'Hans Meyer',
            market: markets.refs[1],
            basis: 'opt_out',
            suppressionState: 'active',
          },
          {
            id: LEAD_MS_UUID,
            email: 'devon@cascadefreight.com',
            name: 'Devon Price',
            account: accounts.refs[0],
            market: markets.refs[0],
            basis: 'opt_out',
            suppressionState: 'active',
          },
        ],
        answers: {
          checkSuppression: { result: { suppressed: false, reason: null } },
          propose: { result: { id: LEAD_US_UUID, proposalId: 'prop_us_1', status: 'pending', reason: null } },
          touch: { result: { id: LEAD_US_UUID, touchId: 'touch_us_1', suppressed: false } },
          suppress: { result: { suppressedLeads: 1 } },
        },
      },
      adm,
    )

    const choices = (await adm.action('formChoices', {})) as {
      markets: { value: string; label: string }[]
      messages: { value: string; label: string; market: string | null }[]
      leads: { value: string; label: string }[]
    }
    expect(choices.markets.map((m) => m.label).sort()).toEqual(['Germany', 'United States'])
    expect(choices.messages).toEqual([{ value: messages.refs[0], label: 'Replace Fragmented Ops Stack', market: markets.refs[0] }])
    expect(choices.leads.find((l) => l.value === leads.refs[0])?.label).toBe('Claire Bennett · claire@cascadefreight.com')
    expect(choices.leads).toHaveLength(3)

    const kbPageUuid = '66666666-6666-4666-8666-666666666666'
    await fakeHolder(
      'knowledge@1',
      {
        records: [{ id: kbPageUuid, title: 'Multi-Branch Permissions', summary: 'Granular role access across US branches.' }],
        answers: {
          search: {
            result: {
              hits: [{ page: kbPageUuid, title: 'Multi-Branch Permissions', excerpt: 'Every branch operates in one tenant with strict role boundaries.' }],
            },
          },
        },
      },
      adm,
    )

    await expect(
      emp.action('createSequence', {
        name: 'Blocked Seq',
        market: markets.refs[0],
        stepBriefs: 'Step 1',
      }),
    ).rejects.toThrow()

    const { sequence } = (await op.action('createSequence', {
      name: 'US Mid-Market Ops — Q4',
      market: markets.refs[0],
      message: messages.refs[0],
      stepCount: 2,
      stepGapDays: 3,
      proposalKind: 'cold_step_1',
      stepBriefs: 'Step 1: Reference multi-branch ops.\nStep 2: Brief follow-up with architecture proof.',
    })) as { sequence: { id: string } }

    const deSeq = (await op.action('createSequence', {
      name: 'DE Inbound Followup',
      market: markets.refs[1],
      stepCount: 1,
      stepBriefs: 'Opt-in only',
    })) as { sequence: { id: string } }

    await expect(op.action('enrollLead', { sequence: deSeq.sequence.id, leadRef: leads.refs[1] })).rejects.toThrow(/consent/i)

    await expect(emp.collection('sequences').transition(deSeq.sequence.id, 'pauseSequence')).rejects.toThrow()
    await op.collection('sequences').transition(deSeq.sequence.id, 'pauseSequence')
    await expect(emp.collection('sequences').transition(deSeq.sequence.id, 'resumeSequence')).rejects.toThrow()
    await op.collection('sequences').transition(deSeq.sequence.id, 'resumeSequence')
    await expect(emp.collection('sequences').transition(deSeq.sequence.id, 'archiveSequence')).rejects.toThrow()
    await op.collection('sequences').transition(deSeq.sequence.id, 'archiveSequence')

    const enr1 = (await op.action('enrollLead', {
      sequence: sequence.id,
      leadRef: leads.refs[0],
      mailbox: gmailBox.id,
    })) as { enrollment: { id: string; status: string } }
    expect(enr1.enrollment.status).toBe('enrolled')

    await expect(emp.collection('enrollments').transition(enr1.enrollment.id, 'markDrafted')).rejects.toThrow()
    await expect(emp.collection('enrollments').transition(enr1.enrollment.id, 'markReplied')).rejects.toThrow()
    await expect(emp.collection('enrollments').transition(enr1.enrollment.id, 'completeEnrollment')).rejects.toThrow()
    await expect(emp.collection('enrollments').transition(enr1.enrollment.id, 'stopEnrollment')).rejects.toThrow()

    const surfaceView = (await op.action('recordEnrollmentsView', { ref: leads.refs[0]! })) as {
      enrollments: { id: string }[]
    }
    expect(surfaceView.enrollments).toHaveLength(1)

    await adm.ai.script(
      [
        {
          text: JSON.stringify({
            subject: 'multi-branch ops at cascade freight',
            body: 'Hi Claire — saw Cascade Freight scaling US branch operations. Teams use our workspace contracts to unify branch permissions without per-seat overhead. Worth a quick look?',
            rationale: 'VP Operations at Tier-1 US freight account.',
          }),
        },
      ],
      { reset: true },
    )

    const drafted1 = (await op.action('draftStep', { enrollment: enr1.enrollment.id })) as {
      enrollment: { id: string; status: string; lastBody: string }
      proposalStatus: string
      unsubscribeUrl: string
    }
    expect(drafted1.enrollment.status).toBe('drafted')
    expect(drafted1.enrollment.lastBody).toContain('548 Market St, San Francisco, CA 94104')
    expect(drafted1.unsubscribeUrl).toMatch(/\/_hooks\//)

    await expect(emp.collection('enrollments').transition(enr1.enrollment.id, 'advanceStep')).rejects.toThrow()

    await adm.http.script(
      [
        { match: 'oauth2.googleapis.com/token', status: 200, body: JSON.stringify({ access_token: 'ya29.test_token_1' }) },
        { match: 'gmail.googleapis.com/gmail/v1/users/me/messages/send', status: 200, body: JSON.stringify({ id: 'gmail_msg_1', threadId: 'gmail_thr_1' }) },
      ],
      { reset: true },
    )

    const sent1 = (await op.action('sendApprovedEmail', { enrollment: enr1.enrollment.id })) as {
      sent: boolean
      threadId: string
      enrollment: { status: string; currentStep: number }
    }
    expect(sent1.sent).toBe(true)
    expect(sent1.threadId).toBe('gmail_thr_1')
    expect(sent1.enrollment.status).toBe('enrolled')
    expect(sent1.enrollment.currentStep).toBe(2)

    await adm.ai.script([
      {
        text: JSON.stringify({
          subject: 're: multi-branch ops at cascade freight',
          body: 'Quick follow-up with our tenant-isolation brief in case useful.',
          rationale: 'Step 2 follow-up on same thread.',
        }),
      },
    ])
    await op.action('draftStep', { enrollment: enr1.enrollment.id })

    await adm.http.script(
      [
        { match: 'oauth2.googleapis.com/token', status: 200, body: JSON.stringify({ access_token: 'ya29.test_token_2' }) },
        { match: 'gmail.googleapis.com/gmail/v1/users/me/messages/send', status: 200, body: JSON.stringify({ id: 'gmail_msg_2', threadId: 'gmail_thr_1' }) },
      ],
      { reset: true },
    )
    const sent2 = (await op.action('sendApprovedEmail', { enrollment: enr1.enrollment.id })) as {
      sent: boolean
      enrollment: { status: string }
    }
    expect(sent2.sent).toBe(true)
    expect(sent2.enrollment.status).toBe('completed')

    await expect(
      op.action('enrollLead', { sequence: sequence.id, leadRef: leads.refs[2], mailbox: gmailBox.id }),
    ).resolves.toBeTruthy()
    const enrMsOnCappedGmail = (await op.collection('enrollments').list()).find((e) => e.leadRef === leads.refs[2])!
    await adm.ai.script([{ text: JSON.stringify({ subject: 'hi devon', body: 'Hello Devon', rationale: 'Cap check' }) }])
    await op.action('draftStep', { enrollment: enrMsOnCappedGmail.id })
    await expect(op.action('sendApprovedEmail', { enrollment: enrMsOnCappedGmail.id })).rejects.toThrow(/daily cap/i)

    const msSeq = (await op.action('createSequence', {
      name: 'US Graph Sequence',
      market: markets.refs[0],
      stepCount: 1,
      stepBriefs: 'Graph direct send check',
    })) as { sequence: { id: string } }
    const enrGraph = (await op.action('enrollLead', {
      sequence: msSeq.sequence.id,
      leadRef: leads.refs[2],
      mailbox: graphBox.id,
    })) as { enrollment: { id: string } }
    await adm.ai.script([{ text: JSON.stringify({ subject: 'graph check', body: 'Hello via Graph', rationale: 'Graph test' }) }])
    await op.action('draftStep', { enrollment: enrGraph.enrollment.id })
    await adm.http.script(
      [
        { match: 'login.microsoftonline.com', status: 200, body: JSON.stringify({ access_token: 'eyJ_graph_token' }) },
        { match: 'graph.microsoft.com/v1.0/me/sendMail', status: 202, body: '' },
      ],
      { reset: true },
    )
    const sentGraph = (await op.action('sendApprovedEmail', { enrollment: enrGraph.enrollment.id })) as { sent: boolean }
    expect(sentGraph.sent).toBe(true)
  })

  it('[S8] triages Gmail replies & Graph bounces, processes RFC-8058 one-click unsubscribes & InfraGuard webhooks, and reconciles lead@1 feed changes', async () => {
    const adm = admin()
    const op = operator()

    const cfg = (await adm.action('configureInboxKit', {
      inboxkitWorkspaceId: 'ws_us_3',
      inboxkitApiKey: 'ik_key_3',
    })) as { eventsHookUrl: string; unsubscribeHookUrl: string }
    await approveAllOrigins(adm)

    await adm.http.script(
      [
        {
          match: '/api/domains',
          status: 200,
          body: JSON.stringify({
            domains: [{ id: 'd3', domain: 'pulse-us.io', provider: 'GOOGLE', spf: true, dkim: true, dmarc: true, healthScore: 95 }],
          }),
        },
        {
          match: '/api/mailboxes/list',
          status: 200,
          body: JSON.stringify({
            mailboxes: [
              { id: 'g3', email: 'nina@pulse-us.io', name: 'Nina Patel', domain: 'pulse-us.io', provider: 'GOOGLE', warmupScore: 93, dailyLimit: 30 },
              { id: 'm3', email: 'omar@pulse-us.io', name: 'Omar Hassan', domain: 'pulse-us.io', provider: 'MICROSOFT', warmupScore: 91, dailyLimit: 30 },
            ],
          }),
        },
        { match: '/api/mailboxes/client-id-request/initiate', status: 200, body: '{}' },
        { match: '/api/mailboxes/consent-request/initiate', status: 200, body: '{}' },
      ],
      { reset: true },
    )
    await op.action('syncInboxKitPool', {})
    const boxes = await op.collection('mailboxes').list()
    const gBox = boxes.find((b) => b.address === 'nina@pulse-us.io')!
    const mBox = boxes.find((b) => b.address === 'omar@pulse-us.io')!

    await adm.action('initiateMailboxOAuth', { mailbox: gBox.id, oauthClientId: 'g', oauthClientSecret: 's', oauthRefreshToken: 'r' })
    await adm.action('initiateMailboxOAuth', { mailbox: mBox.id, oauthClientId: 'm', oauthClientSecret: 's', oauthRefreshToken: 'r' })

    const markets = await fakeHolder(
      'market@1',
      { records: [{ code: 'US', name: 'US', language: 'en', contactBasis: 'opt_out', postalAddress: '100 Congress Ave, Austin, TX 78701' }] },
      adm,
    )
    const l1 = '77777777-7777-4777-8777-777777777771'
    const l2 = '77777777-7777-4777-8777-777777777772'
    const l3 = '77777777-7777-4777-8777-777777777773'
    const l4 = '77777777-7777-4777-8777-777777777774'

    const leads = await fakeHolder(
      'lead@1',
      {
        records: [
          { id: l1, email: 'reply@buyer-one.com', name: 'Reply Buyer', market: markets.refs[0], basis: 'opt_out', suppressionState: 'active' },
          { id: l2, email: 'bounce@dead-host.com', name: 'Bounce Buyer', market: markets.refs[0], basis: 'opt_out', suppressionState: 'active' },
          { id: l3, email: 'unsub@optout-now.com', name: 'Unsub Buyer', market: markets.refs[0], basis: 'opt_out', suppressionState: 'active' },
          { id: l4, email: 'feed@suppressed-later.com', name: 'Feed Buyer', market: markets.refs[0], basis: 'opt_out', suppressionState: 'active' },
        ],
        answers: {
          checkSuppression: { result: { suppressed: false, reason: null } },
          propose: { result: { id: l1, proposalId: 'p1', status: 'pending', reason: null } },
          touch: { result: { id: l1, touchId: 't1', suppressed: false } },
          suppress: { result: { suppressedLeads: 1 } },
        },
      },
      adm,
    )

    const { sequence } = (await op.action('createSequence', {
      name: 'US Outbound Triage',
      market: markets.refs[0],
      stepCount: 3,
      stepBriefs: 'Step 1',
    })) as { sequence: { id: string } }

    const e1 = (await op.action('enrollLead', { sequence: sequence.id, leadRef: leads.refs[0], mailbox: gBox.id })) as { enrollment: { id: string } }
    const e2 = (await op.action('enrollLead', { sequence: sequence.id, leadRef: leads.refs[1], mailbox: mBox.id })) as { enrollment: { id: string } }
    const e3 = (await op.action('enrollLead', { sequence: sequence.id, leadRef: leads.refs[2], mailbox: gBox.id })) as { enrollment: { id: string } }
    const e4 = (await op.action('enrollLead', { sequence: sequence.id, leadRef: leads.refs[3], mailbox: gBox.id })) as { enrollment: { id: string } }

    await adm.ai.script(
      [
        {
          text: JSON.stringify({
            classification: 'positive_reply',
            summary: 'Buyer asked for Thursday afternoon architecture call.',
          }),
        },
      ],
      { reset: true },
    )

    await adm.http.script(
      [
        { match: 'oauth2.googleapis.com/token', status: 200, body: JSON.stringify({ access_token: 'g_tok' }) },
        {
          match: 'gmail.googleapis.com/gmail/v1/users/me/messages?q=in:inbox',
          status: 200,
          body: JSON.stringify({ messages: [{ id: 'in_g_1', threadId: 'thr_g_1' }] }),
        },
        {
          match: 'gmail.googleapis.com/gmail/v1/users/me/messages/in_g_1',
          status: 200,
          body: JSON.stringify({
            id: 'in_g_1',
            threadId: 'thr_g_1',
            snippet: 'Thursday afternoon works well — can we walk through permissions?',
            payload: {
              headers: [
                { name: 'From', value: 'Reply Buyer <reply@buyer-one.com>' },
                { name: 'Subject', value: 'Re: US Outbound Triage' },
              ],
            },
          }),
        },
        { match: 'login.microsoftonline.com', status: 200, body: JSON.stringify({ access_token: 'm_tok' }) },
        {
          match: 'graph.microsoft.com/v1.0/me/mailFolders/inbox/messages',
          status: 200,
          body: JSON.stringify({
            value: [
              {
                id: 'in_m_1',
                conversationId: 'conv_m_1',
                subject: 'Undeliverable: US Outbound Triage',
                bodyPreview: '550 5.1.1 <bounce@dead-host.com>: Recipient address rejected',
                from: { emailAddress: { address: 'postmaster@dead-host.com' } },
              },
            ],
          }),
        },
      ],
      { reset: true },
    )

    const polledG = (await op.action('pollReplies', { mailbox: gBox.id })) as { processed: number }
    const polledM = (await op.action('pollReplies', { mailbox: mBox.id })) as { processed: number }
    expect(polledG.processed + polledM.processed).toBe(2)

    expect((await op.collection('enrollments').get(e1.enrollment.id))?.status).toBe('replied')
    expect((await op.collection('enrollments').get(e2.enrollment.id))?.status).toBe('stopped')

    const unsubHook = createApiTestClient({ hook: cfg.unsubscribeHookUrl })
    await expect(op.action('handleWebhook', { target: 'unsubscribe', payload: { email: 'unsub@optout-now.com' } })).rejects.toThrow()
    const unsubRes = await unsubHook.deliver({ email: 'unsub@optout-now.com' })
    expect(unsubRes.status).toBe(200)
    expect((await op.collection('enrollments').get(e3.enrollment.id))?.status).toBe('stopped')

    const leadCalls = await leads.calls()
    expect(leadCalls.some((c) => c.action === 'suppress' && c.input.email === 'unsub@optout-now.com')).toBe(true)
    expect(leadCalls.some((c) => c.action === 'suppress' && c.input.email === 'bounce@dead-host.com')).toBe(true)

    const infraHook = createApiTestClient({ hook: cfg.eventsHookUrl })
    const infraRes = await infraHook.deliver({
      event: 'infraguard.alert',
      domain: 'pulse-us.io',
      email: 'nina@pulse-us.io',
      reason: 'High bounce spike detected by InfraGuard',
    })
    expect(infraRes.status).toBe(200)
    expect((await op.collection('mailboxes').get(gBox.id))?.status).toBe('quarantined')
    const dom = (await op.collection('domains').list()).find((d) => d.hostname === 'pulse-us.io')!
    expect(dom.status).toBe('quarantined')

    await fakeHolder(
      'lead@1',
      {
        records: [
          { id: l4, email: 'feed@suppressed-later.com', name: 'Feed Buyer', market: markets.refs[0], basis: 'opt_out', suppressionState: 'suppressed' },
        ],
        answers: {
          checkSuppression: { result: { suppressed: true, reason: 'manual' } },
        },
      },
      adm,
    )

    await adm.triggers.fire('reconcileSuppressedLeads')
    await adm.triggers.settle()
    expect((await op.collection('enrollments').get(e4.enrollment.id))?.status).toBe('stopped')
  })

  it('[S9] [S10] escalates unanswered reply questions to Brain (knowledge@1.contribute), queues warm workspace emails and enforces operator role', async () => {
    const adm = admin()
    const op = operator()
    const emp = employee()

    await adm.action('configureInboxKit', { inboxkitWorkspaceId: 'ws_kb_1', inboxkitApiKey: 'ik_kb' })
    await approveAllOrigins(adm)

    await adm.http.script(
      [
        {
          match: '/api/domains',
          status: 200,
          body: JSON.stringify({
            domains: [{ id: 'd_kb', domain: 'kb-pulse.io', provider: 'GOOGLE', spf: true, dkim: true, dmarc: true, healthScore: 98 }],
          }),
        },
        {
          match: '/api/mailboxes/list',
          status: 200,
          body: JSON.stringify({ mailboxes: [{ id: 'mb_kb', email: 'rep@kb-pulse.io', domain: 'kb-pulse.io', provider: 'GOOGLE' }] }),
        },
        { match: '/api/mailboxes/client-id-request/initiate', status: 200, body: '{}' },
      ],
      { reset: true },
    )
    await op.action('syncInboxKitPool', {})
    const kbBox = (await op.collection('mailboxes').list()).find((b) => b.address === 'rep@kb-pulse.io')!
    await adm.action('initiateMailboxOAuth', { mailbox: kbBox.id, oauthClientId: 'g', oauthClientSecret: 's', oauthRefreshToken: 'r' })

    const markets = await fakeHolder(
      'market@1',
      { records: [{ code: 'US-KB', name: 'US KB', language: 'en', contactBasis: 'opt_out', postalAddress: '100 Congress Ave, Austin, TX 78701' }] },
      adm,
    )

    const lQuestion = '88888888-8888-4888-8888-888888888881'
    const lWarm = '88888888-8888-4888-8888-888888888882'
    const lCold = '88888888-8888-4888-8888-888888888883'

    const leads = await fakeHolder(
      'lead@1',
      {
        records: [
          { id: lQuestion, email: 'ciso@enterprise-q.com', name: 'Clara CISO', market: markets.refs[0], basis: 'opt_out', suppressionState: 'active' },
          { id: lWarm, email: 'warm@optin-buyer.com', name: 'Will Warm', market: markets.refs[0], basis: 'inbound', suppressionState: 'active' },
          { id: lCold, email: 'cold@prospect-only.com', name: 'Carl Cold', market: markets.refs[0], basis: 'opt_out', suppressionState: 'active' },
        ],
        answers: {
          checkSuppression: { result: { suppressed: false, reason: null } },
          propose: { result: { id: lQuestion, proposalId: 'prop_esc_1', status: 'pending', reason: null } },
          touch: { result: { id: lQuestion, touchId: 'touch_esc_1', suppressed: false } },
        },
      },
      adm,
    )

    const kbRefUuid = '99999999-9999-4999-8999-999999999999'
    const brain = await fakeHolder(
      'knowledge@1',
      {
        records: [{ id: kbRefUuid, title: 'EU Encryption FAQ', summary: 'Initial placeholder' }],
        answers: {
          search: { result: { hits: [] } },
          contribute: { result: { id: kbRefUuid } },
        },
      },
      adm,
    )

    const { sequence } = (await op.action('createSequence', {
      name: 'US Security Sequence',
      market: markets.refs[0],
      stepCount: 2,
      stepBriefs: 'Step 1',
    })) as { sequence: { id: string } }
    await op.action('enrollLead', { sequence: sequence.id, leadRef: leads.refs[0], mailbox: kbBox.id })
    await op.action('enrollLead', { sequence: sequence.id, leadRef: leads.refs[2], mailbox: kbBox.id })

    await adm.ai.script(
      [
        {
          text: JSON.stringify({
            classification: 'replied',
            summary: 'Buyer asks whether FIPS 140-3 HSM key wrapping is supported in EU regions.',
            unansweredQuestion: 'Do you support FIPS 140-3 HSM key wrapping in EU regions?',
          }),
        },
        {
          text: JSON.stringify({
            classification: 'replied',
            summary: 'Prospect asks off-topic legacy question.',
            unansweredQuestion: 'Do you maintain legacy AS/400 tape drivers?',
          }),
        },
      ],
      { reset: true },
    )

    await adm.http.script(
      [
        { match: 'oauth2.googleapis.com/token', status: 200, body: JSON.stringify({ access_token: 'g_tok' }) },
        {
          match: 'gmail.googleapis.com/gmail/v1/users/me/messages?q=in:inbox',
          status: 200,
          body: JSON.stringify({ messages: [{ id: 'in_kb_1', threadId: 'thr_kb_1' }, { id: 'in_kb_2', threadId: 'thr_kb_2' }] }),
        },
        {
          match: 'gmail.googleapis.com/gmail/v1/users/me/messages/in_kb_1',
          status: 200,
          body: JSON.stringify({
            id: 'in_kb_1',
            threadId: 'thr_kb_1',
            snippet: 'Quick question — do you support FIPS 140-3 HSM key wrapping in EU regions?',
            payload: {
              headers: [
                { name: 'From', value: 'Clara CISO <ciso@enterprise-q.com>' },
                { name: 'Subject', value: 'Re: US Security Sequence' },
              ],
            },
          }),
        },
        {
          match: 'gmail.googleapis.com/gmail/v1/users/me/messages/in_kb_2',
          status: 200,
          body: JSON.stringify({
            id: 'in_kb_2',
            threadId: 'thr_kb_2',
            snippet: 'Do you maintain legacy AS/400 tape drivers?',
            payload: {
              headers: [
                { name: 'From', value: 'Carl Cold <cold@prospect-only.com>' },
                { name: 'Subject', value: 'Re: US Security Sequence' },
              ],
            },
          }),
        },
      ],
      { reset: true },
    )

    await op.action('pollReplies', { mailbox: kbBox.id })
    const escalations = await op.collection('escalations').list()
    expect(escalations).toHaveLength(2)
    const escFips = escalations.find((e) => e.recipientAddress === 'ciso@enterprise-q.com')!
    const escOther = escalations.find((e) => e.recipientAddress === 'cold@prospect-only.com')!
    expect(escFips.status).toBe('open')
    expect(escOther.status).toBe('open')

    await expect(
      emp.action('resolveEscalation', { escalationId: escFips.id, title: 'FIPS', answer: 'Yes' }),
    ).rejects.toThrow()
    await expect(emp.collection('escalations').transition(escFips.id, 'markEscalationAnswered')).rejects.toThrow()
    await expect(emp.collection('escalations').transition(escOther.id, 'dismissEscalation')).rejects.toThrow()

    const resolved = (await op.action('resolveEscalation', {
      escalationId: escFips.id,
      title: 'FIPS 140-3 HSM Key Wrapping in EU',
      answer: 'Yes — Frankfurt and Dublin regions support customer-managed FIPS 140-3 Level 3 HSM keys.',
    })) as { escalation: { status: string }; knowledgeRef: string | null; proposalId: string | null }
    expect(resolved.escalation.status).toBe('answered')
    expect(resolved.knowledgeRef).toContain(kbRefUuid)
    expect(resolved.proposalId).toBe('prop_esc_1')

    const brainCalls = await brain.calls()
    expect(brainCalls.some((c) => c.action === 'contribute')).toBe(true)

    const dismissed = await op.collection('escalations').transition(escOther.id, 'dismissEscalation')
    expect(dismissed.status).toBe('dismissed')

    await expect(
      emp.action('queueWarmEmail', { leadRef: leads.refs[1], subject: 'Hi', body: 'Hello' }),
    ).rejects.toThrow()

    await expect(
      op.action('queueWarmEmail', { leadRef: leads.refs[2], subject: 'Cold lead blocked from workspace mail', body: 'Nope' }),
    ).rejects.toThrow()

    const warm1 = (await op.action('queueWarmEmail', {
      leadRef: leads.refs[1],
      subject: 'Following up on your inbound workshop signup',
      body: 'Thanks for joining — here are the slides.',
    })) as { id: string }

    await expect(emp.collection('warmMessages').transition(warm1.id, 'markWarmSent')).rejects.toThrow()
    await expect(emp.collection('warmMessages').transition(warm1.id, 'blockWarmMessage')).rejects.toThrow()

    await adm.triggers.settle()
    expect((await op.collection('warmMessages').get(warm1.id))?.status).toBe('sent')

    const warm2 = (await op.action('queueWarmEmail', {
      leadRef: leads.refs[1],
      subject: 'Second warm note',
      body: 'Checking before send.',
    })) as { id: string }
    await fakeHolder(
      'lead@1',
      {
        records: [
          { id: lWarm, email: 'warm@optin-buyer.com', name: 'Will Warm', market: markets.refs[0], basis: 'inbound', suppressionState: 'active' },
        ],
        answers: {
          checkSuppression: { result: { suppressed: true, reason: 'unsubscribe' } },
        },
      },
      adm,
    )
    await adm.triggers.settle()
    expect((await op.collection('warmMessages').get(warm2.id))?.status).toBe('blocked')

    const snap = (await op.action('poolOverview', {})) as { openEscalationsCount: number; warmSentCount: number }
    expect(snap.openEscalationsCount).toBe(0)
    expect(snap.warmSentCount).toBe(1)
  })
})
