import { createTestClient, fakeHolder, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import app from '../openbase.app'
import { erasePersonCopies } from '../server/bridge'

const admin = () => createTestClient(app, { as: 'admin' })
const manager = () => createTestClient(app, { as: 'manager' })
const employee = () => createTestClient(app, { as: 'employee' })

const ORG_UUID = '11111111-1111-4111-8111-111111111101'
const PERSON_UUID = '22222222-2222-4222-8222-222222222201'
const AFF_UUID = '33333333-3333-4333-8333-333333333301'
const DEAL_UUID = '44444444-4444-4444-8444-444444444401'
const ACT_UUID = '55555555-5555-4555-8555-555555555501'

const DEFAULT_PIPELINES_ANSWER = {
  pipelines: [
    {
      key: 'sales',
      isDefault: true,
      labels: { en: 'Sales', de: 'Vertrieb', pl: 'Sprzedaż', nb: 'Salg' },
    },
  ],
  stages: [
    {
      pipeline: 'sales',
      key: 'qualified',
      order: 10,
      probability: 20,
      kind: 'open',
      labels: { en: 'Qualified', de: 'Qualifiziert', pl: 'Zakwalifikowana', nb: 'Kvalifisert' },
    },
    {
      pipeline: 'sales',
      key: 'proposal',
      order: 20,
      probability: 50,
      kind: 'open',
      labels: { en: 'Proposal', de: 'Angebot', pl: 'Oferta', nb: 'Tilbud' },
    },
    {
      pipeline: 'sales',
      key: 'negotiation',
      order: 30,
      probability: 80,
      kind: 'open',
      labels: { en: 'Negotiation', de: 'Verhandlung', pl: 'Negocjacje', nb: 'Forhandling' },
    },
    {
      pipeline: 'sales',
      key: 'won',
      order: 40,
      probability: 100,
      kind: 'won',
      labels: { en: 'Won', de: 'Gewonnen', pl: 'Wygrana', nb: 'Vunnet' },
    },
    {
      pipeline: 'sales',
      key: 'lost',
      order: 50,
      probability: 0,
      kind: 'lost',
      labels: { en: 'Lost', de: 'Verloren', pl: 'Przegrana', nb: 'Tapt' },
    },
  ],
}

type InstalledCrm = {
  org: Awaited<ReturnType<typeof fakeHolder>>
  person: Awaited<ReturnType<typeof fakeHolder>>
  affiliation: Awaited<ReturnType<typeof fakeHolder>>
  deal: Awaited<ReturnType<typeof fakeHolder>>
  activity: Awaited<ReturnType<typeof fakeHolder>>
  removeAll: () => Promise<void>
}

const cleanups: Array<() => Promise<unknown>> = []

async function installCrmFakes(opts?: {
  mayContact?: { allowed: boolean; basis: string | null; consumer: boolean; reason: string }
  personId?: string
  orgId?: string
}): Promise<InstalledCrm> {
  const adm = admin()
  const orgId = opts?.orgId ?? ORG_UUID
  const personId = opts?.personId ?? PERSON_UUID
  const mayContactResult = opts?.mayContact ?? {
    allowed: true,
    basis: 'legitimate_interest_prospect',
    consumer: false,
    reason: 'allowed',
  }

  const org = await fakeHolder(
    'organization@1',
    {
      name: 'OpenCRM',
      records: [{ id: orgId, name: 'Helios Systems', domain: 'helios-bridge.io' }],
      answers: {
        upsert: { result: { id: orgId, created: true } },
        match: { result: { id: orgId, matchedBy: 'domain' } },
      },
    },
    adm,
  )
  const person = await fakeHolder(
    'person@1',
    {
      name: 'OpenCRM',
      records: [{ id: personId, name: 'Nora Vance', email: 'nora@helios-bridge.io' }],
      answers: {
        upsert: { result: { id: personId, created: true } },
        match: { result: { id: null, matchedBy: null } },
        mayContact: { result: mayContactResult },
      },
    },
    adm,
  )
  const affiliation = await fakeHolder(
    'affiliation@1',
    {
      name: 'OpenCRM',
      answers: {
        link: { result: { id: AFF_UUID, created: true } },
      },
    },
    adm,
  )
  const deal = await fakeHolder(
    'deal@2',
    {
      name: 'OpenCRM',
      records: [
        {
          id: DEAL_UUID,
          title: 'Helios Annual Expansion',
          organization: org.refs[0]!,
          person: person.refs[0]!,
          pipeline: 'sales',
          stage: 'qualified',
          amount: 2400000,
          currency: 'EUR',
        },
      ],
      answers: {
        pipelines: { result: DEFAULT_PIPELINES_ANSWER },
        open: { result: { id: DEAL_UUID, pipeline: 'sales', stage: 'qualified' } },
        move: { result: { id: DEAL_UUID, pipeline: 'sales', stage: 'proposal', state: 'open' } },
      },
    },
    adm,
  )
  const activity = await fakeHolder(
    'activity@1',
    {
      name: 'OpenCRM',
      answers: {
        record: { result: { id: ACT_UUID, created: true } },
      },
    },
    adm,
  )

  const removeAll = async () => {
    await Promise.all([org.remove(), person.remove(), affiliation.remove(), deal.remove(), activity.remove()])
  }
  cleanups.push(removeAll)
  return { org, person, affiliation, deal, activity, removeAll }
}

beforeAll(async () => {
  await admin().assignRole('rep', TEST_PEOPLE.manager.id)
})

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!
    await fn().catch(() => null)
  }
})

