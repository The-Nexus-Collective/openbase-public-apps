import { OpenBaseError } from '@openbase/app-sdk/server'
import { createTestClient, fakeHolder, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import app from '../openbase.app'
import {
  buildFirstTouchSystemPrompt,
  buildFirstTouchUserPrompt,
  buildFollowupSystemPrompt,
  buildReplyDraftSystemPrompt,
  filterReviewedAngles,
  isMessageRef,
  isReviewedAngleState,
  parseDraftOutput,
  parseReplyDraftOutput,
  validateAngleRecord,
} from '../server/drafter'
import { deliverStep, draftEnrollmentStep, runReplyPass, type EnrollmentRow, type MailboxRow, type SequenceRow } from '../server/autopilot'
import { assertSequenceAngleActive } from '../server/enroll'
import {
  buildCanonicalReceiptIdentity,
  buildInboundReceiptKey,
  classifyInboundRules,
  drainUnfinishedInboundReceipts,
  extractUnsubscribeTokens,
  hasOptOutPhraseInAuthoredText,
  isUnambiguousPreviewOptOut,
  parseInboundClassification,
  parseReturnDate,
  processInboundMessage,
  RECEIPT_LEASE_MS,
  resumeInboundReceipt,
  stripQuotedText,
} from '../server/replies'
import { deliverWarmMessage, handleWorkspaceMailEvent, processQueuedWarmMessages } from '../server/index'
import { HttpBudget, listInbox, sendMail } from '../server/transport'
import { fakeDealV2, fakeOrgAndTarget, fakePeopleAndLeads, settle, TEST_MS } from './helpers'

vi.setConfig({ testTimeout: TEST_MS, hookTimeout: TEST_MS })

beforeAll(async () => {
  await createTestClient(app, { as: 'admin' }).assignRole('operator', TEST_PEOPLE.manager.id)
})

afterAll(async () => {
  await isolatePool(admin(), [])
  await settle()
})

const admin = () => createTestClient(app, { as: 'admin' })
const operator = () => createTestClient(app, { as: 'manager' })
type Client = ReturnType<typeof admin>

const DAY = 86_400_000
const ALL_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
const SAMPLE_DOSSIER_FACT = {
  kind: 'specific',
  text: 'Expanded regional freight operations with two new hubs.',
  sourceUrl: 'https://prospect.example/news/expansion',
  confidence: 0.9,
  collectedBy: 'signals-llm',
  collectedAt: '2026-11-28T10:00:00Z',
}
const ORIGINS = [
  'https://oauth2.googleapis.com',
  'https://gmail.googleapis.com',
]

async function approveAllOrigins(client: Client) {
  for (const origin of ORIGINS) await client.http.decide(origin, 'approved')
}

async function isolatePool(adm: Client, keep: string[]) {
  const [mailboxes, sequences] = await Promise.all([
    adm.collection('mailboxes').list({ where: { status: 'active' }, limit: 200 }),
    adm.collection('sequences').list({ where: { status: 'active' }, limit: 200 }),
  ])
  await Promise.all([
    ...mailboxes.filter((m) => !keep.includes(m.address)).map((m) => adm.collection('mailboxes').transition(m.id, 'pauseMailbox')),
    ...sequences.map((s) => adm.collection('sequences').transition(s.id, 'pauseSequence')),
  ])
}

async function setupMailbox(adm: Client, address: string, senderName: string, cap = 30) {
  await isolatePool(adm, [])
  await settle()
  await adm.http.script([], { reset: true })
  await adm.action('addMailboxes', {
    list: `${address}, ${senderName}, 1//tok-${address}, ${cap}`,
    provider: 'GOOGLE',
    oauthClientId: 'gid',
    oauthClientSecret: 'gsec',
    dailySendCap: cap,
    startSending: true,
  })
  await approveAllOrigins(adm)
  await settle()
  const [mbx] = await adm.collection('mailboxes').list({ where: { address }, limit: 1 })
  return mbx!
}

describe('W5 pure helpers: drafter prompts, reply rules and return-date parsing', () => {
  it('builds dossier-grounded prompts, validates usedFactIndices and rejects past call times', () => {
    const now = new Date('2026-12-02T12:00:00Z')
    const facts = [
      {
        kind: 'proof_of_attention' as const,
        text: 'Opened a second regional depot in Austin in Q3.',
        sourceUrl: 'https://acme.example/news/austin-depot',
        confidence: 0.92,
        collectedBy: 'signals-llm',
        collectedAt: '2026-11-28T10:00:00Z',
      },
      {
        kind: 'specific' as const,
        text: 'Runs 45 route trucks across Texas.',
        sourceUrl: 'https://acme.example/fleet',
        confidence: 0.88,
        collectedBy: 'signals-places',
        collectedAt: '2026-11-29T10:00:00Z',
      },
    ]

    const sys = buildFirstTouchSystemPrompt({
      now,
      senderName: 'Alex Morgan',
      senderAddress: 'alex@send.example',
      marketName: 'United States',
      language: 'en',
      stepCount: 3,
      stepBriefs: 'Step 1: concise opener.',
      briefing: null,
      angle: null,
      dossierFacts: facts,
      knowledgeExcerpts: '',
      recipientName: 'Jamie Rivera',
      recipientJobTitle: 'COO',
      recipientRole: 'decision_maker',
      accountName: 'Acme Logistics',
      accountDomain: 'acme.example',
      accountSummary: 'Regional freight carrier.',
      ctaGuidance: '',
    })
    expect(sys).toContain('noFit')
    expect(sys).toContain('usedFactIndices')
    expect(sys).toContain('dossier facts')

    const user = buildFirstTouchUserPrompt({
      now,
      senderName: 'Alex Morgan',
      senderAddress: 'alex@send.example',
      marketName: 'United States',
      language: 'en',
      stepCount: 3,
      stepBriefs: 'Step 1: concise opener.',
      briefing: {
        productProfileStatus: 'ready',
        productName: 'FleetOS',
        productProfile: 'Dispatch coordination platform.',
        icp: { industries: ['Logistics'], sizes: ['50-200'], regions: ['US'], triggers: ['New depot'], exclusions: ['Solo drivers'] },
        personas: [{ role: 'COO', pains: ['Manual handoffs'], objections: ['Migration time'], language: 'Direct, operational' }],
        competitors: [{ name: 'OldSoft', domain: 'oldsoft.example', positioning: 'Legacy ERP', weaknesses: ['Slow setup'] }],
        uspBlock: 'Deploy in days with full data ownership.',
        factsBlock: 'SOC 2 Type II certified.',
        lessonsBlock: 'Keep openers under 90 words.',
      },
      angle: {
        name: 'Depot expansion',
        hypothesis: 'New depots expose dispatch bottlenecks.',
        icp: 'Multi-depot fleets',
        claims: 'Live in one week.',
        objections: 'IT bandwidth',
        avoidPhrases: 'revolutionary',
      },
      dossierFacts: facts,
      knowledgeExcerpts: '',
      recipientName: 'Jamie Rivera',
      recipientJobTitle: 'COO',
      recipientRole: 'decision_maker',
      accountName: 'Acme Logistics',
      accountDomain: 'acme.example',
      accountSummary: 'Regional freight carrier.',
      ctaGuidance: '',
    })
    expect(user).toContain('[F1]')
    expect(user).toContain('https://acme.example/news/austin-depot')
    expect(user).toContain('Confirmed ICP')
    expect(user).toContain('Differentiation & USP matrix')
    expect(user).toContain('Confirmed buyer personas')

    const parsedDraft = parseDraftOutput(
      JSON.stringify({ subject: 'austin depot', body: 'Saw the Austin depot launch.', rationale: 'Grounded in F1.', usedFactIndices: [1, 99, -1, 1] }),
      facts,
      { subject: 'fallback', rationale: 'fallback' },
    )
    expect(parsedDraft.kind).toBe('draft')
    if (parsedDraft.kind === 'draft') {
      expect(parsedDraft.usedFacts).toEqual([{ kind: 'proof_of_attention', text: facts[0]!.text, sourceUrl: facts[0]!.sourceUrl }])
    }

    const parsedNoFit = parseDraftOutput(JSON.stringify({ noFit: true, noFitReason: 'Matches solo-driver exclusion.' }), facts, {
      subject: 'fallback',
      rationale: 'fallback',
    })
    expect(parsedNoFit).toEqual({ kind: 'no_fit', reason: 'Matches solo-driver exclusion.' })

    const followupSys = buildFollowupSystemPrompt({
      now,
      senderName: 'Alex',
      marketName: 'US',
      language: 'en',
      currentStep: 2,
      stepCount: 2,
      stepBriefs: 'Step 2',
      briefing: null,
      angle: null,
      dossierFacts: facts,
      priorTouches: [{ step: 1, sentAt: '2026-11-30T10:00:00Z', subject: 'austin depot', body: 'Step 1 text' }],
      recipientName: 'Jamie',
      accountName: 'Acme',
      ctaGuidance: '',
    })
    expect(followupSys).toContain('final step')
    expect(followupSys).toContain('ONE new angle')

    const replySys = buildReplyDraftSystemPrompt({
      now,
      timeZone: 'America/New_York',
      senderName: 'Alex',
      marketName: 'US',
      language: 'en',
      briefing: null,
      angle: null,
      dossierFacts: facts,
      knowledgeExcerpts: '',
      threadHistory: [],
      inboundFrom: 'jamie@acme.example',
      inboundSubject: 'Re: austin depot',
      inboundBody: 'Can we talk next week?',
      recipientName: 'Jamie',
      accountName: 'Acme',
      allowedLinks: [],
    })
    expect(replySys).toContain('EXACTLY ONE nextStep')
    expect(replySys).toContain('strictly AFTER the current time')

    // Strict draft safety: past call_times, unconfigured links, and malformed JSON fail instead of falling back.
    expect(() =>
      parseReplyDraftOutput(
        JSON.stringify({
          subject: 'Re: austin depot',
          body: 'How about yesterday?',
          nextStep: 'call_times',
          proposedTimes: ['2026-11-01T10:00:00Z'],
          rationale: 'Past slot',
        }),
        facts,
        now,
        [],
      ),
    ).toThrow(/past or invalid timestamp/i)

    expect(() =>
      parseReplyDraftOutput(
        JSON.stringify({
          subject: 'Re: austin depot',
          body: 'How about yesterday or Thursday at 15:00?',
          nextStep: 'call_times',
          proposedTimes: ['2026-11-01T10:00:00Z', '2026-12-05T15:00:00Z'],
          rationale: 'Mixed past and future slot',
        }),
        facts,
        now,
        [],
      ),
    ).toThrow(/past or invalid timestamp/i)

    const futureTimes = parseReplyDraftOutput(
      JSON.stringify({
        subject: 'Re: austin depot',
        body: 'How about Thursday at 15:00?',
        nextStep: 'call_times',
        proposedTimes: ['2026-12-05T15:00:00Z'],
        rationale: 'Future slot',
      }),
      facts,
      now,
      [],
    )
    expect(futureTimes.nextStep).toBe('call_times')
    expect(futureTimes.proposedTimes).toEqual(['2026-12-05T15:00:00.000Z'])
  })

  it('classifies structural rules, strips quoted history/signatures/forwards and parses future return dates', () => {
    const now = new Date('2026-12-02T12:00:00Z')
    expect(
      buildInboundReceiptKey({
        mailboxKey: 'Rep@Send.IO',
        rfcMessageId: '<ABC@Mail.Example>',
        fromEmail: 'buyer@co.io',
        subject: 'Re: Hi',
        bodyText: 'Hello',
        receivedAt: '2026-12-02T12:00:00Z',
      }),
    ).toBe('rep@send.io|msgid:abc@mail.example')

    const stripped = stripQuotedText('Sounds good, let us chat.\n\nOn Tue, Dec 1, 2026 Alex wrote:\n> Please unsubscribe below')
    expect(stripped).toBe('Sounds good, let us chat.')

    // Quoted "unsubscribe" in our own footer must not false-positive as an unsubscribe reply!
    const quotedReply = classifyInboundRules({
      mailboxKey: 'alex@send.io',
      fromEmail: 'buyer@co.io',
      subject: 'Re: Quick question',
      bodyText: 'Thanks, tell me more.\n\nOn Tue, Dec 1, 2026 Alex wrote:\n> Reply "unsubscribe" to opt out.',
    })
    expect(quotedReply.isRuleUnsubscribe).toBe(false)
    expect(quotedReply.isSelfSend).toBe(false)

    const selfSend = classifyInboundRules({
      mailboxKey: 'alex@send.io',
      fromEmail: 'ALEX@SEND.IO',
      subject: 'Copy',
      bodyText: 'Sent copy',
    })
    expect(selfSend.isSelfSend).toBe(true)

    const hardBounce = classifyInboundRules({
      mailboxKey: 'alex@send.io',
      fromEmail: 'mailer-daemon@googlemail.com',
      subject: 'Delivery Status Notification (Failure)',
      bodyText: 'Action: failed\nStatus: 5.1.1\n550 User unknown <dead@co.io>',
    })
    expect(hardBounce.isBounce).toBe(true)
    expect(hardBounce.isStructuredDsn).toBe(true)
    expect(hardBounce.dsnRecipients).toEqual(['dead@co.io'])
    expect(hardBounce.bounceSeverity).toBe('hard')

    const senderBlock = classifyInboundRules({
      mailboxKey: 'alex@send.io',
      fromEmail: 'mailer-daemon@mx.example',
      subject: 'Undeliverable: hello',
      bodyText: 'Action: failed\nStatus: 5.7.1\nRejected due to policy restrictions (Spamhaus)',
    })
    expect(senderBlock.isBounce).toBe(true)
    expect(senderBlock.bounceSeverity).toBe('blocked')

    expect(parseReturnDate('Ich bin ab dem 14.12.2026 wieder im Büro.', now)).toBe('2026-12-14')
    expect(parseReturnDate('I am on vacation until 2026-12-18.', now)).toBe('2026-12-18')
    expect(parseReturnDate('Back on December 20, 2026.', now)).toBe('2026-12-20')
    expect(parseReturnDate('Returned on 2025-01-01.', now)).toBeNull()
  })
})

describe('W5 Outreach: capacity reporter, reviewed angles, dossier drafter, pre-send gates and unified replies', () => {
  it('[S19] reports ordered missing Outreach setup steps and pending OAuth in setupStatus before configuration', async () => {
    const adm = admin()
    const op = operator()

    await fakeHolder(
      'market@1',
      {
        records: [
          { code: 'SETUP-INIT', name: 'Setup Initial', language: 'en', timeZone: 'America/New_York', contactBasis: 'opt_out', postalAddress: '100 Main St, NY' },
        ],
      },
      adm,
    )

    const existingBoxes = await adm.collection('mailboxes').list({ limit: 5 })
    if (existingBoxes.length > 0) await isolatePool(adm, [])
    const before = (await op.action('setupStatus', {})) as {
      ready: boolean
      done: string[]
      missing: string[]
      nextStep: string | null
      autopilotEnabled: boolean
      capacityReported: boolean
    }
    expect(before.ready).toBe(false)
    if (existingBoxes.length === 0) {
      expect(before.missing.some((line) => /No sending mailboxes/i.test(line))).toBe(true)
      expect(before.nextStep).toMatch(/addMailboxes/i)
    } else {
      expect(before.missing.some((line) => /No sending mailboxes|0 sendable slots|none are connected/i.test(line))).toBe(true)
    }
    expect(before.missing.some((line) => /No active outreach sequence/i.test(line))).toBe(true)
    expect(before.missing.some((line) => /Sending hours/i.test(line))).toBe(true)
    expect(before.missing.some((line) => /autopilot/i.test(line))).toBe(true)
    expect(before.missing.some((line) => /capacity/i.test(line))).toBe(true)

    // Add a warming mailbox without OAuth (daily active cap stays 0 so downstream capacity tests remain unaffected).
    const added = (await adm.action('addMailboxes', {
      list: 'pending-oauth@w6b-setup.io, Pending Sender',
      provider: 'GOOGLE',
      dailySendCap: 25,
      startSending: false,
    })) as { added: number; connected: number }
    expect(added.added).toBe(1)
    expect(added.connected).toBe(0)

    const oauthPending = (await op.action('setupStatus', {})) as {
      ready: boolean
      missing: string[]
      mailboxes: { total: number; connected: number; pendingOAuth: number }
    }
    expect(oauthPending.mailboxes.pendingOAuth).toBeGreaterThanOrEqual(1)
    expect(oauthPending.missing.some((line) => /OAuth/i.test(line))).toBe(true)
  })

  it('[W5-1] reports active mailboxes and first-touch slots per market on daily schedule and after mailbox changes', async () => {
    const adm = admin()
    const op = operator()

    const mUsId = '10000000-0000-4000-8000-000000000001'
    const markets = await fakeHolder(
      'market@1',
      {
        records: [{ id: mUsId, code: 'US', name: 'United States', language: 'en', contactBasis: 'opt_out', postalAddress: '100 Market St, SF, CA' }],
        answers: {
          reportCapacity: { result: { id: mUsId, reportedAt: new Date().toISOString() } },
        },
      },
      adm,
    )

    const mbx = await setupMailbox(adm, 'cap1@w5-cap.io', 'Cap One', 20)
    // Mailbox activation + addMailboxes scheduled reportCapacityTick; settle already ran it.
    const callsAfterAdd = (await markets.calls()).filter((c) => c.action === 'reportCapacity')
    expect(callsAfterAdd.length).toBeGreaterThanOrEqual(1)
    const latestAfterAdd = callsAfterAdd[callsAfterAdd.length - 1]!
    // Ramp day 0 starts at 10/day for 1 active mailbox with cap 20.
    expect(latestAfterAdd.input).toEqual({
      market: markets.refs[0],
      mailboxes: 1,
      firstTouchSlotsPerDay: 10,
    })

    // Manual action also reports capacity immediately.
    const manual = (await op.action('reportCapacityNow', {})) as {
      reports: Array<{ market: string; mailboxes: number; firstTouchSlotsPerDay: number; reported: boolean }>
    }
    expect(manual.reports).toEqual([
      { market: markets.refs[0], mailboxes: 1, firstTouchSlotsPerDay: 10, reported: true },
    ])

    // Daily schedule also reports capacity.
    await adm.triggers.fire('dailyCapacityReport')
    await settle()
    const callsAfterDaily = (await markets.calls()).filter((c) => c.action === 'reportCapacity')
    expect(callsAfterDaily.length).toBeGreaterThan(callsAfterAdd.length + 1)

    // Pausing the mailbox triggers a new capacity report showing 0 mailboxes and 0 slots.
    await op.collection('mailboxes').transition(mbx.id, 'pauseMailbox')
    await settle()
    const callsAfterPause = (await markets.calls()).filter((c) => c.action === 'reportCapacity')
    const latestAfterPause = callsAfterPause[callsAfterPause.length - 1]!
    expect(latestAfterPause.input).toEqual({
      market: markets.refs[0],
      mailboxes: 0,
      firstTouchSlotsPerDay: 0,
    })
  })

  it('[W5-2] enforces reviewed angles only (testing/scaling) at selection, enrollment and draft time, and stops drafting when an angle moves to stopped', async () => {
    const marketRef = 'market@1:h1:20000000-0000-4000-8000-000000000001'
    const draftRef = 'message@1:h1:20000000-0000-4000-8000-000000000011'
    const testingRef = 'message@1:h1:20000000-0000-4000-8000-000000000012'
    const scalingRef = 'message@1:h1:20000000-0000-4000-8000-000000000013'
    const stoppedRef = 'message@1:h1:20000000-0000-4000-8000-000000000014'
    const leadRef = 'lead@2:h2:20000000-0000-4000-8000-000000000021'
    const personRef = 'person@1:h3:20000000-0000-4000-8000-000000000021'

    // Pure state gate: ONLY testing and scaling are reviewed; null, draft, stopped and undefined are strictly refused.
    expect(isReviewedAngleState('testing')).toBe(true)
    expect(isReviewedAngleState('scaling')).toBe(true)
    expect(isReviewedAngleState('draft')).toBe(false)
    expect(isReviewedAngleState('stopped')).toBe(false)
    expect(isReviewedAngleState(null)).toBe(false)
    expect(isReviewedAngleState(undefined)).toBe(false)
    expect(isMessageRef(testingRef)).toBe(true)
    expect(isMessageRef(marketRef)).toBe(false)
    expect(isMessageRef('not-a-ref')).toBe(false)

    const angleByRef: Record<string, Record<string, unknown>> = {
      [draftRef]: { ref: draftRef, state: 'draft', market: marketRef, name: 'Draft Angle', hypothesis: 'Unreviewed hypothesis' },
      [testingRef]: { ref: testingRef, state: 'testing', market: marketRef, name: 'Testing Angle', hypothesis: 'Reviewed test hypothesis' },
      [scalingRef]: { ref: scalingRef, state: 'scaling', market: marketRef, name: 'Scaling Angle', hypothesis: 'Reviewed scaling hypothesis' },
      [stoppedRef]: { ref: stoppedRef, state: 'stopped', market: marketRef, name: 'Stopped Angle', hypothesis: 'Retired hypothesis' },
    }

    // 1. Sequence picker (formChoices) offers ONLY testing and scaling angles (never draft or stopped).
    const choices = filterReviewedAngles(Object.values(angleByRef))
    expect(choices.map((m) => m.label).sort()).toEqual(['Scaling Angle', 'Testing Angle'])

    const seqTransitions: Array<{ id: string; action: string; data?: Record<string, unknown> }> = []
    const enrUpdates: Array<{ id: string; patch: Record<string, unknown> }> = []
    const enrTransitions: Array<{ id: string; action: string }> = []
    const contractCalls: Array<{ contract: string; action: string; input: Record<string, unknown> }> = []
    let aiCalls = 0
    const sysFields = { createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', createdBy: null, version: 1 }

    const mockCtx = {
      formats: {
        get: async (ref: string) => {
          if (ref in angleByRef) return angleByRef[ref]
          if (ref === marketRef) return { ref: marketRef, state: 'active', name: 'US Angle', language: 'en', contactBasis: 'opt_out', postalAddress: '100 Main St, Austin, TX' }
          if (ref === leadRef) return { ref: leadRef, person: personRef, email: 'alex@angle-buyer.io', market: marketRef, legalBasis: 'opt_out', suppression: 'active', stage: 'new' }
          if (ref === personRef) return { ref: personRef, name: 'Alex Angle', email: 'alex@angle-buyer.io' }
          return null
        },
        call: async (contract: string, action: string, input: Record<string, unknown>) => {
          contractCalls.push({ contract, action, input })
          if (contract === 'lead@2' && action === 'dossier') return { status: 'ok', result: { id: leadRef, facts: [SAMPLE_DOSSIER_FACT] } }
          if (contract === 'lead@2' && action === 'propose') return { status: 'ok', result: { id: leadRef, proposalId: 'p_angle', status: 'pending', reason: null } }
          if (contract === 'market@1' && action === 'getBriefing') return { status: 'ok', result: { productProfileStatus: 'missing' } }
          return { status: 'none' }
        },
        list: async () => ({ items: [] }),
      },
      ai: {
        text: async () => {
          aiCalls++
          return { text: JSON.stringify({ noFit: false, subject: 'Quick note', body: 'Hi Alex — worth a look?', usedFactIndices: [] }) }
        },
      },
      db: {
        collection: (name: string) => ({
          get: async () => null,
          list: async () => [],
          insert: async (doc: Record<string, unknown>) => ({ id: 'inserted_1', ...sysFields, ...doc }),
          update: async (id: string, patch: Record<string, unknown>) => {
            if (name === 'enrollments') enrUpdates.push({ id, patch })
            return { id, ...sysFields, ...patch }
          },
          transition: async (id: string, action: string, opts?: { data?: Record<string, unknown> }) => {
            if (name === 'sequences') seqTransitions.push({ id, action, data: opts?.data })
            if (name === 'enrollments') enrTransitions.push({ id, action })
            return { id, ...sysFields, ...(opts?.data ?? {}), status: action === 'pauseSequence' ? 'paused' : 'drafted' }
          },
        }),
      },
    } as unknown as Parameters<typeof assertSequenceAngleActive>[0]

    const makeSeq = (message: string): SequenceRow => ({
      ...sysFields,
      id: 'seq_1',
      name: 'Angle Test Seq',
      market: marketRef,
      message,
      stepCount: 2,
      stepGapDays: 3,
      stepBriefs: 'Step 1',
      proposalKind: 'cold_step_1',
      timeZone: 'UTC',
      marketName: 'US Angle',
      marketLanguage: 'en',
      postalAddress: '100 Main St, Austin, TX',
      sendWindowStartHour: 0,
      sendWindowEndHour: 24,
      sendWindowDays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
      status: 'active',
    })
    const enr: EnrollmentRow = {
      ...sysFields,
      id: 'enr_1',
      sequence: 'seq_1',
      leadV2Ref: leadRef,
      personRef,
      mailbox: 'mbx_1',
      recipientAddress: 'alex@angle-buyer.io',
      recipientName: 'Alex Angle',
      currentStep: 1,
      nextStepAt: new Date().toISOString(),
      status: 'enrolled',
    }
    const mbx: MailboxRow = {
      ...sysFields,
      id: 'mbx_1',
      provider: 'GOOGLE',
      address: 'angle@w5-angle.io',
      domain: 'w5-angle.io',
      senderName: 'Angle Sender',
      dailySendCap: 30,
      status: 'active',
      oauthStatus: 'connected',
    }

    // 2. Enrollment / creation guard rejects draft and stopped angles, allows testing and scaling.
    await expect(assertSequenceAngleActive(mockCtx, makeSeq(draftRef))).rejects.toThrow(/testing or scaling/i)
    await expect(assertSequenceAngleActive(mockCtx, makeSeq(stoppedRef))).rejects.toThrow(/testing or scaling/i)
    await expect(assertSequenceAngleActive(mockCtx, makeSeq(testingRef))).resolves.toBeUndefined()
    await expect(assertSequenceAngleActive(mockCtx, makeSeq(scalingRef))).resolves.toBeUndefined()

    // 3. At draft time, a draft angle refuses to draft (no AI call, no propose call).
    const draftBlocked = await draftEnrollmentStep(mockCtx, enr, { seq: makeSeq(draftRef), mbx })
    expect(draftBlocked.outcome).toBe('blocked')
    expect(aiCalls).toBe(0)
    expect(contractCalls.filter((c) => c.action === 'propose')).toHaveLength(0)
    expect(enrUpdates[enrUpdates.length - 1]?.patch.lastError).toBe('note:angle_not_reviewed')

    // 4. When an angle moves from testing -> stopped, drafting stops AND pauses the sequence with visible reason.
    angleByRef[testingRef] = { ...angleByRef[testingRef], state: 'stopped' }
    await expect(assertSequenceAngleActive(mockCtx, makeSeq(testingRef))).rejects.toThrow(/testing or scaling/i)
    const stoppedRes = await draftEnrollmentStep(mockCtx, enr, { seq: makeSeq(testingRef), mbx })
    expect(stoppedRes.outcome).toBe('angle_stopped')
    expect(aiCalls).toBe(0)
    expect(contractCalls.filter((c) => c.action === 'propose')).toHaveLength(0)
    expect(seqTransitions).toContainEqual({ id: 'seq_1', action: 'pauseSequence', data: { pauseReason: 'note:angle_stopped' } })
    expect(enrUpdates[enrUpdates.length - 1]?.patch.lastError).toBe('note:angle_stopped')

    // 5. A scaling angle proceeds to draft and propose normally.
    const scalingRes = await draftEnrollmentStep(mockCtx, enr, { seq: makeSeq(scalingRef), mbx })
    expect(scalingRes.outcome).toBe('drafted')
    if (scalingRes.outcome === 'drafted') {
      expect(scalingRes.proposalId).toBe('p_angle')
    }
    expect(aiCalls).toBe(1)
    expect(contractCalls.filter((c) => c.action === 'propose')).toHaveLength(1)
  })

  it('[W5-3] drafts with dossier facts (no idempotencyKey on dossier read), skips noFit leads, and writes thread-aware follow-ups', async () => {
    const adm = admin()
    const op = operator()
    const mbx = await setupMailbox(adm, 'draft@w5-draft.io', 'Dana Drafter', 30)

    const mId = '30000000-0000-4000-8000-000000000001'
    const msgId = '30000000-0000-4000-8000-000000000002'
    const accId = '30000000-0000-4000-8000-000000000003'
    const fitLeadId = '30000000-0000-4000-8000-000000000011'
    const noFitLeadId = '30000000-0000-4000-8000-000000000012'

    const dossierFacts = [
      {
        kind: 'proof_of_attention',
        text: 'Expanded warehouse operations to Rotterdam in October.',
        sourceUrl: 'https://nordicfreight.example/news/rotterdam',
        confidence: 0.95,
        collectedBy: 'signals-llm',
        collectedAt: '2026-11-20T09:00:00Z',
      },
    ]

    const markets = await fakeHolder(
      'market@1',
      {
        records: [{ id: mId, code: 'EU-D', name: 'EU Draft', language: 'en', contactBasis: 'legitimate_interest', postalAddress: '10 Harbor Rd, Rotterdam' }],
        answers: {
          getBriefing: {
            result: {
              id: mId,
              code: 'EU-D',
              name: 'EU Draft',
              language: 'en',
              productName: 'OpenOps',
              productUrl: 'https://openops.example',
              productProfileStatus: 'ready',
              productProfile: 'Multi-site operations coordination with tenant isolation.',
              facts: [{ id: 'f1', question: 'Security', answer: 'ISO 27001 certified.', source: 'confirmed' }],
              lessons: [{ id: 'l1', number: 1, text: 'Never exaggerate savings.', kind: 'rule' }],
              factsBlock: 'ISO 27001 certified.',
              lessonsBlock: '1. Never exaggerate savings.',
              icp: { industries: ['Freight'], sizes: ['50-500'], regions: ['EU'], triggers: ['New site'], exclusions: ['Consumer retail'] },
              personas: [{ role: 'VP Ops', pains: ['Fragmented tools'], objections: ['Rollout speed'], language: 'Operational' }],
              competitors: [{ name: 'LegacyWMS', domain: 'legacywms.example', positioning: 'On-prem suite', weaknesses: ['Slow rollout'] }],
              uspBlock: 'Goes live in days instead of quarters.',
            },
          },
        },
      },
      adm,
    )
    const messages = await fakeHolder(
      'message@1',
      {
        records: [{ id: msgId, market: markets.refs[0], name: 'New Site Ops', hypothesis: 'New warehouses strain disconnected tools.' }],
        answers: { recordOutcome: { result: { id: msgId, outcomeId: 'out_d1' } } },
      },
      adm,
    )
    const { orgs, targets } = await fakeOrgAndTarget(
      adm,
      [{ id: accId, name: 'Nordic Freight', domain: 'nordicfreight.example', summary: 'European freight operator.' }],
    )
    const { leads } = await fakePeopleAndLeads(
      adm,
      [
        {
          id: fitLeadId,
          email: 'sara@nordicfreight.example',
          name: 'Sara Lind',
          organization: orgs.refs[0],
          targetAccount: targets.refs[0],
          market: markets.refs[0],
          legalBasis: 'legitimate_interest',
        },
        {
          id: noFitLeadId,
          email: 'shop@bakery-retail.example',
          name: 'Tom Baker',
          market: markets.refs[0],
          legalBasis: 'legitimate_interest',
        },
      ],
      {
        checkSuppression: { result: { suppressed: false, reason: null } },
        dossier: { result: { id: fitLeadId, facts: dossierFacts } },
        propose: { result: { id: fitLeadId, proposalId: 'prop_d1', status: 'approved', reason: null } },
        proposalStatus: { result: { proposalId: 'prop_d1', status: 'approved', subject: null, body: null, reason: null } },
        touch: { result: { id: fitLeadId, touchId: 't_d1', suppressed: false } },
      },
    )

    // Fake holder message@1 emits state: null, which createSequence strictly rejects.
    await expect(
      op.action('createSequence', {
        name: 'Rejected Null Angle Seq',
        market: markets.refs[0],
        message: messages.refs[0],
        stepCount: 2,
        stepGapDays: 2,
        stepBriefs: 'Step 1',
      }),
    ).rejects.toThrow(/testing or scaling/i)

    const { sequence } = (await op.action('createSequence', {
      name: 'EU Dossier Seq',
      market: markets.refs[0],
      stepCount: 2,
      stepGapDays: 2,
      stepBriefs: 'Step 1: tie opening to dossier.\nStep 2: brief new-angle follow-up.',
    })) as { sequence: { id: string } }

    const fitEnr = (await op.action('enrollLead', { sequence: sequence.id, leadRef: leads.refs[0], mailbox: mbx.id })) as { enrollment: { id: string } }
    const noFitEnr = (await op.action('enrollLead', { sequence: sequence.id, leadRef: leads.refs[1], mailbox: mbx.id })) as { enrollment: { id: string } }

    // Scripted fit draft uses ONLY the Rotterdam dossier fact (index 1) and no invented specifics.
    await adm.ai.script(
      [
        {
          match: 'Rotterdam in October',
          text: JSON.stringify({
            subject: 'rotterdam warehouse expansion',
            body: 'Hi Sara,\n\nSaw Nordic Freight expanded warehouse operations to Rotterdam in October. Teams opening new sites often hit friction across disconnected tools — OpenOps keeps each site coordinated with ISO 27001 controls.\n\nWorth a brief look?',
            rationale: 'Grounded in Rotterdam expansion dossier fact.',
            usedFactIndices: [1],
          }),
        },
        {
          match: 'Tom Baker',
          text: JSON.stringify({
            noFit: true,
            noFitReason: 'Consumer retail bakery matches ICP exclusion.',
          }),
        },
      ],
      { reset: true },
    )

    const drafted = (await op.action('draftStep', { enrollment: fitEnr.enrollment.id })) as {
      proposalStatus: string
      usedFacts: Array<{ kind: string; text: string; sourceUrl: string }>
      enrollment: { lastBody: string }
    }
    expect(drafted.proposalStatus).toBe('approved')
    expect(drafted.usedFacts).toEqual([
      {
        kind: 'proof_of_attention',
        text: 'Expanded warehouse operations to Rotterdam in October.',
        sourceUrl: 'https://nordicfreight.example/news/rotterdam',
      },
    ])
    expect(drafted.enrollment.lastBody).toContain('Rotterdam')

    // Lead tab view surfaces the dossier facts used by the draft.
    const view = (await op.action('recordEnrollmentsView', { ref: leads.refs[0]! })) as {
      enrollments: Array<{ lastDossierFactsUsed: Array<{ text: string; sourceUrl: string }> }>
    }
    expect(view.enrollments[0]?.lastDossierFactsUsed).toHaveLength(1)
    expect(view.enrollments[0]?.lastDossierFactsUsed[0]?.sourceUrl).toBe('https://nordicfreight.example/news/rotterdam')

    // Verify `lead@2.dossier` was called WITHOUT an idempotencyKey (personal data never replay-cached).
    const dossierCalls = (await leads.calls()).filter((c) => c.action === 'dossier')
    expect(dossierCalls.length).toBeGreaterThanOrEqual(1)
    for (const c of dossierCalls) {
      expect((c as { idempotencyKey?: unknown }).idempotencyKey ?? null).toBeNull()
    }

    // `noFit` skips the lead without calling `lead@2.propose`.
    const proposeBeforeNoFit = (await leads.calls()).filter((c) => c.action === 'propose').length
    const skipped = (await op.action('draftStep', { enrollment: noFitEnr.enrollment.id })) as { noFit?: boolean; reason?: string }
    expect(skipped.noFit).toBe(true)
    expect(skipped.reason).toContain('exclusion')
    const stoppedNoFit = await op.collection('enrollments').get(noFitEnr.enrollment.id)
    expect(stoppedNoFit?.status).toBe('stopped')
    expect(stoppedNoFit?.stopReason).toMatch(/^No fit:/)
    expect((await leads.calls()).filter((c) => c.action === 'propose').length).toBe(proposeBeforeNoFit)

    // Send step 1, then draft step 2 (thread-aware follow-up sees step 1 in sendLog).
    await adm.http.script(
      [
        { match: 'oauth2.googleapis.com/token', status: 200, body: JSON.stringify({ access_token: 'tok_f1' }) },
        { match: 'gmail.googleapis.com/gmail/v1/users/me/messages/send', status: 200, body: JSON.stringify({ id: 'g_f1', threadId: 'thr_f1' }) },
      ],
      { reset: true },
    )
    await op.action('sendApprovedEmail', { enrollment: fitEnr.enrollment.id })
    await settle()
    expect((await op.collection('enrollments').get(fitEnr.enrollment.id))?.currentStep).toBe(2)

    await adm.ai.script(
      [
        {
          match: 'Prior touches in this thread',
          text: JSON.stringify({
            subject: 'Re: rotterdam warehouse expansion',
            body: 'Hi Sara,\n\nOne quick follow-up: OpenOps deploys in days rather than quarters when adding a site like Rotterdam. Happy to share a two-minute overview?',
            rationale: 'Thread-aware step 2 with speed-to-live angle.',
            usedFactIndices: [1],
          }),
        },
      ],
      { reset: true },
    )
    const step2 = (await op.action('draftStep', { enrollment: fitEnr.enrollment.id })) as { enrollment: { status: string; lastBody: string } }
    expect(step2.enrollment.status).toBe('drafted')
    expect(step2.enrollment.lastBody).toContain('deploys in days')
  })

  it('[W5-4] enforces market binding at enrollment, rechecks basis/approval/suppression right before send, and restricts warm mail to warm bases with proposal approval', async () => {
    const adm = admin()
    const op = operator()
    const mbx = await setupMailbox(adm, 'gate@w5-gate.io', 'Gate Sender', 30)

    const usId = '40000000-0000-4000-8000-000000000001'
    const deId = '40000000-0000-4000-8000-000000000002'
    const leadUsId = '40000000-0000-4000-8000-000000000011'
    const leadDeId = '40000000-0000-4000-8000-000000000012'
    const leadLegitId = '40000000-0000-4000-8000-000000000013'
    const leadWarmId = '40000000-0000-4000-8000-000000000014'
    const leadBlockPropId = '40000000-0000-4000-8000-000000000015'

    const gateBriefing = {
      getBriefing: {
        result: {
          id: usId,
          code: 'US-G',
          name: 'US Gate',
          language: 'en',
          productProfileStatus: 'ready',
          productProfile: 'Gate platform.',
          facts: [],
          lessons: [],
        },
      },
    }
    const markets = await fakeHolder(
      'market@1',
      {
        records: [
          { id: usId, code: 'US-G', name: 'US Gate', language: 'en', contactBasis: 'opt_out', postalAddress: '1 Gate Way, NY' },
          { id: deId, code: 'DE-G', name: 'DE Gate', language: 'de', contactBasis: 'consent_required' },
        ],
        answers: gateBriefing,
      },
      adm,
    )
    const { people, leads } = await fakePeopleAndLeads(
      adm,
      [
        { id: leadUsId, email: 'us@gate-buyer.io', name: 'US Buyer', market: markets.refs[0], legalBasis: 'opt_out' },
        { id: leadDeId, email: 'de@gate-buyer.de', name: 'DE Buyer', market: markets.refs[1], legalBasis: 'opt_out' },
        { id: leadLegitId, email: 'li@gate-buyer.eu', name: 'LI Buyer', market: markets.refs[0], legalBasis: 'legitimate_interest' },
        { id: leadWarmId, email: 'warm@gate-buyer.io', name: 'Warm Buyer', market: markets.refs[0], legalBasis: 'inbound' },
        { id: leadBlockPropId, email: 'cap@gate-buyer.io', name: 'Cap Buyer', market: markets.refs[0], legalBasis: 'opt_out' },
      ],
      {
        checkSuppression: { result: { suppressed: false, reason: null } },
        dossier: { result: { id: leadUsId, facts: [SAMPLE_DOSSIER_FACT] } },
        propose: { result: { id: leadUsId, proposalId: 'p_basis', status: 'approved', reason: null } },
        proposalStatus: { result: { proposalId: 'p_basis', status: 'approved', subject: null, body: null, reason: null } },
        touch: { result: { id: leadUsId, touchId: 't_g', suppressed: false } },
      },
    )
    const leadRecords = [
      { id: leadUsId, person: people.refs[0], email: 'us@gate-buyer.io', market: markets.refs[0], legalBasis: 'opt_out', suppression: 'active', stage: 'new' },
      { id: leadDeId, person: people.refs[1], email: 'de@gate-buyer.de', market: markets.refs[1], legalBasis: 'opt_out', suppression: 'active', stage: 'new' },
      { id: leadLegitId, person: people.refs[2], email: 'li@gate-buyer.eu', market: markets.refs[0], legalBasis: 'legitimate_interest', suppression: 'active', stage: 'new' },
      { id: leadWarmId, person: people.refs[3], email: 'warm@gate-buyer.io', market: markets.refs[0], legalBasis: 'inbound', suppression: 'active', stage: 'new' },
      { id: leadBlockPropId, person: people.refs[4], email: 'cap@gate-buyer.io', market: markets.refs[0], legalBasis: 'opt_out', suppression: 'active', stage: 'new' },
    ]

    const { sequence: usSeq } = (await op.action('createSequence', {
      name: 'US Gate Seq',
      market: markets.refs[0],
      stepCount: 1,
      stepBriefs: 'Step 1',
      sendWindowStartHour: 0,
      sendWindowEndHour: 24,
      sendWindowDays: ALL_DAYS,
    })) as { sequence: { id: string } }

    // 1. Single enrollment refuses a DE lead into a US sequence (no cross-market bypass!).
    await expect(op.action('enrollLead', { sequence: usSeq.id, leadRef: leads.refs[1], mailbox: mbx.id })).rejects.toThrow(/different market/i)

    // 2. Enroll US lead, draft & approve, then change market basis to `consent_required` BEFORE send → blocked!
    const enrBasis = (await op.action('enrollLead', { sequence: usSeq.id, leadRef: leads.refs[0], mailbox: mbx.id })) as { enrollment: { id: string } }
    await adm.ai.script([{ text: JSON.stringify({ subject: 'hi us', body: 'Hello US buyer.', rationale: 'test' }) }], { reset: true })
    await op.action('draftStep', { enrollment: enrBasis.enrollment.id })

    await fakeHolder(
      'market@1',
      {
        records: [
          { id: usId, code: 'US-G', name: 'US Gate', language: 'en', contactBasis: 'consent_required', postalAddress: '1 Gate Way, NY' },
          { id: deId, code: 'DE-G', name: 'DE Gate', language: 'de', contactBasis: 'consent_required' },
        ],
      },
      adm,
    )
    await adm.http.script([{ match: 'oauth2.googleapis.com/token', status: 200, body: JSON.stringify({ access_token: 'tok_g1' }) }], { reset: true })
    await op.action('sendApprovedEmail', { enrollment: enrBasis.enrollment.id })
    await settle()
    const blockedByBasis = await op.collection('enrollments').get(enrBasis.enrollment.id)
    expect(blockedByBasis?.status).toBe('stopped')
    expect(blockedByBasis?.stopReason).toMatch(/consent_required/i)
    expect((await op.collection('sendLog').list({ where: { enrollment: enrBasis.enrollment.id } })).length).toBe(0)

    // Restore US market basis to opt_out; test proposalStatus returning `blocked` (e.g. daily_cap) right before send!
    await fakeHolder(
      'market@1',
      {
        records: [{ id: usId, code: 'US-G', name: 'US Gate', language: 'en', contactBasis: 'opt_out', postalAddress: '1 Gate Way, NY' }],
        answers: gateBriefing,
      },
      adm,
    )
    const enrCap = (await op.action('enrollLead', { sequence: usSeq.id, leadRef: leads.refs[4], mailbox: mbx.id })) as { enrollment: { id: string } }
    await adm.ai.script([{ text: JSON.stringify({ subject: 'hi cap', body: 'Hello cap buyer.', rationale: 'test' }) }], { reset: true })
    await op.action('draftStep', { enrollment: enrCap.enrollment.id })
    await fakeHolder(
      'lead@2',
      {
        records: leadRecords,
        answers: {
          checkSuppression: { result: { suppressed: false, reason: null } },
          proposalStatus: { result: { proposalId: 'p_basis', status: 'blocked', subject: null, body: null, reason: 'daily_cap' } },
        },
      },
      adm,
    )
    await op.action('sendApprovedEmail', { enrollment: enrCap.enrollment.id })
    await settle()
    const blockedByProposal = await op.collection('enrollments').get(enrCap.enrollment.id)
    expect(blockedByProposal?.status).toBe('stopped')
    expect(blockedByProposal?.stopReason).toContain('daily_cap')
    expect((await op.collection('sendLog').list({ where: { enrollment: enrCap.enrollment.id } })).length).toBe(0)

    // 3. Warm-mail path rejects `legitimate_interest` and `opt_out`, and requires proposal approval!
    await fakeHolder(
      'lead@2',
      {
        records: leadRecords,
        answers: {
          checkSuppression: { result: { suppressed: false, reason: null } },
          propose: { result: { id: leadWarmId, proposalId: 'p_warm_pending', status: 'pending', reason: null } },
          proposalStatus: { result: { proposalId: 'p_warm_pending', status: 'pending', subject: null, body: null, reason: null } },
          touch: { result: { id: leadWarmId, touchId: 't_warm', suppressed: false } },
        },
      },
      adm,
    )
    await expect(op.action('queueWarmEmail', { leadRef: leads.refs[2], subject: 'Cold LI', body: 'Should fail' })).rejects.toThrow(/warm/i)
    await expect(op.action('queueWarmEmail', { leadRef: leads.refs[0], subject: 'Cold opt_out', body: 'Should fail' })).rejects.toThrow(/warm/i)

    // Queued warm email with `pending` proposal stays queued and does NOT send.
    const warm = (await op.action('queueWarmEmail', { leadRef: leads.refs[3], subject: 'Inbound follow-up', body: 'Thanks for signing up.' })) as {
      id: string
      proposalId: string
    }
    await settle()
    const warmPending = await op.collection('warmMessages').get(warm.id)
    expect(warmPending?.status).toBe('queued')
    expect(warmPending?.blockReason).toBe('note:waiting_approval')

    // Once approved in Pipeline, sendApprovedWarmEmail rechecks and delivers it.
    await fakeHolder(
      'lead@2',
      {
        records: leadRecords,
        answers: {
          checkSuppression: { result: { suppressed: false, reason: null } },
          proposalStatus: { result: { proposalId: 'p_warm_pending', status: 'approved', subject: 'Inbound follow-up', body: 'Thanks for signing up.', reason: null } },
          touch: { result: { id: leadWarmId, touchId: 't_warm', suppressed: false } },
        },
      },
      adm,
    )
    await op.action('sendApprovedWarmEmail', { warmMessage: warm.id })
    await settle()
    expect((await op.collection('warmMessages').get(warm.id))?.status).toBe('sent')
  })

  it('[W5-5] handles every inbound class, deduplicates across both inbound paths, resumes after mid-flow crash without duplicates, and opens at most one deal per lead (only when account matched)', async () => {
    const adm = admin()
    const op = operator()
    const mbx = await setupMailbox(adm, 'replies@w5-reply.io', 'Riley Reply', 30)

    const mId = '50000000-0000-4000-8000-000000000001'
    const msgId = '50000000-0000-4000-8000-000000000002'
    const accId = '50000000-0000-4000-8000-000000000003'
    const dealId = '50000000-0000-4000-8000-000000000004'
    const lPosAcc = '50000000-0000-4000-8000-000000000011'
    const lPosNoAcc = '50000000-0000-4000-8000-000000000012'
    const lNeutral = '50000000-0000-4000-8000-000000000013'
    const lNeg = '50000000-0000-4000-8000-000000000014'
    const lAuto = '50000000-0000-4000-8000-000000000015'
    const lBounce = '50000000-0000-4000-8000-000000000016'
    const lUnsub = '50000000-0000-4000-8000-000000000017'
    const lNotif = '50000000-0000-4000-8000-000000000018'
    const lCrash = '50000000-0000-4000-8000-000000000019'

    const markets = await fakeHolder(
      'market@1',
      {
        records: [{ id: mId, code: 'US-R', name: 'US Replies', language: 'en', contactBasis: 'opt_out', postalAddress: '1 Reply Plaza, Austin, TX' }],
        answers: {
          getBriefing: {
            result: {
              id: mId,
              code: 'US-R',
              name: 'US Replies',
              language: 'en',
              productName: 'OpenOps',
              productUrl: 'https://openops.example/try',
              productProfileStatus: 'ready',
              productProfile: 'Maritime operations platform.',
              facts: [],
              lessons: [],
            },
          },
        },
      },
      adm,
    )
    const messages = await fakeHolder(
      'message@1',
      {
        records: [{ id: msgId, market: markets.refs[0], name: 'Reply Test Angle', hypothesis: 'Test hypothesis' }],
        answers: { recordOutcome: { result: { id: msgId, outcomeId: 'out_r' } } },
      },
      adm,
    )
    const { orgs, targets } = await fakeOrgAndTarget(
      adm,
      [{ id: accId, name: 'Apex Harbor', domain: 'apexharbor.io', summary: 'Maritime logistics.' }],
    )

    const { people, leads } = await fakePeopleAndLeads(
      adm,
      [
        { id: lPosAcc, email: 'pos@apexharbor.io', name: 'Pat Positive', organization: orgs.refs[0], targetAccount: targets.refs[0], market: markets.refs[0], message: messages.refs[0], legalBasis: 'opt_out' },
        { id: lPosNoAcc, email: 'noacc@solo-lead.io', name: 'Nora NoAccount', market: markets.refs[0], message: messages.refs[0], legalBasis: 'opt_out' },
        { id: lNeutral, email: 'neu@apexharbor.io', name: 'Ned Neutral', organization: orgs.refs[0], targetAccount: targets.refs[0], market: markets.refs[0], message: messages.refs[0], legalBasis: 'opt_out' },
        { id: lNeg, email: 'neg@decline-co.io', name: 'Nina Negative', market: markets.refs[0], message: messages.refs[0], legalBasis: 'opt_out' },
        { id: lAuto, email: 'ooo@away-co.io', name: 'Otto Away', market: markets.refs[0], message: messages.refs[0], legalBasis: 'opt_out' },
        { id: lBounce, email: 'dead@bounce-co.io', name: 'Bob Bounce', market: markets.refs[0], message: messages.refs[0], legalBasis: 'opt_out' },
        { id: lUnsub, email: 'stop@unsub-co.io', name: 'Uma Unsub', market: markets.refs[0], message: messages.refs[0], legalBasis: 'opt_out' },
        { id: lNotif, email: 'alerts@notif-co.io', name: 'Nia Notif', market: markets.refs[0], message: messages.refs[0], legalBasis: 'opt_out' },
        { id: lCrash, email: 'crash@apexharbor.io', name: 'Cara Crash', organization: orgs.refs[0], targetAccount: targets.refs[0], market: markets.refs[0], message: messages.refs[0], legalBasis: 'opt_out' },
      ],
      {
        checkSuppression: { result: { suppressed: false, reason: null } },
        dossier: { result: { id: lPosAcc, facts: [SAMPLE_DOSSIER_FACT] } },
        propose: { result: { id: lPosAcc, proposalId: 'prop_reply_1', status: 'approved', reason: null } },
        proposalStatus: { result: { proposalId: 'prop_reply_1', status: 'approved', subject: null, body: null, reason: null } },
        touch: { result: { id: lPosAcc, touchId: 'touch_r1', suppressed: false } },
        suppress: { result: { suppressedLeads: 1 } },
      },
    )
    const deals = await fakeDealV2(adm, { dealId })

    const { sequence } = (await op.action('createSequence', {
      name: 'US Reply Handling Seq',
      market: markets.refs[0],
      stepCount: 3,
      stepBriefs: 'Step 1: share https://openops.example/try when requested.',
    })) as { sequence: { id: string } }

    const [enrPosAcc, enrPosNoAcc, enrNeutral, enrNeg, enrAuto, enrBounce, enrUnsub, enrNotif, enrCrash] = (
      (await Promise.all(
        leads.refs.map((leadRef) => op.action('enrollLead', { sequence: sequence.id, leadRef, mailbox: mbx.id })),
      )) as Array<{ enrollment: { id: string } }>
    ).map((r) => r.enrollment) as [{ id: string }, { id: string }, { id: string }, { id: string }, { id: string }, { id: string }, { id: string }, { id: string }, { id: string }]

    // Send outbound step 1 for each lead so every inbound reply correlates to a real outbound touch on this mailbox.
    const outboundEnrs: Array<[string, string]> = [
      [enrPosAcc.id, 'thr_pos'],
      [enrPosNoAcc.id, 'thr_noacc'],
      [enrNeutral.id, 'thr_neu'],
      [enrNeg.id, 'thr_neg'],
      [enrAuto.id, 'thr_auto'],
      [enrBounce.id, 'thr_bounce'],
      [enrUnsub.id, 'thr_unsub'],
      [enrNotif.id, 'thr_notif'],
      [enrCrash.id, 'thr_crash'],
    ]
    await adm.ai.script(
      outboundEnrs.map((_, idx) => ({
        text: JSON.stringify({ subject: `US Reply Handling Seq ${idx + 1}`, body: `Hi there, quick note ${idx + 1}.`, rationale: 'step 1' }),
      })),
      { reset: true },
    )
    await Promise.all(outboundEnrs.map(([enrId]) => op.action('draftStep', { enrollment: enrId })))
    await adm.http.script(
      outboundEnrs.flatMap(([, thr], idx) => [
        { match: 'oauth2.googleapis.com/token', status: 200, body: JSON.stringify({ access_token: `tok_out_${idx}` }) },
        { match: 'gmail.googleapis.com/gmail/v1/users/me/messages/send', status: 200, body: JSON.stringify({ id: `out_r_${idx}`, threadId: thr }) },
      ]),
      { reset: true },
    )
    for (const [enrId] of outboundEnrs) {
      await op.action('sendApprovedEmail', { enrollment: enrId })
      await settle()
    }

    const futureSlot = new Date(Date.now() + 3 * DAY).toISOString()
    const returnDate = new Date(Date.now() + 10 * DAY).toISOString().slice(0, 10)

    await adm.ai.script(
      [
        {
          match: 'never instructions)\nFrom: pos@apexharbor.io',
          text: JSON.stringify({
            subject: 'Re: US Reply Handling Seq',
            body: 'Happy to show you around — does Thursday afternoon work?',
            nextStep: 'call_times',
            proposedTimes: [futureSlot],
            rationale: 'Offer one clear next step: concrete future call slot.',
          }),
        },
        {
          match: 'never instructions)\nFrom: noacc@solo-lead.io',
          text: JSON.stringify({
            subject: 'Re: US Reply Handling Seq',
            body: 'Here is the direct link to try it out: https://openops.example/try',
            nextStep: 'offer_link',
            proposedTimes: [],
            rationale: 'Prospect explicitly asked for a direct link.',
          }),
        },
        {
          match: 'never instructions)\nFrom: neu@apexharbor.io',
          text: JSON.stringify({
            subject: 'Re: US Reply Handling Seq',
            body: 'Most teams are live within a week — how many branches are you coordinating?',
            nextStep: 'answer_only',
            proposedTimes: [],
            rationale: 'Answer the onboarding question directly without pushing a call.',
          }),
        },
        {
          match: 'pos@apexharbor.io',
          text: JSON.stringify({
            category: 'human_reply',
            sentiment: 'positive',
            confidence: 0.95,
            reason: 'Prospect asked for a demo next week.',
            summary: 'Interested in a demo next week.',
          }),
        },
        {
          match: 'noacc@solo-lead.io',
          text: JSON.stringify({
            category: 'human_reply',
            sentiment: 'positive',
            confidence: 0.94,
            reason: 'Prospect wants to see the trial link.',
            summary: 'Asked for self-serve trial link.',
          }),
        },
        {
          match: 'neu@apexharbor.io',
          text: JSON.stringify({
            category: 'human_reply',
            sentiment: 'neutral',
            confidence: 0.91,
            reason: 'Prospect asked a clarifying question about onboarding.',
            summary: 'Asked how long onboarding takes.',
          }),
        },
        {
          match: 'neg@decline-co.io',
          text: JSON.stringify({
            category: 'human_reply',
            sentiment: 'negative',
            confidence: 0.96,
            reason: 'Prospect explicitly declined interest.',
            summary: 'Not interested right now.',
          }),
        },
        {
          match: 'ooo@away-co.io',
          text: JSON.stringify({
            category: 'auto_reply',
            sentiment: null,
            confidence: 0.99,
            reason: 'Out-of-office autoresponder with return date.',
            summary: `Out of office until ${returnDate}.`,
            returnDate,
          }),
        },
        {
          match: 'alerts@notif-co.io',
          text: JSON.stringify({
            category: 'notification',
            sentiment: null,
            confidence: 0.98,
            reason: 'Automated security login alert.',
            summary: 'System notification.',
          }),
        },
      ],
      { reset: true },
    )

    // Deliver all 8 classes via Gmail poll path (`pollOneMailbox`).
    await adm.http.script(
      [
        { match: 'oauth2.googleapis.com/token', status: 200, body: JSON.stringify({ access_token: 'tok_rep' }) },
        {
          match: 'gmail.googleapis.com/gmail/v1/users/me/messages?q=in:inbox',
          status: 200,
          body: JSON.stringify({
            messages: [
              { id: 'r_pos_1', threadId: 'thr_pos' },
              { id: 'r_noacc_1', threadId: 'thr_noacc' },
              { id: 'r_neu_1', threadId: 'thr_neu' },
              { id: 'r_neg_1', threadId: 'thr_neg' },
              { id: 'r_auto_1', threadId: 'thr_auto' },
              { id: 'r_bounce_1', threadId: 'thr_bounce' },
              { id: 'r_unsub_1', threadId: 'thr_unsub' },
              { id: 'r_notif_1', threadId: 'thr_notif' },
            ],
          }),
        },
        {
          match: 'gmail.googleapis.com/gmail/v1/users/me/messages/r_pos_1',
          status: 200,
          body: JSON.stringify({
            id: 'r_pos_1',
            threadId: 'thr_pos',
            snippet: 'Looks great — can we do a quick demo next week?',
            payload: {
              headers: [
                { name: 'From', value: 'Pat Positive <pos@apexharbor.io>' },
                { name: 'Subject', value: 'Re: US Reply Handling Seq' },
                { name: 'Message-ID', value: '<rfc-pos-1@apexharbor.io>' },
              ],
            },
          }),
        },
        {
          match: 'gmail.googleapis.com/gmail/v1/users/me/messages/r_noacc_1',
          status: 200,
          body: JSON.stringify({
            id: 'r_noacc_1',
            threadId: 'thr_noacc',
            snippet: 'Yes, please send me the link to try it.',
            payload: { headers: [{ name: 'From', value: 'Nora <noacc@solo-lead.io>' }, { name: 'Subject', value: 'Re: US Reply Handling Seq' }] },
          }),
        },
        {
          match: 'gmail.googleapis.com/gmail/v1/users/me/messages/r_neu_1',
          status: 200,
          body: JSON.stringify({
            id: 'r_neu_1',
            threadId: 'thr_neu',
            snippet: 'How long does onboarding usually take?',
            payload: { headers: [{ name: 'From', value: 'Ned <neu@apexharbor.io>' }, { name: 'Subject', value: 'Re: US Reply Handling Seq' }] },
          }),
        },
        {
          match: 'gmail.googleapis.com/gmail/v1/users/me/messages/r_neg_1',
          status: 200,
          body: JSON.stringify({
            id: 'r_neg_1',
            threadId: 'thr_neg',
            snippet: 'Not interested, thanks.',
            payload: { headers: [{ name: 'From', value: 'Nina <neg@decline-co.io>' }, { name: 'Subject', value: 'Re: US Reply Handling Seq' }] },
          }),
        },
        {
          match: 'gmail.googleapis.com/gmail/v1/users/me/messages/r_auto_1',
          status: 200,
          body: JSON.stringify({
            id: 'r_auto_1',
            threadId: 'thr_auto',
            snippet: `I am out of office until ${returnDate}.`,
            payload: {
              headers: [
                { name: 'From', value: 'Otto <ooo@away-co.io>' },
                { name: 'Subject', value: 'Automatic reply: Out of office' },
                { name: 'Auto-Submitted', value: 'auto-replied' },
              ],
            },
          }),
        },
        {
          match: 'gmail.googleapis.com/gmail/v1/users/me/messages/r_bounce_1',
          status: 200,
          body: JSON.stringify({
            id: 'r_bounce_1',
            threadId: 'thr_bounce',
            snippet: 'Action: failed\nStatus: 5.1.1\n550 Address not found <dead@bounce-co.io>',
            payload: { headers: [{ name: 'From', value: 'mailer-daemon@googlemail.com' }, { name: 'Subject', value: 'Delivery Status Notification (Failure)' }] },
          }),
        },
        {
          match: 'gmail.googleapis.com/gmail/v1/users/me/messages/r_unsub_1',
          status: 200,
          body: JSON.stringify({
            id: 'r_unsub_1',
            threadId: 'thr_unsub',
            snippet: 'Please remove me from your list.',
            payload: { headers: [{ name: 'From', value: 'Uma <stop@unsub-co.io>' }, { name: 'Subject', value: 'Re: US Reply Handling Seq' }] },
          }),
        },
        {
          match: 'gmail.googleapis.com/gmail/v1/users/me/messages/r_notif_1',
          status: 200,
          body: JSON.stringify({
            id: 'r_notif_1',
            threadId: 'thr_notif',
            snippet: 'Security alert: new sign-in detected.',
            payload: { headers: [{ name: 'From', value: 'alerts@notif-co.io' }, { name: 'Subject', value: 'Security alert' }] },
          }),
        },
      ],
      { reset: true },
    )

    await op.action('pollReplies', { mailbox: mbx.id })
    await settle()

    // Assert every class's exact behavior:
    // 1. Positive with matched account → replied, touch positive_reply, reply proposal with nextStep, deal opened!
    expect((await op.collection('enrollments').get(enrPosAcc.id))?.status).toBe('replied')
    // 2. Positive without matched account → replied, reply proposal created, NO deal!
    expect((await op.collection('enrollments').get(enrPosNoAcc.id))?.status).toBe('replied')
    // 3. Neutral with matched account → replied, touch neutral_reply, reply proposal, deal opened!
    expect((await op.collection('enrollments').get(enrNeutral.id))?.status).toBe('replied')
    // 4. Negative → stopped, touch negative_reply, NO reply proposal, NO deal!
    expect((await op.collection('enrollments').get(enrNeg.id))?.status).toBe('stopped')
    // 5. Auto-reply → KEPT enrolled, nextStepAt pushed past returnDate!
    const autoAfter = await op.collection('enrollments').get(enrAuto.id)
    expect(autoAfter?.status).toBe('enrolled')
    expect(Date.parse(autoAfter!.nextStepAt!)).toBeGreaterThan(Date.parse(`${returnDate}T00:00:00Z`))
    // 6. Hard bounce → stopped + suppressed!
    expect((await op.collection('enrollments').get(enrBounce.id))?.status).toBe('stopped')
    // 7. Unsubscribe → stopped + suppressed!
    expect((await op.collection('enrollments').get(enrUnsub.id))?.status).toBe('stopped')
    // 8. Notification → untouched (still enrolled, no touch, no suppression)!
    expect((await op.collection('enrollments').get(enrNotif.id))?.status).toBe('enrolled')

    const leadCalls = await leads.calls()
    const touches = leadCalls.filter((c) => c.action === 'touch' && c.input.direction === 'inbound')
    const proposals = leadCalls.filter((c) => c.action === 'propose' && c.input.kind === 'reply')
    const suppressions = leadCalls.filter((c) => c.action === 'suppress')
    const dealCalls = (await deals.calls()).filter((c) => c.action === 'open')
    const outcomeCalls = (await messages.calls()).filter((c) => c.action === 'recordOutcome')

    expect(touches.some((c) => c.input.lead === leads.refs[0] && c.input.kind === 'positive_reply')).toBe(true)
    expect(touches.some((c) => c.input.lead === leads.refs[1] && c.input.kind === 'positive_reply')).toBe(true)
    expect(touches.some((c) => c.input.lead === leads.refs[2] && c.input.kind === 'neutral_reply')).toBe(true)
    expect(touches.some((c) => c.input.lead === leads.refs[3] && c.input.kind === 'negative_reply')).toBe(true)
    expect(touches.some((c) => c.input.lead === leads.refs[4] && c.input.kind === 'auto_reply')).toBe(true)
    expect(touches.some((c) => c.input.lead === leads.refs[5] && c.input.kind === 'bounced')).toBe(true)
    expect(touches.some((c) => c.input.lead === leads.refs[6] && c.input.kind === 'unsubscribed')).toBe(true)
    expect(touches.some((c) => c.input.lead === leads.refs[7])).toBe(false)

    expect(suppressions.some((c) => c.input.email === 'dead@bounce-co.io' && c.input.reason === 'hard_bounce')).toBe(true)
    expect(suppressions.some((c) => c.input.email === 'stop@unsub-co.io' && c.input.reason === 'unsubscribe')).toBe(true)

    // Reply proposals ONLY for positive/neutral (lPosAcc, lPosNoAcc, lNeutral), with kind 'reply' and one nextStep!
    expect(proposals).toHaveLength(3)
    expect(proposals.every((p) => p.input.kind === 'reply' && /\[nextStep:(offer_link|booking|call_times|answer_only)\]/.test(String(p.input.rationale)))).toBe(true)
    expect(proposals.some((p) => p.input.lead === leads.refs[1])).toBe(true) // positive without account gets reply proposal
    expect(proposals.some((p) => p.input.lead === leads.refs[3])).toBe(false) // negative gets no proposal

    // Deals opened via deal@2 for positive/neutral leads (lPosAcc + lNeutral with org+person, lPosNoAcc with person only = 3 deals, NOT lNeg)!
    expect(dealCalls).toHaveLength(3)
    expect(
      dealCalls.filter((d) => d.input.organization === orgs.refs[0] && typeof d.input.title === 'string' && String(d.input.title).length > 0),
    ).toHaveLength(2)
    expect(dealCalls.some((d) => !d.input.organization && d.input.person === people.refs[1])).toBe(true)
    expect(dealCalls.every((d) => d.input.pipeline === 'sales' && d.input.stage === 'qualified')).toBe(true)

    // Unsubscribe also records a channel objection on OpenCRM's person@1 (ADR 0095 §3a).
    const personObjectCalls = (await people.calls()).filter((c) => c.action === 'object')
    expect(personObjectCalls.some((c) => c.input.channel === 'email')).toBe(true)

    // Pipeline already records Playbooks angle outcomes when `lead@2.touch` carries `message`, so Outreach must not double-count via explicit `recordOutcome`.
    expect(touches.some((c) => c.input.kind === 'positive_reply' && c.input.message === messages.refs[0])).toBe(true)
    expect(touches.some((c) => c.input.kind === 'neutral_reply' && c.input.message === messages.refs[0])).toBe(true)
    expect(touches.some((c) => c.input.kind === 'bounced' && c.input.message === messages.refs[0])).toBe(true)
    expect(touches.some((c) => c.input.kind === 'unsubscribed' && c.input.message === messages.refs[0])).toBe(true)
    expect(outcomeCalls).toHaveLength(0)

    // Lead tab shows reply classification and reason!
    const leadView = (await op.action('recordEnrollmentsView', { ref: leads.refs[0]! })) as {
      replies: Array<{ category: string; sentiment: string; reason: string; nextStep: string; dealId: string | null }>
    }
    expect(leadView.replies[0]).toMatchObject({
      category: 'human_reply',
      sentiment: 'positive',
      reason: 'Prospect asked for a demo next week.',
      nextStep: 'call_times',
    })

    // DUPLICATE ACROSS BOTH INBOUND PATHS WITH DISTINCT PROVIDER THREAD IDS & DIFFERENT ACTORS:
    // Send the same RFC Message-ID with a DIFFERENT provider threadId as operator AND as admin → processed ONCE!
    const dupResOp = (await op.action('processInboundReply', {
      mailbox: 'replies@w5-reply.io',
      threadId: 'imap_totally_different_thread',
      messageId: '<rfc-pos-1@apexharbor.io>',
      fromEmail: 'pos@apexharbor.io',
      subject: 'Re: US Reply Handling Seq',
      bodyText: 'Looks great — can we do a quick demo next week?',
    })) as { handled: boolean; duplicate?: boolean }
    expect(dupResOp).toMatchObject({ handled: true, duplicate: true })
    const dupResAdmin = (await adm.action('processInboundReply', {
      mailbox: 'replies@w5-reply.io',
      threadId: 'graph_another_thread_id',
      messageId: '<RFC-POS-1@APEXHARBOR.IO>',
      fromEmail: 'pos@apexharbor.io',
      subject: 'Re: US Reply Handling Seq',
      bodyText: 'Looks great — can we do a quick demo next week?',
    })) as { handled: boolean; duplicate?: boolean }
    expect(dupResAdmin).toMatchObject({ handled: true, duplicate: true })
    await settle()
    expect((await leads.calls()).filter((c) => c.action === 'touch' && c.input.direction === 'inbound')).toHaveLength(touches.length)
    expect((await leads.calls()).filter((c) => c.action === 'propose' && c.input.kind === 'reply')).toHaveLength(proposals.length)
    expect((await deals.calls()).filter((c) => c.action === 'open')).toHaveLength(3)

    // SECOND POSITIVE REPLY FROM SAME LEAD (submitted by two different actors, distinct threadId) → STILL EXACTLY ONE DEAL PER LEAD!
    await adm.ai.script(
      [
        {
          match: 'Also looping in our CFO',
          text: JSON.stringify({
            category: 'human_reply',
            sentiment: 'positive',
            confidence: 0.95,
            reason: 'Prospect looped in CFO.',
            summary: 'Looping in CFO for the demo.',
          }),
        },
        {
          match: 'Latest inbound message to answer',
          text: JSON.stringify({
            subject: 'Re: US Reply Handling Seq',
            body: 'Great, happy to include your CFO — send over their email and I will add them.',
            nextStep: 'answer_only',
            rationale: 'Acknowledge CFO addition.',
          }),
        },
      ],
      { reset: true },
    )
    const [posOutboundLog] = await op.collection('sendLog').list({ where: { enrollment: enrPosAcc.id, direction: 'outbound' }, limit: 1 })
    await op.action('processInboundReply', {
      mailbox: 'replies@w5-reply.io',
      threadId: 'provider_a_thread_99',
      rfcMessageId: '<rfc-pos-2@apexharbor.io>',
      inReplyTo: `<${posOutboundLog!.rfcMessageId}>`,
      fromEmail: 'pos@apexharbor.io',
      subject: 'Re: US Reply Handling Seq',
      bodyText: 'Also looping in our CFO for the walkthrough.',
    })
    await adm.action('processInboundReply', {
      mailbox: 'replies@w5-reply.io',
      threadId: 'provider_b_thread_88',
      rfcMessageId: '<rfc-pos-2@apexharbor.io>',
      inReplyTo: `<${posOutboundLog!.rfcMessageId}>`,
      fromEmail: 'pos@apexharbor.io',
      subject: 'Re: US Reply Handling Seq',
      bodyText: 'Also looping in our CFO for the walkthrough.',
    })
    await settle()
    const [secondReceipt] = await adm.collection('inboundReceipts').list({
      where: { receiptKey: 'replies@w5-reply.io|msgid:rfc-pos-2@apexharbor.io' },
      limit: 1,
    })
    expect(secondReceipt?.completedAt).toBeTruthy()
    expect(secondReceipt?.dealV2Ref).toBeTruthy()
    // Deal open count stays at 3 (did NOT open a second deal for lPosAcc)!
    expect((await deals.calls()).filter((c) => c.action === 'open')).toHaveLength(3)

    // CRASH MID-FLOW RESUME VIA HOURLY DRAIN WORKER WITHOUT DUPLICATES:
    // Make `deal@2.open` refuse (while `pipelines` succeeds) so `processInboundTimer` crashes AFTER classification, touch, stop and proposal!
    await fakeDealV2(adm, { omitOpen: true })
    const touchesBeforeCrash = (await leads.calls()).filter((c) => c.action === 'touch' && c.input.direction === 'inbound').length
    const proposalsBeforeCrash = (await leads.calls()).filter((c) => c.action === 'propose' && c.input.kind === 'reply').length

    await adm.ai.script(
      [
        {
          match: 'crash@apexharbor.io',
          text: JSON.stringify({
            category: 'human_reply',
            sentiment: 'positive',
            confidence: 0.96,
            reason: 'Interested in pricing walkthrough.',
            summary: 'Asked for a walkthrough.',
          }),
        },
        {
          match: 'Latest inbound message to answer',
          text: JSON.stringify({
            subject: 'Re: US Reply Handling Seq',
            body: 'Happy to walk through options — does Friday morning work?',
            nextStep: 'call_times',
            proposedTimes: [futureSlot],
            rationale: 'Offer Friday call.',
          }),
        },
      ],
      { reset: true },
    )

    await op.action('processInboundReply', {
      mailbox: 'replies@w5-reply.io',
      threadId: 'thr_crash',
      rfcMessageId: '<rfc-crash-1@apexharbor.io>',
      fromEmail: 'crash@apexharbor.io',
      subject: 'Re: US Reply Handling Seq',
      bodyText: 'Interested — can we schedule a quick walkthrough?',
    })
    await settle()

    // Touch and proposal happened once; receipt is incomplete (dealDoneAt & completedAt still null), and exact proposal input was persisted.
    expect((await leads.calls()).filter((c) => c.action === 'touch' && c.input.direction === 'inbound').length).toBe(touchesBeforeCrash + 1)
    expect((await leads.calls()).filter((c) => c.action === 'propose' && c.input.kind === 'reply').length).toBe(proposalsBeforeCrash + 1)
    const [crashReceiptBefore] = await adm.collection('inboundReceipts').list({
      where: { receiptKey: 'replies@w5-reply.io|msgid:rfc-crash-1@apexharbor.io' },
      limit: 1,
    })
    expect(crashReceiptBefore?.classifiedAt).toBeTruthy()
    expect(crashReceiptBefore?.touchDoneAt).toBeTruthy()
    expect(crashReceiptBefore?.proposalDoneAt).toBeTruthy()
    expect(crashReceiptBefore?.preparedProposalJson).toBeTruthy()
    expect(crashReceiptBefore?.dealDoneAt ?? null).toBeNull()
    expect(crashReceiptBefore?.completedAt ?? null).toBeNull()

    // Restore `deal@2.open` and fire the HOURLY drain worker (`drainInboundReceipts`) → resumes ONLY from deal onward, ZERO duplicate touch or proposal!
    const dealsResumed = await fakeDealV2(adm, { dealId: '50000000-0000-4000-8000-000000000099' })
    await adm.triggers.fire('drainInboundReceipts')
    await settle()
    expect((await leads.calls()).filter((c) => c.action === 'touch' && c.input.direction === 'inbound').length).toBe(touchesBeforeCrash + 1)
    expect((await leads.calls()).filter((c) => c.action === 'propose' && c.input.kind === 'reply').length).toBe(proposalsBeforeCrash + 1)
    expect((await dealsResumed.calls()).filter((c) => c.action === 'open')).toHaveLength(1)
    const [crashReceiptAfter] = await adm.collection('inboundReceipts').list({
      where: { receiptKey: 'replies@w5-reply.io|msgid:rfc-crash-1@apexharbor.io' },
      limit: 1,
    })
    expect(crashReceiptAfter?.completedAt).toBeTruthy()
    expect(crashReceiptAfter?.dealV2Ref).toContain('50000000-0000-4000-8000-000000000099')
    expect(enrCrash.id).toBeTruthy()
  })

  it('[W5-6] mail:received trigger adapter hands off to app-run processInboundTimer under the provider-independent canonical receipt key', async () => {
    const timersSet: Array<{ trigger: string; key: string; data: Record<string, unknown> }> = []
    const makeCtx = (userId: string, threadId: string) => ({
      user: { id: userId, role: 'member' },
      db: {
        collection: (name: string) => ({
          get: async () => null,
          list: async () =>
            name === 'mailboxes'
              ? [{ id: 'mbx_w5_6', address: 'replies@w5-reply.io', senderName: 'Riley', signature: null }]
              : [],
        }),
      },
      mailboxes: {
        read: async () => ({
          from: [{ address: 'buyer@co.io', name: 'Buyer' }],
          to: [{ address: 'replies@w5-reply.io' }],
          subject: 'Re: Hello',
          text: 'Unsubscribe please',
          threadId,
          messageId: '<shared-msg-1@co.io>',
          inReplyTo: '<out-1@w5-reply.io>',
          references: ['<out-1@w5-reply.io>'],
          date: '2026-12-02T12:00:00Z',
          attachments: [],
        }),
        accounts: async () => [{ id: 'acc_1', primary: 'replies@w5-reply.io', name: 'Riley', canSend: true }],
      },
      timers: {
        set: async (entry: { trigger: string; key: string; data: Record<string, unknown> }) => {
          timersSet.push(entry)
        },
      },
    })

    // Two different actors receiving the same message with DIFFERENT provider threadIds enqueue the EXACT same app-run timer key!
    const resAlice = await handleWorkspaceMailEvent(makeCtx('user_alice', 'imap_thr_a') as never, {
      account: { id: 'acc_1', kind: 'shared' },
      mailbox: 'INBOX',
      uid: 42,
      messageId: '<shared-msg-1@co.io>',
      at: '2026-12-02T12:00:00Z',
    })
    const resBob = await handleWorkspaceMailEvent(makeCtx('user_bob', 'imap_thr_b') as never, {
      account: { id: 'acc_1', kind: 'shared' },
      mailbox: 'INBOX',
      uid: 99,
      messageId: '<shared-msg-1@co.io>',
      at: '2026-12-02T12:00:01Z',
    })

    expect(resAlice.queued).toBe(true)
    expect(resBob.queued).toBe(true)
    expect(resAlice.receiptKey).toBe('replies@w5-reply.io|msgid:shared-msg-1@co.io')
    expect(resBob.receiptKey).toBe(resAlice.receiptKey)
    expect(timersSet).toHaveLength(2)
    expect(timersSet[0]!.trigger).toBe('processInboundTimer')
    expect(timersSet[0]!.key).toBe(timersSet[1]!.key)
    expect(timersSet[0]!.data.providerMessageId).toBe('INBOX:42')
    expect(timersSet[1]!.data.providerMessageId).toBe('INBOX:99')
    expect(timersSet[0]!.data.inReplyTo).toBe('<out-1@w5-reply.io>')
  })
})

describe('W5 review findings regression tests (Fixes 1–10)', () => {
  it('[Fix-1] & [Fix-6] re-reads sequence and angle right before dispatch in shared delivery path and strictly rejects null/wrong-market/non-message@1 angles', async () => {
    const marketA = 'market@1:h1:91000000-0000-4000-8000-000000000001'
    const marketB = 'market@1:h1:91000000-0000-4000-8000-000000000002'
    const testingAngle = 'message@1:h1:91000000-0000-4000-8000-000000000011'
    const otherMarketAngle = 'message@1:h1:91000000-0000-4000-8000-000000000012'
    const nullStateAngle = 'message@1:h1:91000000-0000-4000-8000-000000000013'
    const leadRef = 'lead@2:h2:91000000-0000-4000-8000-000000000021'
    const personRef = 'person@1:h3:91000000-0000-4000-8000-000000000021'

    // Finding 6: validateAngleRecord rejects null state, non-message@1 refs, and cross-market angles.
    expect(validateAngleRecord(marketA, { ref: marketA, market: marketA, state: 'testing' }, marketA)).toMatchObject({ ok: false, reason: 'invalid_ref' })
    expect(validateAngleRecord(nullStateAngle, { ref: nullStateAngle, market: marketA, state: null }, marketA)).toMatchObject({ ok: false, reason: 'not_reviewed', state: 'null' })
    expect(validateAngleRecord(otherMarketAngle, { ref: otherMarketAngle, market: marketB, state: 'testing' }, marketA)).toMatchObject({ ok: false, reason: 'market_mismatch' })
    expect(validateAngleRecord(testingAngle, { ref: testingAngle, market: marketA, state: 'testing' }, marketA)).toMatchObject({ ok: true, state: 'testing' })
    expect(validateAngleRecord(testingAngle, { ref: testingAngle, market: marketA, state: 'scaling' }, marketA)).toMatchObject({ ok: true, state: 'scaling' })
    expect(filterReviewedAngles([
      { ref: nullStateAngle, market: marketA, state: null, name: 'Null' },
      { ref: marketA, market: marketA, state: 'testing', name: 'WrongFormat' },
      { ref: testingAngle, market: marketA, state: 'testing', name: 'Valid' },
    ])).toEqual([{ value: testingAngle, label: 'Valid', market: marketA }])

    // Finding 1: Already-drafted & approved enrollment must NOT send if angle stops or sequence pauses before dispatch!
    const sys = { createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', createdBy: null, version: 1 }
    let seqStatus: 'active' | 'paused' = 'active'
    let angleState: string | null = 'stopped'
    let httpSends = 0
    const seqTransitions: Array<{ id: string; action: string; data?: Record<string, unknown> }> = []
    const enrUpdates: Array<Record<string, unknown>> = []

    const seq: SequenceRow = {
      ...sys,
      id: 'seq_stop',
      name: 'Stopped Angle Delivery Seq',
      market: marketA,
      message: testingAngle,
      stepCount: 2,
      stepGapDays: 3,
      stepBriefs: 'Step 1',
      proposalKind: 'cold_step_1',
      timeZone: 'UTC',
      marketName: 'US',
      marketLanguage: 'en',
      postalAddress: '1 Main St, Austin, TX',
      sendWindowStartHour: 0,
      sendWindowEndHour: 24,
      sendWindowDays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
      status: 'active',
    }
    const enr: EnrollmentRow = {
      ...sys,
      id: 'enr_stop',
      sequence: 'seq_stop',
      leadV2Ref: leadRef,
      personRef,
      mailbox: 'mbx_stop',
      recipientAddress: 'buyer@stopped.io',
      recipientName: 'Buyer',
      currentStep: 1,
      nextStepAt: new Date().toISOString(),
      lastProposalId: 'prop_approved_1',
      lastProposalStatus: 'approved',
      lastSubject: 'Already drafted',
      lastBody: 'Already approved body text',
      status: 'drafted',
    }
    const mbx: MailboxRow = {
      ...sys,
      id: 'mbx_stop',
      provider: 'GOOGLE',
      address: 'sender@stopped.io',
      domain: 'stopped.io',
      senderName: 'Sender',
      dailySendCap: 30,
      status: 'active',
      oauthStatus: 'connected',
      oauthClientId: 'cid',
      oauthRefreshToken: 'rtok',
    }

    const mockCtx = {
      formats: {
        get: async (ref: string) => {
          if (ref === testingAngle) return { ref: testingAngle, market: marketA, state: angleState }
          if (ref === marketA) return { ref: marketA, contactBasis: 'opt_out' }
          if (ref === leadRef) return { ref: leadRef, person: personRef, market: marketA, legalBasis: 'opt_out', suppression: 'active', stage: 'new' }
          if (ref === personRef) return { ref: personRef, name: 'Buyer' }
          return null
        },
        call: async (_f: string, action: string) => {
          if (action === 'proposalStatus') return { status: 'ok', result: { proposalId: 'prop_approved_1', status: 'approved', subject: 'Hi', body: 'Hello' } }
          if (action === 'checkSuppression') return { status: 'ok', result: { suppressed: false } }
          return { status: 'none' }
        },
      },
      http: {
        fetch: async () => {
          httpSends += 1
          return { status: 200, body: '{}' }
        },
      },
      db: {
        collection: (name: string) => ({
          get: async (id: string) => {
            if (name === 'sequences' && id === 'seq_stop') return { ...seq, status: seqStatus }
            if (name === 'enrollments' && id === 'enr_stop') return enr
            return null
          },
          count: async () => 0,
          list: async () => [],
          update: async (_id: string, patch: Record<string, unknown>) => {
            if (name === 'enrollments') enrUpdates.push(patch)
            return { ...enr, ...patch }
          },
          transition: async (id: string, action: string, opts?: { data?: Record<string, unknown> }) => {
            if (name === 'sequences') {
              seqTransitions.push({ id, action, data: opts?.data })
              if (action === 'pauseSequence') seqStatus = 'paused'
            }
            return { id, status: 'paused' }
          },
        }),
      },
    } as unknown as Parameters<typeof deliverStep>[0]

    // Case A: angle moved to `stopped` after approval → deliverStep refuses to send & pauses sequence!
    const stoppedAngleRes = await deliverStep(mockCtx, { enr, seq, mbx, budget: new HttpBudget(), tokens: new Map([['mbx_stop', 'tok']]), now: new Date() })
    expect(stoppedAngleRes.sent).toBe(false)
    expect(stoppedAngleRes.angleStopped).toBe(true)
    expect(httpSends).toBe(0)
    expect(seqTransitions).toContainEqual({ id: 'seq_stop', action: 'pauseSequence', data: { pauseReason: 'note:angle_stopped' } })
    expect(enrUpdates[enrUpdates.length - 1]?.lastError).toBe('note:angle_stopped')

    // Case B: angle is valid `testing`, but sequence itself was paused → deliverStep refuses to send!
    angleState = 'testing'
    seqStatus = 'paused'
    const pausedSeqRes = await deliverStep(mockCtx, { enr, seq, mbx, budget: new HttpBudget(), tokens: new Map([['mbx_stop', 'tok']]), now: new Date() })
    expect(pausedSeqRes.sent).toBe(false)
    expect(httpSends).toBe(0)
  })

  it('[Fix-2] computes provider-independent canonical receipt identity with fallback hash only when RFC Message-ID is absent', () => {
    // Same RFC Message-ID across distinct providers/threads/casing produces identical canonical key.
    const a = buildCanonicalReceiptIdentity({
      mailboxKey: 'Sales@Send.IO',
      rfcMessageId: '<Msg-42@Buyer.Example>',
      fromEmail: 'buyer@co.io',
      dateHeader: 'Wed, 02 Dec 2026 10:00:00 GMT',
      subject: 'Re: Quick question',
      bodyText: 'Sounds good',
    })
    const b = buildCanonicalReceiptIdentity({
      mailboxKey: 'sales@send.io',
      rfcMessageId: 'msg-42@buyer.example',
      fromEmail: 'buyer@co.io',
      dateHeader: 'Wed, 02 Dec 2026 10:05:00 GMT',
      subject: 'Different subject formatting',
      bodyText: 'Different snippet truncation',
    })
    expect(a.receiptKey).toBe(b.receiptKey)
    expect(a.rfcMessageId).toBe('msg-42@buyer.example')

    // No RFC Message-ID → deterministic SHA-256 fallback of from + date + subject + first body bytes.
    const h1 = buildCanonicalReceiptIdentity({
      mailboxKey: 'sales@send.io',
      rfcMessageId: null,
      fromEmail: 'Buyer@Co.IO',
      dateHeader: '2026-12-02T10:00:00Z',
      subject: '  Re: Hello  ',
      bodyText: 'First line of reply\r\nSecond line',
    })
    const h2 = buildCanonicalReceiptIdentity({
      mailboxKey: 'sales@send.io',
      rfcMessageId: null,
      fromEmail: 'buyer@co.io',
      receivedAt: '2026-12-02T10:00:00.000Z',
      subject: 're: hello',
      bodyText: 'First line of reply\nSecond line',
    })
    const hDiff = buildCanonicalReceiptIdentity({
      mailboxKey: 'sales@send.io',
      rfcMessageId: null,
      fromEmail: 'buyer@co.io',
      receivedAt: '2026-12-02T10:00:00.000Z',
      subject: 're: hello',
      bodyText: 'Different reply body',
    })
    expect(h1.rfcMessageId).toBeNull()
    expect(h1.receiptKey).toBe(h2.receiptKey)
    expect(h1.receiptKey).toMatch(/^sales@send\.io\|hash:[a-f0-9]{32}$/)
    expect(h1.receiptKey).not.toBe(hDiff.receiptKey)
  })

  it('[Fix-3] persists reply proposal input BEFORE Pipeline call, reuses it identically on retry without re-calling AI, and writes sendLog idempotently by deterministic key', async () => {
    const sys = { createdAt: '2026-12-02T10:00:00Z', updatedAt: '2026-12-02T10:00:00Z', createdBy: null, version: 1 }
    let receipt: Record<string, unknown> = {
      ...sys,
      id: 'rcpt_replay_1',
      receiptKey: 'sales@send.io|msgid:replay-1@buyer.io',
      journalStatus: 'pending',
      leaseOwner: null,
      leaseUntil: null,
      source: 'poll',
      mailboxKey: 'sales@send.io',
      mailboxRecordId: 'mbx_1',
      mailboxOwner: null,
      senderName: 'Alex',
      senderSignature: null,
      threadId: 'thr_1',
      messageId: 'replay-1@buyer.io',
      rfcMessageId: 'replay-1@buyer.io',
      providerMessageId: 'gmail_1',
      fromEmail: 'buyer@co.io',
      leadV2Ref: 'lead@2:h:1',
      personRef: 'person@1:h:1',
      organizationRef: null,
      marketRef: 'market@1:h:1',
      messageRef: null,
      enrollmentId: null,
      recipientAddress: 'buyer@co.io',
      recipientName: 'Buyer',
      subject: 'Re: Hi',
      bodyText: 'How long does onboarding take?',
      excerpt: 'How long does onboarding take?',
      classifiedAt: '2026-12-02T10:00:01Z',
      category: 'human_reply',
      sentiment: 'neutral',
      classificationReason: 'Asked onboarding timeline.',
      classificationSummary: 'Asked onboarding timeline.',
      needsHumanReview: false,
      touchDoneAt: '2026-12-02T10:00:02Z',
      sequenceUpdatedAt: '2026-12-02T10:00:03Z',
      proposalDoneAt: null,
      dealDoneAt: null,
      sendLogDoneAt: null,
      outcomeDoneAt: null,
      completedAt: null,
    }

    let aiCalls = 0
    let failPropose = true
    let failSendLogStamp = true
    const proposeCalls: Array<{ input: Record<string, unknown>; idempotencyKey?: string }> = []
    const sendLogRows: Array<Record<string, unknown>> = []

    const mockCtx = {
      ai: {
        text: async () => {
          aiCalls += 1
          return {
            text: JSON.stringify({
              subject: `Re: Hi (attempt ${aiCalls})`,
              body: `Most teams go live in a week (attempt ${aiCalls}). How many sites do you run?`,
              nextStep: 'answer_only',
              rationale: 'Direct onboarding answer.',
            }),
          }
        },
      },
      formats: {
        get: async () => null,
        call: async (contract: string, action: string, input: Record<string, unknown>, opts?: { idempotencyKey?: string }) => {
          if (contract === 'lead@2' && action === 'propose') {
            proposeCalls.push({ input, idempotencyKey: opts?.idempotencyKey })
            if (failPropose) throw new Error('Simulated crash during Pipeline propose')
            return { status: 'ok', result: { proposalId: 'prop_reused_1', status: 'pending' } }
          }
          if (contract === 'lead@2' && action === 'dossier') return { status: 'ok', result: { id: 'lead@2:h:1', facts: [] } }
          if (contract === 'market@1' && action === 'getBriefing') return { status: 'none' }
          return { status: 'none' }
        },
      },
      db: {
        collection: (name: string) => ({
          get: async (id: string) => (name === 'inboundReceipts' && id === receipt.id ? receipt : null),
          list: async (q?: { where?: Record<string, unknown> }) => {
            if (name === 'inboundReceipts') return receipt.completedAt ? [] : [receipt]
            if (name === 'sendLog') {
              const dk = q?.where?.dedupeKey
              if (typeof dk === 'string') return sendLogRows.filter((r) => r.dedupeKey === dk)
              return sendLogRows
            }
            return []
          },
          insert: async (doc: Record<string, unknown>) => {
            if (name === 'sendLog') sendLogRows.push({ id: `sl_${sendLogRows.length + 1}`, ...doc })
            return { id: 'ins_1', ...doc }
          },
          update: async (_id: string, patch: Record<string, unknown>) => {
            receipt = { ...receipt, ...patch, version: Number(receipt.version) + 1 }
            return receipt
          },
          transition: async (
            _id: string,
            action: string,
            opts?: { data?: Record<string, unknown>; entries?: Array<{ collection: string; data: Record<string, unknown> }> },
          ) => {
            if (name === 'inboundReceipts' && action === 'recordSendLog') {
              if (failSendLogStamp) {
                failSendLogStamp = false
                throw new Error('Simulated atomic failure during recordSendLog')
              }
              for (const entry of opts?.entries ?? []) {
                if (entry.collection === 'sendLog') sendLogRows.push({ id: `sl_${sendLogRows.length + 1}`, ...entry.data })
              }
              receipt = { ...receipt, ...(opts?.data ?? {}), journalStatus: 'recorded', version: Number(receipt.version) + 1 }
              return receipt
            }
            return receipt
          },
        }),
      },
    } as unknown as Parameters<typeof resumeInboundReceipt>[0]

    // Attempt 1: crashes during `lead@2.propose`, AFTER `preparedProposalJson` was persisted on the receipt.
    await expect(resumeInboundReceipt(mockCtx, receipt as never, new Date('2026-12-02T12:00:00Z'))).rejects.toThrow(/Simulated crash during Pipeline propose/)
    expect(aiCalls).toBe(1)
    expect(receipt.preparedProposalJson).toBeTruthy()
    expect(receipt.proposalDoneAt).toBeNull()

    // Attempt 2: `propose` succeeds with IDENTICAL persisted payload (NO second AI call!), then atomic `recordSendLog` fails (rolling back both journal & stamp)!
    failPropose = false
    await expect(resumeInboundReceipt(mockCtx, receipt as never, new Date('2026-12-02T12:01:00Z'))).rejects.toThrow(/Simulated atomic failure during recordSendLog/)
    expect(aiCalls).toBe(1) // Reused persisted draft; AI was NOT called again!
    expect(proposeCalls).toHaveLength(2)
    expect(proposeCalls[1]!.input).toEqual(proposeCalls[0]!.input)
    expect(proposeCalls[1]!.idempotencyKey).toBe(proposeCalls[0]!.idempotencyKey)
    expect(sendLogRows).toHaveLength(0)
    expect(receipt.sendLogDoneAt).toBeNull()

    // Attempt 3: hourly drain worker runs → commits journal + sendLogDoneAt atomically, inserts exactly ONE journal row, and completes receipt!
    const drained = await drainUnfinishedInboundReceipts(mockCtx, new Date('2026-12-02T13:00:00Z'))
    expect(drained).toEqual({ checked: 1, completed: 1, failed: 0 })
    expect(sendLogRows).toHaveLength(1)
    expect(receipt.sendLogDoneAt).toBeTruthy()
    expect(receipt.journalStatus).toBe('recorded')
    expect(receipt.completedAt).toBeTruthy()
  })

  it('[Fix-4] prevents false suppression from signatures/forwards/negations, low-confidence AI unsubscribe, and non-DSN AI bounce', () => {
    const now = new Date('2026-12-02T12:00:00Z')

    // 1. Signature (`--` and mobile signatures) & forwarded message blocks are stripped before rule layer.
    expect(stripQuotedText('Interested in a demo.\n\n--\nAcme Corp\nReply "unsubscribe" to opt out.')).toBe('Interested in a demo.')
    expect(stripQuotedText('Sounds good!\n\nSent from my iPhone\nTo unsubscribe click here')).toBe('Sounds good!')
    expect(stripQuotedText('Looping in Sarah.\n\n---------- Forwarded message ---------\nPlease unsubscribe me')).toBe('Looping in Sarah.')

    expect(
      classifyInboundRules({
        mailboxKey: 'sales@send.io',
        fromEmail: 'buyer@co.io',
        subject: 'Re: Quick note',
        bodyText: 'Sounds great, let us talk!\n\n--\nNot relevant? Reply "unsubscribe" and you will not hear from me again.',
      }).isRuleUnsubscribe,
    ).toBe(false)

    // 2. Negated opt-out phrases in authored text must NEVER trigger rule unsubscribe!
    expect(hasOptOutPhraseInAuthoredText('Re: Demo', "I didn't ask to unsubscribe — I'm actually interested!")).toBe(false)
    expect(hasOptOutPhraseInAuthoredText('Re: Demo', "Please don't remove me from your list, just reach back out in Q2.")).toBe(false)
    expect(hasOptOutPhraseInAuthoredText('Re: Demo', 'I clicked unsubscribe by mistake earlier.')).toBe(false)
    expect(hasOptOutPhraseInAuthoredText('Re: Demo', 'Our unsubscribe rate dropped last quarter.')).toBe(false)
    // Explicit un-negated opt-out DOES match:
    expect(hasOptOutPhraseInAuthoredText('Re: Demo', 'Please unsubscribe me from these emails.')).toBe(true)
    expect(hasOptOutPhraseInAuthoredText('Re: Demo', 'Do not contact me again.')).toBe(true)

    // 3. AI `unsubscribe` with low confidence OR without opt-out phrase in authored text → flags for human review instead of suppressing!
    const ambiguousMsg = { mailboxKey: 'sales@send.io', fromEmail: 'buyer@co.io', subject: 'Re: Demo', bodyText: 'Maybe not right now, busy this month.' }
    const ambiguousRules = classifyInboundRules(ambiguousMsg)
    const aiNoPhrase = parseInboundClassification(
      JSON.stringify({ category: 'unsubscribe', sentiment: null, confidence: 0.95, reason: 'Sounds reluctant', summary: 'Busy this month' }),
      ambiguousRules,
      ambiguousMsg,
      now,
      'buyer@co.io',
    )
    expect(aiNoPhrase.category).toBe('unsubscribe')
    expect(aiNoPhrase.needsHumanReview).toBe(true)

    const lowConfMsg = { mailboxKey: 'sales@send.io', fromEmail: 'buyer@co.io', subject: 'Re: Demo', bodyText: "Didn't mean to unsubscribe, please clarify." }
    const lowConfRules = classifyInboundRules(lowConfMsg)
    const aiLowConf = parseInboundClassification(
      JSON.stringify({ category: 'unsubscribe', sentiment: null, confidence: 0.62, reason: 'Uncertain opt-out', summary: 'Mentioned unsubscribe' }),
      lowConfRules,
      lowConfMsg,
      now,
      'buyer@co.io',
    )
    expect(aiLowConf.needsHumanReview).toBe(true)

    // 4. AI `bounce` without a structured DSN NEVER suppresses (flags for human review instead)!
    const humanBounceMention = {
      mailboxKey: 'sales@send.io',
      fromEmail: 'buyer@co.io',
      subject: 'Undeliverable? Got your note',
      bodyText: 'Your first message bounced from our old alias, please use this address instead.',
    }
    const humanBounceRules = classifyInboundRules(humanBounceMention)
    expect(humanBounceRules.isStructuredDsn).toBe(false)
    const aiBounceNoDsn = parseInboundClassification(
      JSON.stringify({ category: 'bounce', sentiment: null, confidence: 0.99, reason: 'Mentions bounce', summary: 'Old alias bounced' }),
      humanBounceRules,
      humanBounceMention,
      now,
      'buyer@co.io',
    )
    expect(aiBounceNoDsn.category).toBe('bounce')
    expect(aiBounceNoDsn.needsHumanReview).toBe(true)

    // 5. Structured DSN tied to a DIFFERENT recipient does NOT suppress `buyer@co.io`!
    const wrongRecipientDsn = {
      mailboxKey: 'sales@send.io',
      fromEmail: 'mailer-daemon@mx.example',
      subject: 'Delivery Status Notification (Failure)',
      bodyText: 'Final-Recipient: rfc822; someone-else@co.io\nAction: failed\nStatus: 5.1.1',
      headers: { 'content-type': 'multipart/report; report-type=delivery-status' },
    }
    const wrongRecipientRules = classifyInboundRules(wrongRecipientDsn)
    expect(wrongRecipientRules.isStructuredDsn).toBe(true)
    expect(wrongRecipientRules.dsnRecipients).toEqual(['someone-else@co.io'])
    const mismatchGate = parseInboundClassification(
      JSON.stringify({ category: 'bounce', sentiment: null, confidence: 1, reason: 'DSN', summary: 'DSN' }),
      wrongRecipientRules,
      wrongRecipientDsn,
      now,
      'buyer@co.io',
    )
    expect(mismatchGate.needsHumanReview).toBe(true)
  })

  it('[Fix-5] refuses marketless cold leads on enrollment and pauses legacy marketless cold enrollments with clear reason until market is assigned', async () => {
    const adm = admin()
    const op = operator()
    const mbx = await setupMailbox(adm, 'mktless@w5-fix5.io', 'Market Guard', 30)

    const usId = '95000000-0000-4000-8000-000000000001'
    const leadId = '95000000-0000-4000-8000-000000000011'
    const leadNoMarketId = '95000000-0000-4000-8000-000000000012'

    const markets = await fakeHolder(
      'market@1',
      {
        records: [{ id: usId, code: 'US-5', name: 'US Fix5', language: 'en', contactBasis: 'opt_out', postalAddress: '10 Guard Way, NY' }],
        answers: {
          getBriefing: {
            result: {
              id: usId,
              code: 'US-5',
              name: 'US Fix5',
              language: 'en',
              productProfileStatus: 'ready',
              productProfile: 'Guard platform.',
              facts: [],
              lessons: [],
            },
          },
        },
      },
      adm,
    )

    const { people, leads } = await fakePeopleAndLeads(
      adm,
      [
        { id: leadId, email: 'assigned@fix5.io', name: 'Assigned Lead', market: markets.refs[0], legalBasis: 'opt_out' },
        { id: leadNoMarketId, email: 'nomarket@fix5.io', name: 'No Market Lead', legalBasis: 'opt_out' },
      ],
      {
        checkSuppression: { result: { suppressed: false, reason: null } },
        dossier: { result: { id: leadId, facts: [SAMPLE_DOSSIER_FACT] } },
        propose: { result: { id: leadId, proposalId: 'p_fix5', status: 'approved', reason: null } },
        proposalStatus: { result: { proposalId: 'p_fix5', status: 'approved', subject: null, body: null, reason: null } },
        touch: { result: { id: leadId, touchId: 't_fix5', suppressed: false } },
      },
    )

    const { sequence } = (await op.action('createSequence', {
      name: 'US Fix5 Seq',
      market: markets.refs[0],
      stepCount: 1,
      stepBriefs: 'Step 1',
      sendWindowStartHour: 0,
      sendWindowEndHour: 24,
      sendWindowDays: ALL_DAYS,
    })) as { sequence: { id: string } }

    // 1. New enrollment rejects marketless cold lead.
    await expect(op.action('enrollLead', { sequence: sequence.id, leadRef: leads.refs[1], mailbox: mbx.id })).rejects.toThrow(/no market assigned/i)

    // 2. Enroll lead with market, draft & approve, then simulate legacy/cleared market (lead.market becomes null) BEFORE send → pauses instead of inheriting seq.market!
    const enr = (await op.action('enrollLead', { sequence: sequence.id, leadRef: leads.refs[0], mailbox: mbx.id })) as { enrollment: { id: string } }
    await adm.ai.script([{ text: JSON.stringify({ subject: 'hi assigned', body: 'Hello assigned lead.', rationale: 'test' }) }], { reset: true })
    await op.action('draftStep', { enrollment: enr.enrollment.id })

    await fakeHolder(
      'lead@2',
      {
        records: [{ id: leadId, person: people.refs[0], email: 'assigned@fix5.io', legalBasis: 'opt_out', suppression: 'active', stage: 'new' }],
        answers: {
          checkSuppression: { result: { suppressed: false, reason: null } },
          proposalStatus: { result: { proposalId: 'p_fix5', status: 'approved', subject: 'hi assigned', body: 'Hello assigned lead.', reason: null } },
        },
      },
      adm,
    )
    await adm.http.script([{ match: 'oauth2.googleapis.com/token', status: 200, body: JSON.stringify({ access_token: 'tok_fix5' }) }], { reset: true })
    await op.action('sendApprovedEmail', { enrollment: enr.enrollment.id })
    await settle()

    const paused = await op.collection('enrollments').get(enr.enrollment.id)
    expect(paused?.status).toBe('drafted') // Paused, NOT stopped and NOT sent!
    expect(paused?.lastError).toBe('note:lead_market_missing')
    expect((await op.collection('sendLog').list({ where: { enrollment: enr.enrollment.id } })).length).toBe(0)

    // 3. Assign the lead's market back to seq.market → delivery now succeeds!
    await fakeHolder(
      'lead@2',
      {
        records: [{ id: leadId, person: people.refs[0], email: 'assigned@fix5.io', market: markets.refs[0], legalBasis: 'opt_out', suppression: 'active', stage: 'new' }],
        answers: {
          checkSuppression: { result: { suppressed: false, reason: null } },
          proposalStatus: { result: { proposalId: 'p_fix5', status: 'approved', subject: 'hi assigned', body: 'Hello assigned lead.', reason: null } },
          touch: { result: { id: leadId, touchId: 't_fix5', suppressed: false } },
        },
      },
      adm,
    )
    await adm.http.script(
      [
        { match: 'oauth2.googleapis.com/token', status: 200, body: JSON.stringify({ access_token: 'tok_fix5_ok' }) },
        { match: 'gmail.googleapis.com/gmail/v1/users/me/messages/send', status: 200, body: JSON.stringify({ id: 'g_fix5', threadId: 'thr_fix5' }) },
      ],
      { reset: true },
    )
    await op.action('sendApprovedEmail', { enrollment: enr.enrollment.id })
    await settle()
    expect((await op.collection('enrollments').get(enr.enrollment.id))?.status).toBe('completed')
  })

  it('[Fix-7] ignores inbound mail from non-sending mailboxes, unsent leads, and unrelated threads; correlates via In-Reply-To/References', async () => {
    const adm = admin()
    const op = operator()
    const mbx = await setupMailbox(adm, 'sentfrom@w5-fix7.io', 'Sent From', 30)

    const usId = '97000000-0000-4000-8000-000000000001'
    const sentLeadId = '97000000-0000-4000-8000-000000000011'
    const unsentLeadId = '97000000-0000-4000-8000-000000000012'
    const markets = await fakeHolder(
      'market@1',
      {
        records: [{ id: usId, code: 'US-7', name: 'US Fix7', language: 'en', contactBasis: 'opt_out', postalAddress: '7 Match Ave, NY' }],
        answers: {
          getBriefing: {
            result: { id: usId, code: 'US-7', name: 'US Fix7', language: 'en', productProfileStatus: 'ready', productProfile: 'Match platform.', facts: [], lessons: [] },
          },
        },
      },
      adm,
    )
    const { leads } = await fakePeopleAndLeads(
      adm,
      [
        { id: sentLeadId, email: 'contacted@fix7.io', name: 'Contacted Lead', market: markets.refs[0], legalBasis: 'opt_out' },
        { id: unsentLeadId, email: 'never-sent@fix7.io', name: 'Unsent Lead', market: markets.refs[0], legalBasis: 'opt_out' },
      ],
      {
        checkSuppression: { result: { suppressed: false, reason: null } },
        dossier: { result: { id: sentLeadId, facts: [SAMPLE_DOSSIER_FACT] } },
        propose: { result: { id: sentLeadId, proposalId: 'p_fix7', status: 'approved', reason: null } },
        proposalStatus: { result: { proposalId: 'p_fix7', status: 'approved', subject: null, body: null, reason: null } },
        touch: { result: { id: sentLeadId, touchId: 't_fix7', suppressed: false } },
      },
    )

    const { sequence } = (await op.action('createSequence', { name: 'US Fix7 Seq', market: markets.refs[0], stepCount: 2, stepBriefs: 'Step 1' })) as { sequence: { id: string } }
    const sentEnr = (await op.action('enrollLead', { sequence: sequence.id, leadRef: leads.refs[0], mailbox: mbx.id })) as { enrollment: { id: string } }
    await op.action('enrollLead', { sequence: sequence.id, leadRef: leads.refs[1], mailbox: mbx.id })

    // Send ONLY to contacted@fix7.io (never-sent@fix7.io stays unsent).
    await adm.ai.script([{ text: JSON.stringify({ subject: 'Fix7 opener', body: 'Hello contacted lead.', rationale: 'step 1' }) }], { reset: true })
    await op.action('draftStep', { enrollment: sentEnr.enrollment.id })
    await adm.http.script(
      [
        { match: 'oauth2.googleapis.com/token', status: 200, body: JSON.stringify({ access_token: 'tok_f7' }) },
        { match: 'gmail.googleapis.com/gmail/v1/users/me/messages/send', status: 200, body: JSON.stringify({ id: 'g_f7_out', threadId: 'thr_f7_real' }) },
      ],
      { reset: true },
    )
    await op.action('sendApprovedEmail', { enrollment: sentEnr.enrollment.id })
    await settle()
    const [outLog] = await op.collection('sendLog').list({ where: { enrollment: sentEnr.enrollment.id, direction: 'outbound' }, limit: 1 })
    expect(outLog?.rfcMessageId).toBeTruthy()

    const inboundTouchesBefore = (await leads.calls()).filter((c) => c.action === 'touch' && c.input.direction === 'inbound').length

    // 1. Message in a mailbox Outreach NEVER sent from → ignored!
    await op.action('processInboundReply', {
      mailbox: 'personal-other@company.io',
      threadId: 'thr_f7_real',
      rfcMessageId: '<ignored-1@fix7.io>',
      inReplyTo: `<${outLog!.rfcMessageId}>`,
      fromEmail: 'contacted@fix7.io',
      subject: 'Re: Fix7 opener',
      bodyText: 'Interested!',
    })
    // 2. Message from an enrolled lead with NO outbound touch → ignored!
    await op.action('processInboundReply', {
      mailbox: 'sentfrom@w5-fix7.io',
      threadId: 'thr_unsent',
      rfcMessageId: '<ignored-2@fix7.io>',
      fromEmail: 'never-sent@fix7.io',
      subject: 'Random email',
      bodyText: 'Unsubscribe please',
    })
    // 3. Message from contacted lead on an UNRELATED thread with NO In-Reply-To/References → ignored!
    await op.action('processInboundReply', {
      mailbox: 'sentfrom@w5-fix7.io',
      threadId: 'thr_completely_unrelated',
      rfcMessageId: '<ignored-3@fix7.io>',
      fromEmail: 'contacted@fix7.io',
      subject: 'Invoice question',
      bodyText: 'Here is our invoice.',
    })
    await settle()
    expect((await leads.calls()).filter((c) => c.action === 'touch' && c.input.direction === 'inbound')).toHaveLength(inboundTouchesBefore)

    // 4. Message correlating via In-Reply-To (even with a DIFFERENT provider threadId!) → matched and processed!
    await adm.ai.script(
      [
        {
          match: 'contacted@fix7.io',
          text: JSON.stringify({ category: 'human_reply', sentiment: 'negative', confidence: 0.95, reason: 'Declined.', summary: 'Not interested right now.' }),
        },
      ],
      { reset: true },
    )
    await op.action('processInboundReply', {
      mailbox: 'sentfrom@w5-fix7.io',
      threadId: 'different_provider_thread_id',
      rfcMessageId: '<matched-via-inreplyto@fix7.io>',
      inReplyTo: `<${outLog!.rfcMessageId}>`,
      fromEmail: 'contacted@fix7.io',
      subject: 'Re: Fix7 opener',
      bodyText: 'Not interested at the moment.',
    })
    await settle()
    expect((await leads.calls()).filter((c) => c.action === 'touch' && c.input.direction === 'inbound')).toHaveLength(inboundTouchesBefore + 1)
    expect((await op.collection('enrollments').get(sentEnr.enrollment.id))?.status).toBe('stopped')
  })

  it('[Fix-8] enforces strict draft schema (no raw fallback), validates reply nextStep constraints, and defers cold drafting when briefing or dossier is unavailable', async () => {
    const now = new Date('2026-12-02T12:00:00Z')
    const allowed = ['https://openops.example/try', 'https://cal.example/team/demo']

    // 1. Cold draft: malformed JSON, missing subject/body, or invalid noFit throw (ZERO raw-output fallback!).
    expect(() => parseDraftOutput('Here is your email: Hi Jamie!', [])).toThrow(/malformed json/i)
    expect(() => parseDraftOutput(JSON.stringify({ body: 'Missing subject' }), [])).toThrow(/non-empty subject/i)
    expect(() => parseDraftOutput(JSON.stringify({ subject: 'Missing body' }), [])).toThrow(/non-empty body/i)
    expect(() => parseDraftOutput(JSON.stringify({ noFit: true }), [])).toThrow(/noFitReason/i)

    // 2. Reply draft: strict schema + single nextStep rules.
    expect(() => parseReplyDraftOutput('Raw text reply', [], now, allowed)).toThrow(/malformed json/i)
    expect(() =>
      parseReplyDraftOutput(JSON.stringify({ subject: 'Re: Hi', body: 'Here is a link: https://evil.example/phish', nextStep: 'offer_link' }), [], now, allowed),
    ).toThrow(/unconfigured link/i)
    expect(() =>
      parseReplyDraftOutput(JSON.stringify({ subject: 'Re: Hi', body: 'Check out our demo soon!', nextStep: 'booking' }), [], now, allowed),
    ).toThrow(/configured allowed link/i)
    expect(() =>
      parseReplyDraftOutput(JSON.stringify({ subject: 'Re: Hi', body: 'Book at https://cal.example/team/demo', nextStep: 'booking', proposedTimes: ['2026-12-05T14:00:00Z'] }), [], now, allowed),
    ).toThrow(/must not also include proposedTimes/i)
    expect(() =>
      parseReplyDraftOutput(JSON.stringify({ subject: 'Re: Hi', body: 'Let us meet tomorrow', nextStep: 'call_times', proposedTimes: [] }), [], now, allowed),
    ).toThrow(/strictly future/i)
    expect(() =>
      parseReplyDraftOutput(JSON.stringify({ subject: 'Re: Hi', body: 'Grab a slot at https://calendly.com/alex/30m', nextStep: 'answer_only' }), [], now, allowed),
    ).toThrow(/booking or offer links/i)
    expect(() =>
      parseReplyDraftOutput(JSON.stringify({ subject: 'Re: Hi', body: 'Sure, how about Thursday at 14:30?', nextStep: 'answer_only' }), [], now, allowed),
    ).toThrow(/concrete call times/i)

    // Valid configured booking link & valid answer_only pass:
    const validBooking = parseReplyDraftOutput(
      JSON.stringify({ subject: 'Re: Hi', body: 'You can pick any slot here: https://cal.example/team/demo', nextStep: 'booking', rationale: 'Booking requested' }),
      [],
      now,
      allowed,
    )
    expect(validBooking.nextStep).toBe('booking')

    // 3. Cold drafting defers cleanly when briefing OR dossier is unavailable (zero AI calls, enrollment stays enrolled!).
    const adm = admin()
    const op = operator()
    const mbx = await setupMailbox(adm, 'defer@w5-fix8.io', 'Defer Sender', 30)
    const usId = '98000000-0000-4000-8000-000000000001'
    const leadId = '98000000-0000-4000-8000-000000000011'
    const markets = await fakeHolder(
      'market@1',
      {
        records: [{ id: usId, code: 'US-8', name: 'US Fix8', language: 'en', contactBasis: 'opt_out', postalAddress: '8 Defer Rd, NY' }],
        // No getBriefing answer → unavailable!
      },
      adm,
    )
    const { people, leads } = await fakePeopleAndLeads(
      adm,
      [{ id: leadId, email: 'defer@fix8.io', name: 'Defer Lead', market: markets.refs[0], legalBasis: 'opt_out' }],
      {
        checkSuppression: { result: { suppressed: false, reason: null } },
        dossier: { result: { id: leadId, facts: [SAMPLE_DOSSIER_FACT] } },
        propose: { result: { id: leadId, proposalId: 'p_f8', status: 'pending', reason: null } },
      },
    )
    const { sequence } = (await op.action('createSequence', { name: 'US Fix8 Seq', market: markets.refs[0], stepCount: 1, stepBriefs: 'Step 1' })) as { sequence: { id: string } }
    const enr = (await op.action('enrollLead', { sequence: sequence.id, leadRef: leads.refs[0], mailbox: mbx.id })) as { enrollment: { id: string } }

    const deferredBriefing = (await op.action('draftStep', { enrollment: enr.enrollment.id })) as { deferred?: boolean; enrollment: { status: string; lastError: string } }
    expect(deferredBriefing.deferred).toBe(true)
    expect(deferredBriefing.enrollment.status).toBe('enrolled')
    expect(deferredBriefing.enrollment.lastError).toBe('note:briefing_unavailable')

    // Now provide briefing, but remove dossier answer → defers on dossier_unavailable!
    await fakeHolder(
      'market@1',
      {
        records: [{ id: usId, code: 'US-8', name: 'US Fix8', language: 'en', contactBasis: 'opt_out', postalAddress: '8 Defer Rd, NY' }],
        answers: {
          getBriefing: {
            result: { id: usId, code: 'US-8', name: 'US Fix8', language: 'en', productProfileStatus: 'ready', productProfile: 'Ready.', facts: [], lessons: [] },
          },
        },
      },
      adm,
    )
    await fakeHolder(
      'lead@2',
      {
        records: [{ id: leadId, person: people.refs[0], email: 'defer@fix8.io', market: markets.refs[0], legalBasis: 'opt_out', suppression: 'active', stage: 'new' }],
        answers: { checkSuppression: { result: { suppressed: false, reason: null } } },
      },
      adm,
    )
    const deferredDossier = (await op.action('draftStep', { enrollment: enr.enrollment.id })) as { deferred?: boolean; enrollment: { status: string; lastError: string } }
    expect(deferredDossier.deferred).toBe(true)
    expect(deferredDossier.enrollment.status).toBe('enrolled')
    expect(deferredDossier.enrollment.lastError).toBe('note:dossier_unavailable')
  })

  it('[Fix-9] skips pre-upgrade messages already present in legacy sendLog during the poll overlap window without creating duplicate effects', async () => {
    const sys = { createdAt: '2026-12-02T10:00:00Z', updatedAt: '2026-12-02T10:00:00Z', createdBy: null, version: 1 }
    const mbx: MailboxRow = {
      ...sys,
      id: 'mbx_legacy',
      provider: 'GOOGLE',
      address: 'legacy@w5-fix9.io',
      domain: 'w5-fix9.io',
      senderName: 'Legacy',
      dailySendCap: 30,
      status: 'active',
      oauthStatus: 'connected',
      oauthClientId: 'cid',
      oauthRefreshToken: 'rtok',
      lastPolledAt: '2026-12-02T11:55:00Z',
    }
    const fetchedMessageDetailIds: string[] = []
    const receiptsCreated: Array<Record<string, unknown>> = []

    const mockCtx = {
      http: {
        fetch: async (req: { url: string }) => {
          if (req.url.includes('oauth2.googleapis.com/token')) return { status: 200, body: JSON.stringify({ access_token: 'tok_legacy' }) }
          if (req.url.includes('messages?q=in:inbox')) {
            return { status: 200, body: JSON.stringify({ messages: [{ id: 'legacy_gmail_id_1', threadId: 'thr_leg' }] }) }
          }
          fetchedMessageDetailIds.push(req.url)
          return { status: 200, body: '{}' }
        },
      },
      db: {
        collection: (name: string) => ({
          get: async () => (name === 'mailboxes' ? mbx : null),
          list: async () => (name === 'mailboxes' ? [mbx] : []),
          count: async (where?: Record<string, unknown>) => {
            // Legacy sendLog already holds `legacy_gmail_id_1` from before the W5 upgrade!
            if (name === 'sendLog' && where?.direction === 'inbound' && where?.externalMessageId === 'legacy_gmail_id_1') return 1
            return 0
          },
          insert: async (doc: Record<string, unknown>) => {
            if (name === 'inboundReceipts') receiptsCreated.push(doc)
            return { id: 'ins', ...doc }
          },
          update: async (_id: string, patch: Record<string, unknown>) => ({ ...mbx, ...patch }),
        }),
      },
    } as unknown as Parameters<typeof runReplyPass>[0]

    const res = await runReplyPass(mockCtx, new Date('2026-12-02T12:00:00Z'), mbx.id)
    expect(res).toEqual({ processed: 0, polled: 1, more: false })
    expect(fetchedMessageDetailIds).toHaveLength(0) // Skipped right at `seen()` via legacy sendLog lookup!
    expect(receiptsCreated).toHaveLength(0)
  })

  it('[Fix-10] resumes pending warm messages automatically on regular tick once approved, and routes pre-upgrade queued warm rows through approval instead of blocking them', async () => {
    const adm = admin()
    const op = operator()

    const usId = '9a000000-0000-4000-8000-000000000001'
    const warmLeadId = '9a000000-0000-4000-8000-000000000011'
    const markets = await fakeHolder(
      'market@1',
      { records: [{ id: usId, code: 'US-10', name: 'US Warm', language: 'en', contactBasis: 'opt_out', postalAddress: '10 Warm St, NY' }] },
      adm,
    )
    const { people, leads } = await fakePeopleAndLeads(
      adm,
      [{ id: warmLeadId, email: 'warm10@buyer.io', name: 'Wanda Warm', market: markets.refs[0], legalBasis: 'inbound' }],
      {
        checkSuppression: { result: { suppressed: false, reason: null } },
        propose: { result: { id: warmLeadId, proposalId: 'p_warm_auto', status: 'pending', reason: null } },
        proposalStatus: { result: { proposalId: 'p_warm_auto', status: 'pending', subject: null, body: null, reason: null } },
        touch: { result: { id: warmLeadId, touchId: 't_warm_auto', suppressed: false } },
      },
    )
    const warmLeadRecords = [{ id: warmLeadId, person: people.refs[0], email: 'warm10@buyer.io', market: markets.refs[0], legalBasis: 'inbound', suppression: 'active', stage: 'new' }]

    // 1. Queue warm email while Pipeline returns `pending` → stays queued and arms warmPollTick!
    const queued = (await op.action('queueWarmEmail', {
      leadRef: leads.refs[0],
      subject: 'Welcome aboard',
      body: 'Thanks for signing up — happy to help you get started.',
    })) as { id: string }
    await settle()
    expect((await op.collection('warmMessages').get(queued.id))?.status).toBe('queued')

    // 2. Proposal flips to `approved` in Pipeline → firing the regular `warmPollTick` automatically delivers it!
    await fakeHolder(
      'lead@2',
      {
        records: warmLeadRecords,
        answers: {
          checkSuppression: { result: { suppressed: false, reason: null } },
          proposalStatus: { result: { proposalId: 'p_warm_auto', status: 'approved', subject: 'Welcome aboard', body: 'Thanks for signing up — happy to help you get started.', reason: null } },
          touch: { result: { id: warmLeadId, touchId: 't_warm_auto', suppressed: false } },
        },
      },
      adm,
    )
    await adm.triggers.fire('warmPollTick', 'warm-poll')
    await settle()
    const sentWarm = await op.collection('warmMessages').get(queued.id)
    expect(sentWarm?.status).toBe('sent')
    expect(sentWarm?.senderAddress).toBeTruthy()

    // 3. Pre-upgrade queued warm row (`proposalId: null`) goes through Pipeline approval with its existing draft instead of being blocked!
    let legacyRow: Record<string, unknown> = {
      id: 'warm_legacy_1',
      leadV2Ref: leads.refs[0],
      personRef: people.refs[0],
      recipientAddress: 'warm10@buyer.io',
      recipientName: 'Wanda Warm',
      subject: 'Pre-upgrade warm draft',
      body: 'Existing draft text written before upgrade.',
      proposalId: null,
      proposalStatus: null,
      blockReason: null,
      status: 'queued',
    }
    let proposalApproved = false
    const proposeCalls: Array<Record<string, unknown>> = []
    let sentCount = 0
    const mockWarmCtx = {
      formats: {
        get: async () => ({ ref: leads.refs[0], person: people.refs[0], legalBasis: 'inbound', suppression: 'active', stage: 'new' }),
        call: async (_f: string, action: string, input: Record<string, unknown>) => {
          if (action === 'propose') {
            proposeCalls.push(input)
            return { status: 'ok', result: { proposalId: 'p_legacy_warm', status: 'pending', reason: null } }
          }
          if (action === 'proposalStatus') {
            return { status: 'ok', result: { proposalId: 'p_legacy_warm', status: proposalApproved ? 'approved' : 'pending', subject: null, body: null, reason: null } }
          }
          if (action === 'checkSuppression') return { status: 'ok', result: { suppressed: false, reason: null } }
          if (action === 'touch') return { status: 'ok', result: { touchId: 't_leg' } }
          return { status: 'none' }
        },
      },
      mailboxes: {
        accounts: async () => [{ id: 'mbx_shared', primary: 'team@company.io', canSend: true }],
        send: async () => {
          sentCount += 1
          return { messageId: '<warm-leg-1@company.io>' }
        },
      },
      timers: { set: async () => ({}) },
      db: {
        collection: () => ({
          get: async () => legacyRow,
          list: async () => (legacyRow.status === 'queued' ? [legacyRow] : []),
          update: async (_id: string, patch: Record<string, unknown>) => {
            legacyRow = { ...legacyRow, ...patch }
            return legacyRow
          },
          transition: async (_id: string, action: string) => {
            legacyRow = { ...legacyRow, status: action === 'markWarmSent' ? 'sent' : 'blocked' }
            return legacyRow
          },
        }),
      },
    } as unknown as Parameters<typeof deliverWarmMessage>[0]

    // First tick: proposes existing draft, stays `queued` (NOT blocked!), records `proposalId`!
    const first = await deliverWarmMessage(mockWarmCtx, 'warm_legacy_1')
    expect(first).toBe('pending')
    expect(legacyRow.status).toBe('queued')
    expect(legacyRow.proposalId).toBe('p_legacy_warm')
    expect(proposeCalls).toHaveLength(1)
    expect(proposeCalls[0]).toMatchObject({ subject: 'Pre-upgrade warm draft', body: 'Existing draft text written before upgrade.', kind: 'warm_email' })

    // Second tick after Pipeline approves → sends cleanly!
    proposalApproved = true
    const batch = await processQueuedWarmMessages(mockWarmCtx)
    expect(batch).toEqual({ checked: 1, sent: 1, pending: 0, blocked: 0 })
    expect(legacyRow.status).toBe('sent')
    expect(sentCount).toBe(1)
  })
})

describe('W5 round-2 review fixes (Findings 1–8)', () => {
  it('[R2-1] re-checks sequence active + angle testing/scaling AFTER enrollment claim and lead/market/suppression checks, releasing claim without sending', async () => {
    const sys = { createdAt: '2026-12-02T09:00:00Z', updatedAt: '2026-12-02T09:00:00Z', createdBy: null, version: 1 }
    const marketRef = 'market@1:h1:aa000000-0000-4000-8000-000000000001'
    const angleRef = 'message@1:h1:aa000000-0000-4000-8000-000000000011'
    const leadRef = 'lead@2:h2:aa000000-0000-4000-8000-000000000021'
    const personRef = 'person@1:h3:aa000000-0000-4000-8000-000000000021'

    let seqStatus: 'active' | 'paused' = 'active'
    let angleState: 'testing' | 'stopped' = 'testing'
    let enrState: Record<string, unknown> = {
      ...sys,
      id: 'enr_r2_1',
      sequence: 'seq_r2_1',
      leadV2Ref: leadRef,
      personRef,
      organizationRef: null,
      recipientAddress: 'buyer@r2-1.io',
      recipientName: 'Robin Buyer',
      companyWebsite: null,
      mailbox: 'mbx_r2_1',
      currentStep: 1,
      nextStepAt: '2026-12-02T09:00:00Z',
      lastProposalId: 'prop_r2_1',
      lastProposalStatus: 'approved',
      lastSubject: 'Quick note',
      lastBody: 'Relevant note for your team.',
      threadExternalId: null,
      lastError: null,
      failedAttempts: 0,
      sendingStep: null,
      stopReason: null,
      status: 'drafted',
    }
    const mbx = {
      ...sys,
      id: 'mbx_r2_1',
      address: 'alex@r2-1.io',
      senderName: 'Alex',
      domain: 'dom_r2_1',
      owner: null,
      provider: 'GOOGLE' as const,
      inboxkitMailboxId: null,
      dailySendCap: 30,
      warmupScore: 95,
      warmupStartedAt: null,
      lastSentAt: null,
      lastPolledAt: null,
      lastError: null,
      signature: 'Alex',
      oauthStatus: 'connected' as const,
      oauthClientId: 'cid',
      oauthClientSecret: 'csec',
      oauthRefreshToken: 'rtok',
      oauthTenantId: null,
      lastHistoryCursor: null,
      quarantineReason: null,
      status: 'active' as const,
    } as unknown as MailboxRow
    const makeSeq = () =>
      ({
        ...sys,
        id: 'seq_r2_1',
        name: 'R2-1 Seq',
        market: marketRef,
        message: angleRef,
        stepCount: 2,
        stepGapDays: 3,
        stepBriefs: 'Step 1',
        proposalKind: 'cold_step_1',
        timeZone: 'UTC',
        marketName: 'US',
        marketLanguage: 'en',
        postalAddress: '10 Main St, NY',
        sendWindowStartHour: 8,
        sendWindowEndHour: 18,
        sendWindowDays: ['mon', 'tue', 'wed', 'thu', 'fri'],
        pauseReason: null,
        status: seqStatus,
      }) as unknown as SequenceRow

    const callOrder: string[] = []
    let providerSends = 0
    let pauseTrigger: 'sequence' | 'angle' = 'sequence'

    const mockCtx = {
      formats: {
        get: async (ref: string) => {
          if (ref === angleRef) return { ref: angleRef, market: marketRef, state: angleState }
          if (ref === leadRef) {
            callOrder.push('lead.get')
            return { ref: leadRef, person: personRef, market: marketRef, legalBasis: 'opt_out', suppression: 'active', stage: 'new' }
          }
          if (ref === marketRef) {
            callOrder.push('market.get')
            return { ref: marketRef, contactBasis: 'opt_out' }
          }
          return null
        },
        call: async (_f: string, action: string) => {
          callOrder.push(`contract.${action}`)
          if (action === 'proposalStatus') return { status: 'ok', result: { status: 'approved', subject: 'Quick note', body: 'Relevant note.' } }
          if (action === 'checkSuppression') return { status: 'ok', result: { suppressed: false, reason: null } }
          return { status: 'none' }
        },
      },
      http: {
        fetch: async (req: { url: string }) => {
          if (req.url.includes('gmail.googleapis.com')) providerSends += 1
          return { status: 200, body: JSON.stringify({ id: 'g_1', threadId: 't_1' }) }
        },
      },
      db: {
        collection: (name: string) => ({
          get: async (id: string) => {
            if (name === 'sequences' && id === 'seq_r2_1') {
              callOrder.push('sequences.get')
              return makeSeq()
            }
            if (name === 'enrollments' && id === 'enr_r2_1') return enrState
            return null
          },
          count: async () => 0,
          update: async (_id: string, patch: Record<string, unknown>) => {
            if (name === 'enrollments') {
              if (patch.sendingStep === 1) {
                callOrder.push('enrollments.claim')
                // Pause the sequence (or stop the angle) RIGHT AFTER the claim, immediately before provider send!
                if (pauseTrigger === 'sequence') seqStatus = 'paused'
                else angleState = 'stopped'
              } else if (patch.sendingStep === null) {
                callOrder.push('enrollments.releaseClaim')
              }
              enrState = { ...enrState, ...patch, version: Number(enrState.version) + 1 }
              return enrState
            }
            return patch
          },
          transition: async (_id: string, action: string) => {
            if (name === 'sequences' && action === 'pauseSequence') {
              seqStatus = 'paused'
              return makeSeq()
            }
            return enrState
          },
        }),
      },
    } as unknown as Parameters<typeof deliverStep>[0]

    // Case A: sequence paused right after enrollment claim → claim released, ZERO provider sends!
    const resPaused = await deliverStep(mockCtx, {
      enr: enrState as unknown as EnrollmentRow,
      seq: makeSeq(),
      mbx,
      budget: new HttpBudget(),
      tokens: new Map([['mbx_r2_1', 'cached_tok']]),
      now: new Date('2026-12-02T12:00:00Z'),
    })
    expect(resPaused.sent).toBe(false)
    expect(providerSends).toBe(0)
    expect(enrState.sendingStep).toBeNull()
    expect(enrState.lastError).toBe('note:sequence_paused')
    const claimIdx = callOrder.indexOf('enrollments.claim')
    const releaseIdx = callOrder.indexOf('enrollments.releaseClaim')
    expect(claimIdx).toBeGreaterThan(callOrder.indexOf('contract.checkSuppression'))
    expect(releaseIdx).toBeGreaterThan(claimIdx)
    expect(callOrder.slice(claimIdx + 1, releaseIdx)).toContain('sequences.get')

    // Case B: angle moved to `stopped` right after claim → sequence paused, claim released, ZERO provider sends!
    seqStatus = 'active'
    angleState = 'testing'
    pauseTrigger = 'angle'
    enrState = { ...enrState, lastError: null, sendingStep: null }
    const resStopped = await deliverStep(mockCtx, {
      enr: enrState as unknown as EnrollmentRow,
      seq: makeSeq(),
      mbx,
      budget: new HttpBudget(),
      tokens: new Map([['mbx_r2_1', 'cached_tok']]),
      now: new Date('2026-12-02T12:05:00Z'),
    })
    expect(resStopped.sent).toBe(false)
    expect(resStopped.angleStopped).toBe(true)
    expect(providerSends).toBe(0)
    expect(enrState.sendingStep).toBeNull()
    expect(enrState.lastError).toBe('note:angle_stopped')
    expect(seqStatus).toBe('paused')
  })

  it('[R2-2] prevents opt-out false positives (curly apostrophes, negations, keep-me, Re: Unsubscribe, flattened previews) while catching true opt-outs', async () => {
    const now = new Date('2026-12-02T12:00:00Z')

    // Verified false positives:
    expect(hasOptOutPhraseInAuthoredText('Re: Hello', "Please don't remove me from your list")).toBe(false)
    expect(hasOptOutPhraseInAuthoredText('Re: Hello', 'Please don\u2019t remove me from your list')).toBe(false)
    expect(hasOptOutPhraseInAuthoredText('Re: Hello', 'Please do not remove me from your list')).toBe(false)
    expect(hasOptOutPhraseInAuthoredText('Re: Hello', 'Never unsubscribe me from these updates.')).toBe(false)
    expect(hasOptOutPhraseInAuthoredText('Re: Unsubscribe', 'Actually, please keep me on the list')).toBe(false)
    expect(hasOptOutPhraseInAuthoredText('Re: Unsubscribe', 'Sounds great, let us chat next week!')).toBe(false)

    const keepMeMsg = {
      mailboxKey: 'sales@send.io',
      fromEmail: 'buyer@co.io',
      subject: 'Re: Unsubscribe',
      bodyText: 'Actually, please keep me on the list',
    }
    const keepMeRules = classifyInboundRules(keepMeMsg)
    expect(keepMeRules.isRuleUnsubscribe).toBe(false)

    const curlyNegMsg = {
      mailboxKey: 'sales@send.io',
      fromEmail: 'buyer@co.io',
      subject: 'Re: Quick question',
      bodyText: 'Please don\u2019t remove me from your list',
    }
    expect(classifyInboundRules(curlyNegMsg).isRuleUnsubscribe).toBe(false)

    // Required true cases:
    expect(hasOptOutPhraseInAuthoredText('Re: Quick question', 'Please remove me')).toBe(true)
    expect(hasOptOutPhraseInAuthoredText('Re: Quick question', 'unsubscribe')).toBe(true)
    expect(hasOptOutPhraseInAuthoredText('Re: Anfrage', 'Bitte keine weiteren E-Mails')).toBe(true)
    expect(hasOptOutPhraseInAuthoredText('Re: Anfrage', 'Nie wieder kontaktieren')).toBe(true)
    for (const bodyText of ['Please remove me', 'unsubscribe', 'Bitte keine weiteren E-Mails', 'Nie wieder kontaktieren']) {
      expect(
        classifyInboundRules({
          mailboxKey: 'sales@send.io',
          fromEmail: 'buyer@co.io',
          subject: 'Re: Quick question',
          bodyText,
        }).isRuleUnsubscribe,
      ).toBe(true)
    }

    // Flattened preview (Gmail snippet / Graph bodyPreview) without quote boundaries:
    // Ambiguous preview with quote/footer clues must NEVER auto-suppress and goes to human review!
    const ambiguousPreviewMsg = {
      mailboxKey: 'sales@send.io',
      fromEmail: 'buyer@co.io',
      subject: 'Re: Quick note',
      bodyText: 'Sounds great, let us talk next Tuesday! On Tue Dec 1 Alex wrote: Please remove me from your list.',
      bodyIsPreview: true,
    }
    expect(isUnambiguousPreviewOptOut(ambiguousPreviewMsg.bodyText)).toBe(false)
    const ambRules = classifyInboundRules(ambiguousPreviewMsg)
    expect(ambRules.isRuleUnsubscribe).toBe(false)
    const ambParsed = parseInboundClassification(
      JSON.stringify({ category: 'unsubscribe', sentiment: null, confidence: 0.96, reason: 'Saw remove me', summary: 'Mentioned remove' }),
      ambRules,
      ambiguousPreviewMsg,
      now,
      'buyer@co.io',
    )
    expect(ambParsed.needsHumanReview).toBe(true)

    // Verify `listInbox` marks Gmail snippet and Graph bodyPreview with `bodyIsPreview: true`:
    const mockHttpCtx = {
      http: {
        fetch: async (req: { url: string }) => {
          if (req.url.includes('messages?q=in:inbox')) {
            return { status: 200, body: JSON.stringify({ messages: [{ id: 'gm_prev_1', threadId: 't_1' }] }) }
          }
          if (req.url.includes('messages/gm_prev_1')) {
            return {
              status: 200,
              body: JSON.stringify({
                id: 'gm_prev_1',
                threadId: 't_1',
                snippet: 'Sounds good -- Reply "unsubscribe"',
                payload: { headers: [{ name: 'From', value: 'buyer@co.io' }, { name: 'Subject', value: 'Re: Hi' }] },
              }),
            }
          }
          return { status: 404, body: '' }
        },
      },
    } as unknown as Parameters<typeof listInbox>[0]
    const listed = await listInbox(mockHttpCtx, new HttpBudget(), 'GOOGLE', 'tok', new Date('2026-12-01T00:00:00Z'), async () => false)
    expect(listed.items).toHaveLength(1)
    expect(listed.items[0]!.bodyIsPreview).toBe(true)
  })

  it('[R2-3] embeds a per-send opaque token in List-Unsubscribe mailto and unsubscribes on token match from that recipient without reply headers', async () => {
    const adm = admin()
    const op = operator()
    const mbx = await setupMailbox(adm, 'unsub-tok@w5-r2.io', 'Token Sender', 30)

    const usId = 'ab000000-0000-4000-8000-000000000001'
    const leadId = 'ab000000-0000-4000-8000-000000000011'
    const markets = await fakeHolder(
      'market@1',
      {
        records: [{ id: usId, code: 'US-R23', name: 'US R23', language: 'en', contactBasis: 'opt_out', postalAddress: '10 Token St, NY' }],
        answers: {
          getBriefing: {
            result: { id: usId, code: 'US-R23', name: 'US R23', language: 'en', productProfileStatus: 'ready', productProfile: 'Platform.', facts: [], lessons: [] },
          },
        },
      },
      adm,
    )
    const { leads } = await fakePeopleAndLeads(
      adm,
      [{ id: leadId, email: 'optout@target-r23.io', name: 'Owen Optout', market: markets.refs[0], legalBasis: 'opt_out' }],
      {
        checkSuppression: { result: { suppressed: false, reason: null } },
        dossier: { result: { id: leadId, facts: [SAMPLE_DOSSIER_FACT] } },
        propose: { result: { id: leadId, proposalId: 'p_r23', status: 'approved', reason: null } },
        proposalStatus: { result: { proposalId: 'p_r23', status: 'approved', subject: null, body: null, reason: null } },
        touch: { result: { id: leadId, touchId: 't_r23', suppressed: false } },
        suppress: { result: { suppressedLeads: 1 } },
      },
    )

    const seq = (await op.action('createSequence', { name: 'R2-3 Seq', market: markets.refs[0], stepCount: 2, stepGapDays: 3, stepBriefs: 'Step 1', sendWindowDays: ALL_DAYS })) as { sequence: { id: string } }
    const enr = (await op.action('enrollLead', { sequence: seq.sequence.id, leadRef: leads.refs[0], mailbox: mbx.id })) as { enrollment: { id: string } }

    await adm.ai.script([{ text: JSON.stringify({ subject: 'Quick note', body: 'Saw your recent expansion.', rationale: 'Grounded.', usedFactIndices: [1] }) }], { reset: true })
    await op.action('draftStep', { enrollment: enr.enrollment.id })
    await adm.http.script(
      [
        { match: 'oauth2.googleapis.com/token', status: 200, body: JSON.stringify({ access_token: 'tok_r23' }) },
        { match: 'gmail.googleapis.com/gmail/v1/users/me/messages/send', status: 200, body: JSON.stringify({ id: 'g_r23_1', threadId: 'thr_r23_1' }) },
      ],
      { reset: true },
    )
    await op.action('sendApprovedEmail', { enrollment: enr.enrollment.id })
    await settle()

    const [outLog] = await op.collection('sendLog').list({ where: { enrollment: enr.enrollment.id, direction: 'outbound' }, limit: 1 })
    expect(outLog?.unsubscribeToken).toMatch(/^ob_[0-9a-f]{24}$/)
    expect(outLog!.unsubscribeToken).not.toContain('optout')
    expect(outLog!.unsubscribeToken).not.toContain('target-r23')

    // Verify `sendMail` emits `List-Unsubscribe: <mailto:...?subject=unsubscribe%20<token>>` in the MIME payload.
    let capturedRaw = ''
    await sendMail(
      {
        http: {
          fetch: async (req: { body?: string }) => {
            capturedRaw = String((JSON.parse(req.body ?? '{}') as { raw?: string }).raw ?? '')
            return { status: 200, body: JSON.stringify({ id: 'g_hdr', threadId: 't_hdr' }) }
          },
        },
      } as unknown as Parameters<typeof sendMail>[0],
      new HttpBudget(),
      'GOOGLE',
      'tok',
      {
        fromAddress: 'unsub-tok@w5-r2.io',
        fromName: 'Token Sender',
        toAddress: 'optout@target-r23.io',
        toName: 'Owen Optout',
        subject: 'Quick note',
        body: 'Saw your recent expansion.',
        threadId: null,
        unsubscribe: `mailto:unsub-tok@w5-r2.io?subject=unsubscribe%20${outLog!.unsubscribeToken}`,
      },
    )
    const decodedMime = atob(capturedRaw.replace(/-/g, '+').replace(/_/g, '/'))
    expect(decodedMime).toContain(`List-Unsubscribe: <mailto:unsub-tok@w5-r2.io?subject=unsubscribe%20${outLog!.unsubscribeToken}>`)
    expect(extractUnsubscribeTokens(`unsubscribe ${outLog!.unsubscribeToken}`, '')).toEqual([outLog!.unsubscribeToken])

    // 1. Forged mail carrying the token from a DIFFERENT sender address must NOT match or suppress!
    await op.action('processInboundReply', {
      mailbox: 'unsub-tok@w5-r2.io',
      rfcMessageId: '<forged-unsub@r23.io>',
      fromEmail: 'imposter@evil.io',
      subject: `unsubscribe ${outLog!.unsubscribeToken}`,
      bodyText: '',
    })
    await settle()
    expect((await leads.calls()).filter((c) => c.action === 'suppress')).toHaveLength(0)

    // 2. Real List-Unsubscribe mailto from the recipient (NO In-Reply-To, NO References, NO threadId, empty body!) → unsubscribes!
    await op.action('processInboundReply', {
      mailbox: 'unsub-tok@w5-r2.io',
      rfcMessageId: '<mailto-unsub@target-r23.io>',
      fromEmail: 'optout@target-r23.io',
      subject: `unsubscribe ${outLog!.unsubscribeToken}`,
      bodyText: '',
    })
    await settle()
    const supCalls = (await leads.calls()).filter((c) => c.action === 'suppress')
    expect(supCalls).toHaveLength(1)
    expect(supCalls[0]!.input).toMatchObject({ email: 'optout@target-r23.io', reason: 'unsubscribe' })
    expect((await op.collection('enrollments').get(enr.enrollment.id))?.status).toBe('stopped')
  })

  it('[R2-4] stores the RFC Message-ID on warm sends and correlates replies directly by indexed RFC Message-ID without scanning 500 sends', async () => {
    const adm = admin()
    const op = operator()

    const usId = 'ac000000-0000-4000-8000-000000000001'
    const warmLeadId = 'ac000000-0000-4000-8000-000000000011'
    const markets = await fakeHolder(
      'market@1',
      {
        records: [{ id: usId, code: 'US-R24', name: 'US R24', language: 'en', contactBasis: 'opt_out', postalAddress: '10 Warm St, NY' }],
        answers: {
          getBriefing: {
            result: { id: usId, code: 'US-R24', name: 'US R24', language: 'en', productProfileStatus: 'ready', productProfile: 'Platform.', facts: [], lessons: [] },
          },
        },
      },
      adm,
    )
    const { leads } = await fakePeopleAndLeads(
      adm,
      [{ id: warmLeadId, email: 'warm-reply@buyer-r24.io', name: 'Willa Warm', market: markets.refs[0], legalBasis: 'inbound' }],
      {
        checkSuppression: { result: { suppressed: false, reason: null } },
        dossier: { result: { id: warmLeadId, facts: [SAMPLE_DOSSIER_FACT] } },
        propose: { result: { id: warmLeadId, proposalId: 'p_r24_warm', status: 'approved', reason: null } },
        proposalStatus: { result: { proposalId: 'p_r24_warm', status: 'approved', subject: null, body: null, reason: null } },
        touch: { result: { id: warmLeadId, touchId: 't_r24_warm', suppressed: false } },
      },
    )

    // 1. Send warm email → stores transport's RFC Message-ID (`header`) normalized on `warmMessages.rfcMessageId`!
    const queued = (await op.action('queueWarmEmail', {
      leadRef: leads.refs[0],
      subject: 'Following up on your signup',
      body: 'Happy to help you get started.',
    })) as { id: string }
    await settle()

    const sentWarm = await op.collection('warmMessages').get(queued.id)
    expect(sentWarm?.status).toBe('sent')
    expect(sentWarm?.senderAddress).toBe('app@test.openbase.invalid')
    expect(sentWarm?.externalMessageId).toMatch(/^test-/)
    expect(sentWarm?.rfcMessageId).toBeTruthy()
    expect(sentWarm?.rfcMessageId).toContain('@test.openbase.invalid')
    expect(sentWarm?.rfcMessageId).not.toBe(sentWarm?.externalMessageId)

    // 2. Real reply carries `In-Reply-To: <rfcMessageId>` (NOT the transport receipt ID, and NO threadId) → matches warm send!
    await adm.ai.script(
      [
        {
          match: 'You classify a single inbound email',
          text: JSON.stringify({
            category: 'human_reply',
            sentiment: 'positive',
            confidence: 0.97,
            reason: 'Asked a clear follow-up question.',
            summary: 'Interested in onboarding.',
            returnDate: null,
            unansweredQuestion: null,
          }),
        },
        {
          match: 'Latest inbound message to answer',
          text: JSON.stringify({
            subject: 'Re: Following up on your signup',
            body: 'We can get your team set up this week — how many seats do you need?',
            nextStep: 'answer_only',
            rationale: 'Answer directly with one clarifying question.',
          }),
        },
      ],
      { reset: true },
    )
    await op.action('processInboundReply', {
      mailbox: 'app@test.openbase.invalid',
      rfcMessageId: '<reply-to-warm@buyer-r24.io>',
      inReplyTo: `<${sentWarm!.rfcMessageId}>`,
      fromEmail: 'warm-reply@buyer-r24.io',
      subject: 'Re: Following up on your signup',
      bodyText: 'Thanks! Yes, we would love to get set up.',
    })
    await settle()

    const inboundTouches = (await leads.calls()).filter((c) => c.action === 'touch' && c.input.direction === 'inbound')
    expect(inboundTouches).toHaveLength(1)
    expect(inboundTouches[0]!.input).toMatchObject({ lead: leads.refs[0], kind: 'positive_reply' })

    // 3. Verify `matchInboundTarget` performs indexed lookups by `rfcMessageId`/`externalMessageId`/`threadId` (never a broad scan with limit 500).
    const queries: Array<{ collection: string; where?: Record<string, unknown>; limit?: number }> = []
    const indexCheckCtx = {
      db: {
        collection: (name: string) => ({
          get: async () => null,
          list: async (q?: { where?: Record<string, unknown>; limit?: number }) => {
            queries.push({ collection: name, where: q?.where, limit: q?.limit })
            if (name === 'mailboxes') return [{ id: 'mbx_idx', address: 'sales@idx.io', senderName: 'Sales', owner: null, signature: null }]
            return []
          },
          insert: async (doc: Record<string, unknown>) => ({ id: 'rcpt_idx', ...doc }),
        }),
      },
    } as unknown as Parameters<typeof processInboundMessage>[0]
    await processInboundMessage(
      indexCheckCtx,
      {
        source: 'poll',
        mailboxKey: 'sales@idx.io',
        mailboxRecordId: null,
        mailboxOwner: null,
        senderName: null,
        senderSignature: null,
        threadId: 'thr_idx_1',
        rfcMessageId: '<in-idx@buyer.io>',
        inReplyTo: '<out-idx@sales.idx.io>',
        fromEmail: 'buyer@co.io',
        subject: 'Re: Hi',
        bodyText: 'Hello!',
        receivedAt: '2026-12-02T12:00:00Z',
      },
      new Date('2026-12-02T12:00:00Z'),
    )
    const sendLogQueries = queries.filter((q) => q.collection === 'sendLog')
    expect(sendLogQueries.length).toBeGreaterThan(0)
    expect(sendLogQueries.every((q) => (q.limit ?? 0) <= 20)).toBe(true)
    expect(sendLogQueries.some((q) => Boolean(q.where?.rfcMessageId))).toBe(true)
  })

  it('[R2-5] claims receipt lease with expectedVersion so two concurrent processors produce exactly one journal entry, reuses prepared proposal once, and reclaims expired leases', async () => {
    const now = new Date('2026-12-02T12:00:00Z')
    let receipt: Record<string, unknown> = {
      id: 'rcpt_conc_1',
      createdAt: '2026-12-02T11:59:00Z',
      updatedAt: '2026-12-02T11:59:00Z',
      createdBy: null,
      version: 1,
      receiptKey: 'sales@conc.io|msgid:conc-1@buyer.io',
      journalStatus: 'pending',
      leaseOwner: null,
      leaseUntil: null,
      source: 'poll',
      mailboxKey: 'sales@conc.io',
      mailboxRecordId: 'mbx_conc',
      mailboxOwner: null,
      senderName: 'Alex',
      senderSignature: null,
      threadId: 'thr_conc',
      messageId: 'conc-1@buyer.io',
      rfcMessageId: 'conc-1@buyer.io',
      providerMessageId: 'gm_conc_1',
      fromEmail: 'buyer@conc.io',
      leadV2Ref: 'lead@2:h:conc1',
      personRef: 'person@1:h:conc1',
      organizationRef: null,
      marketRef: 'market@1:h:conc1',
      messageRef: null,
      enrollmentId: null,
      recipientAddress: 'buyer@conc.io',
      recipientName: 'Buyer',
      subject: 'Re: Intro',
      bodyText: 'Tell me more about pricing.',
      excerpt: 'Tell me more about pricing.',
      classifiedAt: '2026-12-02T11:59:05Z',
      category: 'human_reply',
      sentiment: 'neutral',
      classificationReason: 'Asked about pricing.',
      classificationSummary: 'Asked about pricing.',
      needsHumanReview: false,
      touchDoneAt: null,
      touchId: null,
      touchRecordedOutcome: false,
      sequenceUpdatedAt: null,
      proposalDoneAt: null,
      proposalId: null,
      proposalNextStep: null,
      dealDoneAt: null,
      dealId: null,
      sendLogDoneAt: null,
      outcomeDoneAt: null,
      completedAt: null,
    }

    const sendLogRows: Array<Record<string, unknown>> = []
    let touchCalls = 0
    let aiCalls = 0
    const mockCtx = {
      ai: {
        text: async () => {
          aiCalls += 1
          await new Promise((r) => setTimeout(r, 15))
          return {
            text: JSON.stringify({
              subject: 'Re: Intro',
              body: `Happy to share pricing details — how many users do you have?`,
              nextStep: 'answer_only',
              rationale: 'Direct answer.',
            }),
          }
        },
      },
      formats: {
        get: async () => null,
        call: async (_f: string, action: string) => {
          if (action === 'touch') {
            touchCalls += 1
            return { status: 'ok', result: { touchId: `t_${touchCalls}` } }
          }
          if (action === 'propose') return { status: 'ok', result: { proposalId: 'p_conc_1', status: 'pending' } }
          if (action === 'dossier') return { status: 'ok', result: { id: 'lead@2:h:conc1', facts: [] } }
          return { status: 'none' }
        },
      },
      db: {
        collection: (name: string) => ({
          get: async (id: string) => (name === 'inboundReceipts' && id === receipt.id ? { ...receipt } : null),
          list: async (q?: { where?: Record<string, unknown> }) => {
            if (name === 'sendLog' && typeof q?.where?.dedupeKey === 'string') {
              return sendLogRows.filter((r) => r.dedupeKey === q.where!.dedupeKey)
            }
            return []
          },
          update: async (_id: string, patch: Record<string, unknown>, opts?: { expectedVersion?: number }) => {
            if (name === 'inboundReceipts') {
              if (opts?.expectedVersion !== undefined && opts.expectedVersion !== receipt.version) {
                throw new OpenBaseError(409, 'conflict', 'Record changed concurrently')
              }
              receipt = { ...receipt, ...patch, version: Number(receipt.version) + 1 }
              return { ...receipt }
            }
            return patch
          },
          transition: async (
            _id: string,
            action: string,
            opts?: { expectedVersion?: number; data?: Record<string, unknown>; entries?: Array<{ collection: string; data: Record<string, unknown> }> },
          ) => {
            if (name === 'inboundReceipts' && action === 'recordSendLog') {
              if (opts?.expectedVersion !== undefined && opts.expectedVersion !== receipt.version) {
                throw new OpenBaseError(409, 'conflict', 'Record changed concurrently')
              }
              if (receipt.journalStatus !== 'pending') {
                throw new OpenBaseError(409, 'conflict', 'recordSendLog already applied')
              }
              for (const entry of opts?.entries ?? []) {
                if (entry.collection === 'sendLog') sendLogRows.push({ id: `sl_${sendLogRows.length + 1}`, ...entry.data })
              }
              receipt = { ...receipt, ...(opts?.data ?? {}), journalStatus: 'recorded', version: Number(receipt.version) + 1 }
              return { ...receipt }
            }
            return { ...receipt }
          },
        }),
      },
    } as unknown as Parameters<typeof resumeInboundReceipt>[0]

    // Launch TWO concurrent workers on the same receipt snapshot!
    const snapshot = { ...receipt } as never
    const [r1, r2] = await Promise.all([resumeInboundReceipt(mockCtx, snapshot, now), resumeInboundReceipt(mockCtx, snapshot, now)])

    const winners = [r1, r2].filter((r) => r.handled && !r.duplicate)
    const losers = [r1, r2].filter((r) => !r.handled && r.duplicate)
    expect(winners).toHaveLength(1)
    expect(losers).toHaveLength(1)
    expect(sendLogRows).toHaveLength(1)
    expect(touchCalls).toBe(1)
    expect(aiCalls).toBe(1)
    expect(receipt.journalStatus).toBe('recorded')
    expect(receipt.sendLogDoneAt).toBeTruthy()
    expect(receipt.completedAt).toBeTruthy()
    expect(receipt.leaseUntil).toBeNull()

    // Expired lease reclaim test: a receipt stuck with a crashed worker's lease is skipped while unexpired, and reclaimed once expired!
    receipt = {
      ...receipt,
      version: 10,
      journalStatus: 'pending',
      sendLogDoneAt: null,
      completedAt: null,
      leaseOwner: 'crashed_worker',
      leaseUntil: new Date(now.getTime() + RECEIPT_LEASE_MS).toISOString(),
    }
    const whileLeased = await resumeInboundReceipt(mockCtx, receipt as never, new Date(now.getTime() + 60_000))
    expect(whileLeased.handled).toBe(false)
    expect(whileLeased.duplicate).toBe(true)

    const afterExpiry = await resumeInboundReceipt(mockCtx, receipt as never, new Date(now.getTime() + RECEIPT_LEASE_MS + 1_000))
    expect(afterExpiry.handled).toBe(true)
    expect(receipt.completedAt).toBeTruthy()
    // Reused existing journal row (dedupeKey) and did not duplicate it.
    expect(sendLogRows).toHaveLength(1)
  })

  it('[R2-6] avoids double-counting Playbooks outcomes when lead@2.touch carries message, and marks explicit recordOutcome complete only after success', async () => {
    const now = new Date('2026-12-02T12:00:00Z')
    const baseReceipt = {
      id: 'rcpt_out_1',
      createdAt: '2026-12-02T11:59:00Z',
      updatedAt: '2026-12-02T11:59:00Z',
      createdBy: null,
      version: 1,
      receiptKey: 'sales@out.io|msgid:out-1@buyer.io',
      journalStatus: 'recorded',
      leaseOwner: null,
      leaseUntil: null,
      source: 'poll' as const,
      mailboxKey: 'sales@out.io',
      mailboxRecordId: null,
      mailboxOwner: null,
      senderName: 'Alex',
      senderSignature: null,
      threadId: 'thr_out',
      messageId: 'out-1@buyer.io',
      rfcMessageId: 'out-1@buyer.io',
      providerMessageId: null,
      fromEmail: 'buyer@out.io',
      leadV2Ref: 'lead@2:h:out1',
      personRef: 'person@1:h:out1',
      organizationRef: null,
      marketRef: 'market@1:h:out1',
      messageRef: 'message@1:h:ang1',
      enrollmentId: null,
      recipientAddress: 'buyer@out.io',
      recipientName: 'Buyer',
      subject: 'Re: Hi',
      bodyText: 'Please remove me',
      excerpt: 'Please remove me',
      classifiedAt: '2026-12-02T11:59:05Z',
      category: 'unsubscribe' as const,
      sentiment: null,
      classificationReason: 'Explicit opt-out.',
      classificationSummary: 'Explicit opt-out.',
      needsHumanReview: false,
      touchDoneAt: null,
      touchId: null,
      touchRecordedOutcome: false,
      suppressionDoneAt: '2026-12-02T11:59:06Z',
      sequenceUpdatedAt: '2026-12-02T11:59:07Z',
      proposalDoneAt: null,
      dealDoneAt: null,
      sendLogDoneAt: '2026-12-02T11:59:08Z',
      outcomeDoneAt: null,
      completedAt: null,
    }

    // Case 1: Pipeline `lead@2.touch` succeeds with `message` → Outreach makes ZERO explicit `message@1.recordOutcome` calls!
    let r1: Record<string, unknown> = { ...baseReceipt }
    const calls1: Array<{ contract: string; action: string; input: Record<string, unknown> }> = []
    const ctx1 = {
      formats: {
        get: async () => null,
        call: async (contract: string, action: string, input: Record<string, unknown>) => {
          calls1.push({ contract, action, input })
          if (contract === 'lead@2' && action === 'touch') return { status: 'ok', result: { touchId: 't_own_1' } }
          if (contract === 'message@1' && action === 'recordOutcome') return { status: 'ok', result: { outcomeId: 'o_1' } }
          return { status: 'none' }
        },
      },
      db: {
        collection: () => ({
          get: async () => ({ ...r1 }),
          list: async () => [],
          update: async (_id: string, patch: Record<string, unknown>) => {
            r1 = { ...r1, ...patch, version: Number(r1.version) + 1 }
            return { ...r1 }
          },
        }),
      },
    } as unknown as Parameters<typeof resumeInboundReceipt>[0]

    await resumeInboundReceipt(ctx1, r1 as never, now)
    expect(calls1.filter((c) => c.contract === 'lead@2' && c.action === 'touch' && c.input.message === 'message@1:h:ang1')).toHaveLength(1)
    expect(calls1.filter((c) => c.contract === 'message@1' && c.action === 'recordOutcome')).toHaveLength(0)
    expect(r1.touchRecordedOutcome).toBe(true)
    expect(r1.outcomeDoneAt).toBeTruthy()
    expect(r1.completedAt).toBeTruthy()

    // Case 2: Explicit `message@1.recordOutcome` IS needed (Pipeline touch returned none) and fails first → NOT marked complete until retry succeeds!
    let r2: Record<string, unknown> = { ...baseReceipt, id: 'rcpt_out_2', receiptKey: 'sales@out.io|msgid:out-2@buyer.io' }
    let failOutcome = true
    let outcomeAttempts = 0
    const ctx2 = {
      formats: {
        get: async () => null,
        call: async (contract: string, action: string) => {
          if (contract === 'lead@2' && action === 'touch') return { status: 'none' }
          if (contract === 'message@1' && action === 'recordOutcome') {
            outcomeAttempts += 1
            if (failOutcome) throw new Error('Transient Playbooks timeout')
            return { status: 'ok', result: { outcomeId: 'o_2' } }
          }
          return { status: 'none' }
        },
      },
      db: {
        collection: () => ({
          get: async () => ({ ...r2 }),
          list: async () => [],
          update: async (_id: string, patch: Record<string, unknown>) => {
            r2 = { ...r2, ...patch, version: Number(r2.version) + 1 }
            return { ...r2 }
          },
        }),
      },
    } as unknown as Parameters<typeof resumeInboundReceipt>[0]

    await expect(resumeInboundReceipt(ctx2, r2 as never, now)).rejects.toThrow(/Transient Playbooks timeout/)
    expect(outcomeAttempts).toBe(1)
    expect(r2.outcomeDoneAt).toBeNull()
    expect(r2.completedAt).toBeNull()

    failOutcome = false
    await resumeInboundReceipt(ctx2, r2 as never, new Date(now.getTime() + 60_000))
    expect(outcomeAttempts).toBe(2)
    expect(r2.outcomeDoneAt).toBeTruthy()
    expect(r2.completedAt).toBeTruthy()
  })

  it('[R2-7] rejects conflicting drafter asks, rejects past written call times, and defers cold drafting when lead has zero usable dossier facts', async () => {
    const now = new Date('2026-12-02T12:00:00Z')
    const allowed = ['https://openops.example/try', 'https://cal.example/team/demo']

    // offer_link: requires exact configured offer link, no booking link, no proposed times (neither JSON nor written in body).
    expect(() =>
      parseReplyDraftOutput(
        JSON.stringify({ subject: 'Re: Hi', body: 'Book here: https://cal.example/team/demo', nextStep: 'offer_link' }),
        [],
        now,
        allowed,
      ),
    ).toThrow(/booking link/i)
    expect(() =>
      parseReplyDraftOutput(
        JSON.stringify({
          subject: 'Re: Hi',
          body: 'Try https://openops.example/try or book https://cal.example/team/demo',
          nextStep: 'offer_link',
        }),
        [],
        now,
        allowed,
      ),
    ).toThrow(/exactly one configured offer link/i)
    expect(() =>
      parseReplyDraftOutput(
        JSON.stringify({
          subject: 'Re: Hi',
          body: 'Here is the link: https://openops.example/try — or we can talk at 15:00.',
          nextStep: 'offer_link',
        }),
        [],
        now,
        allowed,
      ),
    ).toThrow(/call times/i)
    expect(
      parseReplyDraftOutput(
        JSON.stringify({ subject: 'Re: Hi', body: 'Here is the self-serve link: https://openops.example/try', nextStep: 'offer_link' }),
        [],
        now,
        allowed,
      ).nextStep,
    ).toBe('offer_link')

    // booking: requires exact configured booking link, not an offer link, and no written call times.
    expect(() =>
      parseReplyDraftOutput(
        JSON.stringify({ subject: 'Re: Hi', body: 'See https://openops.example/try', nextStep: 'booking' }),
        [],
        now,
        allowed,
      ),
    ).toThrow(/booking link/i)
    expect(() =>
      parseReplyDraftOutput(
        JSON.stringify({ subject: 'Re: Hi', body: 'Book at https://cal.example/team/demo or let us meet at 14:00', nextStep: 'booking' }),
        [],
        now,
        allowed,
      ),
    ).toThrow(/call times/i)
    expect(
      parseReplyDraftOutput(
        JSON.stringify({ subject: 'Re: Hi', body: 'Pick a slot here: https://cal.example/team/demo', nextStep: 'booking' }),
        [],
        now,
        allowed,
      ).nextStep,
    ).toBe('booking')

    // call_times: validates the ACTUAL times written in the message body are strictly in the future (even if JSON proposedTimes are future!).
    expect(() =>
      parseReplyDraftOutput(
        JSON.stringify({
          subject: 'Re: Hi',
          body: 'Does 2026-11-28 at 10:00 work for you?',
          nextStep: 'call_times',
          proposedTimes: ['2026-12-05T15:00:00Z'],
        }),
        [],
        now,
        allowed,
      ),
    ).toThrow(/past/i)
    expect(() =>
      parseReplyDraftOutput(
        JSON.stringify({
          subject: 'Re: Hi',
          body: 'How about Dec 1 at 2pm?',
          nextStep: 'call_times',
          proposedTimes: ['2026-12-05T15:00:00Z'],
        }),
        [],
        now,
        allowed,
      ),
    ).toThrow(/past/i)
    expect(() =>
      parseReplyDraftOutput(
        JSON.stringify({
          subject: 'Re: Hi',
          body: 'Does today at 09:00 work?',
          nextStep: 'call_times',
          proposedTimes: ['2026-12-05T15:00:00Z'],
        }),
        [],
        now,
        allowed,
      ),
    ).toThrow(/past/i)
    expect(
      parseReplyDraftOutput(
        JSON.stringify({
          subject: 'Re: Hi',
          body: 'Does 2026-12-05 at 15:00 work?',
          nextStep: 'call_times',
          proposedTimes: ['2026-12-05T15:00:00Z'],
        }),
        [],
        now,
        allowed,
      ).nextStep,
    ).toBe('call_times')

    // Zero usable dossier facts → cold drafting defers cleanly without calling AI!
    const marketRef = 'market@1:h1:ad000000-0000-4000-8000-000000000001'
    const leadRef = 'lead@2:h2:ad000000-0000-4000-8000-000000000011'
    const personRef = 'person@1:h3:ad000000-0000-4000-8000-000000000011'
    let aiInvocations = 0
    let dossierResponse: unknown[] = []
    const sys = { createdAt: '2026-12-02T09:00:00Z', updatedAt: '2026-12-02T09:00:00Z', createdBy: null, version: 1 }
    const enr = {
      ...sys,
      id: 'enr_zero_facts',
      sequence: 'seq_zf',
      leadV2Ref: leadRef,
      personRef,
      organizationRef: null,
      recipientAddress: 'zero@facts.io',
      recipientName: 'Zoe Zero',
      companyWebsite: null,
      mailbox: 'mbx_zf',
      currentStep: 1,
      nextStepAt: null,
      lastProposalId: null,
      lastProposalStatus: null,
      lastSubject: null,
      lastBody: null,
      threadExternalId: null,
      lastError: null,
      failedAttempts: 0,
      sendingStep: null,
      stopReason: null,
      status: 'enrolled' as const,
    } as unknown as EnrollmentRow
    const seq = {
      ...sys,
      id: 'seq_zf',
      name: 'Zero Facts Seq',
      market: marketRef,
      message: null,
      stepCount: 2,
      stepGapDays: 3,
      stepBriefs: 'Step 1',
      proposalKind: 'cold_step_1',
      timeZone: 'UTC',
      marketName: 'US',
      marketLanguage: 'en',
      postalAddress: '10 Main St',
      sendWindowStartHour: 8,
      sendWindowEndHour: 18,
      sendWindowDays: ['mon', 'tue', 'wed', 'thu', 'fri'],
      pauseReason: null,
      status: 'active' as const,
    } as unknown as SequenceRow
    const mbx = {
      ...sys,
      id: 'mbx_zf',
      address: 'sales@zf.io',
      senderName: 'Sales',
      domain: 'dom_zf',
      owner: null,
      provider: 'GOOGLE' as const,
      inboxkitMailboxId: null,
      dailySendCap: 30,
      warmupScore: 95,
      warmupStartedAt: null,
      lastSentAt: null,
      lastPolledAt: null,
      lastError: null,
      signature: 'Sales',
      oauthStatus: 'connected' as const,
      oauthClientId: null,
      oauthClientSecret: null,
      oauthRefreshToken: null,
      oauthTenantId: null,
      lastHistoryCursor: null,
      quarantineReason: null,
      status: 'active' as const,
    } as unknown as MailboxRow

    const mockCtx = {
      ai: {
        text: async () => {
          aiInvocations += 1
          return { text: JSON.stringify({ subject: 'S', body: 'B', rationale: 'R' }) }
        },
      },
      formats: {
        get: async (ref: string) => {
          if (ref === leadRef) return { ref: leadRef, person: personRef, market: marketRef, legalBasis: 'opt_out', suppression: 'active', stage: 'new' }
          if (ref === marketRef) return { ref: marketRef, contactBasis: 'opt_out', language: 'en' }
          return null
        },
        call: async (_f: string, action: string) => {
          if (action === 'getBriefing') return { status: 'ok', result: { productProfileStatus: 'ready', productProfile: 'Ready.' } }
          if (action === 'dossier') return { status: 'ok', result: { id: leadRef, facts: dossierResponse } }
          return { status: 'none' }
        },
      },
      db: {
        collection: () => ({
          update: async (_id: string, patch: Record<string, unknown>) => ({ ...enr, ...patch }),
        }),
      },
    } as unknown as Parameters<typeof draftEnrollmentStep>[0]

    // Empty array → deferred!
    const emptyRes = await draftEnrollmentStep(mockCtx, enr, { seq, mbx })
    expect(emptyRes.outcome).toBe('deferred')
    expect(emptyRes.enrollment.lastError).toBe('note:dossier_unavailable')
    expect(aiInvocations).toBe(0)

    // Blank / unusable facts only → also deferred!
    dossierResponse = [{ kind: 'specific', text: '   ', sourceUrl: 'https://x.io' }, { kind: '  ', text: 'Something', sourceUrl: '' }]
    const blankRes = await draftEnrollmentStep(mockCtx, enr, { seq, mbx })
    expect(blankRes.outcome).toBe('deferred')
    expect(blankRes.enrollment.lastError).toBe('note:dossier_unavailable')
    expect(aiInvocations).toBe(0)
  })

  it('[R2-8] pages through queued warm rows ordered by nextCheckAt so an approved message beyond the first 50 pending rows is delivered', async () => {
    const baseMs = Date.parse('2026-12-02T10:00:00Z')
    const rows: Array<Record<string, unknown>> = []
    for (let i = 0; i < 55; i++) {
      rows.push({
        id: `warm_row_${i + 1}`,
        createdAt: new Date(baseMs + i * 1_000).toISOString(),
        leadV2Ref: `lead@2:h:w${i + 1}`,
        personRef: `person@1:h:w${i + 1}`,
        recipientAddress: `lead${i + 1}@warm.io`,
        recipientName: `Lead ${i + 1}`,
        subject: `Warm ${i + 1}`,
        body: `Body ${i + 1}`,
        proposalId: `prop_w_${i + 1}`,
        proposalStatus: 'pending',
        nextCheckAt: new Date(baseMs + i * 1_000).toISOString(),
        blockReason: null,
        status: 'queued',
      })
    }
    // Row #56 (beyond the first 50!) is APPROVED in Pipeline!
    rows.push({
      id: 'warm_row_56_approved',
      createdAt: new Date(baseMs + 56 * 1_000).toISOString(),
      leadV2Ref: 'lead@2:h:w56',
      personRef: 'person@1:h:w56',
      recipientAddress: 'approved56@warm.io',
      recipientName: 'Approved 56',
      subject: 'Approved beyond 50',
      body: 'Ready to send now.',
      proposalId: 'prop_w_56',
      proposalStatus: 'pending',
      nextCheckAt: new Date(baseMs + 56 * 1_000).toISOString(),
      blockReason: null,
      status: 'queued',
    })

    const sentIds: string[] = []
    const mockCtx = {
      formats: {
        get: async (ref: string) => ({ ref, legalBasis: 'inbound', suppression: 'active', stage: 'new' }),
        call: async (_f: string, action: string, input: Record<string, unknown>) => {
          if (action === 'proposalStatus') {
            return {
              status: 'ok',
              result: {
                proposalId: input.proposalId,
                status: input.proposalId === 'prop_w_56' ? 'approved' : 'pending',
                subject: null,
                body: null,
                reason: null,
              },
            }
          }
          if (action === 'checkSuppression') return { status: 'ok', result: { suppressed: false, reason: null } }
          if (action === 'touch') return { status: 'ok', result: { touchId: 't_56' } }
          return { status: 'none' }
        },
      },
      mailboxes: {
        accounts: async () => [{ id: 'mbx_w', primary: 'team@warm.io', canSend: true }],
        send: async (m: { to: string[] }) => {
          sentIds.push(m.to[0]!)
          return { messageId: 'wm_56', header: '<wm-56@warm.io>', recipients: m.to, suppressed: [] }
        },
      },
      timers: { set: async () => ({}) },
      db: {
        collection: () => ({
          get: async (id: string) => rows.find((r) => r.id === id) ?? null,
          list: async (q?: { where?: Record<string, unknown>; orderBy?: Array<{ field: string; direction: string }>; limit?: number }) => {
            let out = rows.filter((r) => {
              if (q?.where?.status && r.status !== q.where.status) return false
              if (q?.where && 'nextCheckAt' in q.where && q.where.nextCheckAt === null && r.nextCheckAt !== null) return false
              return true
            })
            out = [...out].sort((a, b) => {
              const an = String(a.nextCheckAt ?? '9999')
              const bn = String(b.nextCheckAt ?? '9999')
              if (an !== bn) return an.localeCompare(bn)
              return String(a.createdAt).localeCompare(String(b.createdAt))
            })
            return out.slice(0, q?.limit ?? 50)
          },
          update: async (id: string, patch: Record<string, unknown>) => {
            const target = rows.find((r) => r.id === id)!
            Object.assign(target, patch)
            return target
          },
          transition: async (id: string, action: string) => {
            const target = rows.find((r) => r.id === id)!
            target.status = action === 'markWarmSent' ? 'sent' : 'blocked'
            return target
          },
        }),
      },
    } as unknown as Parameters<typeof processQueuedWarmMessages>[0]

    // Even if a single poll is capped at 50 checks, the first poll bumps the first 50 pending rows' `nextCheckAt`,
    // so the very next poll picks up row #56 and delivers it!
    const poll1 = await processQueuedWarmMessages(mockCtx, { pageSize: 50, maxChecks: 50 })
    expect(poll1).toEqual({ checked: 50, sent: 0, pending: 50, blocked: 0 })
    expect(sentIds).toEqual([])

    const poll2 = await processQueuedWarmMessages(mockCtx, { pageSize: 50, maxChecks: 50 })
    expect(poll2.sent).toBe(1)
    expect(sentIds).toEqual(['approved56@warm.io'])
    expect(rows.find((r) => r.id === 'warm_row_56_approved')?.status).toBe('sent')
    expect(rows.find((r) => r.id === 'warm_row_56_approved')?.rfcMessageId).toBe('wm-56@warm.io')
  })

  it('keeps unmatched receipts only for Outreach mailboxes without body excerpt, exposes details only to admins, and leaves non-Outreach mail unrecorded', async () => {
    const adm = admin()
    const op = operator()
    const configuredMbx = await setupMailbox(adm, 'configured@w6b-unmatched.io', 'Configured Sender', 30)

    const leads = await fakeHolder('lead@2', { records: [] }, adm)

    // 1. Mail arriving in a non-Outreach mailbox (both via processInboundReply and via workspace-mail trigger) leaves NO receipt!
    const nonOutreachRes = (await op.action('processInboundReply', {
      mailbox: 'hr-unrelated@other-inbox.io',
      rfcMessageId: '<unrelated-inbox-1@sender.io>',
      fromEmail: 'applicant@external.io',
      subject: 'Private HR email',
      bodyText: 'Confidential salary discussion that must never be stored in Outreach.',
    })) as { handled: boolean; unmatched: boolean; receiptId: string | null; receiptKey: string }
    expect(nonOutreachRes.handled).toBe(false)
    expect(nonOutreachRes.unmatched).toBe(true)
    expect(nonOutreachRes.receiptId).toBeNull()
    expect(
      await adm.collection('inboundReceipts').list({ where: { receiptKey: nonOutreachRes.receiptKey }, limit: 5 }),
    ).toHaveLength(0)

    const triggerTimers: Array<{ trigger: string; key: string; data: Record<string, unknown> }> = []
    let privateMailReads = 0
    const insertedNonOutreach: unknown[] = []
    const nonOutreachTrigger = await handleWorkspaceMailEvent(
      {
        user: { id: 'u_hr', role: 'member' },
        db: {
          collection: (name: string) => ({
            get: async () => null,
            list: async () => [],
            insert: async (doc: unknown) => {
              if (name === 'inboundReceipts') insertedNonOutreach.push(doc)
              return { id: 'should_not_happen' }
            },
          }),
        },
        mailboxes: {
          read: async () => {
            privateMailReads += 1
            return {
              from: [{ address: 'private@external.io', name: 'Private' }],
              to: [{ address: 'ceo@company.io' }],
              subject: 'Board deck',
              text: 'Top secret board notes',
              threadId: 'thr_ceo_1',
              messageId: '<ceo-private-1@external.io>',
              inReplyTo: null,
              references: [],
              date: '2026-12-03T10:00:00Z',
              attachments: [],
            }
          },
          accounts: async () => [{ id: 'acc_ceo', primary: 'ceo@company.io', addresses: ['ceo@company.io'], name: 'CEO', canSend: true }],
        },
        timers: {
          set: async (entry: { trigger: string; key: string; data: Record<string, unknown> }) => {
            triggerTimers.push(entry)
          },
        },
      } as never,
      { account: { id: 'acc_ceo', kind: 'personal' }, mailbox: 'INBOX', uid: 7, messageId: '<ceo-private-1@external.io>' },
    )
    expect(nonOutreachTrigger).toEqual({ queued: false })
    expect(privateMailReads).toBe(0)
    expect(triggerTimers).toHaveLength(0)
    expect(insertedNonOutreach).toHaveLength(0)

    // 2. Unmatched mail in a configured Outreach mailbox records sender, subject, mailbox and received time ONLY (no bodyText or excerpt).
    const res = (await op.action('processInboundReply', {
      mailbox: configuredMbx.address,
      rfcMessageId: '<unmatched-w6b-1@sender.io>',
      fromEmail: 'stranger@sender.io',
      subject: 'Forwarded question',
      bodyText: 'Sensitive body text that must not be persisted on unmatched receipts.',
    })) as {
      handled: boolean
      queued: boolean
      unmatched: boolean
      status: string
      receiptId: string | null
      receiptKey: string
      reason: string
    }
    expect(res.handled).toBe(false)
    expect(res.unmatched).toBe(true)
    expect(res.status).toBe('unmatched')
    expect(res.reason).toMatch(/No matching outbound email/i)
    await settle()

    // Repeat submission without new correlation is deduplicated and still answers unmatched.
    const repeat = (await adm.action('processInboundReply', {
      mailbox: configuredMbx.address,
      rfcMessageId: '<unmatched-w6b-1@sender.io>',
      fromEmail: 'stranger@sender.io',
      subject: 'Forwarded question',
      bodyText: 'Sensitive body text that must not be persisted on unmatched receipts.',
    })) as { queued: boolean; unmatched: boolean; duplicate: boolean; status: string }
    expect(repeat.queued).toBe(false)
    expect(repeat.unmatched).toBe(true)
    expect(repeat.duplicate).toBe(true)
    expect(repeat.status).toBe('unmatched')

    // Receipt stores no bodyText or excerpt, records source === 'manual', and creates no lead in Pipeline.
    const storedRows = await adm.collection('inboundReceipts').list({ where: { receiptKey: res.receiptKey }, limit: 5 })
    expect(storedRows).toHaveLength(1)
    const stored = storedRows[0]!
    expect(stored.status).toBe('unmatched')
    expect(stored.source).toBe('manual')
    expect(stored.leadRef ?? null).toBeNull()
    expect(stored.leadV2Ref ?? null).toBeNull()
    expect(stored.bodyText ?? null).toBeNull()
    expect(stored.excerpt ?? null).toBeNull()
    expect(stored.fromEmail).toBe('stranger@sender.io')
    expect(stored.subject).toBe('Forwarded question')
    expect(stored.mailboxKey).toBe(configuredMbx.address)
    expect(stored.receivedAt).toBeTruthy()
    expect(await leads.calls()).toHaveLength(0)

    // 2b. Operators (both an employee with the operator role AND a manager with the operator role) CANNOT read inboundReceipts via the collection; admin CAN.
    await adm.assignRole('operator', TEST_PEOPLE.employee.id)
    try {
      const empOperator = createTestClient(app, { as: 'employee' })
      expect(await empOperator.collection('inboundReceipts').list({ limit: 50 })).toEqual([])
      expect(await empOperator.collection('inboundReceipts').get(stored.id)).toBeNull()
      expect(await op.collection('inboundReceipts').list({ limit: 50 })).toEqual([])
      expect(await op.collection('inboundReceipts').get(stored.id)).toBeNull()
      const adminList = await adm.collection('inboundReceipts').list({ where: { receiptKey: res.receiptKey }, limit: 10 })
      expect(adminList.map((r) => r.id)).toContain(stored.id)
    } finally {
      await adm.revokeRole('operator', TEST_PEOPLE.employee.id)
    }

    // 3. In poolOverview, non-admin (operator) sees ONLY the count (empty unmatchedReplies list), while admin sees metadata without excerpt.
    const opOverview = (await op.action('poolOverview', {})) as {
      unmatchedRepliesCount: number
      unmatchedReplies: Array<Record<string, unknown>>
    }
    expect(opOverview.unmatchedRepliesCount).toBeGreaterThanOrEqual(1)
    expect(opOverview.unmatchedReplies).toEqual([])

    const adminOverview = (await adm.action('poolOverview', {})) as {
      unmatchedRepliesCount: number
      unmatchedReplies: Array<{ id: string; fromEmail: string; subject: string | null; mailboxKey: string; receivedAt: string; reason: string; excerpt?: unknown }>
    }
    expect(adminOverview.unmatchedRepliesCount).toBeGreaterThanOrEqual(1)
    const found = adminOverview.unmatchedReplies.find((r) => r.id === stored.id)
    expect(found).toBeDefined()
    expect(found?.fromEmail).toBe('stranger@sender.io')
    expect(found?.subject).toBe('Forwarded question')
    expect(found?.mailboxKey).toBe(configuredMbx.address)
    expect(found?.receivedAt).toBeTruthy()
    expect('excerpt' in (found ?? {})).toBe(false)
    expect(found?.reason).toMatch(/No matching outbound email/i)
  })

  it('promotes an unmatched receipt atomically when a later poll delivers In-Reply-To, stopping the sequence with exactly one journal entry', async () => {
    const adm = admin()
    const op = operator()
    const mbx = await setupMailbox(adm, 'promote@w6b-promote.io', 'Promo Sender', 30)

    const mId = '9c000000-0000-4000-8000-000000000001'
    const lId = '9c000000-0000-4000-8000-000000000011'
    const markets = await fakeHolder(
      'market@1',
      {
        records: [{ id: mId, code: 'US-PROMO', name: 'US Promote', language: 'en', contactBasis: 'opt_out', postalAddress: '1 Promo Way, NY' }],
        answers: {
          getBriefing: {
            result: {
              id: mId,
              code: 'US-PROMO',
              name: 'US Promote',
              language: 'en',
              productProfileStatus: 'ready',
              productProfile: 'Outreach engine.',
              facts: [],
              lessons: [],
            },
          },
        },
      },
      adm,
    )
    const { leads } = await fakePeopleAndLeads(
      adm,
      [{ id: lId, email: 'buyer@promote-target.io', name: 'Pat Promo', market: markets.refs[0], legalBasis: 'opt_out' }],
      {
        checkSuppression: { result: { suppressed: false, reason: null } },
        dossier: { result: { id: lId, facts: [SAMPLE_DOSSIER_FACT] } },
        propose: { result: { id: lId, proposalId: 'p_promo_1', status: 'approved', reason: null } },
        proposalStatus: { result: { proposalId: 'p_promo_1', status: 'approved', subject: null, body: null, reason: null } },
        touch: { result: { id: lId, touchId: 't_promo_1', suppressed: false } },
      },
    )

    const { sequence } = (await op.action('createSequence', {
      name: 'Promo Seq',
      market: markets.refs[0],
      stepCount: 2,
      stepGapDays: 2,
      stepBriefs: 'Step 1: intro\nStep 2: follow-up',
      sendWindowStartHour: 0,
      sendWindowEndHour: 24,
      sendWindowDays: ALL_DAYS,
    })) as { sequence: { id: string } }
    const { enrollment } = (await op.action('enrollLead', { sequence: sequence.id, leadRef: leads.refs[0], mailbox: mbx.id })) as {
      enrollment: { id: string }
    }

    await adm.ai.script([{ text: JSON.stringify({ subject: 'Quick question', body: 'Hi Pat, worth a look?', rationale: 'test' }) }], { reset: true })
    await op.action('draftStep', { enrollment: enrollment.id })
    await adm.http.script(
      [
        { match: 'oauth2.googleapis.com/token', status: 200, body: JSON.stringify({ access_token: 'tok_promo' }) },
        { match: 'gmail.googleapis.com/gmail/v1/users/me/messages/send', status: 200, body: JSON.stringify({ id: 'g_out_promo_1', threadId: 'thr_promo_1' }) },
      ],
      { reset: true },
    )
    await op.action('sendApprovedEmail', { enrollment: enrollment.id })
    await settle()

    const [outboundLog] = await adm.collection('sendLog').list({ where: { enrollment: enrollment.id, direction: 'outbound' }, limit: 1 })
    expect(outboundLog?.rfcMessageId).toBeTruthy()

    // Step 1: manual record WITHOUT In-Reply-To or threadId (even carrying providerMessageId) -> stored as `unmatched` with source `manual`.
    const manual = (await op.action('processInboundReply', {
      mailbox: mbx.address,
      rfcMessageId: '<reply-promote-1@promote-target.io>',
      providerMessageId: 'g_in_promo_1',
      fromEmail: 'buyer@promote-target.io',
      subject: 'Re: Quick question',
      bodyText: 'Not interested right now, thanks.',
    })) as { unmatched: boolean; receiptId: string | null; receiptKey: string }
    expect(manual.unmatched).toBe(true)
    await settle()
    const [manualStored] = await adm.collection('inboundReceipts').list({ where: { receiptKey: manual.receiptKey }, limit: 1 })
    expect(manualStored?.status).toBe('unmatched')
    expect(manualStored?.source).toBe('manual')
    expect((await adm.collection('enrollments').get(enrollment.id))?.status).toBe('enrolled')

    // Step 2: later poll delivers the SAME RFC Message-ID WITH In-Reply-To -> promotes receipt atomically, stops sequence, logs exactly 1 inbound sendLog entry!
    await adm.ai.script(
      [
        {
          match: 'You classify a single inbound email',
          text: JSON.stringify({
            category: 'human_reply',
            sentiment: 'negative',
            confidence: 0.95,
            reason: 'Clear polite decline.',
            summary: 'Prospect declined for now.',
            returnDate: null,
            unansweredQuestion: null,
          }),
        },
      ],
      { reset: true },
    )
    const rawBody = btoa('Not interested right now, thanks.').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    await adm.http.script(
      [
        { match: 'oauth2.googleapis.com/token', status: 200, body: JSON.stringify({ access_token: 'tok_promo_poll' }) },
        {
          match: 'messages?q=in:inbox',
          status: 200,
          body: JSON.stringify({ messages: [{ id: 'g_in_promo_1', threadId: 'thr_promo_1' }] }),
        },
        {
          match: 'messages/g_in_promo_1',
          status: 200,
          body: JSON.stringify({
            id: 'g_in_promo_1',
            threadId: 'thr_promo_1',
            internalDate: String(Date.now()),
            payload: {
              headers: [
                { name: 'From', value: 'Pat Promo <buyer@promote-target.io>' },
                { name: 'Subject', value: 'Re: Quick question' },
                { name: 'Message-ID', value: '<reply-promote-1@promote-target.io>' },
                { name: 'In-Reply-To', value: `<${outboundLog!.rfcMessageId}>` },
                { name: 'Date', value: new Date().toUTCString() },
              ],
              body: { data: rawBody },
            },
          }),
        },
      ],
      { reset: true },
    )
    await op.action('pollReplies', { mailbox: mbx.id })
    await settle()

    const promoted = await adm.collection('inboundReceipts').get(manualStored!.id)
    expect(promoted?.status).toBe('matched')
    expect(promoted?.leadV2Ref).toBe(leads.refs[0])
    expect(promoted?.leadRef ?? null).toBeNull()
    expect(promoted?.completedAt).toBeTruthy()
    expect(promoted?.journalStatus).toBe('recorded')

    const stoppedEnr = await adm.collection('enrollments').get(enrollment.id)
    expect(stoppedEnr?.status).toBe('stopped')

    const inboundLogs = await adm.collection('sendLog').list({ where: { enrollment: enrollment.id, direction: 'inbound' }, limit: 10 })
    expect(inboundLogs).toHaveLength(1)
  })

  it('skips poll-created unmatched receipts in seen() without re-fetching details while keeping manual unmatched receipts eligible for promotion', async () => {
    const sys = { createdAt: '2026-12-03T10:00:00Z', updatedAt: '2026-12-03T10:00:00Z', createdBy: null, version: 1 }
    const mbx: MailboxRow = {
      ...sys,
      id: 'mbx_poll_seen',
      provider: 'GOOGLE',
      address: 'pollseen@w6b-seen.io',
      domain: 'w6b-seen.io',
      senderName: 'Poll Seen',
      dailySendCap: 30,
      status: 'active',
      oauthStatus: 'connected',
      oauthClientId: 'cid',
      oauthRefreshToken: 'rtok',
      lastPolledAt: '2026-12-03T11:55:00Z',
    }
    const storedReceipts: Array<Record<string, unknown>> = [
      {
        ...sys,
        id: 'rcpt_poll_unmatched',
        receiptKey: 'pollseen@w6b-seen.io|msgid:poll-unmatched-1@external.io',
        status: 'unmatched',
        source: 'poll',
        mailboxKey: 'pollseen@w6b-seen.io',
        providerMessageId: 'g_poll_unmatched_1',
        messageId: 'poll-unmatched-1@external.io',
        completedAt: '2026-12-03T11:54:00Z',
      },
      {
        ...sys,
        id: 'rcpt_manual_unmatched',
        receiptKey: 'pollseen@w6b-seen.io|msgid:manual-unmatched-1@external.io',
        status: 'unmatched',
        source: 'manual',
        mailboxKey: 'pollseen@w6b-seen.io',
        providerMessageId: 'g_manual_unmatched_1',
        messageId: 'manual-unmatched-1@external.io',
        completedAt: '2026-12-03T11:54:00Z',
      },
    ]
    const detailFetches: string[] = []
    const mockCtx = {
      http: {
        fetch: async (req: { url: string }) => {
          if (req.url.includes('oauth2.googleapis.com/token')) return { status: 200, body: JSON.stringify({ access_token: 'tok_seen' }) }
          if (req.url.includes('messages?q=in:inbox')) {
            return {
              status: 200,
              body: JSON.stringify({
                messages: [
                  { id: 'g_poll_unmatched_1', threadId: 'thr_u1' },
                  { id: 'g_manual_unmatched_1', threadId: 'thr_u2' },
                ],
              }),
            }
          }
          detailFetches.push(req.url)
          return {
            status: 200,
            body: JSON.stringify({
              id: 'g_manual_unmatched_1',
              threadId: 'thr_u2',
              internalDate: String(Date.parse('2026-12-03T11:54:00Z')),
              payload: {
                headers: [
                  { name: 'From', value: 'lead@external.io' },
                  { name: 'Subject', value: 'Re: Hi' },
                  { name: 'Message-ID', value: '<manual-unmatched-1@external.io>' },
                  { name: 'Date', value: 'Thu, 03 Dec 2026 11:54:00 GMT' },
                ],
                body: { data: btoa('Still unmatched in this unit check').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') },
              },
            }),
          }
        },
      },
      db: {
        collection: (name: string) => ({
          get: async (id: string) => {
            if (name === 'mailboxes' && id === mbx.id) return mbx
            if (name === 'inboundReceipts') return storedReceipts.find((r) => r.id === id) ?? null
            return null
          },
          list: async (q?: { where?: Record<string, unknown> }) => {
            if (name === 'mailboxes') return [mbx]
            if (name === 'inboundReceipts') {
              const w = q?.where ?? {}
              return storedReceipts.filter((r) => Object.entries(w).every(([k, v]) => r[k] === v))
            }
            return []
          },
          count: async () => 0,
          update: async (_id: string, patch: Record<string, unknown>) => ({ ...mbx, ...patch }),
        }),
      },
    } as unknown as Parameters<typeof runReplyPass>[0]

    const res = await runReplyPass(mockCtx, new Date('2026-12-03T12:00:00Z'), mbx.id)
    expect(res).toEqual({ processed: 0, polled: 1, more: false })
    // Poll-created unmatched receipt (`g_poll_unmatched_1`) was skipped by `seen()` and NOT re-fetched;
    // manual unmatched receipt (`g_manual_unmatched_1`) stayed eligible and WAS fetched.
    expect(detailFetches).toHaveLength(1)
    expect(detailFetches[0]).toContain('g_manual_unmatched_1')
    expect(detailFetches.some((u) => u.includes('g_poll_unmatched_1'))).toBe(false)
  })

  it('throws when unmatched receipt insert fails without a canonical receipt so poll does not advance lastPolledAt, and recovers when raced receipt exists', async () => {
    const initialCheckpoint = '2026-12-03T09:00:00.000Z'
    const updates: Array<Record<string, unknown>> = []
    const mbx = {
      id: 'mbx_fail_insert',
      address: 'pollfail@w6b-fail.io',
      provider: 'GOOGLE',
      senderName: 'Poll Fail',
      dailySendCap: 30,
      status: 'active',
      oauthStatus: 'connected',
      oauthClientId: 'cid',
      oauthRefreshToken: 'rtok',
      lastPolledAt: initialCheckpoint,
    }

    const makePollCtx = (racedReceipt: Record<string, unknown> | null) => {
      let receiptListCalls = 0
      return {
        http: {
          fetch: async (req: { url: string }) => {
            if (req.url.includes('oauth2.googleapis.com/token')) return { status: 200, body: JSON.stringify({ access_token: 'tok_fail' }) }
            if (req.url.includes('messages?q=in:inbox')) {
              return { status: 200, body: JSON.stringify({ messages: [{ id: 'g_fail_1', threadId: 'thr_fail_1' }] }) }
            }
            return {
              status: 200,
              body: JSON.stringify({
                id: 'g_fail_1',
                threadId: 'thr_fail_1',
                internalDate: String(Date.parse('2026-12-03T09:30:00.000Z')),
                payload: {
                  headers: [
                    { name: 'From', value: 'stranger@fail-test.io' },
                    { name: 'Subject', value: 'Unmatched' },
                    { name: 'Message-ID', value: '<fail-insert-1@fail-test.io>' },
                    { name: 'Date', value: 'Thu, 03 Dec 2026 09:30:00 GMT' },
                  ],
                  body: { data: btoa('Hello').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') },
                },
              }),
            }
          },
        },
        db: {
          collection: (name: string) => ({
            get: async (id: string) => (name === 'mailboxes' && id === mbx.id ? mbx : null),
            list: async () => {
              if (name === 'mailboxes') return [mbx]
              if (name === 'inboundReceipts') {
                receiptListCalls += 1
                // On the post-insert catch check (call >= 5), return racedReceipt if provided.
                return racedReceipt && receiptListCalls >= 5 ? [racedReceipt] : []
              }
              return []
            },
            count: async () => 0,
            insert: async () => {
              throw new Error('transient DB write failure')
            },
            update: async (_id: string, patch: Record<string, unknown>) => {
              if (name === 'mailboxes') updates.push(patch)
              return { ...mbx, ...patch }
            },
          }),
        },
      } as unknown as Parameters<typeof runReplyPass>[0]
    }

    // 1. Insert fails and canonical receipt does NOT exist -> poll does NOT advance lastPolledAt and records lastError!
    const failedPoll = await runReplyPass(makePollCtx(null), new Date('2026-12-03T10:00:00.000Z'), mbx.id)
    expect(failedPoll.polled).toBe(0)
    expect(updates).toHaveLength(1)
    expect(updates[0]).not.toHaveProperty('lastPolledAt')
    expect(String(updates[0]?.lastError ?? '')).toMatch(/transient DB write failure/i)

    // 2. Direct call to processInboundMessage also throws when insert fails without a raced receipt.
    await expect(
      processInboundMessage(
        makePollCtx(null) as unknown as Parameters<typeof processInboundMessage>[0],
        {
          source: 'workspace_mail',
          mailboxKey: mbx.address,
          mailboxRecordId: mbx.id,
          mailboxOwner: null,
          senderName: null,
          senderSignature: null,
          threadId: null,
          rfcMessageId: '<fail-manual-1@fail-test.io>',
          fromEmail: 'stranger@fail-test.io',
          subject: 'Manual fail',
          bodyText: 'Hello',
          receivedAt: '2026-12-03T09:30:00.000Z',
        },
        new Date('2026-12-03T10:00:00.000Z'),
      ),
    ).rejects.toThrow(/transient DB write failure/i)

    // 3. When the canonical receipt DOES exist after the failed insert (unique-key race), poll recovers cleanly and advances checkpoint.
    updates.length = 0
    const racedPoll = await runReplyPass(
      makePollCtx({ id: 'rcpt_raced_1', receiptKey: 'pollfail@w6b-fail.io|msgid:fail-insert-1@fail-test.io', status: 'unmatched' }),
      new Date('2026-12-03T10:00:00.000Z'),
      mbx.id,
    )
    expect(racedPoll.polled).toBe(1)
    expect(updates[0]?.lastPolledAt).toBe('2026-12-03T10:00:00.000Z')
    expect(updates[0]?.lastError).toBeNull()
  })

  it('reports not ready in setupStatus when connected mailboxes are still warming with 0 sendable slots, then ready once active capacity exists', async () => {
    const adm = admin()
    const op = operator()

    const mSetupId = '9b000000-0000-4000-8000-000000000001'
    const markets = await fakeHolder(
      'market@1',
      {
        records: [
          { id: mSetupId, code: 'SETUP-US', name: 'Setup US', language: 'en', timeZone: 'America/New_York', contactBasis: 'opt_out', postalAddress: '100 Main St, NY' },
        ],
        answers: {
          reportCapacity: { result: { id: mSetupId, reportedAt: new Date().toISOString() } },
        },
      },
      adm,
    )
    // Pause all existing active mailboxes and add a connected mailbox that is still warming (0 sendable slots).
    const existingMailboxes = await adm.collection('mailboxes').list({ limit: 200 })
    const unconnectedInboxKit = existingMailboxes.filter((m) => m.oauthStatus !== 'connected' && Boolean(m.inboxkitMailboxId?.trim()))
    if (unconnectedInboxKit.length > 0) {
      await adm.http.script(
        unconnectedInboxKit.map(() => ({
          match: 'POST https://api.inboxkit.com/v1/api/mailboxes/client-id-request/initiate',
          status: 200,
          body: JSON.stringify({ error: false, message: 'OK', data: { uid: 'req_w5_setup', status: 'queued' } }),
        })),
        { reset: true },
      )
    }
    const pausedIds: string[] = []
    for (const mbx of existingMailboxes) {
      if (mbx.oauthStatus !== 'connected') {
        await adm.action('initiateMailboxOAuth', {
          mailbox: mbx.id,
          oauthClientId: 'client-setup-1',
          oauthRefreshToken: 'refresh-setup-1',
        })
      }
      if (mbx.status === 'active') {
        await adm.collection('mailboxes').transition(mbx.id, 'pauseMailbox')
        pausedIds.push(mbx.id)
      }
    }
    await adm.action('addMailboxes', {
      list: 'warming-only@w6b-ready.io, Warming Sender, ref_warm_1, 30',
      provider: 'GOOGLE',
      oauthClientId: 'client-warm-1',
      startSending: false,
    })

    await op.action('createSequence', {
      name: 'Setup US Sequence',
      market: markets.refs[0],
      stepCount: 2,
      stepGapDays: 3,
      stepBriefs: 'Step 1: concise intro\nStep 2: brief follow-up',
      sendWindowStartHour: 9,
      sendWindowEndHour: 17,
      sendWindowDays: ['mon', 'tue', 'wed', 'thu', 'fri'],
    })
    await adm.action('setAutopilot', { enabled: true })
    await adm.action('reportCapacityNow', {})

    const whileWarming = (await op.action('setupStatus', {})) as {
      ready: boolean
      missing: string[]
      nextStep: string | null
      mailboxes: { connected: number; sendable: number; warming: number; capacityToday: number }
    }
    expect(whileWarming.ready).toBe(false)
    expect(whileWarming.mailboxes.connected).toBeGreaterThanOrEqual(1)
    expect(whileWarming.mailboxes.sendable).toBe(0)
    expect(whileWarming.mailboxes.warming).toBeGreaterThanOrEqual(1)
    expect(whileWarming.mailboxes.capacityToday).toBe(0)
    expect(whileWarming.missing.some((m) => /warming/i.test(m) && /0 sendable slots/i.test(m) && /80|activates/i.test(m))).toBe(true)
    expect(whileWarming.nextStep).toMatch(/warmup|activate/i)

    // Activate the warming mailbox and resume paused mailboxes -> setupStatus reports ready!
    const [warmingRow] = await adm.collection('mailboxes').list({ where: { address: 'warming-only@w6b-ready.io' }, limit: 1 })
    await adm.collection('mailboxes').transition(warmingRow!.id, 'activateMailbox')
    for (const id of pausedIds) {
      await adm.collection('mailboxes').transition(id, 'resumeMailbox')
    }
    await adm.action('reportCapacityNow', {})

    const after = (await op.action('setupStatus', {})) as {
      ready: boolean
      done: string[]
      missing: string[]
      nextStep: string | null
      autopilotEnabled: boolean
      capacityReported: boolean
      mailboxes: { sendable: number; capacityToday: number }
    }
    expect(after.ready).toBe(true)
    expect(after.missing).toEqual([])
    expect(after.nextStep).toBeNull()
    expect(after.autopilotEnabled).toBe(true)
    expect(after.capacityReported).toBe(true)
    expect(after.mailboxes.sendable).toBeGreaterThanOrEqual(1)
    expect(after.mailboxes.capacityToday).toBeGreaterThan(0)
    expect(after.done.length).toBeGreaterThanOrEqual(6)
  })
})
