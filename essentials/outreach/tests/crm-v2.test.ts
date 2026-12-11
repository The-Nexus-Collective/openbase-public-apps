import { OpenBaseError } from '@openbase/app-sdk/server'
import { createApiTestClient, createTestClient, fakeHolder, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import app from '../openbase.app'
import { erasePersonCopies, reconcileErasedPeople, reconcileStoredRefs } from '../server/crm-migration'
import { DEFAULT_DEAL_PIPELINES, fakeDealV2, fakeOrgAndTarget, fakePeopleAndLeads, settle, TEST_MS } from './helpers'

vi.setConfig({ testTimeout: TEST_MS, hookTimeout: TEST_MS })

const admin = () => createTestClient(app, { as: 'admin' })
const operator = () => createTestClient(app, { as: 'manager' })
type Client = ReturnType<typeof admin>

const cleanups: Array<() => Promise<unknown>> = []
let sharedMailboxId = ''
let unsubscribeHookUrl = ''
const SHARED_MAILBOX_ADDRESS = 'v2-shared@outreach-v2.io'

const SAMPLE_DOSSIER_FACT = {
  kind: 'specific',
  text: 'Opened two new fulfillment hubs in Q4.',
  sourceUrl: 'https://v2-prospect.example/news/hubs',
  confidence: 0.92,
  collectedBy: 'signals-llm',
  collectedAt: '2026-12-01T10:00:00Z',
}

async function isolatePool(adm: Client, keep: string[]) {
  for (const m of await adm.collection('mailboxes').list({ where: { status: 'active' }, limit: 200 })) {
    if (!keep.includes(m.address)) await adm.collection('mailboxes').transition(m.id, 'pauseMailbox')
  }
  for (const s of await adm.collection('sequences').list({ where: { status: 'active' }, limit: 200 })) {
    await adm.collection('sequences').transition(s.id, 'pauseSequence')
  }
}

beforeAll(async () => {
  const adm = admin()
  await adm.assignRole('operator', TEST_PEOPLE.manager.id)
  await isolatePool(adm, [])
  await adm.http.script([], { reset: true })
  const cfg = (await adm.action('configureInboxKit', { inboxkitWorkspaceId: 'ws_v2_test' })) as {
    unsubscribeHookUrl: string
  }
  unsubscribeHookUrl = cfg.unsubscribeHookUrl
  await adm.action('addMailboxes', {
    list: `${SHARED_MAILBOX_ADDRESS}, V2 Sender, 1//tok-${SHARED_MAILBOX_ADDRESS}, 30`,
    provider: 'GOOGLE',
    oauthClientId: 'gid-v2',
    oauthClientSecret: 'gsec-v2',
    dailySendCap: 30,
    startSending: true,
  })
  await adm.http.decide('https://api.inboxkit.com', 'approved')
  await adm.http.decide('https://oauth2.googleapis.com', 'approved')
  await adm.http.decide('https://gmail.googleapis.com', 'approved')
  await settle()
  const [mbx] = await adm.collection('mailboxes').list({ where: { address: SHARED_MAILBOX_ADDRESS }, limit: 1 })
  sharedMailboxId = mbx!.id
})

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!
    await fn().catch(() => null)
  }
})

afterAll(async () => {
  await isolatePool(admin(), [])
  await settle()
})

