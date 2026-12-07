import { OpenBaseError } from '@openbase/app-sdk/server'
import { createApiTestClient, createTestClient, fakeHolder, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import app from '../openbase.app'
import {
  inboxkitRequiredPaths,
  initiateInboxKitClientIdRequest,
  readInboxKitStatus,
  selectHttpApiAccount,
  syncPool,
  syncPoolIfConnected,
} from '../server/pool'
import {
  addBusinessDays,
  effectiveDailyCap,
  isWithinBusinessHours,
  nextWindowOpen,
  parseMailboxList,
  pickMailbox,
  resolveBusinessWindow,
  sendGapMs,
} from '../server/scheduler'

// Workspace admins hold operator from the start; the tests give it to the manager persona, as an admin does (ADR 0062).
beforeAll(async () => {
  await createTestClient(app, { as: 'admin' }).assignRole('operator', TEST_PEOPLE.manager.id)
})

const admin = () => createTestClient(app, { as: 'admin' })
const operator = () => createTestClient(app, { as: 'manager' })
const employee = () => createTestClient(app, { as: 'employee' })
type Client = ReturnType<typeof admin>

const DAY = 86_400_000
const ALL_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']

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

type LeadAnswers = Record<string, { result: Record<string, unknown> }>

const SAMPLE_DOSSIER_FACT = {
  kind: 'specific',
  text: 'Operates multi-branch regional operations across North America.',
  sourceUrl: 'https://company.example/about',
  confidence: 0.9,
  collectedBy: 'signals-llm',
  collectedAt: '2026-11-28T10:00:00Z',
}

const baseLeadAnswers = (proposalId: string, leadId: string, extra: LeadAnswers = {}): LeadAnswers => ({
  checkSuppression: { result: { suppressed: false, reason: null } },
  dossier: { result: { id: leadId, facts: [SAMPLE_DOSSIER_FACT] } },
  propose: { result: { id: leadId, proposalId, status: 'pending', reason: null } },
  touch: { result: { id: leadId, touchId: `${proposalId}_touch`, suppressed: false } },
  suppress: { result: { suppressedLeads: 1 } },
  ...extra,
})

const marketBriefingAnswer = (id: string, code: string, name: string, language = 'en') => ({
  getBriefing: {
    result: {
      id,
      code,
      name,
      language,
      productProfileStatus: 'ready',
      productProfile: 'Tenant-isolated operations platform.',
      facts: [],
      lessons: [],
    },
  },
})

const approval = (proposalId: string, status: string, subject: string | null = null) => ({
  proposalStatus: { result: { proposalId, status, subject, body: null, reason: status === 'blocked' ? 'Daily cap reached' : null } },
})

async function approveAllOrigins(client: Client) {
  for (const origin of ORIGINS) await client.http.decide(origin, 'approved')
}

type MockInboxKitWorkspace = { uid: string; name: string }
type MockInboxKitDomain = {
  uid: string
  name: string
  status: string
  forwarding_url?: string
  nameserver_match_status?: string
}
type MockInboxKitMailbox = {
  uid: string
  domain_name: string
  username: string
  first_name?: string
  last_name?: string
  platform: 'GOOGLE' | 'MICROSOFT' | 'AZURE'
  status: string
}
type MockInboxKitWarmup = {
  status: 'active' | 'paused' | 'pending_activation' | 'cancelled' | 'past_due'
  mailbox_email: string
  health_status?: string
  started_at?: string | null
  cached_stats: { health_score: number | null; warmup_day: number | null } | null
}

function inboxkitScript(opts: {
  workspaces?: MockInboxKitWorkspace[]
  domains?: MockInboxKitDomain[]
  mailboxes?: MockInboxKitMailbox[]
  warmup?: MockInboxKitWarmup[]
  extra?: Array<{ match?: string; status?: number; body?: string }>
}) {
  const workspaces = opts.workspaces ?? [{ uid: 'ws_default', name: 'Default Workspace' }]
  const domains = opts.domains ?? []
  const mailboxes = opts.mailboxes ?? []
  const warmup = opts.warmup ?? []
  return [
    { match: '/api/workspaces/list', status: 200, body: JSON.stringify({ error: false, workspaces }) },
    { match: '/api/domains/list', status: 200, body: JSON.stringify({ error: false, domains, total: domains.length, pages: 1, current_page: 1, limit: 100 }) },
    { match: '/api/mailboxes/list', status: 200, body: JSON.stringify({ error: false, mailboxes, total: mailboxes.length, pages: 1, current_page: 1, limit: 100 }) },
    { match: '/api/warmup/list', status: 200, body: JSON.stringify({ error: false, subscriptions: warmup, total: warmup.length, pages: 1, current_page: 1, limit: 100 }) },
    ...(opts.extra ?? []),
  ]
}

/**
 * Pauses every sending mailbox except the given ones and every running
 * sequence, so a test's sends and assignments stay on its own mailboxes and
 * sequences (first steps stuck on a paused mailbox would otherwise move over).
 */
async function isolatePool(adm: Client, keep: string[]) {
  for (const m of await adm.collection('mailboxes').list({ where: { status: 'active' }, limit: 200 })) {
    if (!keep.includes(m.address)) await adm.collection('mailboxes').transition(m.id, 'pauseMailbox')
  }
  for (const s of await adm.collection('sequences').list({ where: { status: 'active' }, limit: 200 })) await adm.collection('sequences').transition(s.id, 'pauseSequence')
}

/** Runs the waiting autopilot run now and everything it causes. */
async function tick(adm: Client) {
  await adm.triggers.fire('autopilotTick', 'autopilot')
  await adm.triggers.settle()
}

describe('Outreach (InboxKit + Path A Gmail/Graph HTTPS)', () => {
  it('[S1] [S2] [S3] [S4] configures InboxKit, syncs Google & Microsoft pools, initiates OAuth and keeps mailbox changes with admins', async () => {
    const adm = admin()
    const op = operator()
    const emp = employee()

    await expect(emp.action('configureInboxKit', { inboxkitWorkspaceId: 'ws_us_1' })).rejects.toThrow()
    await expect(op.action('configureInboxKit', { inboxkitWorkspaceId: 'ws_us_1' })).rejects.toThrow()
    await expect(emp.action('syncInboxKitPool', {})).rejects.toThrow()
    await expect(op.action('syncInboxKitPool', {})).rejects.toThrow()

    const cfg = (await adm.action('configureInboxKit', { inboxkitWorkspaceId: 'ws_us_1' })) as {
      configured: boolean
      eventsHookUrl: string
      unsubscribeHookUrl: string
    }
    expect(cfg.configured).toBe(true)
    expect(cfg.eventsHookUrl).toMatch(/\/_hooks\//)
    expect(cfg.unsubscribeHookUrl).toMatch(/\/_hooks\//)

    await approveAllOrigins(adm)
    await adm.http.script(
      inboxkitScript({
        workspaces: [{ uid: 'ws_us_1', name: 'US Outbound' }],
        domains: [
          { uid: 'dom_1', name: 'try-openbase-us.com', status: 'active' },
          { uid: 'dom_2', name: 'get-openbase-us.com', status: 'waiting_for_dns_propagation' },
        ],
        mailboxes: [
          { uid: 'mbx_g1', domain_name: 'try-openbase-us.com', username: 'alex', first_name: 'Alex', last_name: 'Morgan', platform: 'GOOGLE', status: 'active' },
          { uid: 'mbx_m1', domain_name: 'get-openbase-us.com', username: 'jordan', first_name: 'Jordan', last_name: 'Lee', platform: 'MICROSOFT', status: 'active' },
        ],
        warmup: [
          { status: 'active', mailbox_email: 'alex@try-openbase-us.com', health_status: 'excellent', cached_stats: { health_score: 92, warmup_day: 14 } },
          { status: 'active', mailbox_email: 'jordan@get-openbase-us.com', health_status: 'warning', cached_stats: { health_score: 65, warmup_day: 10 } },
        ],
      }),
      { reset: true },
    )

    const synced = (await adm.action('syncInboxKitPool', {})) as { syncedDomains: number; syncedMailboxes: number }
    expect(synced).toEqual({ syncedDomains: 2, syncedMailboxes: 2 })

    const domainList = await op.collection('domains').list()
    const readyDom = domainList.find((d) => d.hostname === 'try-openbase-us.com')!
    const warmingDom = domainList.find((d) => d.hostname === 'get-openbase-us.com')!
    expect(readyDom.status).toBe('ready')
    expect(readyDom.provider).toBe('GOOGLE')
    expect(readyDom.healthScore ?? null).toBeNull()
    expect(readyDom.spfPassed ?? null).toBeNull()
    expect(readyDom.dkimPassed ?? null).toBeNull()
    expect(readyDom.dmarcPassed ?? null).toBeNull()
    expect(warmingDom.status).toBe('warming')
    expect(warmingDom.provider).toBe('MICROSOFT')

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

    // Operators may stop a mailbox that misbehaves; starting, quarantining and recovering stay with admins.
    await op.collection('mailboxes').transition(googleBox.id, 'pauseMailbox')
    await expect(op.collection('mailboxes').transition(googleBox.id, 'resumeMailbox')).rejects.toThrow()
    await expect(emp.collection('mailboxes').transition(googleBox.id, 'resumeMailbox')).rejects.toThrow()
    await adm.collection('mailboxes').transition(googleBox.id, 'resumeMailbox')

    await expect(op.collection('mailboxes').transition(msBox.id, 'quarantineMailbox')).rejects.toThrow()
    await adm.collection('mailboxes').transition(msBox.id, 'quarantineMailbox')
    await expect(op.collection('mailboxes').transition(msBox.id, 'recoverMailbox')).rejects.toThrow()
    await adm.collection('mailboxes').transition(msBox.id, 'recoverMailbox')
    await expect(op.collection('mailboxes').transition(msBox.id, 'activateMailbox')).rejects.toThrow()
    await adm.collection('mailboxes').transition(msBox.id, 'activateMailbox')

    await expect(op.action('assignMailbox', { mailbox: googleBox.id, dailySendCap: 5 })).rejects.toThrow()
    await adm.action('assignMailbox', { mailbox: googleBox.id, owner: TEST_PEOPLE.manager.id, dailySendCap: 2, signature: 'Alex Morgan — US Accounts' })

    await expect(op.action('initiateMailboxOAuth', { mailbox: googleBox.id, oauthClientId: 'google-client-id' })).rejects.toThrow()

    await adm.http.script(
      [
        { match: '/api/mailboxes/client-id-request/initiate', status: 200, body: JSON.stringify({ error: false, data: { uid: 'req_g', status: 'queued' } }) },
        { match: '/api/mailboxes/client-id-request/initiate', status: 200, body: JSON.stringify({ error: false, data: { uid: 'req_m', status: 'queued' } }) },
      ],
      { reset: true },
    )
    const gOAuth = await adm.action('initiateMailboxOAuth', {
      mailbox: googleBox.id,
      oauthClientId: 'google-oauth-client.apps.googleusercontent.com',
      oauthClientSecret: 'google-secret',
      oauthRefreshToken: '1//google-refresh-token',
    })
    expect(gOAuth).toEqual({ mailboxId: googleBox.id, oauthStatus: 'connected', initiatedViaInboxKit: true })
    const mOAuth = await adm.action('initiateMailboxOAuth', {
      mailbox: msBox.id,
      oauthClientId: '11111111-2222-4333-8444-555555555555',
      oauthClientSecret: 'ms-secret',
      oauthRefreshToken: '0.AX_ms_refresh_token',
      oauthTenantId: 'contoso-tenant-id',
    })
    expect(mOAuth).toEqual({ mailboxId: msBox.id, oauthStatus: 'connected', initiatedViaInboxKit: true })
    await adm.triggers.settle()

    expect((await adm.collection('mailboxes').get(googleBox.id))?.oauthRefreshToken).toBe('1//google-refresh-token')
    expect((await op.collection('mailboxes').get(googleBox.id))?.oauthRefreshToken).not.toBe('1//google-refresh-token')

    // Capacity follows the warmup ramp: Alex's own cap of 2 is below the first day's 10; Jordan's low warmup score halves it.
    const overview = (await op.action('poolOverview', {})) as {
      activeMailboxesCount: number
      capacityToday: number
      remainingDailyCapacity: number
      mailboxes: { address: string; capToday: number; state: string; reason: string; rampDay: number }[]
    }
    expect(overview.activeMailboxesCount).toBe(2)
    expect(overview.capacityToday).toBe(7)
    expect(overview.remainingDailyCapacity).toBe(7)
    expect(overview.mailboxes.find((m) => m.address === 'alex@try-openbase-us.com')).toMatchObject({ capToday: 2, state: 'full' })
    expect(overview.mailboxes.find((m) => m.address === 'jordan@get-openbase-us.com')).toMatchObject({ capToday: 5, state: 'slowed', reason: 'warmup_score_dropping', rampDay: 0 })
  })

  it('[S5] [S6] [S7] creates US sequences, blocks unconsented leads, drafts 1:1 with Playbooks+Brain, and sends only approved steps via Gmail & Graph within the daily cap', async () => {
    const adm = admin()
    const op = operator()
    const emp = employee()

    await adm.action('configureInboxKit', { inboxkitWorkspaceId: 'ws_us_2' })
    await approveAllOrigins(adm)
    await adm.http.script(
      inboxkitScript({
        workspaces: [{ uid: 'ws_us_2', name: 'US Pool 2' }],
        domains: [{ uid: 'd1', name: 'reach-us.io', status: 'active' }],
        mailboxes: [
          { uid: 'g1', domain_name: 'reach-us.io', username: 'sam', first_name: 'Sam', last_name: 'Rivera', platform: 'GOOGLE', status: 'active' },
          { uid: 'm1', domain_name: 'reach-us.io', username: 'pat', first_name: 'Pat', last_name: 'Chen', platform: 'MICROSOFT', status: 'active' },
        ],
        warmup: [
          { status: 'active', mailbox_email: 'sam@reach-us.io', cached_stats: { health_score: 95, warmup_day: 16 } },
          { status: 'active', mailbox_email: 'pat@reach-us.io', cached_stats: { health_score: 95, warmup_day: 16 } },
        ],
        extra: [
          { match: '/api/mailboxes/client-id-request/initiate', status: 200, body: JSON.stringify({ error: false, data: { status: 'queued' } }) },
          { match: '/api/mailboxes/client-id-request/initiate', status: 200, body: JSON.stringify({ error: false, data: { status: 'queued' } }) },
        ],
      }),
      { reset: true },
    )
    await adm.action('syncInboxKitPool', {})
    const boxes = await op.collection('mailboxes').list()
    const gmailBox = boxes.find((b) => b.address === 'sam@reach-us.io')!
    const graphBox = boxes.find((b) => b.address === 'pat@reach-us.io')!
    await adm.action('assignMailbox', { mailbox: gmailBox.id, dailySendCap: 2 })
    await adm.action('initiateMailboxOAuth', { mailbox: gmailBox.id, oauthClientId: 'gid', oauthClientSecret: 'gsec', oauthRefreshToken: 'gref' })
    await adm.action('initiateMailboxOAuth', { mailbox: graphBox.id, oauthClientId: '22222222-3333-4444-8555-666666666666', oauthClientSecret: 'msec', oauthRefreshToken: 'mref', oauthTenantId: 'common' })
    await adm.triggers.settle()

    const mUsId = '11111111-0000-4000-8000-000000000001'
    const markets = await fakeHolder(
      'market@1',
      {
        records: [
          { id: mUsId, code: 'US', name: 'United States', language: 'en', contactBasis: 'opt_out', postalAddress: '548 Market St, San Francisco, CA 94104' },
          { code: 'DE', name: 'Germany', language: 'de', contactBasis: 'consent_required' },
        ],
        answers: marketBriefingAnswer(mUsId, 'US', 'United States', 'en'),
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
        answers: { recordOutcome: { result: { id: MSG_UUID, outcomeId: 'out_1' } } },
      },
      adm,
    )
    const accounts = await fakeHolder(
      'account@1',
      {
        records: [
          { id: ACC_US_UUID, name: 'Cascade Freight', domain: 'cascadefreight.com', website: 'https://cascadefreight.com', tier: 'tier_1', country: 'US', summary: 'US freight broker scaling multi-branch operations.' },
        ],
      },
      adm,
    )
    const leadRecords = [
      { id: LEAD_US_UUID, email: 'claire@cascadefreight.com', name: 'Claire Bennett', account: accounts.refs[0], market: markets.refs[0], jobTitle: 'VP Operations', role: 'decision_maker', basis: 'opt_out', suppressionState: 'active' },
      { id: LEAD_DE_UUID, email: 'hans@beispiel.de', name: 'Hans Meyer', market: markets.refs[1], basis: 'opt_out', suppressionState: 'active' },
      { id: LEAD_MS_UUID, email: 'devon@cascadefreight.com', name: 'Devon Price', account: accounts.refs[0], market: markets.refs[0], basis: 'opt_out', suppressionState: 'active' },
    ]
    // Pipeline without the proposalStatus op: nothing can be confirmed as approved yet.
    const leads = await fakeHolder('lead@1', { records: leadRecords, answers: baseLeadAnswers('prop_us_1', LEAD_US_UUID) }, adm)

    const choices = (await adm.action('formChoices', {})) as {
      markets: { value: string; label: string }[]
      messages: { value: string; label: string; market: string | null }[]
      leads: { value: string; label: string }[]
    }
    expect(choices.markets.map((m) => m.label).sort()).toEqual(['Germany', 'United States'])
    // Fake holders emit state: null; reviewed-angle gate strictly requires testing or scaling and rejects null.
    expect(choices.messages).toEqual([])
    expect(choices.leads.find((l) => l.value === leads.refs[0])?.label).toBe('Claire Bennett · claire@cascadefreight.com')
    expect(choices.leads).toHaveLength(3)

    const kbPageUuid = '66666666-6666-4666-8666-666666666666'
    await fakeHolder(
      'knowledge@1',
      {
        records: [{ id: kbPageUuid, title: 'Multi-Branch Permissions', summary: 'Granular role access across US branches.' }],
        answers: { search: { result: { hits: [{ page: kbPageUuid, title: 'Multi-Branch Permissions', excerpt: 'Every branch operates in one tenant with strict role boundaries.' }] } } },
      },
      adm,
    )

    await expect(emp.action('createSequence', { name: 'Blocked Seq', market: markets.refs[0], stepBriefs: 'Step 1' })).rejects.toThrow()
    await expect(op.action('createSequence', { name: 'Null State Angle Seq', market: markets.refs[0], message: messages.refs[0], stepBriefs: 'Step 1' })).rejects.toThrow(/testing or scaling/i)

    const { sequence } = (await op.action('createSequence', {
      name: 'US Mid-Market Ops — Q4',
      market: markets.refs[0],
      stepCount: 2,
      stepGapDays: 3,
      proposalKind: 'cold_step_1',
      stepBriefs: 'Step 1: Reference multi-branch ops.\nStep 2: Brief follow-up with architecture proof.',
    })) as { sequence: { id: string; timeZone: string; sendWindowStartHour: number; sendWindowEndHour: number; sendWindowDays: string[]; postalAddress: string } }
    expect(sequence).toMatchObject({ timeZone: 'Europe/Berlin', sendWindowStartHour: 8, sendWindowEndHour: 18, postalAddress: '548 Market St, San Francisco, CA 94104' })
    expect(sequence.sendWindowDays).toEqual(['mon', 'tue', 'wed', 'thu', 'fri'])

    const deSeq = (await op.action('createSequence', { name: 'DE Inbound Followup', market: markets.refs[1], stepCount: 1, stepBriefs: 'Opt-in only' })) as { sequence: { id: string } }
    await expect(op.action('enrollLead', { sequence: deSeq.sequence.id, leadRef: leads.refs[1] })).rejects.toThrow(/consent/i)

    await expect(emp.collection('sequences').transition(deSeq.sequence.id, 'pauseSequence')).rejects.toThrow()
    await op.collection('sequences').transition(deSeq.sequence.id, 'pauseSequence')
    await expect(emp.collection('sequences').transition(deSeq.sequence.id, 'resumeSequence')).rejects.toThrow()
    await op.collection('sequences').transition(deSeq.sequence.id, 'resumeSequence')
    await expect(emp.collection('sequences').transition(deSeq.sequence.id, 'archiveSequence')).rejects.toThrow()
    await op.collection('sequences').transition(deSeq.sequence.id, 'archiveSequence')

    const enr1 = (await op.action('enrollLead', { sequence: sequence.id, leadRef: leads.refs[0], mailbox: gmailBox.id })) as { enrollment: { id: string; status: string; nextStepAt: string } }
    expect(enr1.enrollment.status).toBe('enrolled')
    expect(Date.parse(enr1.enrollment.nextStepAt)).toBeLessThanOrEqual(Date.now())
    const again = (await op.action('enrollLead', { sequence: sequence.id, leadRef: leads.refs[0] })) as { created: boolean; enrollment: { id: string } }
    expect(again).toMatchObject({ created: false, enrollment: { id: enr1.enrollment.id } })

    await expect(emp.collection('enrollments').transition(enr1.enrollment.id, 'markDrafted')).rejects.toThrow()
    await expect(emp.collection('enrollments').transition(enr1.enrollment.id, 'markReplied')).rejects.toThrow()
    await expect(emp.collection('enrollments').transition(enr1.enrollment.id, 'completeEnrollment')).rejects.toThrow()
    await expect(emp.collection('enrollments').transition(enr1.enrollment.id, 'stopEnrollment')).rejects.toThrow()

    const surfaceView = (await op.action('recordEnrollmentsView', { ref: leads.refs[0]! })) as { enrollments: { id: string }[] }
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
    const drafted1 = (await op.action('draftStep', { enrollment: enr1.enrollment.id })) as { enrollment: { id: string; status: string; lastBody: string }; proposalStatus: string }
    expect(drafted1.enrollment.status).toBe('drafted')
    expect(drafted1.proposalStatus).toBe('pending')
    expect(drafted1.enrollment.lastBody).toContain('548 Market St, San Francisco, CA 94104')
    expect(drafted1.enrollment.lastBody).toContain('Reply "unsubscribe"')
    await expect(emp.collection('enrollments').transition(enr1.enrollment.id, 'advanceStep')).rejects.toThrow()
    await expect(emp.action('sendApprovedEmail', { enrollment: enr1.enrollment.id })).rejects.toThrow()

    // Approval gate: asking to send before Pipeline approved sends nothing.
    expect(await op.action('sendApprovedEmail', { enrollment: enr1.enrollment.id })).toMatchObject({ queued: true })
    await adm.triggers.settle()
    const waiting = await op.collection('enrollments').get(enr1.enrollment.id)
    expect(waiting?.status).toBe('drafted')
    expect(waiting?.lastError).toBe('note:waiting_approval')
    expect((await op.collection('sendLog').list({ where: { enrollment: enr1.enrollment.id } })).length).toBe(0)

    await fakeHolder('lead@1', { records: leadRecords, answers: baseLeadAnswers('prop_us_1', LEAD_US_UUID, approval('prop_us_1', 'approved', 'multi-branch ops, approved')) }, adm)
    await adm.http.script(
      [
        { match: 'oauth2.googleapis.com/token', status: 200, body: JSON.stringify({ access_token: 'ya29.test_token_1' }) },
        { match: 'gmail.googleapis.com/gmail/v1/users/me/messages/send', status: 200, body: JSON.stringify({ id: 'gmail_msg_1', threadId: 'gmail_thr_1' }) },
      ],
      { reset: true },
    )
    await op.action('sendApprovedEmail', { enrollment: enr1.enrollment.id })
    await adm.triggers.settle()
    const afterStep1 = await op.collection('enrollments').get(enr1.enrollment.id)
    expect(afterStep1).toMatchObject({ status: 'enrolled', currentStep: 2, threadExternalId: 'gmail_thr_1' })
    expect(afterStep1?.lastProposalStatus ?? null).toBeNull()
    // The follow-up is three business days later, never earlier.
    expect(Date.parse(afterStep1!.nextStepAt!)).toBeGreaterThan(Date.now() + 2.9 * DAY)
    const [log1] = await op.collection('sendLog').list({ where: { enrollment: enr1.enrollment.id } })
    expect(log1).toMatchObject({ direction: 'outbound', kind: 'sent', subject: 'multi-branch ops, approved', externalMessageId: 'gmail_msg_1' })

    await adm.ai.script([{ text: JSON.stringify({ subject: 're: multi-branch ops at cascade freight', body: 'Quick follow-up with our tenant-isolation brief in case useful.', rationale: 'Step 2 follow-up on same thread.' }) }])
    await op.action('draftStep', { enrollment: enr1.enrollment.id })
    await adm.http.script(
      [
        { match: 'oauth2.googleapis.com/token', status: 200, body: JSON.stringify({ access_token: 'ya29.test_token_2' }) },
        { match: 'gmail.googleapis.com/gmail/v1/users/me/messages/send', status: 200, body: JSON.stringify({ id: 'gmail_msg_2', threadId: 'gmail_thr_1' }) },
      ],
      { reset: true },
    )
    await op.action('sendApprovedEmail', { enrollment: enr1.enrollment.id })
    await adm.triggers.settle()
    expect((await op.collection('enrollments').get(enr1.enrollment.id))?.status).toBe('completed')

    // Sam's mailbox has a cap of 2 and sent 2 today: the third approved email waits.
    const capped = (await op.action('enrollLead', { sequence: sequence.id, leadRef: leads.refs[2], mailbox: gmailBox.id })) as { enrollment: { id: string } }
    await adm.ai.script([{ text: JSON.stringify({ subject: 'hi devon', body: 'Hello Devon', rationale: 'Cap check' }) }])
    await op.action('draftStep', { enrollment: capped.enrollment.id })
    await op.action('sendApprovedEmail', { enrollment: capped.enrollment.id })
    await adm.triggers.settle()
    const cappedRow = await op.collection('enrollments').get(capped.enrollment.id)
    expect(cappedRow?.status).toBe('drafted')
    expect(cappedRow?.lastError).toBe('note:no_capacity_today')

    const msSeq = (await op.action('createSequence', { name: 'US Graph Sequence', market: markets.refs[0], stepCount: 1, stepBriefs: 'Graph direct send check' })) as { sequence: { id: string } }
    const enrGraph = (await op.action('enrollLead', { sequence: msSeq.sequence.id, leadRef: leads.refs[2], mailbox: graphBox.id })) as { enrollment: { id: string } }
    await adm.ai.script([{ text: JSON.stringify({ subject: 'graph check', body: 'Hello via Graph', rationale: 'Graph test' }) }])
    await op.action('draftStep', { enrollment: enrGraph.enrollment.id })
    await adm.http.script(
      [
        { match: 'login.microsoftonline.com', status: 200, body: JSON.stringify({ access_token: 'eyJ_graph_token' }) },
        { match: 'graph.microsoft.com/v1.0/me/sendMail', status: 202, body: '' },
      ],
      { reset: true },
    )
    await op.action('sendApprovedEmail', { enrollment: enrGraph.enrollment.id })
    await adm.triggers.settle()
    expect((await op.collection('enrollments').get(enrGraph.enrollment.id))?.status).toBe('completed')
    expect((await op.collection('sendLog').list({ where: { enrollment: enrGraph.enrollment.id, kind: 'sent' } })).length).toBe(1)
  })

  it('[S8] stops sequences on Gmail replies, "unsubscribe" answers and Graph bounces, handles unsubscribe & InfraGuard webhooks, and reconciles lead@1 feed changes', async () => {
    const adm = admin()
    const op = operator()

    const cfg = (await adm.action('configureInboxKit', { inboxkitWorkspaceId: 'ws_us_3' })) as { eventsHookUrl: string; unsubscribeHookUrl: string }
    await approveAllOrigins(adm)
    await adm.http.script(
      inboxkitScript({
        workspaces: [{ uid: 'ws_us_3', name: 'US Pool 3' }],
        domains: [{ uid: 'd3', name: 'pulse-us.io', status: 'active' }],
        mailboxes: [
          { uid: 'g3', domain_name: 'pulse-us.io', username: 'nina', first_name: 'Nina', last_name: 'Patel', platform: 'GOOGLE', status: 'active' },
          { uid: 'm3', domain_name: 'pulse-us.io', username: 'omar', first_name: 'Omar', last_name: 'Hassan', platform: 'MICROSOFT', status: 'active' },
        ],
        warmup: [
          { status: 'active', mailbox_email: 'nina@pulse-us.io', cached_stats: { health_score: 93, warmup_day: 15 } },
          { status: 'active', mailbox_email: 'omar@pulse-us.io', cached_stats: { health_score: 91, warmup_day: 15 } },
        ],
        extra: [
          { match: '/api/mailboxes/client-id-request/initiate', status: 200, body: JSON.stringify({ error: false, data: { status: 'queued' } }) },
          { match: '/api/mailboxes/client-id-request/initiate', status: 200, body: JSON.stringify({ error: false, data: { status: 'queued' } }) },
        ],
      }),
      { reset: true },
    )
    await adm.action('syncInboxKitPool', {})
    const boxes = await op.collection('mailboxes').list()
    const gBox = boxes.find((b) => b.address === 'nina@pulse-us.io')!
    const mBox = boxes.find((b) => b.address === 'omar@pulse-us.io')!
    await adm.action('initiateMailboxOAuth', { mailbox: gBox.id, oauthClientId: 'g', oauthClientSecret: 's', oauthRefreshToken: 'r' })
    await adm.action('initiateMailboxOAuth', { mailbox: mBox.id, oauthClientId: 'm', oauthClientSecret: 's', oauthRefreshToken: 'r' })
    await adm.triggers.settle()

    const mS8Id = '77777777-0000-4000-8000-000000000001'
    const markets = await fakeHolder(
      'market@1',
      {
        records: [{ id: mS8Id, code: 'US', name: 'US', language: 'en', contactBasis: 'opt_out', postalAddress: '100 Congress Ave, Austin, TX 78701' }],
        answers: marketBriefingAnswer(mS8Id, 'US', 'US', 'en'),
      },
      adm,
    )
    const l1 = '77777777-7777-4777-8777-777777777771'
    const l2 = '77777777-7777-4777-8777-777777777772'
    const l3 = '77777777-7777-4777-8777-777777777773'
    const l4 = '77777777-7777-4777-8777-777777777774'
    const l5 = '77777777-7777-4777-8777-777777777775'
    const leads = await fakeHolder(
      'lead@1',
      {
        records: [
          { id: l1, email: 'reply@buyer-one.com', name: 'Reply Buyer', market: markets.refs[0], basis: 'opt_out', suppressionState: 'active' },
          { id: l2, email: 'bounce@dead-host.com', name: 'Bounce Buyer', market: markets.refs[0], basis: 'opt_out', suppressionState: 'active' },
          { id: l3, email: 'unsub@optout-now.com', name: 'Unsub Buyer', market: markets.refs[0], basis: 'opt_out', suppressionState: 'active' },
          { id: l4, email: 'feed@suppressed-later.com', name: 'Feed Buyer', market: markets.refs[0], basis: 'opt_out', suppressionState: 'active' },
          { id: l5, email: 'stop@reply-stop.com', name: 'Stop Buyer', market: markets.refs[0], basis: 'opt_out', suppressionState: 'active' },
        ],
        answers: baseLeadAnswers('p1', l1, approval('p1', 'approved')),
      },
      adm,
    )

    const { sequence } = (await op.action('createSequence', { name: 'US Outbound Triage', market: markets.refs[0], stepCount: 3, stepBriefs: 'Step 1' })) as { sequence: { id: string } }
    const { sequence: second } = (await op.action('createSequence', { name: 'US Second Angle', market: markets.refs[0], stepCount: 2, stepBriefs: 'Step 1' })) as { sequence: { id: string } }

    const e1 = (await op.action('enrollLead', { sequence: sequence.id, leadRef: leads.refs[0], mailbox: gBox.id })) as { enrollment: { id: string } }
    const e1b = (await op.action('enrollLead', { sequence: second.id, leadRef: leads.refs[0], mailbox: gBox.id })) as { enrollment: { id: string } }
    const e2 = (await op.action('enrollLead', { sequence: sequence.id, leadRef: leads.refs[1], mailbox: mBox.id })) as { enrollment: { id: string } }
    const e3 = (await op.action('enrollLead', { sequence: sequence.id, leadRef: leads.refs[2], mailbox: gBox.id })) as { enrollment: { id: string } }
    const e4 = (await op.action('enrollLead', { sequence: sequence.id, leadRef: leads.refs[3], mailbox: gBox.id })) as { enrollment: { id: string } }
    const e5 = (await op.action('enrollLead', { sequence: sequence.id, leadRef: leads.refs[4], mailbox: gBox.id })) as { enrollment: { id: string } }

    // Send actual outbound step 1 touches so inbound replies and bounces correlate to real sent messages.
    await adm.ai.script(
      [
        { text: JSON.stringify({ subject: 'US Outbound Triage', body: 'Hi Reply Buyer, quick note.', rationale: 'step 1' }) },
        { text: JSON.stringify({ subject: 'US Outbound Triage', body: 'Hi Bounce Buyer, quick note.', rationale: 'step 1' }) },
        { text: JSON.stringify({ subject: 'US Outbound Triage', body: 'Hi Stop Buyer, quick note.', rationale: 'step 1' }) },
      ],
      { reset: true },
    )
    await op.action('draftStep', { enrollment: e1.enrollment.id })
    await op.action('draftStep', { enrollment: e2.enrollment.id })
    await op.action('draftStep', { enrollment: e5.enrollment.id })
    await adm.http.script(
      [
        { match: 'oauth2.googleapis.com/token', status: 200, body: JSON.stringify({ access_token: 'g_tok' }) },
        { match: 'gmail.googleapis.com/gmail/v1/users/me/messages/send', status: 200, body: JSON.stringify({ id: 'out_g_1', threadId: 'thr_g_1' }) },
        { match: 'login.microsoftonline.com', status: 200, body: JSON.stringify({ access_token: 'm_tok' }) },
        { match: 'graph.microsoft.com/v1.0/me/sendMail', status: 202, body: '' },
        { match: 'oauth2.googleapis.com/token', status: 200, body: JSON.stringify({ access_token: 'g_tok' }) },
        { match: 'gmail.googleapis.com/gmail/v1/users/me/messages/send', status: 200, body: JSON.stringify({ id: 'out_g_2', threadId: 'thr_g_2' }) },
      ],
      { reset: true },
    )
    await op.action('sendApprovedEmail', { enrollment: e1.enrollment.id })
    await adm.triggers.settle()
    await op.action('sendApprovedEmail', { enrollment: e2.enrollment.id })
    await adm.triggers.settle()
    await op.action('sendApprovedEmail', { enrollment: e5.enrollment.id })
    await adm.triggers.settle()
    const [sentGraphLog] = await op.collection('sendLog').list({ where: { enrollment: e2.enrollment.id, direction: 'outbound' }, limit: 1 })
    expect(sentGraphLog?.rfcMessageId).toBeTruthy()

    await adm.ai.script(
      [
        {
          match: 'Thursday afternoon works well',
          text: JSON.stringify({
            category: 'human_reply',
            sentiment: 'positive',
            confidence: 0.96,
            reason: 'Buyer asked for an architecture walkthrough.',
            summary: 'Buyer asked for Thursday afternoon architecture call.',
          }),
        },
        {
          match: 'Latest inbound message to answer',
          text: JSON.stringify({
            subject: 'Re: US Outbound Triage',
            body: 'Happy to walk through permissions on Thursday afternoon — does 14:00 or 15:30 work?',
            nextStep: 'call_times',
            proposedTimes: [new Date(Date.now() + 2 * DAY).toISOString()],
            rationale: 'Prospect requested Thursday afternoon call.',
          }),
        },
      ],
      { reset: true },
    )
    await adm.http.script(
      [
        { match: 'oauth2.googleapis.com/token', status: 200, body: JSON.stringify({ access_token: 'g_tok' }) },
        { match: 'gmail.googleapis.com/gmail/v1/users/me/messages?q=in:inbox', status: 200, body: JSON.stringify({ messages: [{ id: 'in_g_1', threadId: 'thr_g_1' }, { id: 'in_g_2', threadId: 'thr_g_2' }] }) },
        {
          match: 'gmail.googleapis.com/gmail/v1/users/me/messages/in_g_1',
          status: 200,
          body: JSON.stringify({
            id: 'in_g_1',
            threadId: 'thr_g_1',
            snippet: 'Thursday afternoon works well — can we walk through permissions?',
            payload: { headers: [{ name: 'From', value: 'Reply Buyer <reply@buyer-one.com>' }, { name: 'Subject', value: 'Re: US Outbound Triage' }] },
          }),
        },
        {
          match: 'gmail.googleapis.com/gmail/v1/users/me/messages/in_g_2',
          status: 200,
          body: JSON.stringify({
            id: 'in_g_2',
            threadId: 'thr_g_2',
            snippet: 'unsubscribe',
            payload: { headers: [{ name: 'From', value: 'Stop Buyer <stop@reply-stop.com>' }, { name: 'Subject', value: 'Re: US Outbound Triage' }] },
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
                internetMessageHeaders: [{ name: 'In-Reply-To', value: `<${sentGraphLog!.rfcMessageId}>` }],
              },
            ],
          }),
        },
      ],
      { reset: true },
    )

    expect(await op.action('pollReplies', { mailbox: gBox.id })).toEqual({ queued: true })
    await op.action('pollReplies', { mailbox: mBox.id })
    await adm.triggers.settle()

    // A reply stops the sequence it answers and every other running sequence of that person.
    const both = [await op.collection('enrollments').get(e1.enrollment.id), await op.collection('enrollments').get(e1b.enrollment.id)]
    expect(both.map((e) => e?.status).sort()).toEqual(['replied', 'stopped'])
    expect(both.find((e) => e?.status === 'replied')?.stopReason).toBe('Replied with interest')
    expect((await op.collection('enrollments').get(e2.enrollment.id))?.status).toBe('stopped')
    expect((await op.collection('enrollments').get(e5.enrollment.id))?.status).toBe('stopped')
    expect((await op.collection('sendLog').list({ where: { direction: 'inbound', kind: { in: ['positive_reply', 'bounced', 'unsubscribed'] }, mailbox: { in: [gBox.id, mBox.id] } } })).length).toBe(3)
    expect((await op.collection('mailboxes').get(gBox.id))?.lastPolledAt).toBeTruthy()

    const unsubHook = createApiTestClient({ hook: cfg.unsubscribeHookUrl })
    await expect(op.action('handleWebhook', { target: 'unsubscribe', payload: { email: 'unsub@optout-now.com' } })).rejects.toThrow()
    const unsubRes = await unsubHook.deliver({ email: 'unsub@optout-now.com' })
    expect(unsubRes.status).toBe(200)
    expect((await op.collection('enrollments').get(e3.enrollment.id))?.status).toBe('stopped')

    const leadCalls = await leads.calls()
    expect(leadCalls.some((c) => c.action === 'suppress' && c.input.email === 'unsub@optout-now.com')).toBe(true)
    expect(leadCalls.some((c) => c.action === 'suppress' && c.input.email === 'bounce@dead-host.com' && c.input.reason === 'hard_bounce')).toBe(true)
    expect(leadCalls.some((c) => c.action === 'suppress' && c.input.email === 'stop@reply-stop.com' && c.input.reason === 'unsubscribe')).toBe(true)

    const infraHook = createApiTestClient({ hook: cfg.eventsHookUrl })
    const infraRes = await infraHook.deliver({ event: 'infraguard.alert', domain: 'pulse-us.io', email: 'nina@pulse-us.io', reason: 'High bounce spike detected by InfraGuard' })
    expect(infraRes.status).toBe(200)
    expect((await op.collection('mailboxes').get(gBox.id))?.status).toBe('quarantined')
    const dom = (await op.collection('domains').list()).find((d) => d.hostname === 'pulse-us.io')!
    expect(dom.status).toBe('quarantined')

    await fakeHolder(
      'lead@1',
      {
        records: [{ id: l4, email: 'feed@suppressed-later.com', name: 'Feed Buyer', market: markets.refs[0], basis: 'opt_out', suppressionState: 'suppressed' }],
        answers: { checkSuppression: { result: { suppressed: true, reason: 'manual' } } },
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

    await adm.action('configureInboxKit', { inboxkitWorkspaceId: 'ws_kb_1' })
    await approveAllOrigins(adm)
    await adm.http.script(
      inboxkitScript({
        workspaces: [{ uid: 'ws_kb_1', name: 'KB Pool' }],
        domains: [{ uid: 'd_kb', name: 'kb-pulse.io', status: 'active' }],
        mailboxes: [{ uid: 'mb_kb', domain_name: 'kb-pulse.io', username: 'rep', platform: 'GOOGLE', status: 'active' }],
        warmup: [{ status: 'active', mailbox_email: 'rep@kb-pulse.io', cached_stats: { health_score: 92, warmup_day: 14 } }],
        extra: [{ match: '/api/mailboxes/client-id-request/initiate', status: 200, body: JSON.stringify({ error: false, data: { status: 'queued' } }) }],
      }),
      { reset: true },
    )
    await adm.action('syncInboxKitPool', {})
    const kbBox = (await op.collection('mailboxes').list()).find((b) => b.address === 'rep@kb-pulse.io')!
    await adm.action('initiateMailboxOAuth', { mailbox: kbBox.id, oauthClientId: 'g', oauthClientSecret: 's', oauthRefreshToken: 'r' })
    await adm.triggers.settle()

    const mKbId = '88888888-0000-4000-8000-000000000001'
    const markets = await fakeHolder(
      'market@1',
      {
        records: [{ id: mKbId, code: 'US-KB', name: 'US KB', language: 'en', contactBasis: 'opt_out', postalAddress: '100 Congress Ave, Austin, TX 78701' }],
        answers: marketBriefingAnswer(mKbId, 'US-KB', 'US KB', 'en'),
      },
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
        answers: baseLeadAnswers('prop_esc_1', lQuestion, approval('prop_esc_1', 'approved')),
      },
      adm,
    )
    const kbRefUuid = '99999999-9999-4999-8999-999999999999'
    const brain = await fakeHolder(
      'knowledge@1',
      { records: [{ id: kbRefUuid, title: 'EU Encryption FAQ', summary: 'Initial placeholder' }], answers: { search: { result: { hits: [] } }, contribute: { result: { id: kbRefUuid } } } },
      adm,
    )

    const { sequence } = (await op.action('createSequence', { name: 'US Security Sequence', market: markets.refs[0], stepCount: 2, stepBriefs: 'Step 1' })) as { sequence: { id: string } }
    const kbEnr1 = (await op.action('enrollLead', { sequence: sequence.id, leadRef: leads.refs[0], mailbox: kbBox.id })) as { enrollment: { id: string } }
    const kbEnr2 = (await op.action('enrollLead', { sequence: sequence.id, leadRef: leads.refs[2], mailbox: kbBox.id })) as { enrollment: { id: string } }

    // Send step 1 so replies correlate to actual outbound touches on thr_kb_1 and thr_kb_2.
    await adm.ai.script(
      [
        { text: JSON.stringify({ subject: 'US Security Sequence', body: 'Hi Clara, quick note.', rationale: 'step 1' }) },
        { text: JSON.stringify({ subject: 'US Security Sequence', body: 'Hi Carl, quick note.', rationale: 'step 1' }) },
      ],
      { reset: true },
    )
    await op.action('draftStep', { enrollment: kbEnr1.enrollment.id })
    await op.action('draftStep', { enrollment: kbEnr2.enrollment.id })
    await adm.http.script(
      [
        { match: 'oauth2.googleapis.com/token', status: 200, body: JSON.stringify({ access_token: 'g_tok' }) },
        { match: 'gmail.googleapis.com/gmail/v1/users/me/messages/send', status: 200, body: JSON.stringify({ id: 'out_kb_1', threadId: 'thr_kb_1' }) },
        { match: 'oauth2.googleapis.com/token', status: 200, body: JSON.stringify({ access_token: 'g_tok' }) },
        { match: 'gmail.googleapis.com/gmail/v1/users/me/messages/send', status: 200, body: JSON.stringify({ id: 'out_kb_2', threadId: 'thr_kb_2' }) },
      ],
      { reset: true },
    )
    await op.action('sendApprovedEmail', { enrollment: kbEnr1.enrollment.id })
    await adm.triggers.settle()
    await op.action('sendApprovedEmail', { enrollment: kbEnr2.enrollment.id })
    await adm.triggers.settle()

    await adm.ai.script(
      [
        {
          match: 'FIPS 140-3',
          text: JSON.stringify({
            category: 'human_reply',
            sentiment: 'neutral',
            reason: 'Prospect asked a technical encryption question.',
            summary: 'Buyer asks whether FIPS 140-3 HSM key wrapping is supported in EU regions.',
            unansweredQuestion: 'Do you support FIPS 140-3 HSM key wrapping in EU regions?',
          }),
        },
        {
          match: 'AS/400',
          text: JSON.stringify({
            category: 'human_reply',
            sentiment: 'neutral',
            reason: 'Prospect asked a legacy hardware question.',
            summary: 'Prospect asks off-topic legacy question.',
            unansweredQuestion: 'Do you maintain legacy AS/400 tape drivers?',
          }),
        },
        {
          match: 'Latest inbound message to answer',
          text: JSON.stringify({
            subject: 'Re: US Security Sequence',
            body: 'Good question — let me confirm with engineering and come right back to you.',
            nextStep: 'answer_only',
            rationale: 'Acknowledge question pending verification.',
          }),
        },
        {
          match: 'Latest inbound message to answer',
          text: JSON.stringify({
            subject: 'Re: US Security Sequence',
            body: 'Let me double-check that detail and follow up shortly.',
            nextStep: 'answer_only',
            rationale: 'Acknowledge question pending verification.',
          }),
        },
      ],
      { reset: true },
    )
    await adm.http.script(
      [
        { match: 'oauth2.googleapis.com/token', status: 200, body: JSON.stringify({ access_token: 'g_tok' }) },
        { match: 'gmail.googleapis.com/gmail/v1/users/me/messages?q=in:inbox', status: 200, body: JSON.stringify({ messages: [{ id: 'in_kb_1', threadId: 'thr_kb_1' }, { id: 'in_kb_2', threadId: 'thr_kb_2' }] }) },
        {
          match: 'gmail.googleapis.com/gmail/v1/users/me/messages/in_kb_1',
          status: 200,
          body: JSON.stringify({
            id: 'in_kb_1',
            threadId: 'thr_kb_1',
            snippet: 'Quick question — do you support FIPS 140-3 HSM key wrapping in EU regions?',
            payload: { headers: [{ name: 'From', value: 'Clara CISO <ciso@enterprise-q.com>' }, { name: 'Subject', value: 'Re: US Security Sequence' }] },
          }),
        },
        {
          match: 'gmail.googleapis.com/gmail/v1/users/me/messages/in_kb_2',
          status: 200,
          body: JSON.stringify({
            id: 'in_kb_2',
            threadId: 'thr_kb_2',
            snippet: 'Do you maintain legacy AS/400 tape drivers?',
            payload: { headers: [{ name: 'From', value: 'Carl Cold <cold@prospect-only.com>' }, { name: 'Subject', value: 'Re: US Security Sequence' }] },
          }),
        },
      ],
      { reset: true },
    )

    await expect(emp.action('pollReplies', { mailbox: kbBox.id })).rejects.toThrow()
    await op.action('pollReplies', { mailbox: kbBox.id })
    await adm.triggers.settle()
    const escalations = await op.collection('escalations').list()
    expect(escalations).toHaveLength(2)
    const escFips = escalations.find((e) => e.recipientAddress === 'ciso@enterprise-q.com')!
    const escOther = escalations.find((e) => e.recipientAddress === 'cold@prospect-only.com')!
    expect(escFips.status).toBe('open')
    expect(escOther.status).toBe('open')

    await expect(emp.action('resolveEscalation', { escalationId: escFips.id, title: 'FIPS', answer: 'Yes' })).rejects.toThrow()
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
    expect((await brain.calls()).some((c) => c.action === 'contribute')).toBe(true)

    const dismissed = await op.collection('escalations').transition(escOther.id, 'dismissEscalation')
    expect(dismissed.status).toBe('dismissed')

    const warmSentBefore = ((await op.action('poolOverview', {})) as { warmSentCount: number }).warmSentCount
    await expect(emp.action('queueWarmEmail', { leadRef: leads.refs[1], subject: 'Hi', body: 'Hello' })).rejects.toThrow()
    await expect(op.action('queueWarmEmail', { leadRef: leads.refs[2], subject: 'Cold lead blocked from workspace mail', body: 'Nope' })).rejects.toThrow()
    const warm1 = (await op.action('queueWarmEmail', { leadRef: leads.refs[1], subject: 'Following up on your inbound workshop signup', body: 'Thanks for joining — here are the slides.' })) as { id: string }
    await expect(emp.collection('warmMessages').transition(warm1.id, 'markWarmSent')).rejects.toThrow()
    await expect(emp.collection('warmMessages').transition(warm1.id, 'blockWarmMessage')).rejects.toThrow()
    await adm.triggers.settle()
    expect((await op.collection('warmMessages').get(warm1.id))?.status).toBe('sent')

    const warm2 = (await op.action('queueWarmEmail', { leadRef: leads.refs[1], subject: 'Second warm note', body: 'Checking before send.' })) as { id: string }
    await fakeHolder(
      'lead@1',
      {
        records: [{ id: lWarm, email: 'warm@optin-buyer.com', name: 'Will Warm', market: markets.refs[0], basis: 'inbound', suppressionState: 'active' }],
        answers: { ...baseLeadAnswers('prop_esc_1', lWarm, approval('prop_esc_1', 'approved')), checkSuppression: { result: { suppressed: true, reason: 'unsubscribe' } } },
      },
      adm,
    )
    await adm.triggers.settle()
    expect((await op.collection('warmMessages').get(warm2.id))?.status).toBe('blocked')

    const snap = (await op.action('poolOverview', {})) as { openEscalationsCount: number; warmSentCount: number }
    expect(snap.openEscalationsCount).toBe(0)
    expect(snap.warmSentCount).toBe(warmSentBefore + 1)
  })

  it('[S11] sends automatically: drafts due steps, waits for Pipeline approval, sends one email per mailbox slot inside the market\'s hours and schedules the follow-up', async () => {
    const adm = admin()
    const op = operator()
    const emp = employee()

    await adm.http.script([], { reset: true })
    await adm.action('addMailboxes', {
      list: 'ava@auto-send.io, Ava Stone, 1//ava\nben@auto-send.io, Ben Ward, 1//ben',
      provider: 'GOOGLE',
      oauthClientId: 'gid',
      oauthClientSecret: 'gsec',
      dailySendCap: 30,
      startSending: true,
    })
    await approveAllOrigins(adm)
    await adm.triggers.settle()
    await isolatePool(adm, ['ava@auto-send.io', 'ben@auto-send.io'])

    const mNoId = 'aaaaaaaa-0000-4000-8000-000000000099'
    const markets = await fakeHolder(
      'market@1',
      {
        records: [{ id: mNoId, code: 'NO', name: 'Norway', language: 'nb', contactBasis: 'opt_out', timeZone: 'Europe/Oslo', postalAddress: 'Karl Johans gate 1, 0154 Oslo' }],
        answers: marketBriefingAnswer(mNoId, 'NO', 'Norway', 'nb'),
      },
      adm,
    )
    const ids = ['aaaaaaaa-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-000000000003']
    const leadRecords = ids.map((id, i) => ({ id, email: `buyer${i + 1}@nordic-buyers.no`, name: `Nordic Buyer ${i + 1}`, market: markets.refs[0], basis: 'opt_out', suppressionState: 'active', stageType: 'open' }))
    const leads = await fakeHolder('lead@1', { records: leadRecords, answers: baseLeadAnswers('p_auto', ids[0]!, approval('p_auto', 'pending')) }, adm)

    const { sequence } = (await op.action('createSequence', {
      name: 'Norway autopilot',
      market: markets.refs[0],
      stepCount: 2,
      stepGapDays: 2,
      stepBriefs: 'Step 1: intro.\nStep 2: follow-up.',
      sendWindowStartHour: 0,
      sendWindowEndHour: 24,
      sendWindowDays: ALL_DAYS,
    })) as { sequence: { id: string; timeZone: string; marketLanguage: string } }
    expect(sequence).toMatchObject({ timeZone: 'Europe/Oslo', marketLanguage: 'nb' })

    const bulk = (await op.action('enrollLeads', { sequence: sequence.id, leads: leads.refs })) as { enrolled: number }
    expect(bulk.enrolled).toBe(3)
    const enrolled = await op.collection('enrollments').list({ where: { sequence: sequence.id } })
    expect(new Set(enrolled.map((e) => e.mailbox)).size).toBe(2)

    await expect(op.action('setAutopilot', { enabled: true })).rejects.toThrow()
    await expect(emp.action('setAutopilot', { enabled: true })).rejects.toThrow()

    await adm.ai.script(
      [1, 2, 3].map((n) => ({ text: JSON.stringify({ subject: `hei ${n}`, body: `Hei, kort spørsmål nummer ${n}.`, rationale: 'Autopilot draft' }) })),
      { reset: true },
    )
    expect(await adm.action('setAutopilot', { enabled: true })).toEqual({ enabled: true })
    await adm.triggers.settle()

    // Every due step is drafted and proposed, and nothing goes out while Pipeline has not approved.
    const drafted = await op.collection('enrollments').list({ where: { sequence: sequence.id } })
    expect(drafted.map((e) => e.status)).toEqual(['drafted', 'drafted', 'drafted'])
    expect(drafted.every((e) => e.lastProposalStatus === 'pending')).toBe(true)
    expect(drafted[0]!.lastBody).toContain('Karl Johans gate 1, 0154 Oslo')
    expect(drafted[0]!.lastBody).toContain('Svar "avslutt"')
    expect((await op.collection('sendLog').list({ where: { enrollment: { in: drafted.map((e) => e.id) } } })).length).toBe(0)
    const pending = (await op.action('poolOverview', {})) as { autopilot: { enabled: boolean }; waitingApproval: number }
    expect(pending.autopilot.enabled).toBe(true)
    expect(pending.waitingApproval).toBeGreaterThanOrEqual(3)

    // Approved (here by a trust policy): the next run sends, one email per mailbox, spaced over the day.
    await fakeHolder('lead@1', { records: leadRecords, answers: baseLeadAnswers('p_auto', ids[0]!, approval('p_auto', 'approved', 'hei fra oslo')) }, adm)
    await adm.http.script(
      [
        { match: 'oauth2.googleapis.com/token', status: 200, body: JSON.stringify({ access_token: 'tok_a' }) },
        { match: 'oauth2.googleapis.com/token', status: 200, body: JSON.stringify({ access_token: 'tok_b' }) },
        { match: 'gmail.googleapis.com/gmail/v1/users/me/messages/send', status: 200, body: JSON.stringify({ id: 'auto_msg_1', threadId: 'auto_thr_1' }) },
        { match: 'gmail.googleapis.com/gmail/v1/users/me/messages/send', status: 200, body: JSON.stringify({ id: 'auto_msg_2', threadId: 'auto_thr_2' }) },
      ],
      { reset: true },
    )
    const before = Date.now()
    await tick(adm)

    const after = await op.collection('enrollments').list({ where: { sequence: sequence.id } })
    const advanced = after.filter((e) => e.currentStep === 2)
    expect(advanced).toHaveLength(2)
    expect(new Set(advanced.map((e) => e.mailbox)).size).toBe(2)
    for (const e of advanced) {
      expect(e.status).toBe('enrolled')
      expect(Date.parse(e.nextStepAt!)).toBeGreaterThan(before + 1.9 * DAY)
      expect(Date.parse(e.nextStepAt!)).toBeLessThan(before + 2.2 * DAY)
    }
    expect(after.filter((e) => e.status === 'drafted')).toHaveLength(1)
    const sent = await op.collection('sendLog').list({ where: { enrollment: { in: after.map((e) => e.id) }, kind: 'sent' } })
    expect(sent).toHaveLength(2)
    expect(sent.every((l) => l.subject === 'hei fra oslo' && (l.excerpt ?? '').includes('Karl Johans gate 1'))).toBe(true)
    expect((await leads.calls()).some((c) => c.action === 'proposalStatus')).toBe(true)

    const overview = (await op.action('poolOverview', {})) as {
      sentToday: number
      mailboxes: { address: string; sentToday: number; capToday: number; targetCap: number; state: string; rampDay: number }[]
    }
    for (const address of ['ava@auto-send.io', 'ben@auto-send.io']) {
      expect(overview.mailboxes.find((m) => m.address === address)).toMatchObject({ sentToday: 1, capToday: 10, targetCap: 30, state: 'ramping', rampDay: 0 })
    }

    await adm.action('setAutopilot', { enabled: false })
    await op.collection('sequences').transition(sequence.id, 'pauseSequence')
  })

  it('[S12] never sends without approval, outside the sending hours or to someone suppressed meanwhile, and keeps the switch with admins', async () => {
    const adm = admin()
    const op = operator()
    const emp = employee()

    await adm.http.script([], { reset: true })
    await adm.action('addMailboxes', { list: 'cy@gate-send.io, Cy Gate, 1//cy', provider: 'GOOGLE', oauthClientId: 'gid', oauthClientSecret: 'gsec', startSending: true })
    await approveAllOrigins(adm)
    await adm.triggers.settle()
    await isolatePool(adm, ['cy@gate-send.io'])

    const mUkId = 'bbbbbbbb-0000-4000-8000-000000000099'
    const markets = await fakeHolder(
      'market@1',
      {
        records: [{ id: mUkId, code: 'UK', name: 'United Kingdom', language: 'en', contactBasis: 'opt_out', timeZone: 'UTC', postalAddress: '1 Fleet St, London EC4Y 1AA' }],
        answers: marketBriefingAnswer(mUkId, 'UK', 'United Kingdom', 'en'),
      },
      adm,
    )
    const ids = ['bbbbbbbb-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-000000000002', 'bbbbbbbb-0000-4000-8000-000000000003']
    const leadRecords = ids.map((id, i) => ({ id, email: `gate${i + 1}@uk-buyers.co.uk`, name: `Gate Buyer ${i + 1}`, market: markets.refs[0], basis: 'opt_out', suppressionState: 'active' }))
    const leads = await fakeHolder('lead@1', { records: leadRecords, answers: baseLeadAnswers('p_gate', ids[0]!, approval('p_gate', 'pending')) }, adm)

    const { sequence: open } = (await op.action('createSequence', { name: 'UK all day', market: markets.refs[0], stepCount: 1, stepBriefs: 'Step 1', sendWindowStartHour: 0, sendWindowEndHour: 24, sendWindowDays: ALL_DAYS })) as { sequence: { id: string } }
    const { sequence: closed } = (await op.action('createSequence', { name: 'UK closed now', market: markets.refs[0], stepCount: 1, stepBriefs: 'Step 1' })) as { sequence: { id: string } }
    const hour = new Date().getUTCHours()
    const [from, until] = hour < 12 ? [14, 22] : [2, 10]
    await expect(emp.action('setSendingHours', { sequence: closed.id, sendWindowStartHour: from, sendWindowEndHour: until, sendWindowDays: ALL_DAYS })).rejects.toThrow()
    await expect(op.action('setSendingHours', { sequence: closed.id, sendWindowStartHour: 12, sendWindowEndHour: 9, sendWindowDays: ALL_DAYS })).rejects.toThrow(/end after/i)
    const hours = (await op.action('setSendingHours', { sequence: closed.id, sendWindowStartHour: from, sendWindowEndHour: until, sendWindowDays: ALL_DAYS })) as { sequence: { sendWindowStartHour: number; timeZone: string } }
    expect(hours.sequence).toMatchObject({ sendWindowStartHour: from, timeZone: 'UTC' })

    const a = (await op.action('enrollLead', { sequence: open.id, leadRef: leads.refs[0] })) as { enrollment: { id: string; mailbox: string } }
    const c = (await op.action('enrollLead', { sequence: closed.id, leadRef: leads.refs[2] })) as { enrollment: { id: string } }
    const cy = (await adm.collection('mailboxes').list({ where: { address: 'cy@gate-send.io' } }))[0]!
    expect(a.enrollment.mailbox).toBe(cy.id)

    await adm.ai.script([{ text: JSON.stringify({ subject: 'gate a', body: 'Hello A', rationale: 'gate' }) }], { reset: true })
    await adm.action('setAutopilot', { enabled: true })
    await adm.triggers.settle()
    expect(await op.collection('enrollments').get(a.enrollment.id)).toMatchObject({ status: 'drafted', lastProposalStatus: 'pending' })
    // Outside its sending hours a step is not even drafted.
    const untouched = await op.collection('enrollments').get(c.enrollment.id)
    expect(untouched?.status).toBe('enrolled')
    expect(untouched?.lastProposalId ?? null).toBeNull()

    await op.action('sendApprovedEmail', { enrollment: a.enrollment.id })
    await adm.triggers.settle()
    expect(await op.collection('enrollments').get(a.enrollment.id)).toMatchObject({ status: 'drafted', lastError: 'note:waiting_approval' })

    await fakeHolder('lead@1', { records: leadRecords, answers: baseLeadAnswers('p_gate', ids[0]!, approval('p_gate', 'rejected')) }, adm)
    await tick(adm)
    expect(await op.collection('enrollments').get(a.enrollment.id)).toMatchObject({ status: 'stopped', lastProposalStatus: 'rejected', stopReason: 'Rejected in Pipeline.' })
    await expect(op.action('sendApprovedEmail', { enrollment: a.enrollment.id })).rejects.toThrow()

    await fakeHolder('lead@1', { records: leadRecords, answers: baseLeadAnswers('p_gate', ids[0]!, approval('p_gate', 'pending')) }, adm)
    const b = (await op.action('enrollLead', { sequence: open.id, leadRef: leads.refs[1] })) as { enrollment: { id: string } }
    await adm.ai.script([{ text: JSON.stringify({ subject: 'gate b', body: 'Hello B', rationale: 'gate' }) }], { reset: true })
    await tick(adm)
    expect((await op.collection('enrollments').get(b.enrollment.id))?.status).toBe('drafted')

    // Approved, but suppressed in Pipeline since: the last check before sending stops it.
    await fakeHolder(
      'lead@1',
      { records: leadRecords, answers: { ...baseLeadAnswers('p_gate', ids[0]!, approval('p_gate', 'approved')), checkSuppression: { result: { suppressed: true, reason: 'unsubscribe' } } } },
      adm,
    )
    // Suppression is read after the mailbox sign-in, right before the send would go out.
    await adm.http.script([{ match: 'oauth2.googleapis.com/token', status: 200, body: JSON.stringify({ access_token: 'tok_gate' }) }], { reset: true })
    await tick(adm)
    const stopped = await op.collection('enrollments').get(b.enrollment.id)
    expect(stopped?.status).toBe('stopped')
    expect(stopped?.stopReason).toMatch(/^Suppressed before send/)
    expect((await op.collection('sendLog').list({ where: { enrollment: { in: [a.enrollment.id, b.enrollment.id, c.enrollment.id] } } })).length).toBe(0)
    expect((await op.collection('enrollments').get(c.enrollment.id))?.status).toBe('enrolled')

    // A send that got no answer may have gone out: the next run stops instead of sending it a second time.
    await fakeHolder('lead@1', { records: leadRecords, answers: baseLeadAnswers('p_gate', ids[0]!, approval('p_gate', 'approved')) }, adm)
    const d = (await op.action('enrollLead', { sequence: open.id, leadRef: leads.refs[2] })) as { enrollment: { id: string } }
    await adm.ai.script([{ text: JSON.stringify({ subject: 'gate d', body: 'Hello D', rationale: 'gate' }) }], { reset: true })
    await adm.http.script([{ match: 'oauth2.googleapis.com/token', status: 200, body: JSON.stringify({ access_token: 'tok_gate' }) }], { reset: true })
    await tick(adm)
    expect(await op.collection('enrollments').get(d.enrollment.id)).toMatchObject({ status: 'drafted', lastProposalStatus: 'pending' })
    await tick(adm)
    await adm.http.script(
      [
        { match: 'oauth2.googleapis.com/token', status: 200, body: JSON.stringify({ access_token: 'tok_gate' }) },
        { match: 'gmail.googleapis.com/gmail/v1/users/me/messages/send', status: 200, body: JSON.stringify({ id: 'gate_twice', threadId: 'gate_thr' }) },
      ],
      { reset: true },
    )
    await tick(adm)
    const unclear = await op.collection('enrollments').get(d.enrollment.id)
    expect(unclear?.status).toBe('stopped')
    expect(unclear?.stopReason).toMatch(/^Unclear whether step 1 went out/)
    expect((await op.collection('sendLog').list({ where: { enrollment: d.enrollment.id } })).length).toBe(0)

    await adm.action('setAutopilot', { enabled: false })
    const off = (await op.action('poolOverview', {})) as { autopilot: { enabled: boolean } }
    expect(off.autopilot.enabled).toBe(false)
  })

  it('[S13] [S14] enrolls a selection or a whole market at once, skipping suppressed, unconsented and already contacted people, spread over mailboxes with room', async () => {
    const adm = admin()
    const op = operator()
    const emp = employee()

    await adm.http.script([], { reset: true })
    await adm.action('addMailboxes', {
      list: 'dee@bulk-send.io, Dee Bulk, 1//dee, 30\neli@bulk-send.io, Eli Bulk, 1//eli, 10',
      provider: 'GOOGLE',
      oauthClientId: 'gid',
      oauthClientSecret: 'gsec',
      startSending: true,
    })
    await approveAllOrigins(adm)
    await adm.triggers.settle()
    await isolatePool(adm, ['dee@bulk-send.io', 'eli@bulk-send.io'])
    const pool = await adm.collection('mailboxes').list({ where: { address: { in: ['dee@bulk-send.io', 'eli@bulk-send.io'] } } })
    const eli = pool.find((m) => m.address === 'eli@bulk-send.io')!
    await adm.action('assignMailbox', { mailbox: eli.id, owner: TEST_PEOPLE.manager.id })

    const markets = await fakeHolder(
      'market@1',
      {
        records: [
          { code: 'US-B', name: 'US bulk', language: 'en', contactBasis: 'opt_out', postalAddress: '1 Main St, Boston, MA 02108' },
          { code: 'CA-B', name: 'Canada bulk', language: 'en', contactBasis: 'opt_out', postalAddress: '1 King St, Toronto, ON' },
          { code: 'AT-B', name: 'Austria bulk', language: 'de', contactBasis: 'consent_required' },
        ],
      },
      adm,
    )
    const [us, ca, at] = markets.refs
    const id = (n: number) => `cccccccc-0000-4000-8000-00000000000${n}`
    const leadRecords = [
      { id: id(1), email: 'one@bulk-buyers.com', name: 'Bulk One', market: us, basis: 'opt_out', suppressionState: 'active', stageType: 'open' },
      { id: id(2), email: 'two@bulk-buyers.com', name: 'Bulk Two', market: us, basis: 'opt_out', suppressionState: 'active', stageType: 'open', owner: TEST_PEOPLE.manager.id },
      { id: id(3), email: 'three@bulk-buyers.com', name: 'Bulk Three', market: us, basis: 'opt_out', suppressionState: 'active', stageType: 'open' },
      { id: id(4), email: 'gone@bulk-buyers.com', name: 'Bulk Suppressed', market: us, basis: 'opt_out', suppressionState: 'suppressed', stageType: 'open' },
      { id: id(5), email: 'talking@bulk-buyers.com', name: 'Bulk Talking', market: us, basis: 'opt_out', suppressionState: 'active', stageType: 'ongoing' },
      { id: id(6), email: 'north@bulk-buyers.ca', name: 'Bulk Canada', market: ca, basis: 'opt_out', suppressionState: 'active', stageType: 'open' },
      { id: id(7), email: 'prior@bulk-buyers.com', name: 'Bulk Prior', market: us, basis: 'opt_out', suppressionState: 'active', stageType: 'open' },
      { id: id(8), email: 'wien@bulk-buyers.at', name: 'Bulk Wien', market: at, basis: 'opt_out', suppressionState: 'active', stageType: 'open' },
    ]
    const leads = await fakeHolder('lead@1', { records: leadRecords, answers: baseLeadAnswers('p_bulk', id(1)) }, adm)
    const ref = (n: number) => leads.refs[n - 1]!

    const { sequence } = (await op.action('createSequence', { name: 'US bulk', market: us, stepCount: 2, stepBriefs: 'Step 1' })) as { sequence: { id: string } }
    const { sequence: earlier } = (await op.action('createSequence', { name: 'US earlier', market: us, stepCount: 1, stepBriefs: 'Step 1' })) as { sequence: { id: string } }
    await op.action('enrollLead', { sequence: earlier.id, leadRef: ref(7) })

    await expect(emp.action('enrollLeads', { sequence: sequence.id, wholeMarket: true })).rejects.toThrow()
    await expect(op.action('enrollLeads', { sequence: sequence.id })).rejects.toThrow(/pick leads/i)
    await expect(op.action('enrollLeads', { sequence: sequence.id, leads: 'not-a-list' })).rejects.toThrow()

    const choices = (await op.action('enrollChoices', { sequence: sequence.id })) as { leads: { value: string; label: string }[] }
    const offered = choices.leads.map((l) => l.value)
    expect(offered).toContain(ref(1))
    expect(offered).not.toContain(ref(4))
    expect(offered).not.toContain(ref(7))

    const picked = (await op.action('enrollLeads', { sequence: sequence.id, leads: [ref(1)] })) as { enrolled: number; continuing: boolean }
    expect(picked).toMatchObject({ enrolled: 1, continuing: false })

    const whole = (await op.action('enrollLeads', { sequence: sequence.id, wholeMarket: true })) as { enrolled: number; skipped: Record<string, number>; continuing: boolean; message: string }
    expect(whole.enrolled).toBe(2)
    expect(whole.skipped).toMatchObject({ suppressed: 1, already_contacted: 3 })
    expect(whole.continuing).toBe(false)
    expect(whole.message).toMatch(/2 enrolled/)

    const rows = await op.collection('enrollments').list({ where: { sequence: sequence.id } })
    expect(rows.map((r) => r.recipientAddress).sort()).toEqual(['one@bulk-buyers.com', 'three@bulk-buyers.com', 'two@bulk-buyers.com'])
    expect(rows.every((r) => r.status === 'enrolled' && r.currentStep === 1 && Date.parse(r.nextStepAt!) <= Date.now())).toBe(true)
    expect(new Set(rows.map((r) => r.mailbox)).size).toBe(2)
    // The lead owner's own mailbox comes first.
    expect(rows.find((r) => r.recipientAddress === 'two@bulk-buyers.com')?.mailbox).toBe(eli.id)

    const repeat = (await op.action('enrollLeads', { sequence: sequence.id, wholeMarket: true })) as { enrolled: number }
    expect(repeat.enrolled).toBe(0)

    const { sequence: austria } = (await op.action('createSequence', { name: 'AT bulk', market: at, stepCount: 1, stepBriefs: 'Step 1' })) as { sequence: { id: string } }
    const consent = (await op.action('enrollLeads', { sequence: austria.id, leads: [ref(8)] })) as { enrolled: number; skipped: Record<string, number> }
    expect(consent).toMatchObject({ enrolled: 0, skipped: { consent_required: 1 } })
  })

  it('[S15] [S16] [S17] lets admins paste many mailboxes at once, keeps credentials from operators but shows them to admins, and ramps each new mailbox up from 10 a day', async () => {
    const adm = admin()
    const op = operator()
    const emp = employee()

    const list = ['email, name, refresh token, daily cap', 'fay@paste-pool.io\tFay Paste\t0.fay-token\t40', 'gus@paste-pool.io; Gus Paste; 0.gus-token', 'not-an-address', 'hal@paste-pool.io,,0.hal-token', 'fay@paste-pool.io, Fay Again'].join('\n')
    await expect(op.action('addMailboxes', { list, provider: 'MICROSOFT' })).rejects.toThrow()
    await expect(emp.action('addMailboxes', { list, provider: 'MICROSOFT' })).rejects.toThrow()
    await expect(adm.action('addMailboxes', { list: 'nothing useful', provider: 'MICROSOFT' })).rejects.toThrow()

    await adm.http.script([], { reset: true })
    const added = (await adm.action('addMailboxes', { list, provider: 'MICROSOFT', oauthClientId: 'entra-app', oauthClientSecret: 'entra-secret', oauthTenantId: 'contoso' })) as {
      added: number
      updated: number
      connected: number
      errors: string[]
    }
    expect(added).toMatchObject({ added: 3, updated: 0, connected: 3 })
    expect(added.errors).toHaveLength(1)
    await adm.triggers.settle()

    const rows = await adm.collection('mailboxes').list({ where: { address: { in: ['fay@paste-pool.io', 'gus@paste-pool.io', 'hal@paste-pool.io'] } } })
    expect(rows).toHaveLength(3)
    const fay = rows.find((r) => r.address === 'fay@paste-pool.io')!
    expect(fay).toMatchObject({ senderName: 'Fay Paste', dailySendCap: 40, provider: 'MICROSOFT', oauthStatus: 'connected', status: 'warming', oauthRefreshToken: '0.fay-token', oauthTenantId: 'contoso' })
    expect(rows.find((r) => r.address === 'hal@paste-pool.io')?.senderName).toBe('Hal')
    expect((await op.collection('mailboxes').get(fay.id))?.oauthRefreshToken).not.toBe('0.fay-token')
    expect((await op.collection('mailboxes').get(fay.id))?.oauthClientSecret).not.toBe('entra-secret')

    const again = (await adm.action('addMailboxes', { list: 'gus@paste-pool.io, Gus Renamed', provider: 'MICROSOFT' })) as { added: number; updated: number }
    expect(again).toMatchObject({ added: 0, updated: 1 })
    expect((await adm.collection('mailboxes').get(rows.find((r) => r.address === 'gus@paste-pool.io')!.id))?.senderName).toBe('Gus Renamed')

    await expect(op.collection('mailboxes').transition(fay.id, 'activateMailbox')).rejects.toThrow()
    await adm.collection('mailboxes').transition(fay.id, 'activateMailbox')
    await adm.triggers.settle()
    expect((await adm.collection('mailboxes').get(fay.id))?.warmupStartedAt).toBeTruthy()

    const overview = (await op.action('poolOverview', {})) as { mailboxes: { address: string; capToday: number; targetCap: number; state: string; reason: string }[] }
    expect(overview.mailboxes.find((m) => m.address === 'fay@paste-pool.io')).toMatchObject({ capToday: 10, targetCap: 40, state: 'ramping', reason: 'ramping' })
    expect(overview.mailboxes.find((m) => m.address === 'gus@paste-pool.io')).toMatchObject({ capToday: 0, state: 'paused', reason: 'warming' })
  })
})

describe('sending hours, spacing and the warmup ramp', () => {
  const berlin = resolveBusinessWindow({ sendWindowStartHour: 8, sendWindowEndHour: 18, sendWindowDays: ['mon', 'tue', 'wed', 'thu', 'fri'] })

  it('sends only inside the market\'s business hours, in its own time zone', () => {
    // Friday 28 Nov 2025: Berlin is UTC+1.
    expect(isWithinBusinessHours('Europe/Berlin', new Date('2025-11-28T16:30:00Z'), berlin)).toBe(true)
    expect(isWithinBusinessHours('Europe/Berlin', new Date('2025-11-28T17:30:00Z'), berlin)).toBe(false)
    expect(isWithinBusinessHours('Europe/Berlin', new Date('2025-11-29T10:00:00Z'), berlin)).toBe(false)
    expect(isWithinBusinessHours('America/New_York', new Date('2025-11-28T16:30:00Z'), berlin)).toBe(true)
    expect(isWithinBusinessHours('America/New_York', new Date('2025-11-28T12:30:00Z'), berlin)).toBe(false)
    expect(nextWindowOpen('Europe/Berlin', new Date('2025-11-28T17:30:00Z'), berlin).toISOString()).toBe('2025-12-01T07:00:00.000Z')
    expect(nextWindowOpen('America/New_York', new Date('2025-11-28T12:30:00Z'), berlin).toISOString()).toBe('2025-11-28T13:00:00.000Z')
  })

  it('counts follow-ups in business days and moves them into the window', () => {
    expect(addBusinessDays('Europe/Berlin', new Date('2025-11-28T09:00:00Z'), 1, berlin).toISOString()).toBe('2025-12-01T09:00:00.000Z')
    expect(addBusinessDays('Europe/Berlin', new Date('2025-11-26T09:00:00Z'), 3, berlin).toISOString()).toBe('2025-12-01T09:00:00.000Z')
    expect(addBusinessDays('Europe/Berlin', new Date('2025-11-28T16:59:00Z'), 1, berlin).toISOString()).toBe('2025-12-01T16:59:00.000Z')
    const weekend = resolveBusinessWindow({ sendWindowStartHour: 9, sendWindowEndHour: 12, sendWindowDays: ['sat'] })
    expect(addBusinessDays('Europe/Berlin', new Date('2025-11-28T15:00:00Z'), 1, weekend).toISOString()).toBe('2025-12-06T08:00:00.000Z')
  })

  it('spaces one mailbox\'s sends evenly over the window', () => {
    expect(sendGapMs(berlin, 30)).toBe(20 * 60_000)
    expect(sendGapMs(berlin, 1000)).toBe(2 * 60_000)
    expect(sendGapMs(berlin, 2)).toBe(60 * 60_000)
    expect(sendGapMs(berlin, 0)).toBe(Number.POSITIVE_INFINITY)
  })

  it('ramps a new mailbox from 10 a day by 2 a day up to its cap, and slows or stops it on bad health', () => {
    const now = new Date('2025-12-01T10:00:00Z')
    const started = (daysAgo: number) => new Date(now.getTime() - daysAgo * DAY).toISOString()
    const box = { status: 'active', dailySendCap: 30, warmupScore: 95, warmupStartedAt: started(0), createdAt: started(40), oauthStatus: 'connected', domainQuarantined: false }
    const healthy = { sends7d: 0, bounces7d: 0 }
    expect(effectiveDailyCap(box, healthy, now)).toMatchObject({ cap: 10, state: 'ramping', rampDay: 0 })
    expect(effectiveDailyCap({ ...box, warmupStartedAt: started(5) }, healthy, now)).toMatchObject({ cap: 20, state: 'ramping', rampDay: 5 })
    expect(effectiveDailyCap({ ...box, warmupStartedAt: started(10) }, healthy, now)).toMatchObject({ cap: 30, state: 'full' })
    expect(effectiveDailyCap({ ...box, warmupStartedAt: null }, healthy, now)).toMatchObject({ cap: 30, state: 'full', rampDay: 40 })
    expect(effectiveDailyCap({ ...box, dailySendCap: 4 }, healthy, now)).toMatchObject({ cap: 4, state: 'full' })

    expect(effectiveDailyCap({ ...box, warmupScore: 70 }, healthy, now)).toMatchObject({ cap: 5, state: 'slowed', reason: 'warmup_score_dropping' })
    expect(effectiveDailyCap({ ...box, warmupScore: 45 }, healthy, now)).toMatchObject({ cap: 0, state: 'stopped', reason: 'low_warmup_score' })
    expect(effectiveDailyCap(box, { sends7d: 60, bounces7d: 3 }, now)).toMatchObject({ cap: 0, state: 'stopped', reason: 'bounce_spike' })
    expect(effectiveDailyCap(box, { sends7d: 12, bounces7d: 2 }, now)).toMatchObject({ cap: 5, state: 'slowed', reason: 'bounce_warning' })
    expect(effectiveDailyCap(box, { sends7d: 200, bounces7d: 2 }, now)).toMatchObject({ cap: 10, state: 'ramping' })

    expect(effectiveDailyCap({ ...box, status: 'paused' }, healthy, now)).toMatchObject({ cap: 0, reason: 'paused' })
    expect(effectiveDailyCap({ ...box, status: 'warming' }, healthy, now)).toMatchObject({ cap: 0, reason: 'warming' })
    expect(effectiveDailyCap({ ...box, oauthStatus: 'initiated' }, healthy, now)).toMatchObject({ cap: 0, reason: 'not_connected' })
    expect(effectiveDailyCap({ ...box, domainQuarantined: true }, healthy, now)).toMatchObject({ cap: 0, reason: 'domain_quarantined' })
  })

  it('reads a pasted mailbox list and spreads new enrollments by free capacity', () => {
    const parsed = parseMailboxList('Email;Name\nA@x.io;Ann\nb.c@x.io\nnope\na@x.io;Dup\n"d@x.io","Dee",tok,500')
    expect(parsed.entries).toEqual([
      { address: 'a@x.io', senderName: 'Ann' },
      { address: 'b.c@x.io', senderName: 'B C' },
      { address: 'd@x.io', senderName: 'Dee', refreshToken: 'tok', dailySendCap: 200 },
    ])
    expect(parsed.errors).toHaveLength(1)

    const slots = [
      { id: 'a', owner: null, weight: 30, load: 0 },
      { id: 'b', owner: 'p1', weight: 10, load: 0 },
    ]
    const picks: string[] = []
    for (let i = 0; i < 8; i += 1) {
      const s = pickMailbox(slots, null)!
      s.load += 1
      picks.push(s.id)
    }
    expect(picks.filter((p) => p === 'a')).toHaveLength(6)
    expect(picks.filter((p) => p === 'b')).toHaveLength(2)
    expect(pickMailbox(slots, 'p1')?.id).toBe('b')
    expect(pickMailbox([], null)).toBeNull()
  })

  it('uses OS http_api connections for InboxKit, removes inboxkitApiKey, and pauses sync cleanly when unconnected', async () => {
    expect(app.connectors).toContain('http_api')
    expect('inboxkitApiKey' in app.collections.providerConfig.fields).toBe(false)
    expect(app.collections.providerConfig.removed).toContain('inboxkitApiKey')

    const adm = admin()
    await adm.action('configureInboxKit', { inboxkitWorkspaceId: 'ws_os_keys' })

    // Simulate missing/revoked OS connection by rejecting the InboxKit origin
    await adm.http.decide('https://api.inboxkit.com', 'rejected')
    try {
      const disconnected = (await adm.action('setupStatus', {})) as {
        ready: boolean
        missing: string[]
        nextStep: string | null
        inboxkit: {
          origin: string
          baseUrl: string
          testPath: string
          authStyle: string
          originRequested: boolean
          connectionGranted: boolean
          originApproved: boolean
          workspaceIdConfigured: boolean
          nextStep: string | null
        }
      }
      expect(disconnected.inboxkit.origin).toBe('https://api.inboxkit.com')
      expect(disconnected.inboxkit.baseUrl).toBe('https://api.inboxkit.com/v1')
      expect(disconnected.inboxkit.testPath).toBe('/api/workspaces/list')
      expect(disconnected.inboxkit.authStyle).toBe('bearer')
      expect(disconnected.inboxkit.originRequested).toBe(true)
      expect(disconnected.inboxkit.connectionGranted).toBe(false)
      expect(disconnected.inboxkit.originApproved).toBe(false)
      expect(disconnected.inboxkit.workspaceIdConfigured).toBe(true)
      expect(disconnected.inboxkit.nextStep).toMatch(/REST API|key card/i)
      expect(disconnected.inboxkit.nextStep).toMatch(/Bearer/i)
      expect(disconnected.inboxkit.nextStep).toContain('/api/workspaces/list')
      expect(disconnected.inboxkit.nextStep).toMatch(/Admin → Outgoing requests/i)
      expect(disconnected.missing).toContain(disconnected.inboxkit.nextStep)

      await expect(adm.action('syncInboxKitPool', {})).rejects.toThrow(/REST API|key card/i)

      // Scheduled dailyPoolSync skips cleanly when no InboxKit connection is granted
      await adm.triggers.fire('dailyPoolSync')
      await adm.triggers.settle()
    } finally {
      await adm.http.decide('https://api.inboxkit.com', 'approved')
    }

    // Re-approving restores the connection and lets pool sync resume cleanly
    const connected = (await adm.action('setupStatus', {})) as {
      inboxkit: { connectionGranted: boolean; originApproved: boolean; ready: boolean; nextStep: string | null }
    }
    expect(connected.inboxkit.connectionGranted).toBe(true)
    expect(connected.inboxkit.originApproved).toBe(true)
    expect(connected.inboxkit.ready).toBe(true)
    expect(connected.inboxkit.nextStep).toBeNull()

    await adm.http.script(
      inboxkitScript({ workspaces: [{ uid: 'ws_os_keys', name: 'OS Keys' }] }),
      { reset: true },
    )
    const synced = (await adm.action('syncInboxKitPool', {})) as { syncedDomains: number; syncedMailboxes: number }
    expect(synced).toEqual({ syncedDomains: 0, syncedMailboxes: 0 })
  })

  it('selects same-origin InboxKit http_api accounts by full route coverage, specificity and newest timestamp, and pauses with needs_setup on request-time revocation', async () => {
    const routes = inboxkitRequiredPaths('https://api.inboxkit.com/v1')
    expect(routes).toEqual([
      '/v1/api/workspaces/list',
      '/v1/api/domains/list',
      '/v1/api/mailboxes/list',
      '/v1/api/warmup/list',
      '/v1/api/mailboxes/client-id-request/initiate',
    ])

    // 1. Incompatible same-origin connections (narrower than all InboxKit routes, or wrong version) do not qualify.
    const incompatible = [
      { id: 'only-domains', label: 'Domains only', scope: 'workspace' as const, origins: ['https://api.inboxkit.com'], baseUrl: 'https://api.inboxkit.com/v1/api/domains', createdAt: '2026-12-03T10:00:00Z' },
      { id: 'wrong-v2', label: 'V2', scope: 'workspace' as const, origins: ['https://api.inboxkit.com'], baseUrl: 'https://api.inboxkit.com/v2', createdAt: '2026-12-03T11:00:00Z' },
    ]
    expect(selectHttpApiAccount(incompatible, 'https://api.inboxkit.com', routes)).toBeNull()

    // 2. When several qualify, most specific base path wins over root; on tie, newest wins.
    const mixed = [
      ...incompatible,
      { id: 'root-newer', label: 'Root', scope: 'workspace' as const, origins: ['https://api.inboxkit.com'], baseUrl: 'https://api.inboxkit.com', createdAt: '2026-12-03T12:00:00Z' },
      { id: 'v1-older', label: 'V1 old', scope: 'workspace' as const, origins: ['https://api.inboxkit.com'], baseUrl: 'https://api.inboxkit.com/v1', createdAt: '2026-12-03T09:00:00Z' },
      { id: 'v1-newer', label: 'V1 new', scope: 'workspace' as const, origins: ['https://api.inboxkit.com'], baseUrl: 'https://api.inboxkit.com/v1', createdAt: '2026-12-03T11:30:00Z' },
    ]
    expect(selectHttpApiAccount(mixed, 'https://api.inboxkit.com', routes)?.id).toBe('v1-newer')

    // 3. Setup status uses the exact same selection function and tells which base URL to use when none qualifies.
    const cfg = { id: 'cfg_1', scope: 'workspace', inboxkitBaseUrl: 'https://api.inboxkit.com/v1', inboxkitWorkspaceId: 'ws_1' }
    const makeMockCtx = (accounts: typeof mixed, requestImpl: () => Promise<unknown>) =>
      ({
        db: {
          collection: (name: string) => ({
            list: async () => (name === 'providerConfig' ? [cfg] : []),
          }),
        },
        http: {
          origins: {
            list: async () => [{ origin: 'https://api.inboxkit.com', status: 'approved' }],
          },
        },
        connectors: {
          accounts: async () => accounts,
          request: requestImpl,
        },
      }) as unknown as Parameters<typeof readInboxKitStatus>[0]

    const mismatched = await readInboxKitStatus(makeMockCtx(incompatible, async () => ({ status: 200, body: '{}' })))
    expect(mismatched.accountId).toBeNull()
    expect(mismatched.status.connectionGranted).toBe(false)
    expect(mismatched.status.ready).toBe(false)
    expect(mismatched.status.nextStep).toContain('https://api.inboxkit.com/v1')

    // 4. Grant revoked between check and request (conflict / forbidden) pauses syncPoolIfConnected with needs_setup (no rethrow, no loop).
    let requestsSent = 0
    for (const err of [
      new OpenBaseError(409, 'conflict', 'Grant was revoked'),
      new OpenBaseError(403, 'forbidden', 'Grant is read-only'),
    ]) {
      requestsSent = 0
      const revoked = await syncPoolIfConnected(
        makeMockCtx(mixed, async () => {
          requestsSent += 1
          throw err
        }),
      )
      expect(revoked.status).toBe('needs_setup')
      expect(revoked.status === 'needs_setup' && revoked.reason).toBe('not_connected')
      expect(revoked.status === 'needs_setup' && revoked.nextStep).toContain('https://api.inboxkit.com/v1')
      expect(requestsSent).toBeLessThanOrEqual(2)
    }
  })

  it('[S20] previews grounded sample emails for real leads without creating sequences, enrollments, proposals or sending mail', async () => {
    const adm = admin()
    const op = operator()

    const beforeSeqs = (await adm.collection('sequences').list({ limit: 200 })).length
    const beforeEnrs = (await adm.collection('enrollments').list({ limit: 200 })).length
    const beforeFacts = (await adm.collection('draftFacts').list({ limit: 200 })).length
    const beforeLogs = (await adm.collection('sendLog').list({ limit: 200 })).length

    const MARKET_PREVIEW_ID = '91111111-1111-4111-8111-111111111111'
    const MARKET_OTHER_ID = '92222222-2222-4222-8222-222222222222'
    const MSG_PREVIEW_ID = '93333333-3333-4333-8333-333333333333'
    const ACC_PREVIEW_ID = '94444444-4444-4444-8444-444444444444'
    const LEAD_PREVIEW_ID = '95555555-5555-4555-8555-555555555555'
    const LEAD_OTHER_ID = '96666666-6666-4666-8666-666666666666'

    const markets = await fakeHolder('market@1', {
      name: 'Playbooks',
      records: [
        {
          id: MARKET_PREVIEW_ID,
          name: 'US-OUTREACH',
          code: 'US-OUTREACH',
          language: 'en',
          timeZone: 'America/New_York',
          contactBasis: 'opt_out',
          postalAddress: '100 Main St, Austin, TX 78701',
        },
        {
          id: MARKET_OTHER_ID,
          name: 'DACH',
          code: 'DE',
          language: 'de',
          timeZone: 'Europe/Berlin',
          contactBasis: 'consent_required',
        },
      ],
      answers: {
        getBriefing: {
          result: {
            id: `market@1:00000000-0000-4000-8000-000000000000:${MARKET_PREVIEW_ID}`,
            code: 'US-OUTREACH',
            name: 'US-OUTREACH',
            language: 'en',
            productName: 'OpenBase.one',
            productProfileStatus: 'ready',
            productProfile: 'Company operating system where domain experts own their software.',
            facts: [],
            lessons: [],
          },
        },
      },
    })
    // Re-seed briefing with the actual fake holder ref for market@1.
    await fakeHolder('market@1', {
      name: 'Playbooks',
      records: [
        {
          id: MARKET_PREVIEW_ID,
          name: 'US-OUTREACH',
          code: 'US-OUTREACH',
          language: 'en',
          timeZone: 'America/New_York',
          contactBasis: 'opt_out',
          postalAddress: '100 Main St, Austin, TX 78701',
        },
        {
          id: MARKET_OTHER_ID,
          name: 'DACH',
          code: 'DE',
          language: 'de',
          timeZone: 'Europe/Berlin',
          contactBasis: 'consent_required',
        },
      ],
      answers: marketBriefingAnswer(markets.refs[0]!, 'US-OUTREACH', 'US-OUTREACH', 'en'),
    })

    const messages = await fakeHolder('message@1', {
      name: 'Playbooks',
      records: [
        {
          id: MSG_PREVIEW_ID,
          market: markets.refs[0],
          name: 'Own your software, not more seats',
          hypothesis: 'Operations leaders are tired of paying per-seat SaaS taxes for rigid tools.',
          claims: 'Build internal apps in hours with tenant isolation built in.',
        },
      ],
    })

    const accounts = await fakeHolder('account@1', {
      name: 'Pipeline',
      records: [
        {
          id: ACC_PREVIEW_ID,
          name: 'Cascade Freight',
          domain: 'cascadefreight.example',
          market: markets.refs[0],
          summary: 'Regional multi-branch logistics operator.',
        },
      ],
    })

    const leads = await fakeHolder('lead@1', {
      name: 'Pipeline',
      records: [
        {
          id: LEAD_PREVIEW_ID,
          email: 'morgan@cascadefreight.example',
          name: 'Morgan Shaw',
          account: accounts.refs[0],
          market: markets.refs[0],
          jobTitle: 'VP Operations',
          role: 'decision_maker',
          basis: 'opt_out',
          suppressionState: 'active',
        },
        {
          id: LEAD_OTHER_ID,
          email: 'klaus@beispiel.example',
          name: 'Klaus Weber',
          market: markets.refs[1],
          basis: 'consent',
          suppressionState: 'active',
        },
      ],
      answers: {
        dossier: { result: { id: `lead@1:${accounts.holder.app}:${LEAD_PREVIEW_ID}`, facts: [SAMPLE_DOSSIER_FACT] } },
      },
    })
    // Re-seed lead@1 dossier answer with the actual lead ref.
    await fakeHolder('lead@1', {
      name: 'Pipeline',
      records: [
        {
          id: LEAD_PREVIEW_ID,
          email: 'morgan@cascadefreight.example',
          name: 'Morgan Shaw',
          account: accounts.refs[0],
          market: markets.refs[0],
          jobTitle: 'VP Operations',
          role: 'decision_maker',
          basis: 'opt_out',
          suppressionState: 'active',
        },
        {
          id: LEAD_OTHER_ID,
          email: 'klaus@beispiel.example',
          name: 'Klaus Weber',
          market: markets.refs[1],
          basis: 'consent',
          suppressionState: 'active',
        },
      ],
      answers: baseLeadAnswers('unused-preview-prop', leads.refs[0]!),
    })

    await adm.ai.script(
      [
        {
          text: JSON.stringify({
            subject: 'Owning your ops software at Cascade Freight',
            body: 'Hi Morgan,\n\nSaw Cascade Freight runs multi-branch regional operations across North America. Instead of adding more per-seat tools, teams are running their own internal apps on one platform.\n\nWorth a quick look next week?',
            rationale: 'Grounded in multi-branch regional operations fact [F1].',
            usedFactIndices: [1],
          }),
        },
        {
          text: JSON.stringify({
            subject: 'Quick follow-up for Cascade Freight',
            body: 'Hi Morgan,\n\nWanted to share one concrete example of how ops teams replace scattered spreadsheets without per-seat licenses. Open to a 10-minute walkthrough?',
            rationale: 'Concise step 2 follow-up.',
            usedFactIndices: [],
          }),
        },
        {
          text: JSON.stringify({
            noFit: true,
            noFitReason: 'Company falls outside confirmed ICP.',
          }),
        },
      ],
      { reset: true },
    )

    // 1. Step 1 preview before any sequence is created.
    const step1 = (await op.action('previewDraft', {
      leadRef: leads.refs[0],
      market: markets.refs[0],
      message: messages.refs[0],
      stepBriefs: 'Step 1: short, plain-text opener under 110 words.',
      stepCount: 3,
      senderName: 'Alex Morgan',
    })) as {
      preview: boolean
      saved: boolean
      noFit: boolean
      step: number
      stepCount: number
      recipient: { ref: string; name: string; email: string | null; company: string | null }
      market: string
      angle: string | null
      subject: string
      body: string
      usedFacts: Array<{ kind: string; text: string }>
      dossierFactsAvailable: number
    }

    expect(step1.preview).toBe(true)
    expect(step1.saved).toBe(false)
    expect(step1.noFit).toBe(false)
    expect(step1.step).toBe(1)
    expect(step1.stepCount).toBe(3)
    expect(step1.recipient).toEqual({
      ref: leads.refs[0],
      name: 'Morgan Shaw',
      email: 'morgan@cascadefreight.example',
      company: 'Cascade Freight',
    })
    expect(step1.market).toBe('US-OUTREACH')
    expect(step1.angle).toBe('Own your software, not more seats')
    expect(step1.subject).toBe('Owning your ops software at Cascade Freight')
    expect(step1.body).toContain('Hi Morgan,')
    expect(step1.body).toContain('100 Main St, Austin, TX 78701')
    expect(step1.body).toContain('unsubscribe')
    expect(step1.usedFacts).toHaveLength(1)
    expect(step1.usedFacts[0]?.text).toBe(SAMPLE_DOSSIER_FACT.text)
    expect(step1.dossierFactsAvailable).toBe(1)

    // 2. Step 2 follow-up preview.
    const step2 = (await op.action('previewDraft', {
      leadRef: leads.refs[0],
      market: markets.refs[0],
      message: messages.refs[0],
      stepBriefs: 'Step 2: brief follow-up with a new angle.',
      step: 2,
      stepCount: 3,
    })) as { preview: boolean; saved: boolean; noFit: boolean; step: number; subject: string }
    expect(step2.preview).toBe(true)
    expect(step2.saved).toBe(false)
    expect(step2.noFit).toBe(false)
    expect(step2.step).toBe(2)
    expect(step2.subject).toBe('Quick follow-up for Cascade Freight')

    // 3. No-fit preview returns cleanly without throwing or writing.
    const noFit = (await op.action('previewDraft', {
      leadRef: leads.refs[0],
      market: markets.refs[0],
      stepBriefs: 'Step 1: concise opener.',
    })) as { preview: boolean; saved: boolean; noFit: boolean; reason: string }
    expect(noFit.preview).toBe(true)
    expect(noFit.saved).toBe(false)
    expect(noFit.noFit).toBe(true)
    expect(noFit.reason).toContain('ICP')

    // 4. Refuses lead from another market and missing required inputs when sequence is omitted.
    await expect(
      op.action('previewDraft', {
        leadRef: leads.refs[1],
        market: markets.refs[0],
        stepBriefs: 'Step 1',
      }),
    ).rejects.toThrow(/different market/i)
    await expect(op.action('previewDraft', { leadRef: leads.refs[0] })).rejects.toThrow(/market/i)

    // 5. Verify zero side effects in Outreach collections.
    expect((await adm.collection('sequences').list({ limit: 200 })).length).toBe(beforeSeqs)
    expect((await adm.collection('enrollments').list({ limit: 200 })).length).toBe(beforeEnrs)
    expect((await adm.collection('draftFacts').list({ limit: 200 })).length).toBe(beforeFacts)
    expect((await adm.collection('sendLog').list({ limit: 200 })).length).toBe(beforeLogs)
  })
})

describe('InboxKit real API contract, workspace resolution, paging, warmup gates and OAuth', () => {
  type RecordedRequest = {
    method: string
    url: string
    headers?: Record<string, string>
    body?: string
  }

  function makeRecordingCtx(opts: {
    workspaceId?: string | null
    handler: (req: RecordedRequest) => { status: number; body: string }
    initialMailboxes?: Array<Record<string, unknown>>
    initialDomains?: Array<Record<string, unknown>>
  }) {
    const requests: RecordedRequest[] = []
    const configs: Array<Record<string, unknown>> = [
      {
        id: 'cfg_1',
        scope: 'workspace',
        inboxkitBaseUrl: 'https://api.inboxkit.com/v1',
        inboxkitWorkspaceId: opts.workspaceId ?? null,
        eventsHookUrl: 'https://app.example/_hooks/ik',
      },
    ]
    const domains: Array<Record<string, unknown>> = [...(opts.initialDomains ?? [])]
    const mailboxes: Array<Record<string, unknown>> = [...(opts.initialMailboxes ?? [])]
    const transitions: Array<{ collection: string; id: string; action: string }> = []
    let seq = 1

    const makeCollection = (name: string, rows: Array<Record<string, unknown>>) => ({
      list: async (query?: { where?: Record<string, unknown> }) => {
        if (!query?.where) return [...rows]
        return rows.filter((r) => Object.entries(query.where!).every(([k, v]) => r[k] === v))
      },
      insert: async (data: Record<string, unknown>) => {
        const rec = { id: `${name}_${seq++}`, ...data }
        rows.push(rec)
        return rec
      },
      update: async (id: string, data: Record<string, unknown>) => {
        const rec = rows.find((r) => r.id === id)
        if (!rec) throw new Error(`${name} ${id} not found`)
        Object.assign(rec, data)
        return rec
      },
      transition: async (id: string, action: string) => {
        transitions.push({ collection: name, id, action })
        const rec = rows.find((r) => r.id === id)
        if (rec) {
          if (action === 'activateDomain') rec.status = 'ready'
          if (action === 'startDomainWarmup') rec.status = 'warming'
          if (action === 'activateMailbox') rec.status = 'active'
          if (action === 'pauseMailbox') rec.status = 'paused'
        }
        return rec
      },
    })

    const ctx = {
      db: {
        collection: (name: string) => {
          if (name === 'providerConfig') return makeCollection(name, configs)
          if (name === 'domains') return makeCollection(name, domains)
          if (name === 'mailboxes') return makeCollection(name, mailboxes)
          return makeCollection(name, [])
        },
      },
      http: {
        origins: {
          list: async () => [{ origin: 'https://api.inboxkit.com', status: 'approved' }],
        },
      },
      connectors: {
        accounts: async () => [
          {
            id: 'ik_acc_1',
            label: 'InboxKit',
            scope: 'workspace' as const,
            origins: ['https://api.inboxkit.com'],
            baseUrl: 'https://api.inboxkit.com/v1',
            createdAt: '2026-12-03T10:00:00Z',
          },
        ],
        request: async (req: RecordedRequest) => {
          requests.push(req)
          return opts.handler(req)
        },
      },
      timers: {
        set: async () => null,
      },
    } as unknown as Parameters<typeof syncPool>[0]

    return { ctx, requests, configs, domains, mailboxes, transitions }
  }

  it('replaces a placeholder workspace ID, sends POST + X-Workspace-Id + paged bodies across 2 pages, and handles multi-workspace, empty-workspace, 401 and warmup errors', async () => {
    // 1. Placeholder 'lookup-pending' healed to single workspace + 2-page pagination with exact POST/body/header assertions.
    const paged = makeRecordingCtx({
      workspaceId: 'lookup-pending',
      handler: (req) => {
        if (req.url.endsWith('/api/workspaces/list')) {
          return { status: 200, body: JSON.stringify({ error: false, workspaces: [{ uid: 'ws_real_1', name: 'Main Team' }] }) }
        }
        const body = req.body ? (JSON.parse(req.body) as { page?: number; limit?: number }) : {}
        if (req.url.endsWith('/api/domains/list')) {
          if (body.page === 1) {
            return {
              status: 200,
              body: JSON.stringify({
                error: false,
                domains: [
                  { uid: 'd_p1', name: 'page-one.io', status: 'active' },
                  { uid: 'd_cart', name: 'unpaid-cart.io', status: 'cart' },
                ],
                total: 3,
                pages: 2,
                current_page: 1,
                limit: 2,
              }),
            }
          }
          return {
            status: 200,
            body: JSON.stringify({
              error: false,
              domains: [{ uid: 'd_p2', name: 'page-two.io', status: 'dns_setup_pending' }],
              total: 3,
              pages: 2,
              current_page: 2,
              limit: 2,
            }),
          }
        }
        if (req.url.endsWith('/api/mailboxes/list')) {
          if (body.page === 1) {
            return {
              status: 200,
              body: JSON.stringify({
                error: false,
                mailboxes: [
                  { uid: 'm_p1', domain_name: 'page-one.io', username: 'alice', first_name: 'Alice', last_name: 'One', platform: 'GOOGLE', status: 'active' },
                ],
                total: 2,
                pages: 2,
                current_page: 1,
                limit: 1,
              }),
            }
          }
          return {
            status: 200,
            body: JSON.stringify({
              error: false,
              mailboxes: [
                { uid: 'm_p2', domain_name: 'page-two.io', username: 'bob', first_name: 'Bob', last_name: 'Two', platform: 'MICROSOFT', status: 'active' },
              ],
              total: 2,
              pages: 2,
              current_page: 2,
              limit: 1,
            }),
          }
        }
        if (req.url.endsWith('/api/warmup/list')) {
          return {
            status: 200,
            body: JSON.stringify({
              error: false,
              subscriptions: [
                { status: 'active', mailbox_email: 'alice@page-one.io', cached_stats: { health_score: 88, warmup_day: 14 } },
              ],
              total: 1,
              pages: 1,
              current_page: 1,
              limit: 100,
            }),
          }
        }
        return { status: 404, body: '{}' }
      },
    })

    const synced = await syncPool(paged.ctx)
    expect(synced).toEqual({ syncedDomains: 2, syncedMailboxes: 2 })
    expect(paged.configs[0]?.inboxkitWorkspaceId).toBe('ws_real_1')

    const wsReq = paged.requests.find((r) => r.url.endsWith('/api/workspaces/list'))!
    expect(wsReq.method).toBe('GET')
    expect(wsReq.headers?.['X-Workspace-Id']).toBeUndefined()

    const domReqs = paged.requests.filter((r) => r.url.endsWith('/api/domains/list'))
    expect(domReqs).toHaveLength(2)
    expect(domReqs[0]!.method).toBe('POST')
    expect(domReqs[0]!.headers?.['X-Workspace-Id']).toBe('ws_real_1')
    expect(JSON.parse(domReqs[0]!.body!)).toEqual({ page: 1, limit: 100 })
    expect(JSON.parse(domReqs[1]!.body!)).toEqual({ page: 2, limit: 100 })

    const mbxReqs = paged.requests.filter((r) => r.url.endsWith('/api/mailboxes/list'))
    expect(mbxReqs).toHaveLength(2)
    expect(mbxReqs.every((r) => r.method === 'POST' && r.headers?.['X-Workspace-Id'] === 'ws_real_1')).toBe(true)
    expect(JSON.parse(mbxReqs[0]!.body!)).toEqual({ page: 1, limit: 100 })
    expect(JSON.parse(mbxReqs[1]!.body!)).toEqual({ page: 2, limit: 100 })

    const warmupReq = paged.requests.find((r) => r.url.endsWith('/api/warmup/list'))!
    expect(warmupReq.method).toBe('POST')
    expect(warmupReq.headers?.['X-Workspace-Id']).toBe('ws_real_1')
    expect(JSON.parse(warmupReq.body!)).toEqual({ page: 1, limit: 100 })

    expect(paged.domains.map((d) => d.hostname)).toEqual(['page-one.io', 'page-two.io'])
    expect(paged.domains.find((d) => d.hostname === 'page-two.io')?.provider).toBe('MICROSOFT')
    expect(paged.mailboxes.find((m) => m.address === 'alice@page-one.io')?.status).toBe('active')
    expect(paged.mailboxes.find((m) => m.address === 'bob@page-two.io')?.status).toBe('warming')
    expect(paged.mailboxes.find((m) => m.address === 'bob@page-two.io')?.warmupScore).toBeNull()

    // 2. Several workspaces and no matching stored ID -> choose_workspace (and needs_setup in daily sync).
    const multi = makeRecordingCtx({
      workspaceId: null,
      handler: () => ({
        status: 200,
        body: JSON.stringify({
          error: false,
          workspaces: [
            { uid: 'ws_alpha', name: 'Alpha Sales' },
            { uid: 'ws_beta', name: 'Beta Growth' },
          ],
        }),
      }),
    })
    await expect(syncPool(multi.ctx)).rejects.toMatchObject({
      status: 400,
      code: 'choose_workspace',
      message: expect.stringMatching(/Alpha Sales.*ws_alpha.*Beta Growth.*ws_beta.*configureInboxKit/s),
    })
    const dailyMulti = await syncPoolIfConnected(multi.ctx)
    expect(dailyMulti).toMatchObject({ status: 'needs_setup', reason: 'choose_workspace' })

    // 3. Zero workspaces -> clear error and needs_setup in daily sync.
    const emptyWs = makeRecordingCtx({
      workspaceId: null,
      handler: () => ({ status: 200, body: JSON.stringify({ error: false, workspaces: [] }) }),
    })
    await expect(syncPool(emptyWs.ctx)).rejects.toMatchObject({ status: 400, code: 'no_workspace' })
    expect(await syncPoolIfConnected(emptyWs.ctx)).toMatchObject({ status: 'needs_setup', reason: 'no_workspace' })

    // 4. 401 from InboxKit -> refuses key and tells to connect again; daily sync returns needs_setup.
    const unauth = makeRecordingCtx({
      workspaceId: 'ws_1',
      handler: () => ({ status: 401, body: JSON.stringify({ error: true, message: 'Unauthorized' }) }),
    })
    await expect(syncPool(unauth.ctx)).rejects.toThrow(/InboxKit refused the API key.*connect/i)
    expect(await syncPoolIfConnected(unauth.ctx)).toMatchObject({ status: 'needs_setup', reason: 'inboxkit_unauthorized' })

    // 5. Warm-up list failure (500) does not stop sync and preserves existing warmupScore.
    const warmupFail = makeRecordingCtx({
      workspaceId: 'ws_w500',
      initialDomains: [{ id: 'dom_keep', hostname: 'keep-score.io', provider: 'GOOGLE', status: 'ready' }],
      initialMailboxes: [
        {
          id: 'mbx_keep',
          address: 'keep@keep-score.io',
          senderName: 'Keep Score',
          domain: 'dom_keep',
          provider: 'GOOGLE',
          inboxkitMailboxId: 'mb_keep',
          dailySendCap: 25,
          warmupScore: 84,
          status: 'active',
        },
      ],
      handler: (req) => {
        if (req.url.endsWith('/api/workspaces/list')) {
          return { status: 200, body: JSON.stringify({ workspaces: [{ uid: 'ws_w500', name: 'W500' }] }) }
        }
        if (req.url.endsWith('/api/domains/list')) {
          return { status: 200, body: JSON.stringify({ domains: [{ uid: 'd_k', name: 'keep-score.io', status: 'active' }], pages: 1, limit: 100 }) }
        }
        if (req.url.endsWith('/api/mailboxes/list')) {
          return {
            status: 200,
            body: JSON.stringify({
              mailboxes: [{ uid: 'mb_keep', domain_name: 'keep-score.io', username: 'keep', first_name: 'Keep', last_name: 'Score', platform: 'GOOGLE', status: 'active' }],
              pages: 1,
              limit: 100,
            }),
          }
        }
        return { status: 500, body: JSON.stringify({ error: true, message: 'Warmup service down' }) }
      },
    })
    expect(await syncPool(warmupFail.ctx)).toEqual({ syncedDomains: 1, syncedMailboxes: 1 })
    expect(warmupFail.mailboxes[0]?.warmupScore).toBe(84)
  })

  it('sends the real Google and Microsoft/Azure client-id-request bodies and treats already-in-progress 400/409 as initiated', async () => {
    const rec = makeRecordingCtx({
      workspaceId: 'ws_oauth',
      handler: () => ({ status: 200, body: JSON.stringify({ error: false, data: { uid: 'req_1', status: 'queued' } }) }),
    })

    const googleOk = await initiateInboxKitClientIdRequest(rec.ctx, {
      workspaceId: 'ws_oauth',
      domain: 'g-domain.io',
      provider: 'GOOGLE',
      clientId: '12345.apps.googleusercontent.com',
    })
    expect(googleOk).toBe(true)
    expect(rec.requests[0]!.method).toBe('POST')
    expect(rec.requests[0]!.url).toBe('https://api.inboxkit.com/v1/api/mailboxes/client-id-request/initiate')
    expect(rec.requests[0]!.headers?.['X-Workspace-Id']).toBe('ws_oauth')
    expect(JSON.parse(rec.requests[0]!.body!)).toEqual({
      domain: 'g-domain.io',
      client_id: '12345.apps.googleusercontent.com',
    })

    const msOk = await initiateInboxKitClientIdRequest(rec.ctx, {
      workspaceId: 'ws_oauth',
      domain: 'ms-domain.io',
      provider: 'MICROSOFT',
      clientId: '11111111-2222-4333-8444-555555555555',
    })
    expect(msOk).toBe(true)
    expect(rec.requests[1]!.method).toBe('POST')
    expect(rec.requests[1]!.url).toBe('https://api.inboxkit.com/v1/api/mailboxes/client-id-request/initiate')
    expect(rec.requests[1]!.headers?.['X-Workspace-Id']).toBe('ws_oauth')
    expect(JSON.parse(rec.requests[1]!.body!)).toEqual({
      domain: 'ms-domain.io',
      client_id: '11111111-2222-4333-8444-555555555555',
      platform: 'MICROSOFT',
      scopes: ['Mail.Send', 'Mail.ReadWrite', 'offline_access'],
    })

    // 409 or 400 saying a request already exists / is in progress counts as initiated.
    for (const resp of [
      { status: 409, body: JSON.stringify({ error: true, message: 'A client ID request for this domain is already in progress' }) },
      { status: 400, body: JSON.stringify({ error: true, message: 'Client ID request already exists for ms-domain.io' }) },
    ]) {
      const dup = makeRecordingCtx({ workspaceId: 'ws_oauth', handler: () => resp })
      expect(
        await initiateInboxKitClientIdRequest(dup.ctx, {
          workspaceId: 'ws_oauth',
          domain: 'ms-domain.io',
          provider: 'GOOGLE',
          clientId: '12345.apps.googleusercontent.com',
        }),
      ).toBe(true)
    }
  })

  it('enforces warmup day >= 14 and score >= 80, skips unknown cancelled mailboxes, pauses known cancelled mailboxes, heals placeholder workspace ID, and never calls InboxKit for hand-pasted mailboxes', async () => {
    const adm = admin()
    const op = operator()

    // Save placeholder workspace ID, then call configureInboxKit({}) without workspace ID -> keeps stored value until sync heals it.
    await adm.action('configureInboxKit', { inboxkitWorkspaceId: 'lookup-pending' })
    await adm.action('configureInboxKit', {})
    const [beforeCfg] = await adm.collection('providerConfig').list({ where: { scope: 'workspace' }, limit: 1 })
    expect(beforeCfg?.inboxkitWorkspaceId).toBe('lookup-pending')
    await approveAllOrigins(adm)

    await adm.http.script(
      inboxkitScript({
        workspaces: [{ uid: 'ws_healed_1', name: 'Healed Workspace' }],
        domains: [
          { uid: 'd_warm', name: 'warmup-gate.io', status: 'active' },
          { uid: 'd_skip_1', name: 'refunded-dom.io', status: 'refunded' },
          { uid: 'd_skip_2', name: 'not-conn-dom.io', status: 'not_connected' },
        ],
        mailboxes: [
          { uid: 'm_none', domain_name: 'warmup-gate.io', username: 'prewarmed', first_name: 'Pre', last_name: 'Warmed', platform: 'GOOGLE', status: 'active' },
          { uid: 'm_early', domain_name: 'warmup-gate.io', username: 'day5', first_name: 'Day', last_name: 'Five', platform: 'GOOGLE', status: 'active' },
          { uid: 'm_ready', domain_name: 'warmup-gate.io', username: 'day14', first_name: 'Day', last_name: 'Fourteen', platform: 'GOOGLE', status: 'active' },
          { uid: 'm_skip', domain_name: 'warmup-gate.io', username: 'ghost', first_name: 'Ghost', last_name: 'Cancelled', platform: 'GOOGLE', status: 'cancelled' },
        ],
        warmup: [
          { status: 'active', mailbox_email: 'day5@warmup-gate.io', cached_stats: { health_score: 95, warmup_day: 5 } },
          { status: 'active', mailbox_email: 'day14@warmup-gate.io', cached_stats: { health_score: 80, warmup_day: 14 } },
          { status: 'active', mailbox_email: 'external@not-in-pool.io', cached_stats: { health_score: 99, warmup_day: 30 } },
        ],
      }),
      { reset: true },
    )

    const first = (await adm.action('syncInboxKitPool', {})) as { syncedDomains: number; syncedMailboxes: number }
    expect(first).toEqual({ syncedDomains: 1, syncedMailboxes: 3 })

    const [healedCfg] = await adm.collection('providerConfig').list({ where: { scope: 'workspace' }, limit: 1 })
    expect(healedCfg?.inboxkitWorkspaceId).toBe('ws_healed_1')

    const doms = await op.collection('domains').list({ where: { hostname: { in: ['warmup-gate.io', 'refunded-dom.io', 'not-conn-dom.io'] } } })
    expect(doms.map((d) => d.hostname)).toEqual(['warmup-gate.io'])

    const pool = await adm.collection('mailboxes').list({
      where: {
        address: {
          in: [
            'prewarmed@warmup-gate.io',
            'day5@warmup-gate.io',
            'day14@warmup-gate.io',
            'ghost@warmup-gate.io',
            'external@not-in-pool.io',
          ],
        },
      },
    })
    const prewarmed = pool.find((m) => m.address === 'prewarmed@warmup-gate.io')!
    const day5 = pool.find((m) => m.address === 'day5@warmup-gate.io')!
    const day14 = pool.find((m) => m.address === 'day14@warmup-gate.io')!
    expect(prewarmed.warmupScore ?? null).toBeNull()
    expect(prewarmed.status).toBe('warming')
    expect(day5.warmupScore).toBe(95)
    expect(day5.status).toBe('warming')
    expect(day14.warmupScore).toBe(80)
    expect(day14.status).toBe('active')
    expect(pool.some((m) => m.address === 'ghost@warmup-gate.io')).toBe(false)
    expect(pool.some((m) => m.address === 'external@not-in-pool.io')).toBe(false)

    // Known active mailbox reported as cancelled on the next sync transitions to paused with a short lastError.
    await adm.http.script(
      inboxkitScript({
        workspaces: [{ uid: 'ws_healed_1', name: 'Healed Workspace' }],
        domains: [{ uid: 'd_warm', name: 'warmup-gate.io', status: 'active' }],
        mailboxes: [
          { uid: 'm_ready', domain_name: 'warmup-gate.io', username: 'day14', first_name: 'Day', last_name: 'Fourteen', platform: 'GOOGLE', status: 'cancelled' },
        ],
        warmup: [],
      }),
      { reset: true },
    )
    await adm.action('syncInboxKitPool', {})
    const paused = await adm.collection('mailboxes').get(day14.id)
    expect(paused?.status).toBe('paused')
    expect(paused?.lastError).toMatch(/cancelled/i)

    // Failing InboxKit OAuth initiation rejects BEFORE storing credentials and truncates upstream message to <= 200 chars.
    const longReason = `client_id invalid: ${'x'.repeat(260)}`
    await adm.http.script(
      [{ match: '/api/mailboxes/client-id-request/initiate', status: 400, body: JSON.stringify({ error: true, message: longReason }) }],
      { reset: true },
    )
    await expect(
      adm.action('initiateMailboxOAuth', {
        mailbox: prewarmed.id,
        oauthClientId: 'bad-client-id',
        oauthRefreshToken: 'should-not-store',
      }),
    ).rejects.toThrow(/400: client_id invalid:/)
    const untouched = await adm.collection('mailboxes').get(prewarmed.id)
    expect(untouched?.oauthStatus).toBe('unconfigured')
    expect(untouched?.oauthClientId ?? null).toBeNull()
    expect(untouched?.oauthRefreshToken ?? null).toBeNull()

    // Hand-pasted mailbox (no inboxkitMailboxId) NEVER calls InboxKit during initiateMailboxOAuth.
    await adm.action('addMailboxes', {
      list: 'pasted-only@manual-send.io, Pasted Only',
      provider: 'GOOGLE',
      startSending: false,
    })
    const [pastedBox] = await adm.collection('mailboxes').list({ where: { address: 'pasted-only@manual-send.io' }, limit: 1 })
    expect(pastedBox?.inboxkitMailboxId ?? null).toBeNull()
    // Script a 500 on client-id-request: if Outreach called InboxKit, this would throw.
    await adm.http.script(
      [{ match: '/api/mailboxes/client-id-request/initiate', status: 500, body: JSON.stringify({ error: true, message: 'must not be called' }) }],
      { reset: true },
    )
    const manualOAuth = await adm.action('initiateMailboxOAuth', {
      mailbox: pastedBox!.id,
      oauthClientId: 'manual-google-client.apps.googleusercontent.com',
      oauthRefreshToken: '1//manual-token',
    })
    expect(manualOAuth).toEqual({
      mailboxId: pastedBox!.id,
      oauthStatus: 'connected',
      initiatedViaInboxKit: false,
    })
  })
})