describe('Pipeline OpenCRM bridge (target-account@1, lead@2, deal@2, activity@1, erasure)', () => {
  it('[S29] manages target-account@1 per (organization, market), signals, dossierReady and transitions', async () => {
    const ae = manager()
    const crm = await installCrmFakes()
    const orgRef = crm.org.refs[0]!

    const markets = await fakeHolder(
      'market@1',
      {
        records: [
          { name: 'DACH', code: 'DE', language: 'de', contactBasis: 'legitimate_interest' },
          { name: 'US', code: 'US', language: 'en', contactBasis: 'opt_out' },
        ],
      },
      admin(),
    )
    cleanups.push(() => markets.remove())

    const first = (await ae.action('upsertTargetAccount', {
      organization: orgRef,
      market: markets.refs[0]!,
      tier: 'tier_1',
      summary: 'Strong DACH expansion fit',
    })) as { id: string; created: boolean }
    expect(first.created).toBe(true)

    // Same (organization, market) updates in place.
    const dup = (await ae.action('upsertTargetAccount', {
      organization: orgRef,
      market: markets.refs[0]!,
      tier: 'tier_2',
    })) as { id: string; created: boolean }
    expect(dup.created).toBe(false)
    expect(dup.id).toBe(first.id)

    // Different market creates a separate target-account@1 for the same organization.
    const secondMarket = (await ae.action('upsertTargetAccount', {
      organization: orgRef,
      market: markets.refs[1]!,
      tier: 'tier_1',
    })) as { id: string; created: boolean }
    expect(secondMarket.created).toBe(true)
    expect(secondMarket.id).not.toBe(first.id)

    const s1 = (await ae.action('signalTargetAccount', {
      targetAccount: first.id,
      kind: 'hiring_revops',
      source: 'Signals',
      weight: 20,
      summary: 'Opened RevOps roles in Berlin.',
    })) as { id: string; intentScore: number }
    expect(s1.intentScore).toBe(20)
    expect((await ae.collection('targetAccounts').get(first.id))?.outboundStatus).toBe('signaled')

    const s2 = (await ae.action('signalTargetAccount', {
      targetAccount: first.id,
      kind: 'pricing_visit',
      source: 'Rankings',
      weight: 35,
      summary: 'Visited enterprise pricing twice.',
    })) as { id: string; intentScore: number }
    expect(s2.intentScore).toBe(55)
    expect((await ae.collection('targetAccounts').get(first.id))?.outboundStatus).toBe('qualified')

    const added = (await ae.action('addTargetAccountFacts', {
      targetAccount: first.id,
      facts: [
        {
          kind: 'trigger',
          text: 'Announced EU warehouse expansion.',
          sourceUrl: 'https://helios-bridge.io/news',
          confidence: 0.9,
          collectedBy: 'signals',
          collectedAt: '2026-12-09T10:00:00Z',
        },
      ],
    })) as { id: string; added: number }
    expect(added.added).toBe(1)
    expect((await ae.collection('targetAccounts').get(first.id))?.dossierReady).toBe(true)

    const customer = await ae.collection('targetAccounts').transition(first.id, 'promoteTargetCustomer')
    expect(customer.outboundStatus).toBe('customer')
    const disq = await ae.collection('targetAccounts').transition(secondMarket.id, 'disqualifyTargetAccount')
    expect(disq.outboundStatus).toBe('disqualified')
  })

  it('[S30] refuses target-account@1 writes and transitions to employees without rep role', async () => {
    const ae = manager()
    const emp = employee()
    const crm = await installCrmFakes()

    await expect(
      emp.action('upsertTargetAccount', { organization: crm.org.refs[0]!, tier: 'tier_1' }),
    ).rejects.toThrow()

    const ta = (await ae.action('upsertTargetAccount', {
      organization: crm.org.refs[0]!,
      tier: 'tier_1',
    })) as { id: string }

    await expect(emp.collection('targetAccounts').transition(ta.id, 'markTargetSignaled')).rejects.toThrow()
    await expect(emp.collection('targetAccounts').transition(ta.id, 'qualifyTargetAccount')).rejects.toThrow()
    await expect(emp.collection('targetAccounts').transition(ta.id, 'promoteTargetCustomer')).rejects.toThrow()
    await expect(emp.collection('targetAccounts').transition(ta.id, 'disqualifyTargetAccount')).rejects.toThrow()
  })

  it('[S31] ingests lead@2 via OpenCRM upsert + affiliation, reads dossier and logs idempotent activity', async () => {
    const ae = manager()
    const crm = await installCrmFakes()
    const markets = await fakeHolder(
      'market@1',
      { records: [{ name: 'US', code: 'US', language: 'en', contactBasis: 'opt_out' }] },
      admin(),
    )
    cleanups.push(() => markets.remove())

    const ingested = (await ae.action('ingestLeadV2', {
      email: 'nora@helios-bridge.io',
      name: 'Nora Vance',
      companyName: 'Helios Systems',
      jobTitle: 'VP Sales',
      market: markets.refs[0]!,
      basis: 'opt_out',
      dossier: [
        {
          kind: 'proof_of_attention',
          text: 'Spoke on B2B pipeline efficiency podcast.',
          sourceUrl: 'https://helios-bridge.io/podcast',
          confidence: 0.95,
          collectedBy: 'signals',
          collectedAt: '2026-12-09T10:00:00Z',
        },
      ],
    })) as { id: string; person: string; organization: string | null; targetAccount: string | null; suppressed: boolean }

    expect(ingested.person).toBe(crm.person.refs[0])
    expect(ingested.organization).toBe(crm.org.refs[0])
    expect(ingested.targetAccount).toBeTruthy()
    expect(ingested.suppressed).toBe(false)

    expect((await crm.org.calls()).some((c) => c.action === 'upsert')).toBe(true)
    expect((await crm.person.calls()).some((c) => c.action === 'upsert')).toBe(true)
    expect((await crm.affiliation.calls()).some((c) => c.action === 'link')).toBe(true)

    const dossier = (await ae.action('getLeadDossierV2', { lead: ingested.id })) as {
      id: string
      facts: Array<{ text: string }>
    }
    expect(dossier.facts.length).toBeGreaterThanOrEqual(1)

    const t1 = (await ae.action('logTouchV2', {
      lead: ingested.id,
      channel: 'email',
      direction: 'outbound',
      kind: 'sent',
      subject: 'Quick idea for Helios',
      summary: 'Sent intro email.',
      externalId: 'msg-helios-1',
    })) as { id: string; touchId: string }
    const t2 = (await ae.action('logTouchV2', {
      lead: ingested.id,
      channel: 'email',
      direction: 'outbound',
      kind: 'sent',
      subject: 'Quick idea for Helios',
      summary: 'Sent intro email.',
      externalId: 'msg-helios-1',
    })) as { id: string; touchId: string }
    expect(t2.touchId).toBe(t1.touchId)
    const actCalls = (await crm.activity.calls()).filter((c) => c.action === 'record')
    expect(actCalls).toHaveLength(1)
    expect((actCalls[0]!.input as Record<string, unknown>).externalId).toBe(`pipeline:touch:${t1.touchId}`)
    expect((actCalls[0]!.input as Record<string, unknown>).person).toBe(crm.person.refs[0])
  })

  it('[S31] proposes outbound touches on lead@2 when mayContact allows and runs outboundLeads transitions', async () => {
    const ae = manager()
    await installCrmFakes()
    const markets = await fakeHolder(
      'market@1',
      { records: [{ name: 'US', code: 'US', language: 'en', contactBasis: 'opt_out' }] },
      admin(),
    )
    cleanups.push(() => markets.remove())

    const first = (await ae.action('ingestLeadV2', {
      email: 'nora-trans@helios-trans.io',
      name: 'Nora Trans',
      market: markets.refs[0]!,
      basis: 'opt_out',
    })) as { id: string }

    const prop = (await ae.action('proposeTouchV2', {
      lead: first.id,
      channel: 'email',
      kind: 'cold_step_1',
      subject: 'Follow-up',
      body: 'Following up on our note.',
    })) as { id: string; proposalId: string | null; status: string }
    expect(prop.status).toBe('pending')
    expect(prop.proposalId).toBeTruthy()

    const engaged = await ae.collection('outboundLeads').transition(first.id, 'engageOutboundLead')
    expect(engaged.status).toBe('engaged')
    const qualified = await ae.collection('outboundLeads').transition(first.id, 'qualifyOutboundLead')
    expect(qualified.status).toBe('qualified')
    const closed = await ae.collection('outboundLeads').transition(first.id, 'closeOutboundLead')
    expect(closed.status).toBe('closed')

    const second = (await ae.action('ingestLeadV2', {
      email: 'ops@helios-alt.io',
      name: 'Sam Ops',
      basis: 'consent',
    })) as { id: string }
    const suppressed = await ae.collection('outboundLeads').transition(second.id, 'suppressOutboundLead')
    expect(suppressed.status).toBe('suppressed')
  })

  it('[S32] refuses outboundLeads reads, ingestLeadV2 and transitions to employees without rep role', async () => {
    const ae = manager()
    const emp = employee()
    await installCrmFakes()

    const ol = (await ae.action('ingestLeadV2', {
      email: 'private-ol@helios-sec.io',
      name: 'Private Lead',
      basis: 'consent',
    })) as { id: string }

    expect(await emp.collection('outboundLeads').list()).toEqual([])
    await expect(
      emp.action('ingestLeadV2', { email: 'blocked-ol@helios-sec.io', name: 'Blocked' }),
    ).rejects.toThrow()
    await expect(emp.collection('outboundLeads').transition(ol.id, 'engageOutboundLead')).rejects.toThrow()
    await expect(emp.collection('outboundLeads').transition(ol.id, 'qualifyOutboundLead')).rejects.toThrow()
    await expect(emp.collection('outboundLeads').transition(ol.id, 'suppressOutboundLead')).rejects.toThrow()
    await expect(emp.collection('outboundLeads').transition(ol.id, 'closeOutboundLead')).rejects.toThrow()
  })

  it('[S33] works unchanged without OpenCRM (install hint), and mirrors deals, Deal Rooms & calls to deal@2 when installed', async () => {
    const ae = manager()

    // 1. Without OpenCRM installed:
    const statusBefore = (await ae.action('crmStatus', {})) as {
      installed: boolean
      hint: string
      messages: Record<string, string>
    }
    expect(statusBefore.installed).toBe(false)
    expect(statusBefore.hint).toBe('install_opencrm')
    expect(statusBefore.messages.de).toContain('OpenCRM')
    expect(statusBefore.messages.pl).toContain('OpenCRM')
    expect(statusBefore.messages.nb).toContain('OpenCRM')

    const legacyLead = (await ae.action('ingestLead', {
      email: 'nocrm@legacy-only.io',
      name: 'Legacy Lead',
      companyName: 'Legacy Only Co',
      basis: 'opt_out',
    })) as { id: string; account: string | null }
    expect(legacyLead.id).toBeTruthy()
    expect((await ae.collection('leads').get(legacyLead.id))?.personRef ?? null).toBeNull()

    // 2. With OpenCRM installed:
    const crm = await installCrmFakes()
    const statusAfter = (await ae.action('crmStatus', {})) as { installed: boolean; accessGranted: boolean }
    expect(statusAfter.installed).toBe(true)
    expect(statusAfter.accessGranted).toBe(true)

    const acct = (await ae.action('upsertAccount', {
      name: 'Helios Systems',
      domain: 'helios-deal.io',
    })) as { id: string }

    const opened = (await ae.action('openDeal', {
      account: acct.id,
      title: 'Helios Annual Expansion',
      amount: 24_000,
      currency: 'EUR',
    })) as { id: string; dealRef?: string }
    expect(opened.dealRef).toBe(crm.deal.refs[0])
    const openCalls = (await crm.deal.calls()).filter((c) => c.action === 'open')
    expect(openCalls).toHaveLength(1)
    expect((openCalls[0]!.input as Record<string, unknown>).amount).toBe(2_400_000)
    expect((openCalls[0]!.input as Record<string, unknown>).currency).toBe('EUR')

    // Deal Room and Call created directly against a deal@2 ref:
    const room = (await ae.action('createDealRoomLink', {
      deal: crm.deal.refs[0]!,
      headline: 'Helios Mutual Plan',
      brief: 'Mutual rollout milestones',
    })) as { roomId: string; url: string }
    expect((await ae.collection('dealRooms').get(room.roomId))?.dealRef).toBe(crm.deal.refs[0])

    const call = (await ae.action('scheduleDealCall', {
      dealId: crm.deal.refs[0]!,
      callTitle: 'Helios Architecture Review',
      personRef: crm.person.refs[0]!,
    })) as { id: string }
    const savedCall = await ae.collection('calls').get(call.id)
    expect(savedCall?.dealRef).toBe(crm.deal.refs[0])
    expect(savedCall?.personRef).toBe(crm.person.refs[0])

    const actCalls = (await crm.activity.calls()).filter((c) => c.action === 'record')
    expect(actCalls.some((c) => String((c.input as Record<string, unknown>).externalId).startsWith('pipeline:call:'))).toBe(true)
  })

  it('[S34] blocks proposals without creating a proposal row when person@1.mayContact declines and records reason on the lead', async () => {
    const ae = manager()
    await installCrmFakes({
      mayContact: {
        allowed: false,
        basis: 'legitimate_interest_prospect',
        consumer: false,
        reason: 'objected',
      },
    })
    const markets = await fakeHolder(
      'market@1',
      { records: [{ name: 'US', code: 'US', language: 'en', contactBasis: 'opt_out' }] },
      admin(),
    )
    cleanups.push(() => markets.remove())

    const ingested = (await ae.action('ingestLeadV2', {
      email: 'optedout@helios-optout.io',
      name: 'Opted Out',
      market: markets.refs[0]!,
      basis: 'opt_out',
    })) as { id: string }

    const beforeCount = (await ae.collection('proposals').list()).length
    const resV2 = (await ae.action('proposeTouchV2', {
      lead: ingested.id,
      channel: 'email',
      kind: 'cold_step_1',
      subject: 'Hello',
      body: 'Pitch text',
    })) as { id: string; proposalId: string | null; status: string; reason: string | null }

    expect(resV2.status).toBe('blocked')
    expect(resV2.proposalId).toBeNull()
    expect(resV2.reason).toContain('objected')
    expect((await ae.collection('proposals').list()).length).toBe(beforeCount)

    const ol = await ae.collection('outboundLeads').get(ingested.id)
    expect(ol?.lastBlockReason).toContain('objected')
    const legacyLead = ol?.legacyLead ? await ae.collection('leads').get(ol.legacyLead) : null
    expect(legacyLead?.lastBlockReason).toContain('objected')

    // Legacy proposeTouch also respects mayContact without creating a proposal.
    const resV1 = (await ae.action('proposeTouch', {
      lead: legacyLead!.id,
      channel: 'email',
      kind: 'cold_step_1',
      subject: 'Hello again',
      body: 'Pitch text',
    })) as { proposalId: string | null; status: string; reason: string | null }
    expect(resV1.status).toBe('blocked')
    expect(resV1.proposalId).toBeNull()
    expect(resV1.reason).toContain('objected')
    expect((await ae.collection('proposals').list()).length).toBe(beforeCount)
  })

  it('[S35] forgets journal entries via ctx.db.forget and purges lead, proposal & dossier copies on person@1 erased', async () => {
    const adm = admin()
    const ae = manager()
    const erasePersonUuid = '22222222-2222-4222-8222-222222222299'
    const crm = await installCrmFakes({ personId: erasePersonUuid })
    const personRef = crm.person.refs[0]!

    const ingested = (await ae.action('ingestLeadV2', {
      email: 'erase-me@helios-gdpr.io',
      name: 'Erase Me',
      companyName: 'GDPR Corp',
      basis: 'consent',
      dossier: [
        {
          kind: 'specific',
          text: 'Personal research note to be erased.',
          sourceUrl: 'https://helios-gdpr.io/about',
          confidence: 0.9,
          collectedBy: 'signals',
          collectedAt: '2026-12-09T10:00:00Z',
        },
      ],
    })) as { id: string }

    const olBefore = (await ae.collection('outboundLeads').get(ingested.id))!
    const legacyLeadId = olBefore.legacyLead!

    await ae.action('logTouchV2', {
      lead: ingested.id,
      channel: 'email',
      direction: 'outbound',
      kind: 'sent',
      subject: 'Initial note',
      summary: 'Sent intro to Erase Me.',
    })
    const prop = (await ae.action('proposeTouchV2', {
      lead: ingested.id,
      channel: 'email',
      kind: 'cold_step_1',
      subject: 'Draft to purge',
      body: 'Draft message body',
    })) as { proposalId: string }

    expect(await ae.collection('touches').list({ where: { person: personRef } })).toHaveLength(1)
    expect(await ae.collection('proposals').get(prop.proposalId)).toBeTruthy()

    await crm.person.raise('erased', personRef)
    await adm.triggers.settle()

    expect(await ae.collection('touches').list({ where: { person: personRef } })).toHaveLength(0)
    expect(await ae.collection('stageHistory').list({ where: { person: personRef } })).toHaveLength(0)
    expect(await ae.collection('outboundLeads').get(ingested.id)).toBeNull()
    expect(await ae.collection('leads').get(legacyLeadId)).toBeNull()
    expect(await ae.collection('proposals').get(prop.proposalId)).toBeNull()
    expect(await adm.collection('dossierFacts').list({ where: { personRef } })).toHaveLength(0)
  })

  it('[S35] scrubs personal call notes on calls keyed to an erased person@1 ref', async () => {
    const adm = admin()
    const ae = manager()
    const eraseCallPersonUuid = '22222222-2222-4222-8222-222222222298'
    const crm = await installCrmFakes({ personId: eraseCallPersonUuid })
    const personRef = crm.person.refs[0]!

    const call = (await ae.action('scheduleDealCall', {
      dealId: crm.deal.refs[0]!,
      callTitle: 'Discovery with Erase Call',
      personRef,
    })) as { id: string }
    await ae.ai.script([
      {
        json: {
          meddicSummary: 'Discussed budget with Erase Call.',
          extractedObjections: 'Timeline concern',
          competitorsMentioned: 'None',
          nextSteps: 'Send proposal',
          contributeObjectionNote: false,
        },
      },
    ])
    await ae.action('analyzeCallTranscript', {
      callId: call.id,
      transcriptText: 'Budget is approved.',
    })
    expect((await ae.collection('calls').get(call.id))?.meddicSummary).toContain('budget')

    await crm.person.raise('erased', personRef)
    await adm.triggers.settle()

    const scrubbedCall = await ae.collection('calls').get(call.id)
    expect(scrubbedCall?.personRef ?? null).toBeNull()
    expect(scrubbedCall?.meddicSummary ?? null).toBeNull()
    expect(scrubbedCall?.extractedObjections ?? null).toBeNull()
    expect(scrubbedCall?.nextSteps ?? null).toBeNull()
  })

  it('[S35] handles pre-upgrade journal entries without personRef on person@1 erasure, attempting legacy keys and completing downstream purges', async () => {
    const adm = admin()
    const ae = manager()

    // 1. Pre-upgrade legacy lead + touches/facts/stageHistory created WITHOUT OpenCRM (person is null).
    const legacyLead = (await ae.action('ingestLead', {
      email: 'pre-upgrade-gdpr@legacy-journal.io',
      name: 'Pre Upgrade Subject',
      companyName: 'Legacy Journal Co',
      jobTitle: 'Director',
      basis: 'consent',
    })) as { id: string; account: string }

    await ae.action('logTouch', {
      lead: legacyLead.id,
      channel: 'email',
      direction: 'outbound',
      kind: 'sent',
      subject: 'Pre-upgrade touch',
      summary: 'Sent before OpenCRM existed.',
    })
    await ae.action('recordFact', {
      account: legacyLead.account,
      lead: legacyLead.id,
      factKey: 'note',
      factValue: 'Pre-upgrade lead fact',
      source: 'manual',
      confidence: 80,
    })

    const legacyTouchesBefore = await ae.collection('touches').list({ where: { lead: legacyLead.id } })
    expect(legacyTouchesBefore).toHaveLength(1)
    expect(legacyTouchesBefore[0]?.person ?? null).toBeNull()

    // 2. Install OpenCRM and re-ingest the same email so the legacy lead links to personRef
    // (without touching crm_moves so crm-move.test.ts starts from a clean move map), plus attach a call to scrub.
    const preUpgradePersonUuid = '22222222-2222-4222-8222-222222222297'
    const crm = await installCrmFakes({ personId: preUpgradePersonUuid })
    const personRef = crm.person.refs[0]!

    await ae.action('ingestLead', {
      email: 'pre-upgrade-gdpr@legacy-journal.io',
      name: 'Pre Upgrade Subject',
      companyName: 'Legacy Journal Co',
      jobTitle: 'Director',
      basis: 'consent',
    })
    const movedLead = await ae.collection('leads').get(legacyLead.id)
    expect(movedLead?.personRef).toBe(personRef)

    const call = (await ae.action('scheduleDealCall', {
      dealId: crm.deal.refs[0]!,
      callTitle: 'Pre-upgrade erasure call',
      personRef,
    })) as { id: string }

    // 3. Raise person@1 erased: must NOT crash when legacy touches/facts hold onDelete:restrict on leads;
    // must scrub the blocked lead row and still purge outboundLeads + scrub calls.
    await crm.person.raise('erased', personRef)
    await adm.triggers.settle()

    expect(await ae.collection('outboundLeads').list({ where: { person: personRef } })).toHaveLength(0)
    const callAfter = await ae.collection('calls').get(call.id)
    expect(callAfter?.personRef ?? null).toBeNull()

    const leadAfter = await ae.collection('leads').get(legacyLead.id)
    if (leadAfter) {
      expect(leadAfter.name).toBe('Erased')
      expect(leadAfter.contactEmail).not.toContain('pre-upgrade-gdpr@legacy-journal.io')
      expect(leadAfter.personRef ?? null).toBeNull()
      expect(leadAfter.status).toBe('closed')
    }

    // 4. Unit check: erasePersonCopies also invokes journal.forget on legacy lead/outboundLead/entityRef keys
    // when pre-upgrade journal rows without personRef exist.
    const forgetCalls: Array<{ collection: string; field: string; value: string; because: string }> = []
    const mockPerson = 'person@1:crm:22222222-2222-4222-8222-222222222296'
    const mockLeadId = 'legacy-lead-uuid-1'
    const mockOlId = 'outbound-lead-uuid-1'
    const stores: Record<string, Array<Record<string, unknown>>> = {
      outboundLeads: [{ id: mockOlId, person: mockPerson, contactEmail: 'pre@mock.io', legacyLead: mockLeadId }],
      leads: [{ id: mockLeadId, personRef: mockPerson, contactEmail: 'pre@mock.io', status: 'new' }],
      crm_moves: [{ id: 'mv-1', kind: 'lead', oldId: mockLeadId, newRef: mockPerson, secondaryRef: mockOlId }],
      touches: [{ id: 't-1', lead: mockLeadId, outboundLead: null, person: null }],
      stageHistory: [{ id: 'sh-1', entityKind: 'lead', entityRef: mockLeadId, person: null }],
      facts: [{ id: 'f-1', lead: mockLeadId, person: null }],
      proposals: [],
      dossierFacts: [],
      calls: [],
      roomBuyers: [],
    }
    const mockCtx = {
      timers: { cancel: async () => null },
      db: {
        collection: (name: string) => {
          const rows = stores[name] ?? []
          const match = (w?: Record<string, unknown>) =>
            rows.filter((r) => Object.entries(w ?? {}).every(([k, v]) => r[k] === v))
          return {
            list: async (q?: { where?: Record<string, unknown>; deleted?: boolean }) => (q?.deleted ? [] : match(q?.where)),
            window: async (q?: { where?: Record<string, unknown> }) => ({ items: match(q?.where), hasAfter: false, after: null }),
            get: async (id: string) => rows.find((r) => r.id === id) ?? null,
            delete: async (id: string) => {
              const idx = rows.findIndex((r) => r.id === id)
              if (idx >= 0) rows.splice(idx, 1)
              return { id }
            },
            purge: async (id: string) => ({ id }),
            update: async (_id: string, patch: Record<string, unknown>) => patch,
            forget: async (opts: { field: string; value: string; because: string }) => {
              forgetCalls.push({ collection: name, ...opts })
              const before = rows.length
              for (let i = rows.length - 1; i >= 0; i--) {
                if (rows[i]![opts.field] === opts.value) rows.splice(i, 1)
              }
              return { forgotten: before - rows.length, more: false }
            },
          }
        },
      },
    } as unknown as Parameters<typeof erasePersonCopies>[0]

    const res = await erasePersonCopies(mockCtx, mockPerson)
    expect(res.forgottenTouches).toBe(1)
    expect(res.forgottenStageHistory).toBe(1)
    expect(res.forgottenFacts).toBe(1)
    expect(forgetCalls).toContainEqual({ collection: 'touches', field: 'lead', value: mockLeadId, because: 'erased' })
    expect(forgetCalls).toContainEqual({ collection: 'stageHistory', field: 'entityRef', value: mockLeadId, because: 'erased' })
    expect(forgetCalls).toContainEqual({ collection: 'facts', field: 'lead', value: mockLeadId, because: 'erased' })
  })
})
