import { OpenBaseError } from '@openbase/app-sdk/server'
import { createTestClient, fakeHolder, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import app from '../openbase.app'
import { runMoveToCrm } from '../server/bridge'

const admin = () => createTestClient(app, { as: 'admin' })
const manager = () => createTestClient(app, { as: 'manager' })
const employee = () => createTestClient(app, { as: 'employee' })

const ORG_UUID = '61111111-1111-4111-8111-111111111101'
const PERSON_UUID = '62222222-2222-4222-8222-222222222201'
const AFF_UUID = '63333333-3333-4333-8333-333333333301'
const DEAL_UUID = '64444444-4444-4444-8444-444444444401'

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

const cleanups: Array<() => Promise<void>> = []

async function installMoveCrmFakes(opts?: {
  failPersonUpsert?: boolean
  failDealMove?: boolean
  dealId?: string
  orgId?: string
  personId?: string
}) {
  const adm = admin()
  const orgId = opts?.orgId ?? ORG_UUID
  const personId = opts?.personId ?? PERSON_UUID
  const dealId = opts?.dealId ?? DEAL_UUID
  const org = await fakeHolder(
    'organization@1',
    {
      name: 'OpenCRM',
      answers: {
        upsert: { result: { id: orgId, created: true } },
        match: { result: { id: null, matchedBy: null } },
      },
    },
    adm,
  )
  const person = await fakeHolder(
    'person@1',
    {
      name: 'OpenCRM',
      answers: {
        upsert: opts?.failPersonUpsert
          ? { error: { status: 409, message: 'Ambiguous email conflict' } }
          : { result: { id: personId, created: true } },
        match: { result: { id: null, matchedBy: null } },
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
      answers: {
        pipelines: { result: DEFAULT_PIPELINES_ANSWER },
        open: { result: { id: dealId, pipeline: 'sales', stage: 'qualified' } },
        ...(opts?.failDealMove
          ? {}
          : { move: { result: { id: dealId, pipeline: 'sales', stage: 'lost', state: 'lost' } } }),
      },
    },
    adm,
  )
  const activity = await fakeHolder(
    'activity@1',
    {
      name: 'OpenCRM',
      answers: {
        record: { result: { id: '65555555-5555-4555-8555-555555555501', created: true } },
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
  const crm = await installMoveCrmFakes()
  await admin().action('moveToCrm', { dryRun: false })
  await crm.removeAll()
})

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!
    await fn().catch(() => null)
  }
})

describe('Pipeline moveToCrm data move & daily retry', () => {
  let seededAcctId = ''
  let seededLeadId = ''
  let seededOpenDealId = ''
  let seededConflictDealId = ''
  let seededRoomId = ''

  it('[S36] dryRun writes nothing and reports counts per kind plus conflicts', async () => {
    const adm = admin()
    const ae = manager()

    // Seed legacy data WITHOUT OpenCRM installed.
    const acct = (await ae.action('upsertAccount', {
      name: 'Nordic Freight',
      domain: 'nordic-freight.example',
      industry: 'Logistics',
      employeeRange: '50-200',
      country: 'NO',
    })) as { id: string }
    seededAcctId = acct.id

    const lead = (await ae.action('ingestLead', {
      email: 'astrid@nordic-freight.example',
      name: 'Astrid Lind',
      companyName: 'Nordic Freight',
      jobTitle: 'COO',
      basis: 'consent',
    })) as { id: string }
    seededLeadId = lead.id

    const openDeal = (await ae.action('openDeal', {
      account: acct.id,
      title: 'Nordic Fleet Rollout',
      amount: 15_000,
      currency: 'EUR',
    })) as { id: string }
    seededOpenDealId = openDeal.id

    const lostDeal = (await ae.action('openDeal', {
      account: acct.id,
      title: 'Nordic Legacy Pilot',
      amount: 5_000,
      currency: 'USD',
    })) as { id: string }
    await ae.action('advanceDealStage', {
      dealId: lostDeal.id,
      targetStage: 'lost',
      lostReason: 'Timing postponed',
    })

    const conflictDeal = (await ae.action('openDeal', {
      account: acct.id,
      title: 'Bad Currency Deal',
      amount: 900,
      currency: 'EUROCOIN',
    })) as { id: string }
    seededConflictDealId = conflictDeal.id

    const room = (await ae.action('createDealRoomLink', {
      deal: openDeal.id,
      headline: 'Nordic Room',
      brief: 'Evaluation plan',
    })) as { roomId: string }
    seededRoomId = room.roomId

    const crm = await installMoveCrmFakes()

    const dry = (await adm.action('moveToCrm', { dryRun: true })) as {
      dryRun: boolean
      pipeline: string
      counts: {
        account: { toMove: number }
        lead: { toMove: number }
        deal: { toMove: number; conflicts: number }
      }
      conflicts: Array<{ kind: string; oldId: string; reason: string }>
    }

    expect(dry.dryRun).toBe(true)
    expect(dry.pipeline).toBe('sales')
    expect(dry.counts.account.toMove).toBeGreaterThanOrEqual(1)
    expect(dry.counts.lead.toMove).toBeGreaterThanOrEqual(1)
    expect(dry.counts.deal.toMove).toBeGreaterThanOrEqual(3)
    expect(dry.conflicts.some((c) => c.kind === 'deal' && c.oldId === conflictDeal.id && c.reason === 'invalid_currency')).toBe(true)

    // Dry run must write NOTHING to crm_moves or OpenCRM write actions.
    expect(await adm.collection('crm_moves').list()).toHaveLength(0)
    expect((await crm.org.calls()).filter((c) => c.action === 'upsert')).toHaveLength(0)
    expect((await crm.person.calls()).filter((c) => c.action === 'upsert')).toHaveLength(0)
    expect((await crm.deal.calls()).filter((c) => c.action === 'open')).toHaveLength(0)
  })

  it('[S36] moves legacy accounts/leads/deals with stage & minor-unit mapping and records crm_moves', async () => {
    const adm = admin()
    const ae = manager()
    const crm = await installMoveCrmFakes()

    const step = (await adm.action('moveToCrm', { dryRun: false, batchSize: 5 })) as {
      dryRun: boolean
      counts: {
        account: { moved: number }
        lead: { moved: number }
        deal: { moved: number; conflicts: number }
      }
      conflicts: Array<{ kind: string; oldId: string; reason: string }>
    }
    expect(step.dryRun).toBe(false)
    expect(step.counts.account.moved).toBeGreaterThanOrEqual(1)
    expect(step.counts.lead.moved).toBeGreaterThanOrEqual(1)
    expect(step.counts.deal.moved).toBeGreaterThanOrEqual(2)
    expect(step.conflicts.some((c) => c.oldId === seededConflictDealId)).toBe(true)

    // Check minor units & lost-deal move call on deal@2.
    const dealCalls = await crm.deal.calls()
    const openCalls = dealCalls.filter((c) => c.action === 'open')
    expect(openCalls.some((c) => (c.input as Record<string, unknown>).amount === 1_500_000 && (c.input as Record<string, unknown>).currency === 'EUR')).toBe(true)
    const moveCalls = dealCalls.filter((c) => c.action === 'move')
    expect(moveCalls.some((c) => (c.input as Record<string, unknown>).stage === 'lost' && (c.input as Record<string, unknown>).lostReason === 'Timing postponed')).toBe(true)

    // Check durable crm_moves map and backfilled dealRef on Deal Room.
    const [acctMove] = await adm.collection('crm_moves').list({ where: { kind: 'account', oldId: seededAcctId }, limit: 1 })
    const [leadMove] = await adm.collection('crm_moves').list({ where: { kind: 'lead', oldId: seededLeadId }, limit: 1 })
    const [openDealMove] = await adm.collection('crm_moves').list({ where: { kind: 'deal', oldId: seededOpenDealId }, limit: 1 })
    const [conflictDealMove] = await adm.collection('crm_moves').list({ where: { kind: 'deal', oldId: seededConflictDealId }, limit: 1 })
    expect(acctMove?.status).toBe('moved')
    expect(leadMove?.status).toBe('moved')
    expect(openDealMove?.status).toBe('moved')
    expect(conflictDealMove?.status).toBe('conflict')
    expect((await ae.collection('dealRooms').get(seededRoomId))?.dealRef).toContain('deal@2:')
  })

  it('[S36] records partial failure in crm_moves and resumes cleanly on next batch', async () => {
    const adm = admin()
    const ae = manager()

    const l1 = (await ae.action('ingestLead', {
      email: 'resume-1@batch-move.example',
      name: 'Resume One',
      companyName: 'Batch Move Co',
      basis: 'consent',
    })) as { id: string }

    // Install OpenCRM with person@1.upsert failing first to simulate partial failure.
    const failingCrm = await installMoveCrmFakes({ failPersonUpsert: true })
    const partial = (await adm.action('moveToCrm', { dryRun: false, batchSize: 1 })) as {
      counts: { lead: { conflicts: number; moved: number } }
      hasMore: boolean
    }
    expect(partial.counts.lead.conflicts).toBe(1)
    expect(partial.hasMore).toBe(true)

    const [failedL1] = await adm.collection('crm_moves').list({ where: { kind: 'lead', oldId: l1.id }, limit: 1 })
    expect(failedL1?.status).toBe('conflict')
    expect(failedL1?.error).toBe('ambiguous_person')
    await failingCrm.removeAll()

    // Resume with healthy OpenCRM fakes — failed lead is retried first and moves cleanly.
    await installMoveCrmFakes({ failPersonUpsert: false })
    const resumed = (await adm.action('moveToCrm', { dryRun: false, batchSize: 1 })) as {
      counts: { lead: { moved: number } }
    }
    expect(resumed.counts.lead.moved).toBe(1)
    const [movedL1] = await adm.collection('crm_moves').list({ where: { kind: 'lead', oldId: l1.id }, limit: 1 })
    expect(movedL1?.status).toBe('moved')
  })

  it('[S36] continues unfinished moves via daily retry schedule without re-upserting moved rows', async () => {
    const adm = admin()
    const ae = manager()

    const l2 = (await ae.action('ingestLead', {
      email: 'resume-2@batch-move.example',
      name: 'Resume Two',
      basis: 'consent',
    })) as { id: string }

    const healthyCrm = await installMoveCrmFakes({ failPersonUpsert: false })
    const before = (await adm.action('crmStatus', {})) as {
      progress: { lead: { remaining: number } }
    }

    await adm.triggers.fire('crmMoveDailyRetry')
    await adm.triggers.settle()

    // Previously moved account must be skipped; new lead is moved by the daily schedule.
    const orgUpserts = (await healthyCrm.org.calls()).filter((c) => c.action === 'upsert')
    expect(orgUpserts.some((c) => (c.input as Record<string, unknown>).name === 'Nordic Freight')).toBe(false)

    const [m2] = await adm.collection('crm_moves').list({ where: { kind: 'lead', oldId: l2.id }, limit: 1 })
    expect(m2?.status).toBe('moved')

    const status = (await adm.action('crmStatus', {})) as {
      installed: boolean
      moveStarted: boolean
      progress: { lead: { moved: number; remaining: number } }
    }
    expect(status.installed).toBe(true)
    expect(status.moveStarted).toBe(true)
    expect(status.progress.lead.remaining).toBeLessThan(before.progress.lead.remaining)
  })

  it('[S37] refuses moveToCrm and hides crm_moves from non-admin users', async () => {
    const ae = manager()
    const emp = employee()
    await installMoveCrmFakes()

    await expect(ae.action('moveToCrm', { dryRun: true })).rejects.toThrow()
    await expect(emp.action('moveToCrm', { dryRun: false })).rejects.toThrow()
    expect(await ae.collection('crm_moves').list()).toEqual([])
    expect(await emp.collection('crm_moves').list()).toEqual([])
  })

  it('[S36] leaves leads pending when their account has not moved yet and links organization once the account moves', async () => {
    const adm = admin()
    const ae = manager()

    // Seed an older account + lead on it, then a newer account so batchSize:1 moves the newer account first.
    const olderAcct = (await ae.action('upsertAccount', {
      name: 'Older Wait Co',
      domain: 'older-wait.example',
    })) as { id: string }

    const waitingLead = (await ae.action('ingestLead', {
      email: 'waiter@older-wait.example',
      name: 'Waiter Lead',
      companyName: 'Older Wait Co',
      jobTitle: 'VP Ops',
      basis: 'consent',
    })) as { id: string }

    await new Promise((r) => setTimeout(r, 25))

    const newerAcct = (await ae.action('upsertAccount', {
      name: 'Newer First Co',
      domain: 'newer-first.example',
    })) as { id: string }

    const olderOrgUuid = '61111111-1111-4111-8111-111111111177'
    const crm = await installMoveCrmFakes({ orgId: olderOrgUuid })

    // Batch 1 (size 1): moves newerAcct, leaves olderAcct unmoved -> waitingLead must stay pending (not moved, not conflict).
    const batch1 = (await adm.action('moveToCrm', { dryRun: false, batchSize: 1 })) as {
      counts: {
        account: { moved: number }
        lead: { toMove: number; moved: number; failed: number; conflicts: number }
      }
      conflicts: Array<{ kind: string; oldId: string; reason: string }>
      hasMore: boolean
    }

    expect(batch1.counts.account.moved).toBe(1)
    expect(batch1.counts.lead.failed).toBe(0)
    expect(batch1.counts.lead.conflicts).toBe(0)
    expect(batch1.conflicts.some((c) => c.kind === 'lead' && c.oldId === waitingLead.id)).toBe(false)
    expect(batch1.hasMore).toBe(true)

    const [newerMove] = await adm.collection('crm_moves').list({ where: { kind: 'account', oldId: newerAcct.id }, limit: 1 })
    const [olderMove1] = await adm.collection('crm_moves').list({ where: { kind: 'account', oldId: olderAcct.id }, limit: 1 })
    const [leadMove1] = await adm.collection('crm_moves').list({ where: { kind: 'lead', oldId: waitingLead.id }, limit: 1 })
    expect(newerMove?.status).toBe('moved')
    expect(olderMove1).toBeUndefined()
    expect(leadMove1).toBeUndefined()
    expect((await ae.collection('leads').get(waitingLead.id))?.personRef ?? null).toBeNull()

    const status1 = (await adm.action('crmStatus', {})) as {
      progress: { lead: { remaining: number; failed: number; conflict: number } }
    }
    expect(status1.progress.lead.remaining).toBeGreaterThanOrEqual(1)
    expect(status1.progress.lead.failed).toBe(0)
    expect(status1.progress.lead.conflict).toBe(0)

    // Batch 2 (size 1): moves olderAcct and now moves waitingLead with its organization & affiliation.
    const batch2 = (await adm.action('moveToCrm', { dryRun: false, batchSize: 1 })) as {
      counts: { account: { moved: number }; lead: { moved: number } }
    }
    expect(batch2.counts.account.moved).toBe(1)
    expect(batch2.counts.lead.moved).toBe(1)

    const [leadMove2] = await adm.collection('crm_moves').list({ where: { kind: 'lead', oldId: waitingLead.id }, limit: 1 })
    expect(leadMove2?.status).toBe('moved')
    const updatedLead = await ae.collection('leads').get(waitingLead.id)
    expect(updatedLead?.organizationRef).toContain(olderOrgUuid)

    const [outboundLead] = await ae.collection('outboundLeads').list({ where: { contactEmail: 'waiter@older-wait.example' }, limit: 1 })
    expect(outboundLead?.organization).toContain(olderOrgUuid)

    const affCalls = (await crm.affiliation.calls()).filter((c) => c.action === 'link')
    expect(affCalls.some((c) => String((c.input as Record<string, unknown>).organization).includes(olderOrgUuid))).toBe(true)
  })

  it('[S36] persists dealRef immediately after open so a failed close or mid-save crash reuses it without duplicating deals', async () => {
    const adm = admin()
    const ae = manager()

    const acct = (await ae.action('upsertAccount', {
      name: 'Deal Crash Co',
      domain: 'deal-crash.example',
    })) as { id: string }

    const lostDeal = (await ae.action('openDeal', {
      account: acct.id,
      title: 'Crash Resilient Lost Deal',
      amount: 8_000,
      currency: 'EUR',
    })) as { id: string }
    await ae.action('advanceDealStage', {
      dealId: lostDeal.id,
      targetStage: 'lost',
      lostReason: 'Budget frozen',
    })

    // Run 1: deal@2.open succeeds, but deal@2.move fails (simulating failure after open before final save).
    const firstDealUuid = '64444444-4444-4444-8444-444444444488'
    const failingCrm = await installMoveCrmFakes({ dealId: firstDealUuid, failDealMove: true })
    await adm.action('moveToCrm', { dryRun: false, batchSize: 10 })

    const run1OpenCalls = (await failingCrm.deal.calls()).filter((c) => c.action === 'open')
    expect(run1OpenCalls).toHaveLength(1)

    const [afterRun1] = await adm.collection('crm_moves').list({ where: { kind: 'deal', oldId: lostDeal.id }, limit: 1 })
    expect(afterRun1?.newRef).toContain(firstDealUuid)
    expect(afterRun1?.status).not.toBe('moved')
    await failingCrm.removeAll()

    // Run 2: healthy deal@2 holder (returning a different ID if open were wrongly called again).
    const duplicateDealUuid = '64444444-4444-4444-8444-444444444499'
    const healthyCrm = await installMoveCrmFakes({ dealId: duplicateDealUuid, failDealMove: false })
    await adm.action('moveToCrm', { dryRun: false, batchSize: 10 })

    const run2DealCalls = await healthyCrm.deal.calls()
    // Must NOT call deal@2.open again for this deal — only finish closing the already-opened dealRef.
    // Deals refused in earlier tests retry under a new key, so only this deal's calls count.
    const thisDeal = (c: { input: unknown }) => (c.input as Record<string, unknown>).title === 'Crash Resilient Lost Deal' || String((c.input as Record<string, unknown>).deal ?? '').includes(firstDealUuid)
    expect(run2DealCalls.filter((c) => c.action === 'open' && thisDeal(c))).toHaveLength(0)
    const run2MoveCalls = run2DealCalls.filter((c) => c.action === 'move' && thisDeal(c))
    expect(run2MoveCalls).toHaveLength(1)
    expect(String((run2MoveCalls[0]!.input as Record<string, unknown>).deal)).toContain(firstDealUuid)
    expect((run2MoveCalls[0]!.input as Record<string, unknown>).stage).toBe('lost')
    expect((run2MoveCalls[0]!.input as Record<string, unknown>).lostReason).toBe('Budget frozen')

    const [afterRun2] = await adm.collection('crm_moves').list({ where: { kind: 'deal', oldId: lostDeal.id }, limit: 1 })
    expect(afterRun2?.status).toBe('moved')
    expect(afterRun2?.newRef).toContain(firstDealUuid)
    expect((await ae.collection('deals').get(lostDeal.id))?.dealRef).toContain(firstDealUuid)
  })

  it('[S36] uses deterministic open/close idempotency keys and creates exactly one deal across a crash between open and deal update', async () => {
    const dealId = 'legacy-deal-crash-1'
    const orgRef = 'organization@1:crm:61111111-1111-4111-8111-111111111111'
    const openedRef = 'deal@2:crm:64444444-4444-4444-8444-444444444477'

    const openCalls: Array<{ input: Record<string, unknown>; idempotencyKey?: string }> = []
    const moveCalls: Array<{ input: Record<string, unknown>; idempotencyKey?: string }> = []
    let failDealUpdateOnce = true

    const stores: Record<string, Array<Record<string, unknown>>> = {
      accounts: [{ id: 'acct-1', name: 'Crash Co', organizationRef: orgRef, createdAt: '2026-12-01T00:00:00Z' }],
      leads: [],
      deals: [
        {
          id: dealId,
          title: 'Crash Mid-Save Deal',
          account: 'acct-1',
          amount: 1200,
          currency: 'EUR',
          status: 'lost',
          lostReason: 'Timing',
          dealRef: null,
          organizationRef: orgRef,
          personRef: null,
          createdAt: '2026-12-01T00:00:00Z',
        },
      ],
      crm_moves: [
        {
          id: 'mv-acct-1',
          kind: 'account',
          oldId: 'acct-1',
          newRef: orgRef,
          secondaryRef: 'ta-1',
          status: 'moved',
          version: 1,
        },
      ],
      crmBridgeState: [{ id: 'st-1', scope: 'workspace', moveStarted: true, startedAt: '2026-12-01T00:00:00Z' }],
      integrations: [{ id: 'int-1', scope: 'workspace', readers: [] }],
      dealRooms: [],
      calls: [],
    }

    const mockCtx = {
      formats: {
        call: async (format: string, action: string, input: Record<string, unknown>, options?: { idempotencyKey?: string }) => {
          if (format === 'deal@2' && action === 'pipelines') {
            return { status: 'ok', result: DEFAULT_PIPELINES_ANSWER }
          }
          if (format === 'deal@2' && action === 'open') {
            openCalls.push({ input, idempotencyKey: options?.idempotencyKey })
            return { status: 'ok', result: { id: openedRef, pipeline: 'sales', stage: 'qualified' } }
          }
          if (format === 'deal@2' && action === 'move') {
            moveCalls.push({ input, idempotencyKey: options?.idempotencyKey })
            return { status: 'ok', result: { id: openedRef, pipeline: 'sales', stage: 'lost', state: 'lost' } }
          }
          return { status: 'none' }
        },
      },
      db: {
        collection: (name: string) => {
          const rows = stores[name] ?? []
          const match = (w?: Record<string, unknown>) =>
            rows.filter((r) => Object.entries(w ?? {}).every(([k, v]) => (r[k] ?? null) === v))
          return {
            list: async (q?: { where?: Record<string, unknown>; limit?: number }) => match(q?.where).slice(0, q?.limit ?? 200),
            window: async (q?: { where?: Record<string, unknown> }) => ({ items: match(q?.where), hasAfter: false, after: null }),
            insert: async (data: Record<string, unknown>) => {
              const row = { id: `${name}-${rows.length + 1}`, version: 1, ...data }
              rows.push(row)
              return row
            },
            update: async (id: string, patch: Record<string, unknown>) => {
              if (name === 'deals' && failDealUpdateOnce) {
                failDealUpdateOnce = false
                throw new OpenBaseError(503, 'unavailable', 'Simulated crash before saving deal')
              }
              const row = rows.find((r) => r.id === id)!
              Object.assign(row, patch, { version: ((row.version as number | undefined) ?? 1) + 1 })
              return row
            },
          }
        },
      },
    } as unknown as Parameters<typeof runMoveToCrm>[0]

    // First run crashes during deals.update after open + checkpoint save.
    const first = await runMoveToCrm(mockCtx, { dryRun: false, batchSize: 10 })
    expect(first.counts.deal.failed).toBe(1)
    expect(openCalls).toHaveLength(1)
    expect(openCalls[0]!.idempotencyKey).toBe(`move-deal-open:${dealId}`)
    expect(moveCalls[0]!.idempotencyKey).toBe(`move-deal-close:${dealId}`)
    expect(stores.crm_moves!.find((m) => m.kind === 'deal' && m.oldId === dealId)?.newRef).toBe(openedRef)

    // Rerun finishes cleanly without opening a second deal and uses the exact same deterministic close key.
    const second = await runMoveToCrm(mockCtx, { dryRun: false, batchSize: 10 })
    expect(second.counts.deal.moved).toBe(1)
    expect(openCalls).toHaveLength(1)
    expect(moveCalls).toHaveLength(2)
    expect(moveCalls[1]!.idempotencyKey).toBe(`move-deal-close:${dealId}`)
    expect(stores.crm_moves!.find((m) => m.kind === 'deal' && m.oldId === dealId)?.status).toBe('moved')
    expect(stores.deals![0]!.dealRef).toBe(openedRef)
  })
})
