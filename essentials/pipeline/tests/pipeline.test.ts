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

const logSends = (caller: ReturnType<typeof callerApp>, lead: string, count: number, fromMs: number, summary: string) =>
  Promise.all(
    Array.from({ length: count }, (_, i) =>
      caller.action('logTouch', {
        lead,
        channel: 'email',
        direction: 'outbound',
        kind: 'sent',
        summary: `${summary} ${i + 1}`,
        occurredAt: new Date(fromMs + i * 1_000).toISOString(),
      }),
    ),
  )

describe('Pipeline (account@1, lead@1, deal@1)', () => {
  it('[S28] reports ordered Pipeline setup progress and nextStep through setupStatus', async () => {
    const adm = admin()

    const markets = await fakeHolder(
      'market@1',
      {
        records: [
          { code: 'SETUP-DE', name: 'Setup Germany', language: 'de', contactBasis: 'consent_required', slaMinutes: 15 },
        ],
      },
      adm,
    )
    const marketRef = markets.refs[0]!

    // Clear grants so setupStatus reports missing companion app permissions and per-market trust policy.
    await adm.action('grantApps', { callers: [], readers: [], dossierReaders: [] })

    const before = (await adm.action('setupStatus', {})) as {
      ready: boolean
      done: string[]
      missing: string[]
      optional: string[]
      nextStep: string | null
      markets: Array<{ ref: string; name: string; hasPolicy: boolean }>
      blocklistCount: number
    }
    expect(before.ready).toBe(false)
    expect(before.missing.length).toBeGreaterThanOrEqual(2)
    expect(before.nextStep).toContain('appAccessChoices')
    expect(before.nextStep).toContain('grantApps')
    expect(before.markets.find((m) => m.ref === marketRef)?.hasPolicy).toBe(false)

    // Grant companion app permissions (including dossierReaders) and set the per-market trust policy.
    await adm.action('grantApps', {
      callers: [TEST_APPS.caller.id],
      readers: [TEST_APPS.caller.id],
      dossierReaders: [TEST_APPS.caller.id],
    })
    await adm.action('setPolicy', {
      market: marketRef,
      channel: 'email',
      kind: 'cold_step_1',
      trustLevel: 'manual',
      dailyCap: 25,
    })

    const after = (await adm.action('setupStatus', {})) as {
      ready: boolean
      done: string[]
      missing: string[]
      optional: string[]
      nextStep: string | null
      markets: Array<{ ref: string; name: string; hasPolicy: boolean }>
    }
    expect(after.markets.find((m) => m.ref === marketRef)?.hasPolicy).toBe(true)
    expect(after.done.some((line) => line.includes('Setup Germany'))).toBe(true)
    // Blocklist stays optional and never blocks setup readiness.
    expect(after.missing.some((line) => /blocklist/i.test(line))).toBe(false)
    if (after.ready) {
      expect(after.nextStep).toBeNull()
    }
  })

  it('[S20] refuses new optional contract actions to an app an admin has not allowed as a caller', async () => {
    const adm = admin()
    const ae = manager()
    const caller = callerApp()

    const lead = (await ae.action('ingestLead', {
      email: 'ungranted@check-target.io',
      name: 'Ungranted Target',
      basis: 'opt_out',
    })) as { id: string; account: string }

    await adm.action('grantApps', { callers: [], readers: [], dossierReaders: [] })
    await expect(caller.action('addAccountFacts', { account: lead.account, facts: [] })).rejects.toThrow(/not allowed/i)
    await expect(caller.action('getLeadDossier', { lead: lead.id })).rejects.toThrow(/not allowed/i)
    await expect(caller.action('checkDomain', { market: 'market@1:00000000-0000-4000-8000-000000000001:00000000-0000-4000-8000-000000000002', domain: 'other.io' })).rejects.toThrow(/not allowed/i)
    await expect(caller.action('getPolicyStats', { market: 'market@1:00000000-0000-4000-8000-000000000001:00000000-0000-4000-8000-000000000002' })).rejects.toThrow(/not allowed/i)
  })

  it('[S21] enforces 90-day domain contact cap (day 89 blocked, day 91 eligible), market blocklist (domains & place types) and suppression expiry', async () => {
    const adm = admin()
    const ae = manager()
    const caller = callerApp()
    const DAY_MS = 86_400_000

    await adm.action('grantApps', { callers: [TEST_APPS.caller.id], readers: [TEST_APPS.caller.id], dossierReaders: [] })

    const markets = await fakeHolder(
      'market@1',
      {
        records: [
          { code: 'BL-A', name: 'Market A', language: 'en', contactBasis: 'opt_out' },
          { code: 'BL-B', name: 'Market B', language: 'de', contactBasis: 'legitimate_interest' },
        ],
      },
      adm,
    )
    const marketA = markets.refs[0]!
    const marketB = markets.refs[1]!

    // Market blocklist: domain + Google place type
    const blockedDom = (await adm.action('addBlocklistEntry', {
      market: marketA,
      entryKind: 'domain',
      value: 'https://www.Excluded-Rival.io/pricing',
      note: 'Competitor',
    })) as { id: string }
    const blockedType = (await adm.action('addBlocklistEntry', {
      market: marketA,
      entryKind: 'place_type',
      value: 'Government Office',
      note: 'Public sector excluded',
    })) as { id: string }

    expect(await caller.action('checkDomain', { market: marketA, domain: 'excluded-rival.io' })).toEqual({
      eligible: false,
      reason: 'blocked',
    })
    // Market B does not share Market A's market-specific blocklist
    expect(await caller.action('checkDomain', { market: marketB, domain: 'excluded-rival.io' })).toEqual({
      eligible: true,
      reason: null,
    })
    expect(
      await caller.action('checkDomain', { market: marketA, domain: 'cityhall.example', placeTypes: ['government_office', 'point_of_interest'] }),
    ).toEqual({ eligible: false, reason: 'blocked' })
    expect(
      await caller.action('checkDomain', { market: marketA, domain: 'baker.example', placeTypes: ['bakery'] }),
    ).toEqual({ eligible: true, reason: null })

    // Removing blocklist entries restores eligibility
    await adm.action('removeBlocklistEntry', { id: blockedDom.id })
    await adm.action('removeBlocklistEntry', { id: blockedType.id })
    expect(await caller.action('checkDomain', { market: marketA, domain: 'excluded-rival.io' })).toEqual({
      eligible: true,
      reason: null,
    })
    expect(
      await caller.action('checkDomain', { market: marketA, domain: 'cityhall.example', placeTypes: ['government_office'] }),
    ).toEqual({ eligible: true, reason: null })

    // 90-day boundary: day 89 blocked, day 91 eligible
    const lead89 = (await caller.action('ingestLead', {
      email: 'contact@day89-cap.io',
      name: 'Day 89 Contact',
      market: marketA,
      basis: 'opt_out',
    })) as { id: string }
    await caller.action('logTouch', {
      lead: lead89.id,
      channel: 'email',
      direction: 'outbound',
      kind: 'sent',
      summary: 'Sent 89 days ago',
      occurredAt: new Date(Date.now() - 89 * DAY_MS).toISOString(),
    })
    await ae.collection('leads').transition(lead89.id, 'closeLead')
    await adm.triggers.settle()
    expect(await caller.action('checkDomain', { market: marketA, domain: 'day89-cap.io' })).toEqual({
      eligible: false,
      reason: 'contacted_90d',
    })

    const lead91 = (await caller.action('ingestLead', {
      email: 'contact@day91-cap.io',
      name: 'Day 91 Contact',
      market: marketA,
      basis: 'opt_out',
    })) as { id: string }
    await caller.action('logTouch', {
      lead: lead91.id,
      channel: 'email',
      direction: 'outbound',
      kind: 'sent',
      summary: 'Sent 91 days ago',
      occurredAt: new Date(Date.now() - 91 * DAY_MS).toISOString(),
    })
    await ae.collection('leads').transition(lead91.id, 'closeLead')
    await adm.triggers.settle()
    expect(await caller.action('checkDomain', { market: marketA, domain: 'day91-cap.io' })).toEqual({
      eligible: true,
      reason: null,
    })

    // Expired domain suppression does not block sourcing
    await ae.action('suppressAddress', {
      domain: 'temp-suppressed.io',
      reason: 'manual',
      expiresAt: new Date(Date.now() - 60_000).toISOString(),
    })
    expect(await caller.action('checkDomain', { market: marketA, domain: 'temp-suppressed.io' })).toEqual({
      eligible: true,
      reason: null,
    })
  })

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

  it('[S5] enforces email/domain suppressions, auto-suppresses hard bounces, rejects pending proposals, blocks future outreach and keeps email/domain out of blockReason/history', async () => {
    const adm = admin()
    const ae = manager()
    const markets = await fakeHolder(
      'market@1',
      {
        records: [{ code: 'US-SUP', name: 'US Suppression Market', language: 'en', contactBasis: 'opt_out' }],
      },
      adm,
    )

    const lead = (await ae.action('ingestLead', {
      email: 'chris@optout-target.com',
      name: 'Chris Ng',
      market: markets.refs[0],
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

    // Claim released immediately in the same transition (before triggers settle)
    const updatedLead = await ae.collection('leads').get(lead.id)
    expect(updatedLead?.status).toBe('suppressed')
    expect(updatedLead?.activeDomainClaim ?? null).toBeNull()

    const rejectedProp = await ae.collection('proposals').get(queued.proposalId)
    expect(rejectedProp?.status).toBe('rejected')
    expect(rejectedProp?.blockReason).not.toContain('chris@optout-target.com')
    expect(rejectedProp?.blockReason).not.toContain('optout-target.com')

    const afterSup = (await ae.action('proposeTouch', {
      lead: lead.id,
      channel: 'email',
      kind: 'cold_step_2',
      subject: 'Follow-up',
      body: 'Checking back in...',
    })) as { proposalId: string; status: string; reason: string | null }
    expect(afterSup.status).toBe('blocked')
    expect(afterSup.reason).toMatch(/suppressed/i)
    expect(afterSup.reason).not.toContain('chris@optout-target.com')
    expect(afterSup.reason).not.toContain('optout-target.com')

    // Finding 7: suppression blockReason and proposal history must never contain email or domain
    const blockedProp = await ae.collection('proposals').get(afterSup.proposalId)
    expect(blockedProp?.blockReason).not.toContain('chris@optout-target.com')
    expect(blockedProp?.blockReason).not.toContain('optout-target.com')
    const blockedHistory = await adm.collection('proposals').history(afterSup.proposalId)
    expect(JSON.stringify(blockedHistory)).not.toContain('chris@optout-target.com')
    expect(JSON.stringify(blockedHistory)).not.toContain('optout-target.com')

    const bounceLead = (await ae.action('ingestLead', {
      email: 'invalid@deadbox-us.com',
      name: 'Invalid Mailbox',
      market: markets.refs[0],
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
    const bouncedLeadRec = await ae.collection('leads').get(bounceLead.id)
    expect(bouncedLeadRec?.status).toBe('suppressed')
    expect(bouncedLeadRec?.activeDomainClaim ?? null).toBeNull()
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

    await adm.action('grantApps', {
      callers: [TEST_APPS.caller.id],
      readers: [TEST_APPS.caller.id],
      dossierReaders: [TEST_APPS.caller.id],
    })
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
    await expect(
      emp.action('markProposalExecuted', { proposal: manualProp.proposalId }),
    ).rejects.toThrow()
    // Direct proposal transitions and direct updates are refused even for reps and admins (Finding 1)
    await expect(emp.collection('proposals').transition(manualProp.proposalId, 'approveProposal')).rejects.toThrow()
    await expect(ae.collection('proposals').transition(manualProp.proposalId, 'approveProposal')).rejects.toThrow()
    await expect(adm.collection('proposals').transition(manualProp.proposalId, 'approveProposal')).rejects.toThrow()
    await expect(ae.collection('proposals').update(manualProp.proposalId, { status: 'approved' })).rejects.toThrow()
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
    await expect(ae.collection('proposals').transition(manualProp.proposalId, 'markExecuted')).rejects.toThrow()
    await expect(ae.collection('proposals').update(manualProp.proposalId, { status: 'executed' })).rejects.toThrow()
    const executed = (await ae.action('markProposalExecuted', { proposal: manualProp.proposalId })) as {
      executed: boolean
      blocked: boolean
      proposal: { status: string; executedAt: string | null }
    }
    expect(executed.executed).toBe(true)
    expect(executed.blocked).toBe(false)
    expect(executed.proposal.status).toBe('executed')
    expect(executed.proposal.executedAt).toBeTruthy()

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
      transcriptText: 'Meeting 2026-12-10 10:00 UTC\n\n[00:00:05] Clara: Does EU data residency cover transcripts?\n[00:00:12] AE: Yes, stored in workspace R2.\n',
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
    const adm = admin()
    const ae = manager()
    const emp = employee()

    const markets = await fakeHolder(
      'market@1',
      { records: [{ code: 'US-READ', name: 'US Reader Market', language: 'en', contactBasis: 'opt_out' }] },
      adm,
    )

    const lead = (await ae.action('ingestLead', {
      email: 'dana@reader-check.com',
      name: 'Dana Reed',
      market: markets.refs[0],
      basis: 'opt_out',
    })) as { id: string }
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

  it('[S17] [S18] stores personal dossier facts, merges lead and account facts in getLeadDossier, restricts reads to owner/analyst/admin and erases on delete', async () => {
    const adm = admin()
    const ae = manager()
    const emp = employee()
    const caller = callerApp()

    await adm.action('grantApps', {
      callers: [TEST_APPS.caller.id],
      readers: [TEST_APPS.caller.id],
      dossierReaders: [TEST_APPS.caller.id],
    })
    const now = new Date().toISOString()

    // Old caller input without message/dossier still works, and new touch kinds are accepted.
    const legacyLead = (await ae.action('ingestLead', {
      email: 'legacy@oldcaller-test.io',
      name: 'Legacy Caller',
      basis: 'opt_out',
    })) as { id: string }
    const autoReplyTouch = (await ae.action('logTouch', {
      lead: legacyLead.id,
      channel: 'email',
      direction: 'inbound',
      kind: 'auto_reply',
      summary: 'Automated vacation responder.',
    })) as { touchId: string }
    expect(autoReplyTouch.touchId).toBeTruthy()
    await ae.action('logTouch', {
      lead: legacyLead.id,
      channel: 'email',
      direction: 'inbound',
      kind: 'neutral_reply',
      summary: 'Send over the one-pager next week.',
    })
    await ae.action('logTouch', {
      lead: legacyLead.id,
      channel: 'email',
      direction: 'inbound',
      kind: 'negative_reply',
      summary: 'Not a priority this year.',
    })

    // Ingest with optional message ref and dossier facts.
    const markets = await fakeHolder(
      'market@1',
      {
        records: [
          {
            code: 'US-DOS',
            name: 'US Dossier Market',
            language: 'en',
            contactBasis: 'opt_out',
            icpConfirmedAt: now,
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
            market: markets.refs[0]!,
            name: 'Dossier Angle',
            hypothesis: 'Ops teams unify regional workflows.',
          },
        ],
      },
      adm,
    )

    const ingested = (await ae.action('ingestLead', {
      email: 'nora@dossier-acme.io',
      name: 'Nora Vance',
      companyName: 'Dossier Acme',
      market: markets.refs[0],
      message: messages.refs[0],
      basis: 'opt_out',
      dossier: [
        {
          kind: 'owner',
          text: 'Nora leads plant automation across three Midwest sites.',
          sourceUrl: 'https://dossier-acme.io/team',
          confidence: 0.9,
          collectedBy: 'signals-places',
          collectedAt: now,
        },
      ],
    })) as { id: string; account: string }
    expect(ingested.account).toBeTruthy()

    const storedLead = await ae.collection('leads').get(ingested.id)
    expect(storedLead?.message).toBe(messages.refs[0])

    const added = (await caller.action('addAccountFacts', {
      account: ingested.account,
      facts: [
        {
          kind: 'proof_of_attention',
          text: 'Published Q4 warehouse robotics expansion update.',
          sourceUrl: 'https://dossier-acme.io/news/q4',
          confidence: 0.85,
          collectedBy: 'signals-llm',
          collectedAt: now,
        },
      ],
    })) as { id: string; added: number }
    expect(added).toEqual({ id: ingested.account, added: 1 })

    const updatedAccount = await ae.collection('accounts').get(ingested.account)
    expect(updatedAccount?.dossierReadyAt).toBeTruthy()

    // Owner (ae) and granted caller read merged lead + account facts; non-owner employee without analyst sees none.
    const ownerDossier = (await ae.action('getLeadDossier', { lead: ingested.id })) as {
      id: string
      facts: { kind: string; text: string }[]
    }
    expect(ownerDossier.id).toBe(ingested.id)
    expect(ownerDossier.facts).toHaveLength(2)

    const appDossier = (await caller.action('getLeadDossier', { lead: ingested.id })) as {
      id: string
      facts: { kind: string }[]
    }
    expect(appDossier.facts).toHaveLength(2)

    expect(await emp.collection('dossierFacts').list({ where: { lead: ingested.id } }).catch(() => [])).toHaveLength(0)
    expect(await emp.collection('dossierFacts').list({ where: { account: ingested.account } }).catch(() => [])).toHaveLength(0)

    // Granting analyst role allows reading dossierFacts; revoking restores restriction.
    await adm.assignRole('analyst', TEST_PEOPLE.employee.id)
    expect(await emp.collection('dossierFacts').list({ where: { lead: ingested.id } })).toHaveLength(1)
    await adm.revokeRole('analyst', TEST_PEOPLE.employee.id)
    expect(await emp.collection('dossierFacts').list({ where: { lead: ingested.id } })).toHaveLength(0)

    // Non-admin cannot erase dossier facts; admin can erase lead and account dossier facts.
    await expect(emp.action('eraseDossier', { lead: ingested.id })).rejects.toThrow()
    await adm.action('logTouch', {
      lead: ingested.id,
      channel: 'email',
      direction: 'inbound',
      kind: 'positive_reply',
      summary: 'Happy to talk.',
    })
    expect((await adm.collection('leads').get(ingested.id))?.dossierRequestedAt).toBeTruthy()
    const erasedLead = (await adm.action('eraseDossier', { lead: ingested.id })) as { erased: number }
    expect(erasedLead.erased).toBe(1)
    // An in-flight refresh sees its request withdrawn and discards its results.
    expect((await adm.collection('leads').get(ingested.id))?.dossierRequestedAt ?? null).toBeNull()
    expect(await adm.collection('dossierFacts').list({ where: { subjectKey: `lead:${ingested.id}` } })).toHaveLength(0)
    expect(await adm.collection('dossierFacts').list({ where: { subjectKey: `account:${ingested.account}` } })).toHaveLength(1)

    const erasedAcct = (await adm.action('eraseDossier', { account: ingested.account })) as { erased: number }
    expect(erasedAcct.erased).toBe(1)
    expect(await adm.collection('dossierFacts').list({ where: { subjectKey: `account:${ingested.account}` } })).toHaveLength(0)
    expect((await ae.collection('accounts').get(ingested.account))?.dossierReadyAt ?? null).toBeNull()
  })

  it('[S19] checks domain eligibility and aggregates 30-day policyStats for a market', async () => {
    const adm = admin()
    const ae = manager()
    const caller = callerApp()

    const now = new Date().toISOString()
    const markets = await fakeHolder(
      'market@1',
      {
        records: [{ code: 'US-STAT', name: 'US Stats Market', language: 'en', contactBasis: 'opt_out' }],
        answers: {
          reportCapacity: { result: { id: '00000000-0000-4000-8000-000000000011', reportedAt: now } },
        },
      },
      adm,
    )
    const marketRef = markets.refs[0]!

    await adm.action('grantApps', {
      callers: [TEST_APPS.caller.id],
      readers: [TEST_APPS.caller.id],
      dossierReaders: [TEST_APPS.caller.id],
    })

    const lead = (await caller.action('ingestLead', {
      email: 'alex@stats-target.io',
      name: 'Alex Rivera',
      market: marketRef,
      basis: 'opt_out',
    })) as { id: string }

    const freshDomain = (await caller.action('checkDomain', {
      market: marketRef,
      domain: 'never-seen-before.io',
      placeTypes: ['accounting'],
    })) as { eligible: boolean; reason: string | null }
    expect(freshDomain).toEqual({ eligible: true, reason: null })

    const pipelineDomain = (await caller.action('checkDomain', {
      market: marketRef,
      domain: 'https://www.stats-target.io/about',
    })) as { eligible: boolean; reason: string | null }
    expect(pipelineDomain).toEqual({ eligible: false, reason: 'in_pipeline' })

    await ae.action('suppressAddress', { domain: 'blocked-domain.io', reason: 'manual' })
    const suppressedDomain = (await caller.action('checkDomain', {
      market: marketRef,
      domain: 'blocked-domain.io',
    })) as { eligible: boolean; reason: string | null }
    expect(suppressedDomain).toEqual({ eligible: false, reason: 'suppressed' })

    const [p1, p2, p3] = (await Promise.all([
      caller.action('proposeTouch', { lead: lead.id, channel: 'email', kind: 'stats_cold', subject: 'Hello 1', body: 'Body 1' }),
      caller.action('proposeTouch', { lead: lead.id, channel: 'email', kind: 'stats_cold', subject: 'Hello 2', body: 'Body 2' }),
      caller.action('proposeTouch', { lead: lead.id, channel: 'email', kind: 'stats_cold', subject: 'Hello 3', body: 'Body 3' }),
    ])) as { proposalId: string }[]

    await Promise.all([
      ae.action('decideProposal', { proposal: p1!.proposalId, decision: 'approve' }),
      ae.action('decideProposal', { proposal: p2!.proposalId, decision: 'approve', subject: 'Edited 2' }),
      ae.action('decideProposal', { proposal: p3!.proposalId, decision: 'reject', note: 'Too generic' }),
    ])
    await caller.action('logTouch', { lead: lead.id, channel: 'email', direction: 'outbound', kind: 'sent', summary: 'Step 1' })
    await caller.action('logTouch', { lead: lead.id, channel: 'email', direction: 'inbound', kind: 'bounced', summary: '550 unknown' })

    const stats = (await caller.action('getPolicyStats', { market: marketRef })) as {
      windowDays: number
      policies: { channel: string; kind: string; approvedUnchanged: number; approvedEdited: number; rejected: number }[]
      sends: number
      bounces: number
      unsubscribes: number
    }
    expect(stats.windowDays).toBe(30)
    expect(stats.policies).toContainEqual({
      channel: 'email',
      kind: 'stats_cold',
      approvedUnchanged: 1,
      approvedEdited: 1,
      rejected: 1,
    })
    expect(stats.sends).toBe(1)
    expect(stats.bounces).toBe(1)
    expect(stats.unsubscribes).toBe(0)
  })

  it('[S22] atomically prevents two sourcing plans racing for the same domain from creating two leads', async () => {
    const adm = admin()
    const caller = callerApp()

    await adm.action('grantApps', { callers: [TEST_APPS.caller.id], readers: [TEST_APPS.caller.id], dossierReaders: [] })
    const markets = await fakeHolder(
      'market@1',
      { records: [{ code: 'RACE', name: 'Race Market', language: 'en', contactBasis: 'opt_out' }] },
      adm,
    )
    const marketRef = markets.refs[0]!

    const results = await Promise.allSettled([
      caller.action('ingestLead', {
        email: 'alice@race-single-claim.io',
        name: 'Alice Plan 1',
        companyName: 'Race Single Claim',
        domain: 'race-single-claim.io',
        market: marketRef,
        basis: 'opt_out',
        source: 'plan-1',
      }),
      caller.action('ingestLead', {
        email: 'bob@race-single-claim.io',
        name: 'Bob Plan 2',
        companyName: 'Race Single Claim',
        domain: 'race-single-claim.io',
        market: marketRef,
        basis: 'opt_out',
        source: 'plan-2',
      }),
    ])
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    const leads = await adm.collection('leads').list({ where: { domain: 'race-single-claim.io' } })
    expect(leads).toHaveLength(1)
  })

  it('[S23] enforces consent_required fallback call/LinkedIn tasks, opt_out & legitimate_interest cold email, per-market policy fallback and 15m/4h veto windows', async () => {
    const adm = admin()
    const ae = manager()
    const caller = callerApp()

    await adm.action('grantApps', { callers: [TEST_APPS.caller.id], readers: [TEST_APPS.caller.id], dossierReaders: [] })

    const markets = await fakeHolder(
      'market@1',
      {
        records: [
          { code: 'OPT', name: 'US Opt Out', language: 'en', contactBasis: 'opt_out' },
          { code: 'LEGIT', name: 'ES Legitimate Interest', language: 'es', contactBasis: 'legitimate_interest' },
          { code: 'CONSENT', name: 'DE Consent Required', language: 'de', contactBasis: 'consent_required' },
        ],
      },
      adm,
    )
    const [optMarket, legitMarket, consentMarket] = markets.refs as [string, string, string]

    // Workspace fallback policy: auto for cold_fallback_kind
    await adm.action('setPolicy', {
      channel: 'email',
      kind: 'cold_fallback_kind',
      trustLevel: 'auto',
      dailyCap: 25,
    })
    // Market override on legitMarket: manual for cold_fallback_kind
    await adm.action('setPolicy', {
      market: legitMarket,
      channel: 'email',
      kind: 'cold_fallback_kind',
      trustLevel: 'manual',
      dailyCap: 10,
    })

    const optLead = (await caller.action('ingestLead', {
      email: 'opt@opt-market-test.io',
      name: 'Opt Lead',
      market: optMarket,
      basis: 'opt_out',
    })) as { id: string }
    const legitLead = (await caller.action('ingestLead', {
      email: 'legit@legit-market-test.es',
      name: 'Legit Lead',
      market: legitMarket,
      basis: 'legitimate_interest',
    })) as { id: string }

    // optMarket inherits workspace fallback (auto) and allows cold email
    const optProp = (await caller.action('proposeTouch', {
      lead: optLead.id,
      channel: 'email',
      kind: 'cold_fallback_kind',
      subject: 'Hello Opt',
      body: 'Body Opt',
    })) as { proposalId: string; status: string }
    expect(optProp.status).toBe('approved')

    // legitMarket uses its per-market override (manual) and allows cold email
    const legitProp = (await caller.action('proposeTouch', {
      lead: legitLead.id,
      channel: 'email',
      kind: 'cold_fallback_kind',
      subject: 'Hola Legit',
      body: 'Body Legit',
    })) as { proposalId: string; status: string }
    expect(legitProp.status).toBe('pending')

    // consent_required + lead WITH linkedinUrl -> email blocked + 1 pending linkedin manual task, zero approved emails
    const deLinkedInLead = (await caller.action('ingestLead', {
      email: 'klaus@de-linkedin-task.de',
      name: 'Klaus Weber',
      linkedinUrl: 'https://linkedin.com/in/klausweber',
      market: consentMarket,
      basis: 'legitimate_interest',
    })) as { id: string }
    const blockedLi = (await caller.action('proposeTouch', {
      lead: deLinkedInLead.id,
      channel: 'email',
      kind: 'cold_fallback_kind',
      subject: 'Hallo Klaus',
      body: 'Cold email body',
    })) as { proposalId: string; status: string; reason: string | null }
    expect(blockedLi.status).toBe('blocked')
    expect(blockedLi.reason).toMatch(/consent/i)
    const liProposals = await ae.collection('proposals').list({ where: { lead: deLinkedInLead.id } })
    expect(liProposals.filter((p) => p.channel === 'email' && p.status === 'approved')).toHaveLength(0)
    expect(liProposals.filter((p) => p.channel === 'linkedin' && p.status === 'pending')).toHaveLength(1)

    // consent_required + lead WITHOUT linkedinUrl -> email blocked + 1 pending call manual task, zero approved emails
    const deCallLead = (await caller.action('ingestLead', {
      email: 'greta@de-call-task.de',
      name: 'Greta Bauer',
      market: consentMarket,
      basis: 'opt_out',
    })) as { id: string }
    const blockedCall = (await caller.action('proposeTouch', {
      lead: deCallLead.id,
      channel: 'email',
      kind: 'cold_fallback_kind',
      subject: 'Hallo Greta',
      body: 'Cold email body',
    })) as { proposalId: string; status: string }
    expect(blockedCall.status).toBe('blocked')
    const callProposals = await ae.collection('proposals').list({ where: { lead: deCallLead.id } })
    expect(callProposals.filter((p) => p.channel === 'email' && p.status === 'approved')).toHaveLength(0)
    expect(callProposals.filter((p) => p.channel === 'call' && p.status === 'pending')).toHaveLength(1)

    // Configurable veto windows: 15 min and 4 h (240 min)
    await adm.action('setPolicy', {
      market: optMarket,
      channel: 'email',
      kind: 'veto_15m_kind',
      trustLevel: 'veto_15m',
      vetoMinutes: 15,
      dailyCap: 20,
    })
    await adm.action('setPolicy', {
      market: optMarket,
      channel: 'email',
      kind: 'veto_4h_kind',
      trustLevel: 'veto_15m',
      vetoMinutes: 240,
      dailyCap: 20,
    })
    const beforeMs = Date.now()
    const v15 = (await caller.action('proposeTouch', {
      lead: optLead.id,
      channel: 'email',
      kind: 'veto_15m_kind',
      subject: '15m veto',
      body: 'Body 15m',
    })) as { proposalId: string; status: string }
    const v240 = (await caller.action('proposeTouch', {
      lead: optLead.id,
      channel: 'email',
      kind: 'veto_4h_kind',
      subject: '4h veto',
      body: 'Body 4h',
    })) as { proposalId: string; status: string }
    const p15 = await ae.collection('proposals').get(v15.proposalId)
    const p240 = await ae.collection('proposals').get(v240.proposalId)
    expect(p15?.vetoMinutes).toBe(15)
    expect(p240?.vetoMinutes).toBe(240)
    const diff15Min = (Date.parse(p15!.vetoDeadline!) - beforeMs) / 60_000
    const diff240Min = (Date.parse(p240!.vetoDeadline!) - beforeMs) / 60_000
    expect(diff15Min).toBeGreaterThanOrEqual(14)
    expect(diff15Min).toBeLessThanOrEqual(16)
    expect(diff240Min).toBeGreaterThanOrEqual(239)
    expect(diff240Min).toBeLessThanOrEqual(241)

    await adm.triggers.fire('vetoWindowExpired', v240.proposalId)
    await adm.triggers.settle()
    const execRes = (await caller.action('markProposalExecuted', { proposal: v240.proposalId })) as {
      executed: boolean
      blocked: boolean
      proposal: { status: string }
    }
    expect(execRes.executed).toBe(true)
    expect(execRes.blocked).toBe(false)
    expect(execRes.proposal.status).toBe('executed')
  })

  it('[S24] blocks approved and veto-pending proposals when market contactBasis changes to consent_required after approval', async () => {
    const adm = admin()
    const ae = manager()
    const caller = callerApp()
    const marketUuid = '11111111-2222-4333-8444-555555555555'

    await adm.action('grantApps', { callers: [TEST_APPS.caller.id], readers: [TEST_APPS.caller.id], dossierReaders: [] })
    const initialMarkets = await fakeHolder(
      'market@1',
      {
        records: [{ id: marketUuid, code: 'FLIP', name: 'Flip Market', language: 'es', contactBasis: 'legitimate_interest' }],
      },
      adm,
    )
    const marketRef = initialMarkets.refs[0]!

    await adm.action('setPolicy', {
      market: marketRef,
      channel: 'email',
      kind: 'flip_veto',
      trustLevel: 'veto_15m',
      vetoMinutes: 60,
      dailyCap: 20,
    })

    const lead = (await caller.action('ingestLead', {
      email: 'carlos@flip-basis.es',
      name: 'Carlos Ruiz',
      market: marketRef,
      basis: 'legitimate_interest',
    })) as { id: string }

    const manualApprovedProp = (await caller.action('proposeTouch', {
      lead: lead.id,
      channel: 'email',
      kind: 'flip_manual',
      subject: 'Hola Carlos',
      body: 'Body before basis change',
    })) as { proposalId: string }
    await ae.action('decideProposal', { proposal: manualApprovedProp.proposalId, decision: 'approve' })

    const vetoPendingProp = (await caller.action('proposeTouch', {
      lead: lead.id,
      channel: 'email',
      kind: 'flip_veto',
      subject: 'Veto Hola Carlos',
      body: 'Veto body before basis change',
    })) as { proposalId: string }

    // Now admin flips the market's contactBasis to consent_required AFTER approval!
    await fakeHolder(
      'market@1',
      {
        records: [{ id: marketUuid, code: 'FLIP', name: 'Flip Market', language: 'es', contactBasis: 'consent_required' }],
      },
      adm,
    )

    const statusCheck = (await caller.action('getProposalStatus', {
      proposalId: manualApprovedProp.proposalId,
    })) as { status: string; reason: string | null }
    expect(statusCheck.status).toBe('blocked')
    expect(statusCheck.reason).toMatch(/consent/i)

    const execBlocked = (await caller.action('markProposalExecuted', {
      proposal: manualApprovedProp.proposalId,
    })) as { executed: boolean; blocked: boolean; proposal: { status: string }; reason: string | null }
    expect(execBlocked.executed).toBe(false)
    expect(execBlocked.blocked).toBe(true)
    expect(execBlocked.proposal.status).toBe('blocked')
    expect(execBlocked.reason).toMatch(/consent/i)

    // Veto expiry re-check also blocks the pending veto proposal
    await adm.triggers.fire('vetoWindowExpired', vetoPendingProp.proposalId)
    await adm.triggers.settle()
    const vetoAfter = await ae.collection('proposals').get(vetoPendingProp.proposalId)
    expect(vetoAfter?.status).toBe('blocked')
  })

  it('[S25] runs per-market rehab on bounce/unsubscribe thresholds, recovers at 30 clean sends, handles new touch kinds & dossierRequestedAt, and counts human-only policyStats', async () => {
    const adm = admin()
    const ae = manager()
    const caller = callerApp()

    await adm.action('grantApps', { callers: [TEST_APPS.caller.id], readers: [TEST_APPS.caller.id], dossierReaders: [] })

    const markets = await fakeHolder(
      'market@1',
      { records: [{ code: 'REHAB', name: 'Rehab Market', language: 'en', contactBasis: 'opt_out' }] },
      adm,
    )
    const marketRef = markets.refs[0]!

    await adm.action('setPolicy', {
      market: marketRef,
      channel: 'email',
      kind: 'rehab_cold',
      trustLevel: 'auto',
      dailyCap: 50,
    })

    const rehabLead = (await caller.action('ingestLead', {
      email: 'ops@rehab-sender.io',
      name: 'Ops Sender',
      market: marketRef,
      basis: 'opt_out',
    })) as { id: string }

    const touchBaseMs = Date.now() - 2 * 3_600_000
    // 19 sends + 1 bounce (19 sends < 20 minimum) -> must NOT enter rehab
    const [, bounceTarget] = (await Promise.all([
      logSends(caller, rehabLead.id, 19, touchBaseMs, 'Pre-threshold send'),
      caller.action('ingestLead', {
        email: 'bounce1@rehab-bounce-1.io',
        name: 'Bounce One',
        market: marketRef,
        basis: 'opt_out',
      }),
    ])) as [unknown, { id: string }]
    await caller.action('logTouch', {
      lead: bounceTarget.id,
      channel: 'email',
      direction: 'inbound',
      kind: 'bounced',
      summary: '550 hard bounce',
      occurredAt: new Date(touchBaseMs + 25_000).toISOString(),
    })
    await adm.triggers.fire('rehabDailySweep')
    await adm.triggers.settle()

    const [policyAt19] = await adm.collection('policies').list({ where: { channel: 'email', kind: 'rehab_cold' } })
    expect(policyAt19?.trustLevel).toBe('auto')
    const [rehabAt19] = await adm.collection('rehabStates').list({ where: { channel: 'email' } })
    expect(rehabAt19?.inRehab ?? false).toBe(false)

    // 20th send + daily sweep -> 1/20 = 5.0% bounce >= 3.0% with 20 sends -> ENTERS REHAB!
    await caller.action('logTouch', {
      lead: rehabLead.id,
      channel: 'email',
      direction: 'outbound',
      kind: 'sent',
      summary: '20th send crosses minimum sample',
      occurredAt: new Date(touchBaseMs + 30_000).toISOString(),
    })
    await adm.triggers.fire('rehabDailySweep')
    await adm.triggers.settle()

    // Finding 4: configured policy stays untouched (`auto` / 50); effective state comes from `rehabStates`
    const [policyInRehab] = await adm.collection('policies').list({ where: { channel: 'email', kind: 'rehab_cold' } })
    expect(policyInRehab?.trustLevel).toBe('auto')
    expect(policyInRehab?.dailyCap).toBe(50)
    const rehabMarketKey = marketRef.split(':').pop()!
    const [rehabStateActive] = await adm
      .collection('rehabStates')
      .list({ where: { marketKey: rehabMarketKey, channel: 'email' } })
    expect(rehabStateActive?.inRehab).toBe(true)
    expect(rehabStateActive?.rehabSince).toBeTruthy()
    expect(rehabStateActive?.rehabReason).toMatch(/bounce/i)

    // Proposal while in rehab queues as pending (effective manual), not auto-approved
    const rehabProp = (await caller.action('proposeTouch', {
      lead: rehabLead.id,
      channel: 'email',
      kind: 'rehab_cold',
      subject: 'During rehab',
      body: 'Should wait for manual review',
    })) as { proposalId: string; status: string }
    expect(rehabProp.status).toBe('pending')

    // 29 clean sends since rehab -> still in rehab; 30th clean send -> recovers so configured auto + 50 takes effect
    const postRehabBaseMs = Date.parse(rehabStateActive!.rehabSince!) + 1_000
    await logSends(caller, rehabLead.id, 29, postRehabBaseMs, 'Clean recovery send')
    await adm.triggers.settle()
    const [rehabAt29] = await adm
      .collection('rehabStates')
      .list({ where: { marketKey: rehabMarketKey, channel: 'email' } })
    expect(rehabAt29?.inRehab).toBe(true)

    await caller.action('logTouch', {
      lead: rehabLead.id,
      channel: 'email',
      direction: 'outbound',
      kind: 'sent',
      summary: 'Clean recovery send 30',
      occurredAt: new Date(postRehabBaseMs + 30_000).toISOString(),
    })
    await adm.triggers.settle()

    const [rehabRecovered] = await adm
      .collection('rehabStates')
      .list({ where: { marketKey: rehabMarketKey, channel: 'email' } })
    expect(rehabRecovered?.inRehab).toBe(false)
    const [policyRecovered] = await adm.collection('policies').list({ where: { channel: 'email', kind: 'rehab_cold' } })
    expect(policyRecovered?.trustLevel).toBe('auto')
    expect(policyRecovered?.dailyCap).toBe(50)
  })

  it('[S25] moves leads on auto, neutral, positive and negative replies and stamps dossierRequestedAt on neutral and positive ones', async () => {
    const adm = admin()
    const ae = manager()
    const caller = callerApp()

    await adm.action('grantApps', { callers: [TEST_APPS.caller.id], readers: [TEST_APPS.caller.id], dossierReaders: [] })

    const markets = await fakeHolder(
      'market@1',
      { records: [{ code: 'REHAB', name: 'Rehab Market', language: 'en', contactBasis: 'opt_out' }] },
      adm,
    )
    const marketRef = markets.refs[0]!

    // New touch kinds + dossierRequestedAt + old touch kinds
    const touchLead = (await caller.action('ingestLead', {
      email: 'replies@touch-kinds.io',
      name: 'Reply Tester',
      market: marketRef,
      basis: 'opt_out',
    })) as { id: string }
    await caller.action('logTouch', {
      lead: touchLead.id,
      channel: 'email',
      direction: 'inbound',
      kind: 'auto_reply',
      summary: 'Automatic out of office responder',
    })
    let currentTouchLead = await ae.collection('leads').get(touchLead.id)
    expect(currentTouchLead?.status).toBe('new')
    expect(currentTouchLead?.dossierRequestedAt ?? null).toBeNull()

    await caller.action('logTouch', {
      lead: touchLead.id,
      channel: 'email',
      direction: 'inbound',
      kind: 'neutral_reply',
      summary: 'Could you share pricing?',
    })
    currentTouchLead = await ae.collection('leads').get(touchLead.id)
    expect(currentTouchLead?.status).toBe('engaged')
    expect(currentTouchLead?.dossierRequestedAt).toBeTruthy()
    const neutralDossierTs = currentTouchLead!.dossierRequestedAt!

    await caller.action('logTouch', {
      lead: touchLead.id,
      channel: 'email',
      direction: 'inbound',
      kind: 'positive_reply',
      summary: 'Let us meet Thursday.',
    })
    currentTouchLead = await ae.collection('leads').get(touchLead.id)
    expect(currentTouchLead?.status).toBe('qualified')
    expect(Date.parse(currentTouchLead!.dossierRequestedAt!)).toBeGreaterThanOrEqual(Date.parse(neutralDossierTs))

    const negLead = (await caller.action('ingestLead', {
      email: 'no@negative-reply.io',
      name: 'Negative Reply',
      market: marketRef,
      basis: 'opt_out',
    })) as { id: string }
    await caller.action('logTouch', {
      lead: negLead.id,
      channel: 'email',
      direction: 'inbound',
      kind: 'negative_reply',
      summary: 'Please stop contacting us about this.',
    })
    const negAfter = await ae.collection('leads').get(negLead.id)
    expect(negAfter?.status).toBe('closed')
    expect(negAfter?.stageType).toBe('lost')
    expect(negAfter?.cooldownUntil).toBeTruthy()
    expect(await caller.action('checkDomain', { market: marketRef, domain: 'negative-reply.io' })).toEqual({
      eligible: false,
      reason: 'cooldown',
    })
  })

  it('[S25] counts only human decisions in policyStats, not auto-approved or veto-expired proposals', async () => {
    const adm = admin()
    const ae = manager()
    const caller = callerApp()

    await adm.action('grantApps', { callers: [TEST_APPS.caller.id], readers: [TEST_APPS.caller.id], dossierReaders: [] })

    const markets = await fakeHolder(
      'market@1',
      { records: [{ code: 'REHAB', name: 'Rehab Market', language: 'en', contactBasis: 'opt_out' }] },
      adm,
    )
    const marketRef = markets.refs[0]!

    await adm.action('setPolicy', {
      market: marketRef,
      channel: 'email',
      kind: 'rehab_cold',
      trustLevel: 'manual',
      dailyCap: 50,
    })
    const [rehabLead, bounceLead] = (await Promise.all([
      caller.action('ingestLead', { email: 'ops@rehab-sender.io', name: 'Ops Sender', market: marketRef, basis: 'opt_out' }),
      caller.action('ingestLead', { email: 'bounce1@rehab-bounce-1.io', name: 'Bounce One', market: marketRef, basis: 'opt_out' }),
    ])) as [{ id: string }, { id: string }]
    const rehabProp = (await caller.action('proposeTouch', {
      lead: rehabLead.id,
      channel: 'email',
      kind: 'rehab_cold',
      subject: 'Manual review',
      body: 'Waits for a person',
    })) as { proposalId: string; status: string }
    expect(rehabProp.status).toBe('pending')
    await Promise.all([
      logSends(caller, rehabLead.id, 2, Date.now() - 3_600_000, 'Send'),
      caller.action('logTouch', { lead: bounceLead.id, channel: 'email', direction: 'inbound', kind: 'bounced', summary: '550 hard bounce' }),
      adm.action('setPolicy', { market: marketRef, channel: 'email', kind: 'rehab_cold', trustLevel: 'auto', dailyCap: 50 }),
    ])

    // policyStats counts ONLY human decisions (auto-approved and veto-expired excluded)
    const autoProp = (await caller.action('proposeTouch', {
      lead: rehabLead.id,
      channel: 'email',
      kind: 'rehab_cold',
      subject: 'Auto approved after recovery',
      body: 'Should NOT count as human unchanged approval',
    })) as { status: string }
    expect(autoProp.status).toBe('approved')

    await adm.action('setPolicy', {
      market: marketRef,
      channel: 'email',
      kind: 'rehab_veto_only',
      trustLevel: 'veto_15m',
      vetoMinutes: 15,
      dailyCap: 20,
    })
    const vetoOnlyProp = (await caller.action('proposeTouch', {
      lead: rehabLead.id,
      channel: 'email',
      kind: 'rehab_veto_only',
      subject: 'Veto expired',
      body: 'Should NOT count as human unchanged approval',
    })) as { proposalId: string }
    await adm.triggers.fire('vetoWindowExpired', vetoOnlyProp.proposalId)
    await adm.triggers.settle()

    // One human decision on rehabProp (approved unchanged)
    await ae.action('decideProposal', { proposal: rehabProp.proposalId, decision: 'approve' })

    const stats = (await caller.action('getPolicyStats', { market: marketRef })) as {
      windowDays: number
      policies: { channel: string; kind: string; approvedUnchanged: number; approvedEdited: number; rejected: number }[]
      sends: number
      bounces: number
      unsubscribes: number
    }
    expect(stats.policies).toContainEqual({
      channel: 'email',
      kind: 'rehab_cold',
      approvedUnchanged: 1,
      approvedEdited: 0,
      rejected: 0,
    })
    // veto-expired proposal must NOT appear as a human decision
    expect(stats.policies.find((p) => p.kind === 'rehab_veto_only')).toBeUndefined()
    expect(stats.sends).toBe(2)
    expect(stats.bounces).toBe(1)
  })

  it('[S26] [S27] enforces separate dossierReaders grant, contact isolation, sensitive history masking, strict atomic addAccountFacts, decideProposal null subject/edited immutability and full account+leads dossier erasure', async () => {
    const adm = admin()
    const ae = manager()
    const emp = employee()
    const caller = callerApp()
    const now = new Date().toISOString()

    // Grant write/caller + reader access WITHOUT dossierReaders -> getLeadDossier must be refused!
    await adm.action('grantApps', {
      callers: [TEST_APPS.caller.id],
      readers: [TEST_APPS.caller.id],
      dossierReaders: [],
    })

    const acct = (await ae.action('upsertAccount', {
      name: 'Isolation Corp',
      domain: 'isolation-corp.io',
    })) as { id: string }

    // Invalid date 2026-02-31T10:00:00Z rejects the entire batch before writing anything
    await expect(
      caller.action('addAccountFacts', {
        account: acct.id,
        facts: [
          {
            kind: 'specific',
            text: 'Valid fact that must NOT be persisted',
            sourceUrl: 'https://isolation-corp.io/about',
            confidence: 0.9,
            collectedBy: 'signals-places',
            collectedAt: now,
          },
          {
            kind: 'specific',
            text: 'Impossible calendar date',
            sourceUrl: 'https://isolation-corp.io/blog',
            confidence: 0.8,
            collectedBy: 'signals-places',
            collectedAt: '2026-02-31T10:00:00Z',
          },
        ],
      }),
    ).rejects.toThrow(/valid ISO date-time/i)
    expect(await adm.collection('dossierFacts').list({ where: { subjectKey: `account:${acct.id}` } })).toHaveLength(0)
    expect((await ae.collection('accounts').get(acct.id))?.dossierReadyAt ?? null).toBeNull()

    // Omitting collectedAt lets the holder stamp it; retrying the same batch adds 0 duplicates
    const batch = [
      {
        kind: 'firmographic',
        text: 'Operates 4 logistics hubs across Northern Europe.',
        sourceUrl: 'https://isolation-corp.io/locations',
        confidence: 0.95,
        collectedBy: 'signals-places',
      },
    ]
    const firstAdd = (await caller.action('addAccountFacts', { account: acct.id, facts: batch })) as { added: number }
    expect(firstAdd.added).toBe(1)
    const retryAdd = (await caller.action('addAccountFacts', { account: acct.id, facts: batch })) as { added: number }
    expect(retryAdd.added).toBe(0)

    // Sensitive fields stay masked in history
    const [storedAcctFact] = await adm.collection('dossierFacts').list({ where: { subjectKey: `account:${acct.id}` } })
    const factHistory = await adm.collection('dossierFacts').history(storedAcctFact!.id)
    expect(JSON.stringify(factHistory)).not.toContain('Operates 4 logistics hubs')
    expect(JSON.stringify(factHistory)).not.toContain('https://isolation-corp.io/locations')
    expect(JSON.stringify(factHistory)).toContain('[sensitive]')

    // Two contacts at the SAME company (inbound basis) with their own personal dossier facts
    const leadA = (await ae.action('ingestLead', {
      email: 'alice@isolation-corp.io',
      name: 'Alice Isolation',
      basis: 'inbound',
      dossier: [
        {
          kind: 'owner',
          text: 'Alice-only personal note about her previous role.',
          sourceUrl: 'https://isolation-corp.io/team/alice',
          confidence: 0.9,
          collectedBy: 'signals-llm',
          collectedAt: now,
        },
      ],
    })) as { id: string }
    const leadB = (await ae.action('ingestLead', {
      email: 'bob@isolation-corp.io',
      name: 'Bob Isolation',
      basis: 'inbound',
      dossier: [
        {
          kind: 'owner',
          text: 'Bob-only personal note that must NEVER appear on Alice dossier.',
          sourceUrl: 'https://isolation-corp.io/team/bob',
          confidence: 0.92,
          collectedBy: 'signals-llm',
          collectedAt: now,
        },
      ],
    })) as { id: string }

    // App with only write grants (no dossierReaders) is refused by getLeadDossier
    await expect(caller.action('getLeadDossier', { lead: leadA.id })).rejects.toThrow(/not allowed/i)

    // Plain member sees zero dossier facts
    expect(await emp.collection('dossierFacts').list({ where: { subjectKey: `lead:${leadA.id}` } }).catch(() => [])).toHaveLength(0)

    // Granting dossierReaders allows getLeadDossier, and lead A NEVER sees lead B's facts
    await adm.action('grantApps', {
      callers: [TEST_APPS.caller.id],
      readers: [TEST_APPS.caller.id],
      dossierReaders: [TEST_APPS.caller.id],
    })
    const aliceDossier = (await caller.action('getLeadDossier', { lead: leadA.id })) as {
      id: string
      facts: { text: string }[]
    }
    expect(aliceDossier.facts.map((f) => f.text)).toContain('Alice-only personal note about her previous role.')
    expect(aliceDossier.facts.map((f) => f.text)).toContain('Operates 4 logistics hubs across Northern Europe.')
    expect(aliceDossier.facts.map((f) => f.text)).not.toContain('Bob-only personal note that must NEVER appear on Alice dossier.')

    // decideProposal with explicit subject: null preserves subject; edited approval cannot be reset by retry
    const propNull = (await caller.action('proposeTouch', {
      lead: leadA.id,
      channel: 'email',
      kind: 'null_subject_check',
      subject: 'Keep This Subject',
      body: 'Original body text',
    })) as { proposalId: string }
    const approvedNull = (await ae.action('decideProposal', {
      proposal: propNull.proposalId,
      decision: 'approve',
      subject: null,
    })) as { proposal: { subject: string | null; edited: boolean; status: string } }
    expect(approvedNull.proposal.status).toBe('approved')
    expect(approvedNull.proposal.subject).toBe('Keep This Subject')
    expect(approvedNull.proposal.edited).toBe(false)

    const propEdit = (await caller.action('proposeTouch', {
      lead: leadA.id,
      channel: 'email',
      kind: 'edit_retry_check',
      subject: 'Before Edit',
      body: 'Body before edit',
    })) as { proposalId: string }
    const approvedEdited = (await ae.action('decideProposal', {
      proposal: propEdit.proposalId,
      decision: 'approve',
      subject: 'After Edit',
    })) as { proposal: { edited: boolean; subject: string } }
    expect(approvedEdited.proposal.edited).toBe(true)
    // Retrying decideProposal on already-approved proposal is refused and edited stays true
    await expect(
      ae.action('decideProposal', { proposal: propEdit.proposalId, decision: 'approve' }),
    ).rejects.toThrow()
    expect((await ae.collection('proposals').get(propEdit.proposalId))?.edited).toBe(true)

    // Erasing the ACCOUNT erases account facts AND both leads' facts completely
    const erasedAll = (await adm.action('eraseDossier', { account: acct.id })) as { erased: number }
    expect(erasedAll.erased).toBe(3)
    expect(await adm.collection('dossierFacts').list({ where: { subjectKey: `account:${acct.id}` } })).toHaveLength(0)
    expect(await adm.collection('dossierFacts').list({ where: { subjectKey: `lead:${leadA.id}` } })).toHaveLength(0)
    expect(await adm.collection('dossierFacts').list({ where: { subjectKey: `lead:${leadB.id}` } })).toHaveLength(0)
    expect(await adm.collection('dossierFacts').list({ where: { accountSubjectKey: `account:${acct.id}` }, deleted: true })).toHaveLength(0)
  })

  it('prevents direct proposal transition/update bypasses and fails closed with market_unavailable when market is missing or unreadable (Findings 1 & 2)', async () => {
    const adm = admin()
    const ae = manager()
    const caller = callerApp()
    const marketUuid = '22222222-3333-4444-8555-666666666666'

    await adm.action('grantApps', { callers: [TEST_APPS.caller.id], readers: [TEST_APPS.caller.id], dossierReaders: [] })

    // Missing market on cold email -> fails CLOSED with market_unavailable (no consent fallback task)
    const noMarketLead = (await caller.action('ingestLead', {
      email: 'nomarket@closed-fail.io',
      name: 'No Market Lead',
      basis: 'opt_out',
    })) as { id: string }
    const noMarketProp = (await caller.action('proposeTouch', {
      lead: noMarketLead.id,
      channel: 'email',
      kind: 'cold_closed_check',
      subject: 'Should fail closed',
      body: 'No market ref attached',
    })) as { proposalId: string; status: string; reason: string | null }
    expect(noMarketProp.status).toBe('blocked')
    expect(noMarketProp.reason).toContain('market_unavailable')
    const noMarketAllProps = await ae.collection('proposals').list({ where: { lead: noMarketLead.id } })
    expect(noMarketAllProps.filter((p) => p.kind === 'consent_fallback')).toHaveLength(0)

    // Start with a readable opt_out market
    const readableMarkets = await fakeHolder(
      'market@1',
      {
        records: [{ id: marketUuid, code: 'UNREAD', name: 'Readable Then Locked', language: 'en', contactBasis: 'opt_out' }],
      },
      adm,
    )
    const marketRef = readableMarkets.refs[0]!

    await adm.action('setPolicy', {
      market: marketRef,
      channel: 'email',
      kind: 'veto_unreadable_check',
      trustLevel: 'veto_15m',
      vetoMinutes: 15,
      dailyCap: 20,
    })

    const lead = (await caller.action('ingestLead', {
      email: 'alex@unreadable-market.io',
      name: 'Alex Locked',
      market: marketRef,
      basis: 'opt_out',
    })) as { id: string }

    const pendingManual = (await caller.action('proposeTouch', {
      lead: lead.id,
      channel: 'email',
      kind: 'manual_guard_check',
      subject: 'Pending before consent flip',
      body: 'Body text',
    })) as { proposalId: string; status: string }
    expect(pendingManual.status).toBe('pending')

    const approvedBeforeFlip = (await caller.action('proposeTouch', {
      lead: lead.id,
      channel: 'email',
      kind: 'manual_guard_check',
      subject: 'Approved before market becomes unreadable',
      body: 'Body text 2',
    })) as { proposalId: string; status: string }
    await ae.action('decideProposal', { proposal: approvedBeforeFlip.proposalId, decision: 'approve' })

    const vetoBeforeUnreadable = (await caller.action('proposeTouch', {
      lead: lead.id,
      channel: 'email',
      kind: 'veto_unreadable_check',
      subject: 'Veto before market becomes unreadable',
      body: 'Body text 3',
    })) as { proposalId: string; status: string }
    expect(vetoBeforeUnreadable.status).toBe('pending')

    // Flip market to consent_required: rep CANNOT bypass via direct collection transition/update
    await fakeHolder(
      'market@1',
      {
        records: [{ id: marketUuid, code: 'UNREAD', name: 'Readable Then Locked', language: 'en', contactBasis: 'consent_required' }],
      },
      adm,
    )
    await expect(ae.collection('proposals').transition(pendingManual.proposalId, 'approveProposal')).rejects.toThrow()
    await expect(ae.collection('proposals').update(pendingManual.proposalId, { status: 'approved' })).rejects.toThrow()
    await expect(
      ae.action('decideProposal', { proposal: pendingManual.proposalId, decision: 'approve' }),
    ).rejects.toThrow(/consent_required/i)
    expect((await ae.collection('proposals').get(pendingManual.proposalId))?.status).toBe('blocked')

    await expect(ae.collection('proposals').transition(approvedBeforeFlip.proposalId, 'markExecuted')).rejects.toThrow()
    await expect(ae.collection('proposals').update(approvedBeforeFlip.proposalId, { status: 'executed' })).rejects.toThrow()

    // Now make the market unreadable (`readable: false`): veto timer, proposalStatus & markProposalExecuted ALL fail closed!
    await fakeHolder(
      'market@1',
      {
        records: [
          { id: marketUuid, code: 'UNREAD', name: 'Readable Then Locked', language: 'en', contactBasis: 'opt_out', readable: false },
        ],
      },
      adm,
    )

    await adm.triggers.fire('vetoWindowExpired', vetoBeforeUnreadable.proposalId)
    await adm.triggers.settle()
    const vetoAfter = await ae.collection('proposals').get(vetoBeforeUnreadable.proposalId)
    expect(vetoAfter?.status).toBe('blocked')
    expect(vetoAfter?.blockReason).toContain('market_unavailable')

    const statusUnreadable = (await caller.action('getProposalStatus', {
      proposalId: approvedBeforeFlip.proposalId,
    })) as { status: string; reason: string | null }
    expect(statusUnreadable.status).toBe('blocked')
    expect(statusUnreadable.reason).toContain('market_unavailable')

    const execUnreadable = (await caller.action('markProposalExecuted', {
      proposal: approvedBeforeFlip.proposalId,
    })) as { executed: boolean; blocked: boolean; reason: string | null }
    expect(execUnreadable.executed).toBe(false)
    expect(execUnreadable.blocked).toBe(true)
    expect(execUnreadable.reason).toContain('market_unavailable')
  })

  it('enforces policy dailyCap in getProposalStatus and markProposalExecuted by send/execution day (Finding 3)', async () => {
    const adm = admin()
    const ae = manager()
    const caller = callerApp()
    const DAY_MS = 86_400_000

    await adm.action('grantApps', { callers: [TEST_APPS.caller.id], readers: [TEST_APPS.caller.id], dossierReaders: [] })

    const markets = await fakeHolder(
      'market@1',
      {
        records: [
          { code: 'CAP-NORM', name: 'Cap Normal Market', language: 'en', contactBasis: 'opt_out' },
        ],
      },
      adm,
    )
    const normMarket = markets.refs[0]!

    // 1. Policy dailyCap = 2 (not in rehab): 1 sent touch today + 1 executed proposal today -> 3rd approved returns blocked (daily_cap)
    await adm.action('setPolicy', {
      market: normMarket,
      channel: 'email',
      kind: 'cap_check',
      trustLevel: 'manual',
      dailyCap: 2,
    })
    const normLead = (await caller.action('ingestLead', {
      email: 'cap@norm-cap-test.io',
      name: 'Cap Norm',
      market: normMarket,
      basis: 'opt_out',
    })) as { id: string }

    // Yesterday's sent touch must NOT count toward today's cap
    await caller.action('logTouch', {
      lead: normLead.id,
      channel: 'email',
      direction: 'outbound',
      kind: 'sent',
      summary: 'Sent yesterday',
      occurredAt: new Date(Date.now() - DAY_MS).toISOString(),
    })

    const pExec = (await caller.action('proposeTouch', {
      lead: normLead.id,
      channel: 'email',
      kind: 'cap_check',
      subject: 'First email',
      body: 'Body 1',
    })) as { proposalId: string }
    const pCheck = (await caller.action('proposeTouch', {
      lead: normLead.id,
      channel: 'email',
      kind: 'cap_check',
      subject: 'Third email',
      body: 'Body 3',
    })) as { proposalId: string }
    await ae.action('decideProposal', { proposal: pExec.proposalId, decision: 'approve' })
    await ae.action('decideProposal', { proposal: pCheck.proposalId, decision: 'approve' })

    // 1 sent touch today (count = 1 < 2) -> still approved
    await caller.action('logTouch', {
      lead: normLead.id,
      channel: 'email',
      direction: 'outbound',
      kind: 'sent',
      summary: 'Sent today #1',
      occurredAt: new Date().toISOString(),
    })
    const beforeCap = (await caller.action('getProposalStatus', { proposalId: pCheck.proposalId })) as {
      status: string
    }
    expect(beforeCap.status).toBe('approved')

    // Mark pExec executed today (count = 1 sent touch + 1 executed proposal = 2 >= 2) -> pCheck returns blocked (daily_cap)
    const exec1 = (await caller.action('markProposalExecuted', { proposal: pExec.proposalId })) as {
      executed: boolean
    }
    expect(exec1.executed).toBe(true)

    const atCap = (await caller.action('getProposalStatus', { proposalId: pCheck.proposalId })) as {
      status: string
      reason: string | null
    }
    expect(atCap.status).toBe('blocked')
    expect(atCap.reason).toContain('daily_cap')
  })

  it('enforces daily cap (both rehab cap and policy dailyCap) in getProposalStatus and markProposalExecuted by send/execution day (Finding 3)', async () => {
    const adm = admin()
    const ae = manager()
    const caller = callerApp()
    const DAY_MS = 86_400_000

    await adm.action('grantApps', { callers: [TEST_APPS.caller.id], readers: [TEST_APPS.caller.id], dossierReaders: [] })

    const markets = await fakeHolder(
      'market@1',
      {
        records: [
          { code: 'CAP-REHAB', name: 'Cap Rehab Market', language: 'en', contactBasis: 'opt_out' },
        ],
      },
      adm,
    )
    const rehabMarket = markets.refs[0]!

    // 2. Rehab cap = 10/day overrides configured dailyCap = 100
    await adm.action('setPolicy', {
      market: rehabMarket,
      channel: 'email',
      kind: 'rehab_cap_check',
      trustLevel: 'auto',
      dailyCap: 100,
    })
    const [rehabLead, bounceLead] = (await Promise.all([
      caller.action('ingestLead', {
        email: 'send@rehab-cap-test.io',
        name: 'Rehab Cap Sender',
        market: rehabMarket,
        basis: 'opt_out',
      }),
      caller.action('ingestLead', {
        email: 'bounce@rehab-cap-bounce.io',
        name: 'Rehab Cap Bounce',
        market: rehabMarket,
        basis: 'opt_out',
      }),
    ])) as [{ id: string }, { id: string }]

    // Trigger rehab using touches from 2 days ago (so today starts at 0 sends!)
    const twoDaysAgoMs = Date.now() - 2 * DAY_MS
    await Promise.all([
      logSends(caller, rehabLead.id, 20, twoDaysAgoMs, 'Historical send'),
      caller.action('logTouch', {
        lead: bounceLead.id,
        channel: 'email',
        direction: 'inbound',
        kind: 'bounced',
        summary: '550 hard bounce',
        occurredAt: new Date(twoDaysAgoMs + 30_000).toISOString(),
      }),
    ])
    await adm.triggers.fire('rehabDailySweep')
    await adm.triggers.settle()

    // Human approves an email proposal during rehab
    const rehabProp = (await caller.action('proposeTouch', {
      lead: rehabLead.id,
      channel: 'email',
      kind: 'rehab_cap_check',
      subject: 'Manual email in rehab',
      body: 'Body during rehab',
    })) as { proposalId: string; status: string }
    expect(rehabProp.status).toBe('pending')
    await ae.action('decideProposal', { proposal: rehabProp.proposalId, decision: 'approve' })

    // Log 9 sent touches today -> under rehab cap (10) -> still approved
    const todayBaseMs = Date.now() - 60_000
    await logSends(caller, rehabLead.id, 9, todayBaseMs, 'Rehab send today')
    const atNine = (await caller.action('getProposalStatus', { proposalId: rehabProp.proposalId })) as {
      status: string
    }
    expect(atNine.status).toBe('approved')

    // 10th sent touch today -> hits rehab cap (10/day) -> getProposalStatus returns blocked (daily_cap)
    await caller.action('logTouch', {
      lead: rehabLead.id,
      channel: 'email',
      direction: 'outbound',
      kind: 'sent',
      summary: 'Rehab send today #10',
      occurredAt: new Date(todayBaseMs + 10_000).toISOString(),
    })
    const atTen = (await caller.action('getProposalStatus', { proposalId: rehabProp.proposalId })) as {
      status: string
      reason: string | null
    }
    expect(atTen.status).toBe('blocked')
    expect(atTen.reason).toContain('daily_cap')
  })

  it('updates pending veto deadlines when the veto window changes and cancels their timers when the policy turns manual (Finding 6)', async () => {
    const adm = admin()
    const ae = manager()
    const caller = callerApp()

    await adm.action('grantApps', { callers: [TEST_APPS.caller.id], readers: [TEST_APPS.caller.id], dossierReaders: [] })

    const markets = await fakeHolder(
      'market@1',
      {
        records: [{ code: 'EDIT-REHAB', name: 'Edit During Rehab Market', language: 'en', contactBasis: 'opt_out' }],
      },
      adm,
    )
    const marketRef = markets.refs[0]!

    // 1. Veto duration change reschedules pending veto proposal & policy -> manual cancels it (Finding 6)
    await adm.action('setPolicy', {
      market: marketRef,
      channel: 'email',
      kind: 'veto_reschedule',
      trustLevel: 'veto_15m',
      vetoMinutes: 15,
      dailyCap: 30,
    })
    const lead = (await caller.action('ingestLead', {
      email: 'veto@rehab-edit-test.io',
      name: 'Veto Reschedule Lead',
      market: marketRef,
      basis: 'opt_out',
    })) as { id: string }

    const vProp = (await caller.action('proposeTouch', {
      lead: lead.id,
      channel: 'email',
      kind: 'veto_reschedule',
      subject: 'Initial 15m veto',
      body: 'Body veto',
    })) as { proposalId: string; status: string }
    const beforeChange = await ae.collection('proposals').get(vProp.proposalId)
    expect(beforeChange?.vetoMinutes).toBe(15)
    expect(beforeChange?.vetoDeadline).toBeTruthy()

    // Admin widens veto duration from 15m to 180m -> pending proposal deadline recomputed & timer rescheduled
    await adm.action('setPolicy', {
      market: marketRef,
      channel: 'email',
      kind: 'veto_reschedule',
      trustLevel: 'veto_15m',
      vetoMinutes: 180,
      dailyCap: 30,
    })
    const afterWiden = await ae.collection('proposals').get(vProp.proposalId)
    expect(afterWiden?.vetoMinutes).toBe(180)
    expect(Date.parse(afterWiden!.vetoDeadline!)).toBeGreaterThan(Date.parse(beforeChange!.vetoDeadline!) + 160 * 60_000)

    // Admin switches policy to manual -> clears vetoDeadline and cancels timer so firing does NOT approve
    await adm.action('setPolicy', {
      market: marketRef,
      channel: 'email',
      kind: 'veto_reschedule',
      trustLevel: 'manual',
      dailyCap: 30,
    })
    const afterManual = await ae.collection('proposals').get(vProp.proposalId)
    expect(afterManual?.vetoDeadline ?? null).toBeNull()
    const firedCancelled = await adm.triggers.fire('vetoWindowExpired', vProp.proposalId)
    expect(firedCancelled.runId).toBeNull()
    await adm.triggers.settle()
    expect((await ae.collection('proposals').get(vProp.proposalId))?.status).toBe('pending')
  })

  it('keeps configured policy untouched during rehab, never clears rehab on policy edit, serializes concurrent evaluations, and updates/cancels pending veto timers (Findings 4 & 6)', async () => {
    const adm = admin()
    const ae = manager()
    const caller = callerApp()
    const DAY_MS = 86_400_000

    await adm.action('grantApps', { callers: [TEST_APPS.caller.id], readers: [TEST_APPS.caller.id], dossierReaders: [] })

    const markets = await fakeHolder(
      'market@1',
      {
        records: [{ code: 'EDIT-REHAB', name: 'Edit During Rehab Market', language: 'en', contactBasis: 'opt_out' }],
      },
      adm,
    )
    const marketRef = markets.refs[0]!
    const marketKey = marketRef.split(':').pop()!

    // 2. Rehab entry pulls pending veto proposals back to manual and cancels their timers
    const [lead, bounceLead] = (await Promise.all([
      caller.action('ingestLead', {
        email: 'veto@rehab-edit-test.io',
        name: 'Veto Reschedule Lead',
        market: marketRef,
        basis: 'opt_out',
      }),
      caller.action('ingestLead', {
        email: 'bounce@rehab-edit-bounce.io',
        name: 'Edit Bounce',
        market: marketRef,
        basis: 'opt_out',
      }),
      adm.action('setPolicy', {
        market: marketRef,
        channel: 'email',
        kind: 'veto_reschedule',
        trustLevel: 'veto_15m',
        vetoMinutes: 30,
        dailyCap: 40,
      }),
    ])) as [{ id: string }, { id: string }, unknown]
    const vPropRehab = (await caller.action('proposeTouch', {
      lead: lead.id,
      channel: 'email',
      kind: 'veto_reschedule',
      subject: 'Pending veto when rehab hits',
      body: 'Should be pulled back to manual',
    })) as { proposalId: string }
    expect((await ae.collection('proposals').get(vPropRehab.proposalId))?.vetoDeadline).toBeTruthy()

    const twoDaysAgoMs = Date.now() - 2 * DAY_MS
    await logSends(caller, lead.id, 20, twoDaysAgoMs, 'Pre-rehab send')
    // Race a bounce logTouch and daily sweep concurrently (serialized via expectedVersion)
    await Promise.all([
      caller.action('logTouch', {
        lead: bounceLead.id,
        channel: 'email',
        direction: 'inbound',
        kind: 'bounced',
        summary: '550 bounce triggering rehab',
        occurredAt: new Date(twoDaysAgoMs + 30_000).toISOString(),
      }),
      adm.triggers.fire('rehabDailySweep'),
    ])
    await adm.triggers.settle()

    const [rehabActive] = await adm.collection('rehabStates').list({ where: { marketKey, channel: 'email' } })
    expect(rehabActive?.inRehab).toBe(true)

    // Pending veto proposal had its deadline cleared and timer cancelled
    const vPropAfterRehab = await ae.collection('proposals').get(vPropRehab.proposalId)
    expect(vPropAfterRehab?.vetoDeadline ?? null).toBeNull()
    expect((await adm.triggers.fire('vetoWindowExpired', vPropRehab.proposalId)).runId).toBeNull()
    expect((await ae.collection('proposals').get(vPropRehab.proposalId))?.status).toBe('pending')

    // 3. Editing policy during rehab updates configured policy WITHOUT clearing rehab (Finding 4)
    await adm.action('setPolicy', {
      market: marketRef,
      channel: 'email',
      kind: 'veto_reschedule',
      trustLevel: 'auto',
      dailyCap: 60,
    })
    const [rehabStillActive] = await adm.collection('rehabStates').list({ where: { marketKey, channel: 'email' } })
    expect(rehabStillActive?.inRehab).toBe(true)
    const [editedPolicy] = await adm
      .collection('policies')
      .list({ where: { marketKey, channel: 'email', kind: 'veto_reschedule' } })
    expect(editedPolicy?.trustLevel).toBe('auto')
    expect(editedPolicy?.dailyCap).toBe(60)

    // While still in rehab, proposals still queue as manual (pending), NOT auto-approved
    const duringRehabProp = (await caller.action('proposeTouch', {
      lead: lead.id,
      channel: 'email',
      kind: 'veto_reschedule',
      subject: 'Still in rehab after policy edit',
      body: 'Must stay pending',
    })) as { status: string }
    expect(duringRehabProp.status).toBe('pending')

    // After 30 clean sends, rehab ends and the edited configured policy (`auto` / 60) takes effect immediately
    const postRehabBaseMs = Date.parse(rehabStillActive!.rehabSince!) + 1_000
    await logSends(caller, lead.id, 29, postRehabBaseMs, 'Clean send')
    await caller.action('logTouch', {
      lead: lead.id,
      channel: 'email',
      direction: 'outbound',
      kind: 'sent',
      summary: 'Clean send 30',
      occurredAt: new Date(postRehabBaseMs + 29_000).toISOString(),
    })
    await adm.triggers.settle()

    const [rehabDone] = await adm.collection('rehabStates').list({ where: { marketKey, channel: 'email' } })
    expect(rehabDone?.inRehab).toBe(false)
    const afterRecoveryProp = (await caller.action('proposeTouch', {
      lead: lead.id,
      channel: 'email',
      kind: 'veto_reschedule',
      subject: 'After recovery uses newly edited auto policy',
      body: 'Should auto-approve',
    })) as { status: string }
    expect(afterRecoveryProp.status).toBe('approved')
  })

  it('releases activeDomainClaim in the same write/transition on close/suppress and reconciles stale claims in daily sweep (Finding 5)', async () => {
    const adm = admin()
    const ae = manager()
    const caller = callerApp()

    await adm.action('grantApps', { callers: [TEST_APPS.caller.id], readers: [TEST_APPS.caller.id], dossierReaders: [] })

    const markets = await fakeHolder(
      'market@1',
      { records: [{ code: 'CLAIM', name: 'Claim Market', language: 'en', contactBasis: 'opt_out' }] },
      adm,
    )
    const marketRef = markets.refs[0]!

    // 1. negative_reply releases activeDomainClaim in the same transition (before triggers settle!)
    const negLead = (await caller.action('ingestLead', {
      email: 'alice@atomic-claim-neg.io',
      name: 'Alice Neg',
      market: marketRef,
      basis: 'opt_out',
    })) as { id: string }
    expect((await ae.collection('leads').get(negLead.id))?.activeDomainClaim).toBe('atomic-claim-neg.io')

    await caller.action('logTouch', {
      lead: negLead.id,
      channel: 'email',
      direction: 'inbound',
      kind: 'negative_reply',
      summary: 'No thanks',
    })
    // Checked BEFORE triggers.settle()!
    const negAfter = await ae.collection('leads').get(negLead.id)
    expect(negAfter?.status).toBe('closed')
    expect(negAfter?.activeDomainClaim ?? null).toBeNull()

    // 2. Direct closeLead transition with data releases activeDomainClaim atomically; without data, daily sweep reconciles it
    const directLead = (await caller.action('ingestLead', {
      email: 'bob@stale-claim-sweep.io',
      name: 'Bob Stale',
      market: marketRef,
      basis: 'opt_out',
    })) as { id: string }
    expect((await ae.collection('leads').get(directLead.id))?.activeDomainClaim).toBe('stale-claim-sweep.io')

    // Direct transition without data leaves activeDomainClaim until cleanup/reconcile runs
    await ae.collection('leads').transition(directLead.id, 'closeLead')
    await adm.triggers.fire('rehabDailySweep')
    await adm.triggers.settle()
    const afterSweep = await ae.collection('leads').get(directLead.id)
    expect(afterSweep?.status).toBe('closed')
    expect(afterSweep?.activeDomainClaim ?? null).toBeNull()

    // A new lead for that domain can now be ingested cleanly (no stale unique constraint collision)
    const reIngested = (await caller.action('ingestLead', {
      email: 'carol@stale-claim-sweep.io',
      name: 'Carol Fresh',
      market: marketRef,
      basis: 'opt_out',
    })) as { id: string; created: boolean }
    expect(reIngested.created).toBe(true)
  })

  it('[S38] logs deal notes and next steps via deal@1.log (logDeal), setting earliest nextStep and recording dealActivities', async () => {
    const adm = admin()
    const ae = manager()

    const acc = (await ae.action('upsertAccount', {
      name: 'Helios Bio',
      domain: 'helios-bio.example',
    })) as { id: string }

    const deal = (await ae.action('openDeal', {
      account: acc.id,
      title: 'Helios Bio Platform Rollout',
      amount: 85_000,
      currency: 'EUR',
    })) as { id: string }

    // Log note + multiple nextSteps using a deal@1 ref; earliest due date becomes the deal's nextStep.
    const res1 = (await ae.action('logDeal', {
      deal: `deal@1:pipeline-test:${deal.id}`,
      note: 'CFO confirmed Q1 budget; security questionnaire requested.',
      nextSteps: [
        { text: 'Send mutual rollout plan', due: '2026-12-22' },
        { text: 'Complete SOC2 questionnaire', due: '2026-12-15' },
        { text: 'Introduce solutions architect' },
      ],
      source: { kind: 'meet_coach', ref: 'coach-session-01' },
    })) as { logged: boolean }
    expect(res1).toEqual({ logged: true })

    const updatedDeal = await ae.collection('deals').get(deal.id)
    expect(updatedDeal?.nextStep).toBe('Complete SOC2 questionnaire')
    expect(updatedDeal?.nextStepDue).toBe('2026-12-15')

    const activitiesAfter1 = await ae.collection('dealActivities').list({ where: { deal: deal.id } })
    expect(activitiesAfter1).toHaveLength(1)
    expect(activitiesAfter1[0]?.account).toBe(acc.id)
    expect(activitiesAfter1[0]?.actor).toBe(TEST_PEOPLE.manager.id)
    expect(activitiesAfter1[0]?.sourceKind).toBe('meet_coach')
    expect(activitiesAfter1[0]?.sourceRef).toBe('coach-session-01')
    expect(activitiesAfter1[0]?.nextStep).toBe('Complete SOC2 questionnaire')
    expect(activitiesAfter1[0]?.nextStepDue).toBe('2026-12-15')
    expect(activitiesAfter1[0]?.note).toContain('CFO confirmed Q1 budget; security questionnaire requested.')
    expect(activitiesAfter1[0]?.note).toContain('- Send mutual rollout plan (2026-12-22)')
    expect(activitiesAfter1[0]?.note).toContain('- Introduce solutions architect')

    // Note-only log appends an activity and preserves the existing nextStep on the deal.
    const res2 = (await ae.action('logDeal', {
      deal: deal.id,
      note: 'Security questionnaire delivered by email.',
    })) as { logged: boolean }
    expect(res2).toEqual({ logged: true })

    const afterNoteOnly = await ae.collection('deals').get(deal.id)
    expect(afterNoteOnly?.nextStep).toBe('Complete SOC2 questionnaire')
    expect(afterNoteOnly?.nextStepDue).toBe('2026-12-15')

    // NextSteps-only log by workspace admin updates nextStep (clearing due when omitted) and records an activity.
    const res3 = (await adm.action('logDeal', {
      deal: deal.id,
      nextSteps: [{ text: 'Final redlines review with legal' }],
      source: { kind: 'meet' },
    })) as { logged: boolean }
    expect(res3).toEqual({ logged: true })

    const afterStepsOnly = await adm.collection('deals').get(deal.id)
    expect(afterStepsOnly?.nextStep).toBe('Final redlines review with legal')
    expect(afterStepsOnly?.nextStepDue ?? null).toBeNull()

    const allActivities = await ae.collection('dealActivities').list({ where: { deal: deal.id } })
    expect(allActivities).toHaveLength(3)
    expect(allActivities.some((a) => a.note === '- Final redlines review with legal' && a.sourceKind === 'meet')).toBe(true)
  })

  it('[S39] refuses unauthorized callers, app callers and invalid inputs on logDeal and hides dealActivities from non-reps', async () => {
    const adm = admin()
    const ae = manager()
    const emp = employee()
    const caller = callerApp()

    // Ensure caller app is in callers so we prove deal@1.log still refuses app-as-itself callers.
    await adm.action('grantApps', {
      callers: [TEST_APPS.caller.id],
      readers: [TEST_APPS.caller.id],
      dossierReaders: [],
    })

    const acc = (await ae.action('upsertAccount', {
      name: 'Kestrel Guard',
      domain: 'kestrel-guard.example',
    })) as { id: string }

    const deal = (await ae.action('openDeal', {
      account: acc.id,
      title: 'Kestrel Guard Expansion',
      amount: 42_000,
      currency: 'EUR',
    })) as { id: string }

    // Employee without rep role cannot log on the deal.
    await expect(
      emp.action('logDeal', {
        deal: deal.id,
        note: 'Unauthorized note',
      }),
    ).rejects.toThrow()

    // App acting as itself cannot call logDeal (deal@1.log has no apps: true).
    await expect(
      caller.action('logDeal', {
        deal: deal.id,
        note: 'App-identity note should be refused',
      }),
    ).rejects.toThrow()

    // Invalid inputs are refused cleanly.
    await expect(ae.action('logDeal', { deal: deal.id })).rejects.toThrow()
    await expect(ae.action('logDeal', { deal: deal.id, nextSteps: [] })).rejects.toThrow()
    await expect(ae.action('logDeal', { deal: deal.id, note: '   ' })).rejects.toThrow()
    await expect(
      ae.action('logDeal', { deal: deal.id, nextSteps: [{ text: 'Bad date', due: '2026-02-31' }] }),
    ).rejects.toThrow()
    await expect(
      ae.action('logDeal', {
        deal: deal.id,
        nextSteps: Array.from({ length: 11 }, (_, i) => ({ text: `Extra ${i + 1}` })),
      }),
    ).rejects.toThrow()
    await expect(
      ae.action('logDeal', { deal: '00000000-0000-0000-0000-000000000000', note: 'Missing deal' }),
    ).rejects.toThrow()

    // Nothing was written to dealActivities by any refused call.
    const none = await ae.collection('dealActivities').list({ where: { deal: deal.id } })
    expect(none).toHaveLength(0)

    // After a valid log, an employee without rep role still sees zero dealActivities.
    await ae.action('logDeal', { deal: deal.id, note: 'Rep-only activity' })
    const empSeen = await emp.collection('dealActivities').list({ where: { deal: deal.id } })
    expect(empSeen).toHaveLength(0)
  })
})