describe('ADR 0095 OpenCRM + Pipeline v2 migration', () => {
  it('[S23] writes only new ref fields on enroll and sendLog and resolves recordEnrollmentsView for person@1 and organization@1', async () => {
    const adm = admin()
    const op = operator()

    const mId = 'd1000000-0000-4000-8000-000000000001'
    const orgId = 'd1000000-0000-4000-8000-000000000002'
    const leadId = 'd1000000-0000-4000-8000-000000000003'
    const personId = 'd1000000-0000-4000-8000-000000000004'

    const markets = await fakeHolder(
      'market@1',
      {
        records: [{ id: mId, code: 'US-V2', name: 'US V2', language: 'en', contactBasis: 'opt_out', postalAddress: '10 V2 St, Austin, TX' }],
        answers: {
          getBriefing: {
            result: {
              id: mId,
              code: 'US-V2',
              name: 'US V2',
              language: 'en',
              productName: 'OpenOps',
              productProfileStatus: 'ready',
              productProfile: 'Operations software.',
              facts: [],
              lessons: [],
            },
          },
        },
      },
      adm,
    )
    const { orgs, targets } = await fakeOrgAndTarget(adm, [
      { id: orgId, name: 'V2 Logistics GmbH', domain: 'v2logistics.io', website: 'https://v2logistics.io', summary: 'European freight.' },
    ])
    const { people, leads } = await fakePeopleAndLeads(
      adm,
      [
        {
          id: leadId,
          personId,
          email: 'clara@v2logistics.io',
          name: 'Clara Vance',
          organization: orgs.refs[0],
          targetAccount: targets.refs[0],
          market: markets.refs[0],
          legalBasis: 'opt_out',
        },
      ],
      {
        checkSuppression: { result: { suppressed: false, reason: null } },
        dossier: { result: { id: leadId, facts: [SAMPLE_DOSSIER_FACT] } },
        propose: { result: { id: leadId, proposalId: 'prop_s23', status: 'approved', reason: null } },
        proposalStatus: { result: { proposalId: 'prop_s23', status: 'approved', subject: null, body: null, reason: null } },
        touch: { result: { id: leadId, touchId: 'touch_s23', suppressed: false } },
      },
    )
    cleanups.push(async () => {
      await Promise.all([markets.remove(), orgs.remove(), targets.remove(), people.remove(), leads.remove()])
    })

    const { sequence } = (await op.action('createSequence', {
      name: 'V2 S23 Seq',
      market: markets.refs[0],
      stepCount: 2,
      stepGapDays: 2,
      stepBriefs: 'Step 1: intro\nStep 2: follow-up',
      sendWindowStartHour: 0,
      sendWindowEndHour: 24,
      sendWindowDays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
    })) as { sequence: { id: string } }

    // Enroll using person@1 ref directly (as the record:person@1 surface does).
    const { enrollment } = (await op.action('enrollLead', {
      sequence: sequence.id,
      leadRef: people.refs[0]!,
      mailbox: sharedMailboxId,
    })) as { enrollment: { id: string } }

    const enrRow = await op.collection('enrollments').get(enrollment.id)
    expect(enrRow?.leadV2Ref).toBe(leads.refs[0])
    expect(enrRow?.personRef).toBe(people.refs[0])
    expect(enrRow?.organizationRef).toBe(orgs.refs[0])
    expect(enrRow?.targetAccountRef).toBe(targets.refs[0])
    expect(enrRow?.companyWebsite).toBe('https://v2logistics.io')
    expect(enrRow?.leadRef ?? null).toBeNull()
    expect(enrRow?.accountRef ?? null).toBeNull()

    // Draft + send step 1 so outbound sendLog carries new refs only.
    await adm.ai.script([{ text: JSON.stringify({ subject: 'Quick ops note', body: 'Hi Clara, saw your new hubs.', rationale: 'Grounded', usedFactIndices: [1] }) }], { reset: true })
    await op.action('draftStep', { enrollment: enrollment.id })
    await adm.http.script(
      [
        { match: 'oauth2.googleapis.com/token', status: 200, body: JSON.stringify({ access_token: 'tok_s23' }) },
        { match: 'gmail.googleapis.com/gmail/v1/users/me/messages/send', status: 200, body: JSON.stringify({ id: 'g_s23_1', threadId: 'thr_s23_1' }) },
      ],
      { reset: true },
    )
    await op.action('sendApprovedEmail', { enrollment: enrollment.id })
    await settle()

    const [outLog] = await op.collection('sendLog').list({ where: { enrollment: enrollment.id, direction: 'outbound' }, limit: 1 })
    expect(outLog?.leadV2Ref).toBe(leads.refs[0])
    expect(outLog?.personRef).toBe(people.refs[0])
    expect(outLog?.organizationRef).toBe(orgs.refs[0])
    expect(outLog?.leadRef ?? null).toBeNull()

    // Record surfaces resolve both person@1 and organization@1 refs.
    const personView = (await op.action('recordEnrollmentsView', { ref: people.refs[0]! })) as {
      primaryLeadRef: string | null
      enrollments: Array<{ id: string }>
      logs: Array<{ id: string }>
    }
    expect(personView.primaryLeadRef).toBe(leads.refs[0])
    expect(personView.enrollments.map((e) => e.id)).toContain(enrollment.id)
    expect(personView.logs.length).toBeGreaterThanOrEqual(1)

    const orgView = (await op.action('recordEnrollmentsView', { ref: orgs.refs[0]! })) as {
      enrollments: Array<{ id: string }>
    }
    expect(orgView.enrollments.map((e) => e.id)).toContain(enrollment.id)
  })

  it('[S23] opens deal@2 in default pipeline first open stage on positive reply and calls lead@2.suppress + person@1.object on unsubscribe webhook', async () => {
    const adm = admin()
    const op = operator()

    const mId = 'd1100000-0000-4000-8000-000000000001'
    const orgId = 'd1100000-0000-4000-8000-000000000002'
    const leadId = 'd1100000-0000-4000-8000-000000000003'
    const personId = 'd1100000-0000-4000-8000-000000000004'
    const dealId = 'd1100000-0000-4000-8000-000000000005'

    const markets = await fakeHolder(
      'market@1',
      {
        records: [{ id: mId, code: 'US-D2', name: 'US Deal2', language: 'en', contactBasis: 'opt_out', postalAddress: '11 V2 St, Austin, TX' }],
        answers: {
          getBriefing: {
            result: {
              id: mId,
              code: 'US-D2',
              name: 'US Deal2',
              language: 'en',
              productName: 'OpenOps',
              productProfileStatus: 'ready',
              productProfile: 'Operations software.',
              facts: [],
              lessons: [],
            },
          },
        },
      },
      adm,
    )
    const { orgs, targets } = await fakeOrgAndTarget(adm, [
      { id: orgId, name: 'Deal2 Freight', domain: 'deal2freight.io', summary: 'European freight.' },
    ])
    const { people, leads } = await fakePeopleAndLeads(
      adm,
      [
        {
          id: leadId,
          personId,
          email: 'dora@deal2freight.io',
          name: 'Dora Deal',
          organization: orgs.refs[0],
          targetAccount: targets.refs[0],
          market: markets.refs[0],
          legalBasis: 'inbound',
        },
      ],
      {
        checkSuppression: { result: { suppressed: false, reason: null } },
        dossier: { result: { id: leadId, facts: [SAMPLE_DOSSIER_FACT] } },
        propose: { result: { id: leadId, proposalId: 'prop_s23_d2', status: 'approved', reason: null } },
        proposalStatus: { result: { proposalId: 'prop_s23_d2', status: 'approved', subject: null, body: null, reason: null } },
        touch: { result: { id: leadId, touchId: 'touch_s23_d2', suppressed: false } },
        suppress: { result: { suppressedLeads: 1 } },
      },
    )
    const deals = await fakeDealV2(adm, { dealId })
    cleanups.push(async () => {
      await Promise.all([markets.remove(), orgs.remove(), targets.remove(), people.remove(), leads.remove(), deals.remove()])
    })

    // Queue & send one warm email so inbound reply correlates via In-Reply-To in a single settle.
    const warm = (await op.action('queueWarmEmail', {
      leadRef: leads.refs[0]!,
      subject: 'Intro note',
      body: 'Happy to share details.',
    })) as { id: string }
    await settle()
    const sentWarm = await op.collection('warmMessages').get(warm.id)

    await adm.ai.script(
      [
        {
          match: 'You classify a single inbound email',
          text: JSON.stringify({
            category: 'human_reply',
            sentiment: 'positive',
            confidence: 0.96,
            reason: 'Asked for a demo.',
            summary: 'Wants a demo next week.',
            returnDate: null,
            unansweredQuestion: null,
          }),
        },
        {
          match: 'Latest inbound message to answer',
          text: JSON.stringify({
            subject: 'Re: Intro note',
            body: 'Happy to show you around — what day next week suits you?',
            nextStep: 'answer_only',
            rationale: 'Direct answer.',
          }),
        },
      ],
      { reset: true },
    )
    await op.action('processInboundReply', {
      mailbox: sentWarm!.senderAddress!,
      rfcMessageId: '<pos-s23-d2@deal2freight.io>',
      inReplyTo: `<${sentWarm!.rfcMessageId}>`,
      fromEmail: 'dora@deal2freight.io',
      subject: 'Re: Intro note',
      bodyText: 'Sounds great — can we do a quick demo next week?',
    })
    await settle()

    const dealCalls = await deals.calls()
    expect(dealCalls.some((c) => c.action === 'pipelines')).toBe(true)
    const openCall = dealCalls.find((c) => c.action === 'open')
    expect(openCall?.input).toMatchObject({
      pipeline: DEFAULT_DEAL_PIPELINES.pipelines[0]!.key,
      stage: DEFAULT_DEAL_PIPELINES.stages[0]!.key,
      organization: orgs.refs[0],
      person: people.refs[0],
    })
    const [leadDeal] = await adm.collection('leadDeals').list({ where: { leadV2Ref: leads.refs[0]! }, limit: 1 })
    expect(leadDeal?.dealV2Ref).toContain(dealId)
    expect(leadDeal?.personRef).toBe(people.refs[0])
    expect(leadDeal?.organizationRef).toBe(orgs.refs[0])
    expect(leadDeal?.leadRef ?? null).toBeNull()
    expect(leadDeal?.accountRef ?? null).toBeNull()
    expect(leadDeal?.dealRef ?? null).toBeNull()

    // Unsubscribe hook calls both lead@2.suppress and person@1.object.
    const hookRes = await createApiTestClient({ hook: unsubscribeHookUrl }).deliver({ email: 'dora@deal2freight.io' })
    expect(hookRes.status).toBe(200)
    expect((await leads.calls()).some((c) => c.action === 'suppress' && c.input.email === 'dora@deal2freight.io')).toBe(true)
    expect((await people.calls()).some((c) => c.action === 'object' && c.input.channel === 'email')).toBe(true)
  })

  it('[S24] reconciles stored legacy lead@1/account@1 refs via legacyLead/legacyAccount while leaving old deal@1 refs untouched', async () => {
    const legacyLead1 = 'lead@1:old:10000000-0000-4000-8000-000000000001'
    const legacyAcc1 = 'account@1:old:10000000-0000-4000-8000-000000000002'
    const legacyDeal1 = 'deal@1:old:10000000-0000-4000-8000-000000000003'
    const newLeadRef = 'lead@2:pipe:20000000-0000-4000-8000-000000000001'
    const newPersonRef = 'person@1:crm:20000000-0000-4000-8000-000000000002'
    const newOrgRef = 'organization@1:crm:20000000-0000-4000-8000-000000000003'
    const newTargetRef = 'target-account@1:pipe:20000000-0000-4000-8000-000000000004'

    const tables = {
      enrollments: [
        { id: 'enr_leg_1', leadRef: legacyLead1, accountRef: legacyAcc1, leadV2Ref: null, personRef: null, organizationRef: null, targetAccountRef: null } as Record<string, unknown>,
      ],
      draftFacts: [
        { id: 'df_leg_1', leadRef: legacyLead1, leadV2Ref: null, personRef: null } as Record<string, unknown>,
      ],
      inboundReceipts: [
        { id: 'rcpt_leg_1', leadRef: legacyLead1, accountRef: legacyAcc1, dealId: legacyDeal1, leadV2Ref: null, personRef: null, organizationRef: null, targetAccountRef: null, dealV2Ref: null } as Record<string, unknown>,
      ],
      leadDeals: [
        { id: 'ld_leg_1', leadRef: legacyLead1, accountRef: legacyAcc1, dealRef: legacyDeal1, leadV2Ref: null, personRef: null, organizationRef: null, dealV2Ref: null } as Record<string, unknown>,
      ],
      warmMessages: [
        { id: 'wm_leg_1', leadRef: legacyLead1, leadV2Ref: null, personRef: null, organizationRef: null } as Record<string, unknown>,
      ],
      escalations: [
        { id: 'esc_leg_1', leadRef: legacyLead1, leadV2Ref: null, personRef: null, organizationRef: null } as Record<string, unknown>,
      ],
    }
    const tableMap: Record<string, Array<Record<string, unknown>>> = tables

    const mockCtx = {
      formats: {
        list: async (contract: string, q?: { where?: Record<string, unknown> }) => {
          if (contract === 'lead@2' && q?.where?.legacyLead === legacyLead1) {
            return {
              items: [
                {
                  ref: newLeadRef,
                  person: newPersonRef,
                  organization: newOrgRef,
                  targetAccount: newTargetRef,
                  legacyLead: legacyLead1,
                },
              ],
            }
          }
          if (contract === 'target-account@1' && q?.where?.legacyAccount === legacyAcc1) {
            return {
              items: [
                {
                  ref: newTargetRef,
                  organization: newOrgRef,
                  legacyAccount: legacyAcc1,
                },
              ],
            }
          }
          return { items: [] }
        },
      },
      db: {
        collection: (name: string) => ({
          list: async (q?: { where?: Record<string, unknown>; limit?: number }) => {
            const rows = tableMap[name] ?? []
            const where = q?.where ?? {}
            const filtered = rows.filter((r) => Object.entries(where).every(([k, v]) => (r[k] ?? null) === v))
            return filtered.slice(0, q?.limit ?? 200)
          },
          update: async (id: string, patch: Record<string, unknown>) => {
            const row = (tableMap[name] ?? []).find((r) => r.id === id)!
            Object.assign(row, patch)
            return row
          },
        }),
      },
    } as unknown as Parameters<typeof reconcileStoredRefs>[0]

    const result = await reconcileStoredRefs(mockCtx, { batchSize: 10 })
    expect(result.remaining).toBe(false)
    expect(result.mapped).toEqual({
      enrollments: 1,
      draftFacts: 1,
      inboundReceipts: 1,
      leadDeals: 1,
      warmMessages: 1,
      escalations: 1,
    })

    expect(tables.enrollments[0]).toMatchObject({
      leadRef: legacyLead1,
      leadV2Ref: newLeadRef,
      personRef: newPersonRef,
      organizationRef: newOrgRef,
      targetAccountRef: newTargetRef,
    })
    expect(tables.draftFacts[0]).toMatchObject({ leadV2Ref: newLeadRef, personRef: newPersonRef })
    expect(tables.inboundReceipts[0]).toMatchObject({
      leadV2Ref: newLeadRef,
      personRef: newPersonRef,
      organizationRef: newOrgRef,
      targetAccountRef: newTargetRef,
      dealId: legacyDeal1,
      dealV2Ref: null,
    })
    // Old deal@1 ref stays untouched (known limitation documented in README).
    expect(tables.leadDeals[0]).toMatchObject({
      leadV2Ref: newLeadRef,
      personRef: newPersonRef,
      organizationRef: newOrgRef,
      dealRef: legacyDeal1,
      dealV2Ref: null,
    })
    expect(tables.warmMessages[0]).toMatchObject({ leadV2Ref: newLeadRef, personRef: newPersonRef, organizationRef: newOrgRef })
    expect(tables.escalations[0]).toMatchObject({ leadV2Ref: newLeadRef, personRef: newPersonRef, organizationRef: newOrgRef })
  })

  it('[S24] forgets sendLog via ctx.db.forget and purges personal copies on person@1 erased trigger', async () => {
    const adm = admin()
    const op = operator()

    const mId = 'd2000000-0000-4000-8000-000000000001'
    const orgId = 'd2000000-0000-4000-8000-000000000002'
    const leadId = 'd2000000-0000-4000-8000-000000000003'
    const personId = 'd2000000-0000-4000-8000-000000000004'

    const markets = await fakeHolder(
      'market@1',
      {
        records: [{ id: mId, code: 'EU-ER', name: 'EU Erasure', language: 'en', contactBasis: 'opt_out', postalAddress: '20 GDPR Rd, Berlin' }],
        answers: {
          getBriefing: {
            result: {
              id: mId,
              code: 'EU-ER',
              name: 'EU Erasure',
              language: 'en',
              productName: 'OpenOps',
              productProfileStatus: 'ready',
              productProfile: 'Operations software.',
              facts: [],
              lessons: [],
            },
          },
        },
      },
      adm,
    )
    const { orgs, targets } = await fakeOrgAndTarget(adm, [{ id: orgId, name: 'EraseCo', domain: 'eraseco.io' }])
    const { people, leads } = await fakePeopleAndLeads(
      adm,
      [
        {
          id: leadId,
          personId,
          email: 'gdpr-subject@eraseco.io',
          name: 'Elena Erase',
          organization: orgs.refs[0],
          targetAccount: targets.refs[0],
          market: markets.refs[0],
          legalBasis: 'inbound',
        },
      ],
      {
        checkSuppression: { result: { suppressed: false, reason: null } },
        dossier: { result: { id: leadId, facts: [SAMPLE_DOSSIER_FACT] } },
        propose: { result: { id: leadId, proposalId: 'prop_s24', status: 'approved', reason: null } },
        proposalStatus: { result: { proposalId: 'prop_s24', status: 'approved', subject: null, body: null, reason: null } },
        touch: { result: { id: leadId, touchId: 'touch_s24', suppressed: false } },
      },
    )
    cleanups.push(async () => {
      await Promise.all([markets.remove(), orgs.remove(), targets.remove(), people.remove(), leads.remove()])
    })

    const personRef = people.refs[0]!
    const { sequence } = (await op.action('createSequence', {
      name: 'V2 Erasure Seq',
      market: markets.refs[0],
      stepCount: 2,
      stepGapDays: 2,
      stepBriefs: 'Step 1',
      sendWindowStartHour: 0,
      sendWindowEndHour: 24,
      sendWindowDays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
    })) as { sequence: { id: string } }

    const { enrollment } = (await op.action('enrollLead', { sequence: sequence.id, leadRef: leads.refs[0]!, mailbox: sharedMailboxId })) as {
      enrollment: { id: string }
    }
    await adm.ai.script([{ text: JSON.stringify({ subject: 'Hello Elena', body: 'Saw your new hubs.', rationale: 'Grounded', usedFactIndices: [1] }) }], { reset: true })
    await op.action('draftStep', { enrollment: enrollment.id })
    await adm.http.script(
      [
        { match: 'oauth2.googleapis.com/token', status: 200, body: JSON.stringify({ access_token: 'tok_s24' }) },
        { match: 'gmail.googleapis.com/gmail/v1/users/me/messages/send', status: 200, body: JSON.stringify({ id: 'g_s24_1', threadId: 'thr_s24_1' }) },
      ],
      { reset: true },
    )
    await op.action('sendApprovedEmail', { enrollment: enrollment.id })
    await settle()

    expect((await op.collection('sendLog').list({ where: { personRef } })).length).toBeGreaterThanOrEqual(1)
    expect(await op.collection('enrollments').get(enrollment.id)).toBeTruthy()
    expect((await adm.collection('draftFacts').list({ where: { personRef } })).length).toBeGreaterThanOrEqual(1)

    // Raise person@1 erased contract event → onPersonErased forgets sendLog and purges every copy.
    await people.raise('erased', personRef)
    await settle()

    expect(await op.collection('sendLog').list({ where: { personRef } })).toHaveLength(0)
    expect(await op.collection('enrollments').get(enrollment.id)).toBeNull()
    expect(await adm.collection('draftFacts').list({ where: { personRef } })).toHaveLength(0)
  })

  it('[S24] catches missed person@1 erasures via daily changes reconcile and purges all keyed collections', async () => {
    const forgotten: Array<Record<string, unknown>> = []
    const purged: Array<{ collection: string; id: string }> = []
    let savedCursor: string | null = null
    const missedPersonRef = 'person@1:crm:99999999-0000-4000-8000-000000000001'
    const missedLeadRef = 'lead@2:p:99999999-0000-4000-8000-000000000002'

    const stores: Record<string, Array<Record<string, unknown>>> = {
      enrollments: [{ id: 'enr_missed_1', personRef: missedPersonRef, recipientAddress: 'missed@eraseco.io', leadV2Ref: missedLeadRef }],
      draftFacts: [{ id: 'df_missed_1', personRef: missedPersonRef, enrollment: 'enr_missed_1', leadV2Ref: missedLeadRef }],
      inboundReceipts: [{ id: 'rcpt_missed_1', personRef: missedPersonRef, fromEmail: 'missed@eraseco.io', leadV2Ref: missedLeadRef }],
      leadDeals: [{ id: 'ld_missed_1', personRef: missedPersonRef, leadV2Ref: missedLeadRef }],
      warmMessages: [{ id: 'wm_missed_1', personRef: missedPersonRef, recipientAddress: 'missed@eraseco.io', leadV2Ref: missedLeadRef }],
      escalations: [{ id: 'esc_missed_1', personRef: missedPersonRef, leadV2Ref: missedLeadRef }],
    }

    const mockChangesCtx = {
      formats: {
        changes: async (contract: string) => {
          if (contract === 'person@1') {
            return {
              items: [{ ref: missedPersonRef, state: 'erased', removed: false, email: 'missed@eraseco.io' }],
              cursor: 'cursor_erased_42',
              more: false,
            }
          }
          return { items: [], cursor: '', more: false }
        },
        get: async () => null,
        list: async () => ({ items: [], next: null }),
      },
      db: {
        collection: (name: string) => {
          const query = (q?: { where?: Record<string, unknown> }) => {
            if (name === 'providerConfig') return [{ id: 'cfg_1', scope: 'default', personSyncCursor: null }]
            const rows = stores[name] ?? []
            const w = q?.where ?? {}
            return rows.filter((r) => Object.entries(w).every(([k, v]) => r[k] === v))
          }
          return {
            list: async (q?: { where?: Record<string, unknown> }) => query(q),
            window: async (q?: { where?: Record<string, unknown> }) => ({ items: query(q), more: false, cursor: null }),
            count: async () => 0,
            update: async (_id: string, patch: Record<string, unknown>) => {
              if (name === 'providerConfig' && typeof patch.personSyncCursor === 'string') savedCursor = patch.personSyncCursor
              return patch
            },
            forget: async (opts: Record<string, unknown>) => {
              forgotten.push(opts)
              return { count: 2, more: false }
            },
            delete: async (id: string) => {
              const rows = stores[name] ?? []
              const idx = rows.findIndex((r) => r.id === id)
              if (idx >= 0) rows.splice(idx, 1)
              return { id }
            },
            purge: async (id: string) => {
              purged.push({ collection: name, id })
              return { id }
            },
          }
        },
      },
    } as unknown as Parameters<typeof reconcileErasedPeople>[0]

    const erasedCount = await reconcileErasedPeople(mockChangesCtx)
    expect(erasedCount).toBe(1)
    expect(savedCursor).toBe('cursor_erased_42')
    expect(forgotten).toEqual([{ field: 'personRef', value: missedPersonRef, because: 'erased' }])
    expect(purged).toContainEqual({ collection: 'enrollments', id: 'enr_missed_1' })
    expect(purged).toContainEqual({ collection: 'draftFacts', id: 'df_missed_1' })
    expect(purged).toContainEqual({ collection: 'inboundReceipts', id: 'rcpt_missed_1' })
    expect(purged).toContainEqual({ collection: 'leadDeals', id: 'ld_missed_1' })
    expect(purged).toContainEqual({ collection: 'warmMessages', id: 'wm_missed_1' })
    expect(purged).toContainEqual({ collection: 'escalations', id: 'esc_missed_1' })
  })

  it('[S25] never crashes when OpenCRM or Pipeline is absent and returns localized hints/refusals in en, de, pl and nb', async () => {
    const adm = admin()
    const op = operator()

    // Remove person@1 and lead@2 holders so both answer `none`.
    await adm.fakeHolders.remove('person@1').catch(() => null)
    await adm.fakeHolders.remove('lead@2').catch(() => null)

    const mId = 'd3000000-0000-4000-8000-000000000001'
    const markets = await fakeHolder(
      'market@1',
      { records: [{ id: mId, code: 'US-NH', name: 'US NoHolder', language: 'en', contactBasis: 'opt_out', postalAddress: '1 Hint Way' }] },
      adm,
    )
    cleanups.push(() => markets.remove())

    // 1. Read actions (`setupStatus`, `formChoices`) do NOT crash and surface localized dependency hints in all 4 languages.
    const statusBothMissing = (await op.action('setupStatus', {})) as {
      ready: boolean
      dependencies: {
        ready: boolean
        openCrmInstalled: boolean
        pipelineInstalled: boolean
        hint: string
        missing: string[]
        messages: Record<'en' | 'de' | 'pl' | 'nb', string>
      }
    }
    expect(statusBothMissing.ready).toBe(false)
    expect(statusBothMissing.dependencies.ready).toBe(false)
    expect(statusBothMissing.dependencies.openCrmInstalled).toBe(false)
    expect(statusBothMissing.dependencies.pipelineInstalled).toBe(false)
    expect(statusBothMissing.dependencies.hint).toBe('install_opencrm_and_pipeline')
    expect(statusBothMissing.dependencies.missing).toEqual(['opencrm', 'pipeline'])
    for (const lang of ['en', 'de', 'pl', 'nb'] as const) {
      expect(statusBothMissing.dependencies.messages[lang]).toMatch(/OpenCRM/i)
      expect(statusBothMissing.dependencies.messages[lang]).toMatch(/Pipeline/i)
    }

    const choices = (await op.action('formChoices', {})) as {
      dependencies: { ready: boolean; hint: string; messages: Record<'en' | 'de' | 'pl' | 'nb', string> }
    }
    expect(choices.dependencies.ready).toBe(false)
    expect(choices.dependencies.hint).toBe('install_opencrm_and_pipeline')
    expect(Object.keys(choices.dependencies.messages).sort()).toEqual(['de', 'en', 'nb', 'pl'])

    // 2. Write actions (`enrollLead`, `enrollLeads`, `queueWarmEmail`) refuse cleanly with `holders_missing` + all 4 languages.
    const { sequence } = (await op.action('createSequence', {
      name: 'NoHolder Seq',
      market: markets.refs[0],
      stepCount: 1,
      stepBriefs: 'Step 1',
    })) as { sequence: { id: string } }

    const expectHoldersMissing = async (promise: Promise<unknown>, expectedHint: string) => {
      let caught: unknown = null
      try {
        await promise
      } catch (err) {
        caught = err
      }
      expect(caught).toBeInstanceOf(OpenBaseError)
      const err = caught as OpenBaseError
      expect(err.code).toBe('holders_missing')
      const details = err.details as { hint: string; messages: Record<'en' | 'de' | 'pl' | 'nb', string> }
      expect(details.hint).toBe(expectedHint)
      for (const lang of ['en', 'de', 'pl', 'nb'] as const) {
        expect(typeof details.messages[lang]).toBe('string')
        expect(details.messages[lang].length).toBeGreaterThan(10)
      }
    }

    await expectHoldersMissing(
      op.action('enrollLead', { sequence: sequence.id, leadRef: 'lead@2:missing:00000000-0000-4000-8000-000000000001' }),
      'install_opencrm_and_pipeline',
    )
    await expectHoldersMissing(
      op.action('enrollLeads', { sequence: sequence.id, wholeMarket: true }),
      'install_opencrm_and_pipeline',
    )
    await expectHoldersMissing(
      op.action('queueWarmEmail', {
        leadRef: 'lead@2:missing:00000000-0000-4000-8000-000000000001',
        subject: 'Hi',
        body: 'Hello',
      }),
      'install_opencrm_and_pipeline',
    )

    // 3. Install only OpenCRM (person@1) while Pipeline (lead@2) stays absent → specifically hints Pipeline!
    const onlyPeople = await fakeHolder(
      'person@1',
      { records: [], answers: { match: { result: { id: null, matchedBy: null } } } },
      adm,
    )
    cleanups.push(() => onlyPeople.remove())

    const statusOnlyPipelineMissing = (await op.action('setupStatus', {})) as {
      dependencies: { openCrmInstalled: boolean; pipelineInstalled: boolean; hint: string; messages: Record<'en' | 'de' | 'pl' | 'nb', string> }
    }
    expect(statusOnlyPipelineMissing.dependencies.openCrmInstalled).toBe(true)
    expect(statusOnlyPipelineMissing.dependencies.pipelineInstalled).toBe(false)
    expect(statusOnlyPipelineMissing.dependencies.hint).toBe('install_pipeline')
    await expectHoldersMissing(op.action('enrollLeads', { sequence: sequence.id, wholeMarket: true }), 'install_pipeline')
  })

  it('[S23] persists pending objection when person@1 holder is unavailable and retries it on dailyCrmMaintenance until accepted or not_found', async () => {
    const adm = admin()
    const op = operator()

    // Ensure person@1 holder is absent (transient no-holder failure), while lead@2 is present for local suppression.
    await adm.fakeHolders.remove('person@1').catch(() => null)
    const leads = await fakeHolder(
      'lead@2',
      {
        records: [],
        answers: {
          suppress: { result: { suppressedLeads: 1 } },
        },
      },
      adm,
    )
    cleanups.push(() => leads.remove())

    // 1. Unsubscribe webhook runs while person@1 is absent: local suppression still runs, and a pending objection row is saved.
    const hookRes1 = await createApiTestClient({ hook: unsubscribeHookUrl }).deliver({ email: 'pending-unsub@retryco.io' })
    expect(hookRes1.status).toBe(200)
    expect((await leads.calls()).some((c) => c.action === 'suppress' && c.input.email === 'pending-unsub@retryco.io')).toBe(true)

    const pendingAfterMiss = await adm.collection('pendingObjections').list({ where: { email: 'pending-unsub@retryco.io' } })
    expect(pendingAfterMiss).toHaveLength(1)
    expect(pendingAfterMiss[0]).toMatchObject({
      email: 'pending-unsub@retryco.io',
      channel: 'email',
      idempotencyKey: 'unsub-object-v2:pending-unsub_retryco.io',
      lastError: 'no_holder',
    })

    // 2. Bring person@1 holder back online and run dailyCrmMaintenance -> retries with the same key and clears the row.
    const personId = 'd4000000-0000-4000-8000-000000000001'
    const peopleOk = await fakeHolder(
      'person@1',
      {
        records: [{ id: personId, name: 'Retry Person', email: 'pending-unsub@retryco.io' }],
        answers: {
          object: {
            result: {
              id: personId,
              objectedEmailAt: '2026-12-09T12:00:00.000Z',
              objectedPhoneAt: null,
              objectedPostAt: null,
            },
          },
        },
      },
      adm,
    )
    cleanups.push(() => peopleOk.remove())

    await adm.triggers.fire('dailyCrmMaintenance')
    await settle()

    const objCalls = (await peopleOk.calls()).filter((c) => c.action === 'object')
    expect(objCalls.some((c) => c.input.email === 'pending-unsub@retryco.io' && c.input.channel === 'email')).toBe(true)
    expect(await adm.collection('pendingObjections').list({ where: { email: 'pending-unsub@retryco.io' } })).toHaveLength(0)

    // 3. Also verify transient error -> retry returning not_found clears the pending row permanently.
    await peopleOk.remove()
    const hookRes2 = await createApiTestClient({ hook: unsubscribeHookUrl }).deliver({ email: 'ghost-unsub@retryco.io' })
    expect(hookRes2.status).toBe(200)
    expect(await adm.collection('pendingObjections').list({ where: { email: 'ghost-unsub@retryco.io' } })).toHaveLength(1)

    const peopleNotFound = await fakeHolder(
      'person@1',
      {
        records: [],
        answers: {
          object: { error: { status: 404, message: 'Person not found' } },
        },
      },
      adm,
    )
    cleanups.push(() => peopleNotFound.remove())

    await adm.triggers.fire('dailyCrmMaintenance')
    await settle()

    expect(await adm.collection('pendingObjections').list({ where: { email: 'ghost-unsub@retryco.io' } })).toHaveLength(0)
    expect(await op.collection('pendingObjections').list({ where: { email: 'ghost-unsub@retryco.io' } })).toHaveLength(0)
  })

  it('[S24] forgets pre-upgrade sendLog entries lacking personRef via legacy keys and scrubs blocked enrollments without aborting purges', async () => {
    const erasedPersonRef = 'person@1:crm:88888888-0000-4000-8000-000000000001'
    const leadV2Ref = 'lead@2:pipe:88888888-0000-4000-8000-000000000002'
    const legacyLeadRef = 'lead@1:pipe:88888888-0000-4000-8000-000000000003'
    const email = 'pre-upgrade-sendlog@eraseco.io'

    const forgetCalls: Array<{ field: string; value: string; because: string }> = []
    const purged: Array<{ collection: string; id: string }> = []
    const updatedEnrollments: Array<Record<string, unknown>> = []
    const transitionedEnrollments: Array<{ id: string; transition: string }> = []

    const stores: Record<string, Array<Record<string, unknown>>> = {
      enrollments: [
        {
          id: 'enr_pre_1',
          personRef: erasedPersonRef,
          leadV2Ref,
          leadRef: legacyLeadRef,
          recipientAddress: email,
          recipientName: 'Pre Upgrade',
          status: 'enrolled',
        },
      ],
      sendLog: [
        { id: 'sl_legacy_lead', personRef: null, leadV2Ref: null, leadRef: legacyLeadRef, recipientAddress: 'other@eraseco.io' },
        { id: 'sl_legacy_email', personRef: null, leadV2Ref: null, leadRef: null, recipientAddress: email },
        { id: 'sl_v2_only', personRef: null, leadV2Ref, leadRef: null, recipientAddress: 'v2only@eraseco.io' },
      ],
      draftFacts: [{ id: 'df_pre_1', enrollment: 'enr_pre_1', personRef: erasedPersonRef }],
      inboundReceipts: [{ id: 'rcpt_pre_1', personRef: erasedPersonRef, fromEmail: email }],
      warmMessages: [{ id: 'wm_pre_1', personRef: erasedPersonRef, recipientAddress: email }],
      escalations: [{ id: 'esc_pre_1', personRef: erasedPersonRef, recipientAddress: email }],
      leadDeals: [{ id: 'ld_pre_1', personRef: erasedPersonRef, leadRef: legacyLeadRef }],
      pendingObjections: [{ id: 'po_pre_1', personRef: erasedPersonRef, email, channel: 'email' }],
    }

    const mockCtx = {
      formats: {
        get: async () => null,
        list: async () => ({ items: [], next: null }),
      },
      db: {
        collection: (name: string) => {
          const rows = stores[name] ?? []
          const match = (w?: Record<string, unknown>) =>
            rows.filter((r) => Object.entries(w ?? {}).every(([k, v]) => r[k] === v))
          return {
            list: async (q?: { where?: Record<string, unknown>; deleted?: boolean }) => (q?.deleted ? [] : match(q?.where)),
            window: async (q?: { where?: Record<string, unknown> }) => ({ items: match(q?.where), hasAfter: false, after: null }),
            get: async (id: string) => rows.find((r) => r.id === id) ?? null,
            count: async () => 0,
            update: async (id: string, patch: Record<string, unknown>) => {
              const row = rows.find((r) => r.id === id)
              if (row) Object.assign(row, patch)
              if (name === 'enrollments') updatedEnrollments.push({ id, ...patch })
              return row ?? patch
            },
            transition: async (id: string, transition: string) => {
              transitionedEnrollments.push({ id, transition })
              const row = rows.find((r) => r.id === id)
              if (row && transition === 'stopEnrollment') row.status = 'stopped'
              return row ?? { id }
            },
            forget: async (opts: { field: string; value: string; because: string }) => {
              forgetCalls.push(opts)
              // Simulate OS accepting personRef & leadV2Ref, and rejecting legacyLeadRef/email or accepting them:
              // here test that all legacy keys are attempted and forgotten when supported.
              const before = rows.length
              for (let i = rows.length - 1; i >= 0; i--) {
                if (rows[i]![opts.field] === opts.value) rows.splice(i, 1)
              }
              return { forgotten: before - rows.length, more: false }
            },
            delete: async (id: string) => {
              // Simulate sendLog.enrollment onDelete:restrict blocking enrollment deletion.
              if (name === 'enrollments' && id === 'enr_pre_1') {
                throw new OpenBaseError(409, 'conflict', 'Record is still referenced by 1 sendLog record(s)')
              }
              const idx = rows.findIndex((r) => r.id === id)
              if (idx >= 0) rows.splice(idx, 1)
              return { id }
            },
            purge: async (id: string) => {
              purged.push({ collection: name, id })
              return { id }
            },
          }
        },
      },
    } as unknown as Parameters<typeof erasePersonCopies>[0]

    const result = await erasePersonCopies(mockCtx, erasedPersonRef)
    expect(result.forgottenSendLog).toBe(3)
    expect(forgetCalls).toContainEqual({ field: 'personRef', value: erasedPersonRef, because: 'erased' })
    expect(forgetCalls).toContainEqual({ field: 'leadV2Ref', value: leadV2Ref, because: 'erased' })
    expect(forgetCalls).toContainEqual({ field: 'leadRef', value: legacyLeadRef, because: 'erased' })
    expect(forgetCalls).toContainEqual({ field: 'recipientAddress', value: email, because: 'erased' })

    // Even when enrollment deletion hits onDelete:restrict, it is stopped & scrubbed and all other copies are purged.
    expect(transitionedEnrollments).toContainEqual({ id: 'enr_pre_1', transition: 'stopEnrollment' })
    expect(updatedEnrollments.some((u) => u.id === 'enr_pre_1' && u.recipientName === 'Erased')).toBe(true)
    expect(purged).toContainEqual({ collection: 'draftFacts', id: 'df_pre_1' })
    expect(purged).toContainEqual({ collection: 'inboundReceipts', id: 'rcpt_pre_1' })
    expect(purged).toContainEqual({ collection: 'warmMessages', id: 'wm_pre_1' })
    expect(purged).toContainEqual({ collection: 'escalations', id: 'esc_pre_1' })
    expect(purged).toContainEqual({ collection: 'leadDeals', id: 'ld_pre_1' })
    expect(purged).toContainEqual({ collection: 'pendingObjections', id: 'po_pre_1' })
  })
})
