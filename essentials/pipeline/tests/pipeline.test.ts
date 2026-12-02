import { createApiTestClient, createTestClient, fakeHolder, TEST_APPS, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import app from '../openbase.app'

// Workspace admins hold rep from the start; the tests give it to the manager persona, as an admin does (ADR 0062).
beforeAll(async () => {
  await createTestClient(app, { as: 'admin' }).assignRole('rep', TEST_PEOPLE.manager.id)
})

const admin = () => createTestClient(app, { as: 'admin' })
const manager = () => createTestClient(app, { as: 'manager' })
const employee = () => createTestClient(app, { as: 'employee' })
const callerApp = () => createTestClient(app, { app: 'caller' })

describe('Pipeline (account@1, lead@1, deal@1)', () => {
  it('[S1] [S2] deduplicates accounts by domain, appends signals & facts, synthesizes dossiers and enforces rep/admin role on transitions', async () => {
    const ae = manager()
    const emp = employee()

    await expect(emp.action('upsertAccount', { name: 'Blocked Inc', domain: 'blocked.io' })).rejects.toThrow()

    const first = (await ae.action('upsertAccount', {
      name: 'Acme Logistics',
      domain: 'https://www.ACME-LOGISTICS.com/pricing',
      tier: 'tier_1',
      country: 'us',
      industry: 'Supply Chain',
    })) as { id: string; created: boolean }
    expect(first.created).toBe(true)

    const second = (await ae.action('upsertAccount', {
      name: 'Acme Logistics Corp',
      domain: 'acme-logistics.com',
      employeeRange: '200-500',
    })) as { id: string; created: boolean }
    expect(second.created).toBe(false)
    expect(second.id).toBe(first.id)

    await expect(emp.collection('accounts').transition(first.id, 'markSignaled')).rejects.toThrow()
    await expect(emp.collection('accounts').transition(first.id, 'qualifyAccount')).rejects.toThrow()

    const fact = (await ae.action('recordFact', {
      account: first.id,
      factKey: 'erp_stack',
      factValue: 'Legacy SAP ECC migration planned for Q3',
      source: 'Signals',
      confidence: 92,
      evidenceUrl: 'https://acme-logistics.com/careers',
    })) as { id: string }
    expect(fact.id).toBeTruthy()

    const sig1 = (await ae.action('signalAccount', {
      account: first.id,
      kind: 'job_posting_ops',
      source: 'Signals',
      weight: 30,
      summary: 'Hiring 3 RevOps leads in Austin.',
    })) as { id: string; intentScore: number }
    expect(sig1.intentScore).toBe(30)
    const afterSig1 = await ae.collection('accounts').get(first.id)
    expect(afterSig1?.status).toBe('signaled')

    const sig2 = (await ae.action('signalAccount', {
      account: first.id,
      kind: 'pricing_visit',
      source: 'Rankings',
      weight: 40,
      summary: 'Repeated visits to security architecture docs.',
    })) as { id: string; intentScore: number }
    expect(sig2.intentScore).toBe(70)
    const afterSig2 = await ae.collection('accounts').get(first.id)
    expect(afterSig2?.status).toBe('qualified')

    await ae.ai.script([
      {
        json: {
          summary: 'High-intent supply chain enterprise evaluating ERP modernization.',
          recommendedNextStep: 'Engage VP Operations with multi-site warehouse benchmark.',
        },
      },
    ])
    const brief = (await ae.action('draftAccountBrief', { accountId: first.id })) as { summary: string }
    expect(brief.summary).toContain('High-intent')

    await expect(emp.collection('accounts').transition(first.id, 'promoteCustomer')).rejects.toThrow()
    const promoted = await ae.collection('accounts').transition(first.id, 'promoteCustomer')
    expect(promoted.status).toBe('customer')

    const other = (await ae.action('upsertAccount', { name: 'Bad Fit Co', domain: 'badfit.example' })) as { id: string }
    await expect(emp.collection('accounts').transition(other.id, 'disqualifyAccount')).rejects.toThrow()
    const disq = await ae.collection('accounts').transition(other.id, 'disqualifyAccount')
    expect(disq.status).toBe('disqualified')
  })

  it('[S3] [S4] ingests and CSV-imports leads, links corporate domains, derives score & SLA from touches and restricts transitions', async () => {
    const ae = manager()
    const emp = employee()

    await expect(emp.action('ingestLead', { email: 'nope@corp.com', name: 'Nope' })).rejects.toThrow()

    const leadRes = (await ae.action('ingestLead', {
      email: 'Dana.Miller@NorthwindCloud.io',
      name: 'Dana Miller',
      companyName: 'Northwind Cloud',
      jobTitle: 'VP Operations',
      role: 'decision_maker',
      basis: 'opt_out',
      clickId: 'gclid_nw_99',
      clickNetwork: 'google',
    })) as { id: string; account: string | null; suppressed: boolean }
    expect(leadRes.suppressed).toBe(false)
    expect(leadRes.account).toBeTruthy()

    await expect(emp.collection('leads').transition(leadRes.id, 'engageLead')).rejects.toThrow()
    await expect(emp.collection('leads').transition(leadRes.id, 'qualifyLead')).rejects.toThrow()
    await expect(emp.collection('leads').transition(leadRes.id, 'suppressLead')).rejects.toThrow()
    await expect(emp.collection('leads').transition(leadRes.id, 'closeLead')).rejects.toThrow()

    await ae.action('logTouch', {
      lead: leadRes.id,
      channel: 'email',
      direction: 'outbound',
      kind: 'sent',
      subject: 'Operations consolidation at Northwind',
      summary: 'Sent step 1 via InboxKit US pool.',
    })
    await ae.action('logTouch', {
      lead: leadRes.id,
      channel: 'email',
      direction: 'inbound',
      kind: 'replied',
      subject: 'Re: Operations consolidation at Northwind',
      summary: 'Asked how multi-entity permissions work.',
    })
    const engaged = await ae.collection('leads').get(leadRes.id)
    expect(engaged?.status).toBe('engaged')
    expect(engaged?.score).toBe(22)
    expect(engaged?.responseDue).toBeTruthy()

    await ae.action('logTouch', {
      lead: leadRes.id,
      channel: 'email',
      direction: 'inbound',
      kind: 'positive_reply',
      summary: 'Requested Tuesday 10am walkthrough.',
    })
    const qualified = await ae.collection('leads').get(leadRes.id)
    expect(qualified?.status).toBe('qualified')
    expect(qualified?.score).toBe(67)

    const csvRes = (await ae.action('importLeadsCsv', {
      basis: 'opt_out',
      csv: [
        'email,name,company,title,linkedinUrl',
        'sam@contoso-us.com,Sam Carter,Contoso US,Director IT,https://linkedin.com/in/samcarter',
        'erin@fabrikam-us.com,Erin Park,Fabrikam US,Head of Finance,https://linkedin.com/in/erinpark',
        'anna@mueller-meier.de,"Müller, Anna","Müller, Meier GmbH","VP, Operations & ""Cloud""",https://linkedin.com/in/annamueller',
      ].join('\r\n'),
    })) as { imported: number; suppressed: number }
    expect(csvRes.imported).toBe(3)
    expect(csvRes.suppressed).toBe(0)

    const allLeads = await ae.collection('leads').list()
    const anna = allLeads.find((l) => l.contactEmail === 'anna@mueller-meier.de')!
    expect(anna.name).toBe('Müller, Anna')
    expect(anna.jobTitle).toBe('VP, Operations & "Cloud"')
    expect(anna.linkedinUrl).toBe('https://linkedin.com/in/annamueller')
    const annaAccount = anna.account ? await ae.collection('accounts').get(anna.account) : null
    expect(annaAccount?.name).toBe('Müller, Meier GmbH')

    const sam = allLeads.find((l) => l.contactEmail === 'sam@contoso-us.com')!
    const closed = await ae.collection('leads').transition(sam.id, 'closeLead')
    expect(closed.status).toBe('closed')
  })

  it('[S5] enforces email/domain suppressions, auto-suppresses hard bounces, rejects pending proposals and blocks future outreach', async () => {
    const ae = manager()

    const lead = (await ae.action('ingestLead', {
      email: 'chris@optout-target.com',
      name: 'Chris Ng',
      basis: 'opt_out',
    })) as { id: string }

    const queued = (await ae.action('proposeTouch', {
      lead: lead.id,
      channel: 'email',
      kind: 'cold_step_1',
      subject: 'Quick question on ops tooling',
      body: 'Hi Chris, saw your team scaling US fulfillment...',
    })) as { proposalId: string; status: string }
    expect(queued.status).toBe('pending')

    await ae.action('suppressAddress', {
      domain: 'optout-target.com',
      reason: 'unsubscribe',
      note: 'Domain-wide opt-out request',
    })

    const check = (await ae.action('checkSuppression', { email: 'anyone@optout-target.com' })) as {
      suppressed: boolean
      reason: string | null
    }
    expect(check.suppressed).toBe(true)

    const updatedLead = await ae.collection('leads').get(lead.id)
    expect(updatedLead?.status).toBe('suppressed')

    const rejectedProp = await ae.collection('proposals').get(queued.proposalId)
    expect(rejectedProp?.status).toBe('rejected')

    const afterSup = (await ae.action('proposeTouch', {
      lead: lead.id,
      channel: 'email',
      kind: 'cold_step_2',
      subject: 'Follow-up',
      body: 'Checking back in...',
    })) as { proposalId: string; status: string }
    expect(afterSup.status).toBe('blocked')

    const bounceLead = (await ae.action('ingestLead', {
      email: 'invalid@deadbox-us.com',
      name: 'Invalid Mailbox',
      basis: 'opt_out',
    })) as { id: string }
    const bounceRes = (await ae.action('logTouch', {
      lead: bounceLead.id,
      channel: 'email',
      direction: 'inbound',
      kind: 'bounced',
      summary: '550 5.1.1 User unknown',
    })) as { suppressed: boolean }
    expect(bounceRes.suppressed).toBe(true)
  })

  it('[S6] [S7] [S10] [S11] enforces market consent regime, manual queue, veto_15m timer, daily-capped auto policy and app grants', async () => {
    const adm = admin()
    const ae = manager()
    const emp = employee()
    const outreach = callerApp()

    await expect(emp.action('grantApps', { callers: [TEST_APPS.caller.id], readers: [TEST_APPS.caller.id] })).rejects.toThrow()
    await expect(
      emp.action('setPolicy', { channel: 'email', kind: 'cold_step_1', trustLevel: 'auto', dailyCap: 10 }),
    ).rejects.toThrow()

    await adm.action('grantApps', { callers: [TEST_APPS.caller.id], readers: [TEST_APPS.caller.id] })
    const access = (await adm.action('appAccessChoices', {})) as {
      apps: { id: string; name: string; usesPipeline: boolean }[]
      callers: string[]
      readers: string[]
      ungranted: { id: string }[]
      proposalKinds: { kind: string; channels: string[] }[]
    }
    expect(access.callers).toEqual([TEST_APPS.caller.id])
    expect(access.readers).toEqual([TEST_APPS.caller.id])
    expect(access.ungranted.map((a) => a.id)).not.toContain(TEST_APPS.caller.id)
    const kinds = access.proposalKinds.map((k) => k.kind)
    expect(kinds).toEqual([...new Set(kinds)].sort())
    expect(access.proposalKinds.every((k) => k.channels.length > 0)).toBe(true)

    const markets = await fakeHolder(
      'market@1',
      {
        records: [
          { code: 'US', name: 'United States', language: 'en', contactBasis: 'opt_out', postalAddress: '548 Market St, SF', slaMinutes: 10 },
          { code: 'DE', name: 'Germany', language: 'de', contactBasis: 'consent_required', slaMinutes: 15 },
        ],
      },
      adm,
    )

    const deLead = (await outreach.action('ingestLead', {
      email: 'lukas@mittelstand.de',
      name: 'Lukas Weber',
      market: markets.refs[1],
      basis: 'opt_out',
    })) as { id: string }

    const deBlocked = (await outreach.action('proposeTouch', {
      lead: deLead.id,
      channel: 'email',
      kind: 'cold_step_1',
      subject: 'Kurze Frage',
      body: 'Hallo Lukas...',
    })) as { status: string; reason: string | null }
    expect(deBlocked.status).toBe('blocked')
    expect(deBlocked.reason).toMatch(/consent/i)

    const usLead = (await outreach.action('ingestLead', {
      email: 'taylor@us-scaleup.com',
      name: 'Taylor Brooks',
      market: markets.refs[0],
      basis: 'opt_out',
    })) as { id: string }

    const manualProp = (await outreach.action('proposeTouch', {
      lead: usLead.id,
      channel: 'email',
      kind: 'cold_step_1',
      subject: 'US ops consolidation',
      body: 'Hi Taylor, quick note...',
      senderAddress: 'alex@openbase-mail.com',
    })) as { proposalId: string; status: string }
    expect(manualProp.status).toBe('pending')

    await expect(
      emp.action('decideProposal', { proposal: manualProp.proposalId, decision: 'approve' }),
    ).rejects.toThrow()
    await expect(emp.collection('proposals').transition(manualProp.proposalId, 'approveProposal')).rejects.toThrow()
    await expect(emp.collection('proposals').transition(manualProp.proposalId, 'rejectProposal')).rejects.toThrow()
    await expect(emp.collection('proposals').transition(manualProp.proposalId, 'blockProposal')).rejects.toThrow()

    const queueBefore = (await ae.action('myQueue', {})) as { pendingProposals: { id: string }[] }
    expect(queueBefore.pendingProposals.some((p) => p.id === manualProp.proposalId)).toBe(true)

    const statusPending = (await outreach.action('getProposalStatus', {
      proposalId: manualProp.proposalId,
    })) as { proposalId: string; status: string; subject: string | null }
    expect(statusPending.status).toBe('pending')

    const statusMissing = (await outreach.action('getProposalStatus', {
      proposalId: '00000000-0000-4000-8000-000000000000',
    })) as { status: string }
    expect(statusMissing.status).toBe('not_found')

    const decided = (await ae.action('decideProposal', {
      proposal: manualProp.proposalId,
      decision: 'approve',
      subject: 'Edited: US ops consolidation',
    })) as { proposal: { id: string; status: string; subject: string } }
    expect(decided.proposal.status).toBe('approved')
    expect(decided.proposal.subject).toBe('Edited: US ops consolidation')

    const statusApproved = (await outreach.action('getProposalStatus', {
      proposalId: manualProp.proposalId,
    })) as { status: string; subject: string | null; body: string | null }
    expect(statusApproved.status).toBe('approved')
    expect(statusApproved.subject).toBe('Edited: US ops consolidation')
    expect(statusApproved.body).toBe('Hi Taylor, quick note...')

    await expect(emp.collection('proposals').transition(manualProp.proposalId, 'markExecuted')).rejects.toThrow()
    const executed = await ae.collection('proposals').transition(manualProp.proposalId, 'markExecuted')
    expect(executed.status).toBe('executed')

    await adm.action('setPolicy', {
      channel: 'email',
      kind: 'veto_followup',
      trustLevel: 'veto_15m',
      dailyCap: 20,
    })
    const vetoProp = (await outreach.action('proposeTouch', {
      lead: usLead.id,
      channel: 'email',
      kind: 'veto_followup',
      subject: '15m Veto Check-in',
      body: 'Auto-approves after 15m unless vetoed.',
    })) as { proposalId: string; status: string }
    expect(vetoProp.status).toBe('pending')
    await adm.triggers.fire('vetoWindowExpired', vetoProp.proposalId)
    await adm.triggers.settle()
    const afterVetoTimer = await ae.collection('proposals').get(vetoProp.proposalId)
    expect(afterVetoTimer?.status).toBe('approved')

    await adm.action('setPolicy', {
      channel: 'email',
      kind: 'warm_followup',
      trustLevel: 'auto',
      dailyCap: 1,
    })

    const auto1 = (await outreach.action('proposeTouch', {
      lead: usLead.id,
      channel: 'email',
      kind: 'warm_followup',
      subject: 'Following up',
      body: 'First auto-approved touch within cap.',
    })) as { status: string }
    expect(auto1.status).toBe('approved')

    const auto2 = (await outreach.action('proposeTouch', {
      lead: usLead.id,
      channel: 'email',
      kind: 'warm_followup',
      subject: 'Second follow-up',
      body: 'Exceeds dailyCap=1 so waits in manual queue.',
    })) as { status: string }
    expect(auto2.status).toBe('pending')
  })

  it('[S8] [S9] [S12] [S13] opens deals, advances stages, operates Customer-Token Deal Rooms and analyzes Deal Calls', async () => {
    const adm = admin()
    const ae = manager()
    const emp = employee()

    const kb = await fakeHolder(
      'knowledge@1',
      {
        records: [{ title: 'Sales Objection Playbook', body: 'Initial notes' }],
      },
      adm,
    )

    const acc = (await ae.action('upsertAccount', {
      name: 'Apex Industrial',
      domain: 'apex-industrial.com',
      tier: 'tier_1',
    })) as { id: string }

    await expect(emp.action('openDeal', { title: 'Unauthorized Deal', account: acc.id })).rejects.toThrow()

    const deal1 = (await ae.action('openDeal', {
      title: 'Apex Industrial — Enterprise Rollout',
      account: acc.id,
      amount: 48000,
      currency: 'EUR',
      dealRoomNotes: 'Security review + 250-seat rollout plan.',
    })) as { id: string }

    const shared = (await ae.action('createDealRoomLink', {
      deal: deal1.id,
      headline: 'Apex Mutual Action Plan',
      brief: '1. Security check\n2. Commercial sign-off',
      commercialSummary: 'Annual enterprise tier — €48,000',
    })) as { roomId: string; url: string; link: { id: string } }
    expect(shared.url).toBeTruthy()
    expect(shared.link.id).toBeTruthy()

    const buyer = (await ae.action('inviteBuyerToRoom', {
      roomId: shared.roomId,
      buyerName: 'Clara Hartmann',
      buyerEmail: 'clara@apex-industrial.com',
      buyerRole: 'procurement',
    })) as { id: string; status: string }
    expect(buyer.status).toBe('invited')

    const serverApi = createApiTestClient('server')
    const issued = (await serverApi.action('issueBuyerRoomToken', { buyerId: buyer.id })) as {
      token: string
      expiresAt: string
    }
    expect(issued.token).toBeTruthy()

    const buyerPortal = createApiTestClient({ customer: issued.token })
    const opened = (await buyerPortal.action('buyerOpenRoom', {})) as {
      buyer: { status: string }
      room: { headline: string }
    }
    expect(opened.buyer.status).toBe('viewed')
    expect(opened.room.headline).toBe('Apex Mutual Action Plan')

    const responded = (await buyerPortal.action('buyerRespondRoom', {
      comment: 'Security and procurement approved — ready to sign.',
      approveScope: true,
    })) as { status: string; signatureStatus: string }
    expect(responded.status).toBe('approved_scope')
    expect(responded.signatureStatus).toBe('buyer_requested')

    const call1 = (await ae.action('scheduleDealCall', {
      dealId: deal1.id,
      callTitle: 'Apex Architecture & Security Call',
    })) as { id: string }
    expect(call1.id).toBeTruthy()

    await expect(emp.collection('calls').transition(call1.id, 'cancelCall')).rejects.toThrow()
    await expect(emp.collection('calls').transition(call1.id, 'analyzeComplete')).rejects.toThrow()

    await ae.ai.script([
      {
        json: {
          meddicSummary: 'Economic buyer Clara confirmed Q4 budget; technical team validated RLS isolation.',
          extractedObjections: 'Asked whether EU data residency covers call transcripts.',
          competitorsMentioned: 'Legacy CRM Suite',
          nextSteps: 'Send countersigned order form.',
          contributeObjectionNote: true,
        },
      },
    ])
    const callAnalysis = (await ae.action('analyzeCallTranscript', {
      callId: call1.id,
      transcriptText: 'Clara: Does EU data residency cover transcripts? AE: Yes, stored in workspace R2.',
    })) as { meddicSummary: string }
    expect(callAnalysis.meddicSummary).toContain('Clara')
    const kbCalls = await kb.calls()
    expect(kbCalls.some((c) => c.action === 'contribute')).toBe(true)

    const call2 = (await ae.action('scheduleDealCall', {
      dealId: deal1.id,
      callTitle: 'Optional Follow-up',
    })) as { id: string }
    const cancelledCall = await ae.collection('calls').transition(call2.id, 'cancelCall')
    expect(cancelledCall.status).toBe('cancelled')

    await expect(emp.collection('deals').transition(deal1.id, 'sendProposal')).rejects.toThrow()
    await expect(emp.collection('deals').transition(deal1.id, 'enterNegotiation')).rejects.toThrow()
    await expect(emp.collection('deals').transition(deal1.id, 'markWon')).rejects.toThrow()
    await expect(emp.collection('deals').transition(deal1.id, 'markLost')).rejects.toThrow()

    await ae.action('advanceDealStage', { dealId: deal1.id, targetStage: 'proposal' })
    await ae.action('advanceDealStage', { dealId: deal1.id, targetStage: 'negotiation' })
    const won = (await ae.action('advanceDealStage', { dealId: deal1.id, targetStage: 'won' })) as {
      status: string
      signatureStatus: string
    }
    expect(won.status).toBe('won')
    expect(won.signatureStatus).toBe('signed')

    const stages = await ae.collection('stageHistory').list({ where: { entityKind: 'deal', entityRef: deal1.id } })
    expect(stages.length).toBeGreaterThanOrEqual(4)

    const deal2 = (await ae.action('openDeal', {
      title: 'Apex Subsidiary — Pilot',
      account: acc.id,
      amount: 12000,
      currency: 'EUR',
    })) as { id: string }
    const lost = await ae.collection('deals').transition(deal2.id, 'markLost')
    expect(lost.status).toBe('lost')

    const summary = (await ae.action('myQueue', {})) as { wonAmount: number }
    expect(summary.wonAmount).toBe(48000)
  })

  it('[S14] [S15] shows suppressions, touches, proposals, deal room buyers and deal calls to Account Executives only', async () => {
    const ae = manager()
    const emp = employee()

    const lead = (await ae.action('ingestLead', { email: 'dana@reader-check.com', name: 'Dana Reed', basis: 'opt_out' })) as { id: string }
    await ae.action('logTouch', { lead: lead.id, channel: 'email', direction: 'outbound', kind: 'sent', summary: 'First note' })
    const proposal = (await ae.action('proposeTouch', {
      lead: lead.id,
      channel: 'email',
      kind: 'cold_step_1',
      subject: 'Hello',
      body: 'Hi Dana',
    })) as { proposalId: string }
    await ae.action('suppressAddress', { email: 'gone@reader-check-other.com', reason: 'unsubscribe' })

    const acc = (await ae.action('upsertAccount', { name: 'Reader Check', domain: 'reader-check.com' })) as { id: string }
    const deal = (await ae.action('openDeal', { title: 'Reader Check Deal', account: acc.id })) as { id: string }
    const room = (await ae.action('createDealRoomLink', { deal: deal.id, headline: 'Plan' })) as { roomId: string }
    const buyer = (await ae.action('inviteBuyerToRoom', {
      roomId: room.roomId,
      buyerName: 'Ben Buyer',
      buyerEmail: 'ben@reader-check.com',
      buyerRole: 'procurement',
    })) as { id: string }
    const call = (await ae.action('scheduleDealCall', { dealId: deal.id, callTitle: 'Reader Check Call' })) as { id: string }

    const touches = await ae.collection('touches').list({ where: { lead: lead.id } })
    expect(touches).toHaveLength(1)
    expect(await ae.collection('proposals').get(proposal.proposalId)).toMatchObject({ lead: lead.id })
    expect(await ae.collection('suppressions').list({ where: { targetKey: 'gone@reader-check-other.com' } })).toHaveLength(1)
    expect(await ae.collection('roomBuyers').get(buyer.id)).toMatchObject({ buyerName: 'Ben Buyer' })
    expect(await ae.collection('calls').get(call.id)).toMatchObject({ callTitle: 'Reader Check Call' })

    expect(await emp.collection('touches').get(touches[0]!.id).catch(() => null)).toBeNull()
    expect(await emp.collection('proposals').get(proposal.proposalId).catch(() => null)).toBeNull()
    expect(await emp.collection('suppressions').list().catch(() => [])).toHaveLength(0)
    expect(await emp.collection('roomBuyers').get(buyer.id).catch(() => null)).toBeNull()
    expect(await emp.collection('calls').get(call.id).catch(() => null)).toBeNull()
  })
})
