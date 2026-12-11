import { createTestClient, fakeHolder, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import app from '../openbase.app'
import { reconcileLeadChanges, reconcileLegacyRefs } from '../server/crm-reconcile'
import type { Ctx } from '../server/sourcing-pipeline'
import { PIPELINE_CRM_REQUIRED_HINT } from '../shared/crm-hints'

beforeAll(async () => {
  await createTestClient(app, { as: 'admin' }).assignRole('analyst', TEST_PEOPLE.manager.id)
})

const admin = () => createTestClient(app, { as: 'admin' })
const analyst = () => createTestClient(app, { as: 'manager' })
const employee = () => createTestClient(app, { as: 'employee' })

const cleanups: Array<() => Promise<unknown>> = []

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!
    await fn().catch(() => null)
  }
})

describe('OpenCRM & Pipeline v2 contract migration (reconcile, surfaces, no-holder hints)', () => {
  it('[S20] reconciles legacy account@1/lead@1 stored refs in resumable batches, catches up lead@2 changes, and serves record:organization@1 & record:person@1', async () => {
    const adm = admin()
    const ana = analyst()

    const legacyAcc1 = 'account@1:11111111-1111-4111-8111-111111111111:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
    const legacyAcc2 = 'account@1:11111111-1111-4111-8111-111111111111:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'
    const legacyAccUnmoved = 'account@1:11111111-1111-4111-8111-111111111111:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa9'
    const legacyLead1 = 'lead@1:11111111-1111-4111-8111-111111111111:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'

    const orgUuid = '99999999-9999-4999-8999-999999999901'
    const personUuid = '99999999-9999-4999-8999-999999999903'
    const taUuid = '99999999-9999-4999-8999-999999999904'
    const leadV2Uuid = '99999999-9999-4999-8999-999999999906'

    // 1. Resumable batch reconciliation across tamCandidates, sourcedPeople and dossierRefreshes via legacyAccount/legacyLead.
    type Row = Record<string, unknown> & { id: string }
    const stores = {
      tamCandidates: [
        { id: 'tam-1', accountRef: legacyAcc1, leadRef: legacyLead1 },
        { id: 'tam-2', accountRef: legacyAcc2, leadRef: null },
        { id: 'tam-unmoved', accountRef: legacyAccUnmoved, leadRef: null },
      ] as Row[],
      sourcedPeople: [{ id: 'sp-1', accountRef: legacyAcc1, leadRef: legacyLead1 }] as Row[],
      dossierRefreshes: [{ id: 'dr-1', accountRef: legacyAcc1, leadRef: legacyLead1 }] as Row[],
      crmSyncState: [] as Row[],
    }

    const legacyWhereCalls: Array<{ format: string; where?: Record<string, string> }> = []
    const mockReconcileCtx = {
      formats: {
        list: async (format: string, q?: { where?: Record<string, string>; limit?: number }) => {
          legacyWhereCalls.push({ format, where: q?.where })
          if (format === 'target-account@1') {
            if (!q?.where) return { items: [{ ref: 'target-account@1:p:ta1' }], next: null }
            if (q.where.legacyAccount === legacyAcc1) {
              return { items: [{ ref: 'target-account@1:p:ta1', organization: 'organization@1:c:o1' }], next: null }
            }
            if (q.where.legacyAccount === legacyAcc2) {
              return { items: [{ ref: 'target-account@1:p:ta2', organization: 'organization@1:c:o2' }], next: null }
            }
            return { items: [], next: null }
          }
          if (format === 'lead@2') {
            if (!q?.where) return { items: [{ ref: 'lead@2:p:l1' }], next: null }
            if (q.where.legacyLead === legacyLead1) {
              return {
                items: [
                  {
                    ref: 'lead@2:p:l1',
                    person: 'person@1:c:p1',
                    organization: 'organization@1:c:o1',
                    targetAccount: 'target-account@1:p:ta1',
                  },
                ],
                next: null,
              }
            }
            return { items: [], next: null }
          }
          return { items: [], next: null }
        },
        changes: async () => ({ items: [], cursor: 'cur-init', more: false }),
      },
      db: {
        collection: (name: string) => {
          const rows = (stores as Record<string, Row[]>)[name] ?? []
          return {
            window: async () => ({ items: rows.map((r) => ({ ...r })), hasAfter: false, after: null }),
            list: async () => rows.map((r) => ({ ...r })),
            insert: async (data: Record<string, unknown>) => {
              const row: Row = { id: `${name}-${rows.length + 1}`, ...data }
              rows.push(row)
              return { ...row }
            },
            update: async (id: string, patch: Record<string, unknown>) => {
              const row = rows.find((r) => r.id === id)!
              Object.assign(row, patch)
              return { ...row }
            },
          }
        },
      },
    } as unknown as Ctx

    // First batch (batchSize: 2) maps 2 rows and reports hasMore: true.
    const batch1 = await reconcileLegacyRefs(mockReconcileCtx, { batchSize: 2 })
    expect(batch1.holderMissing).toBe(false)
    expect(batch1.mapped).toEqual({ tamCandidates: 2, sourcedPeople: 0, dossierRefreshes: 0 })
    expect(batch1.hasMore).toBe(true)

    // Second batch finishes remaining rows (2 mapped + 1 unmoved kept for retry).
    const batch2 = await reconcileLegacyRefs(mockReconcileCtx, { batchSize: 10 })
    expect(batch2.holderMissing).toBe(false)
    expect(batch2.mapped).toEqual({ tamCandidates: 0, sourcedPeople: 1, dossierRefreshes: 1 })
    expect(batch2.unmapped).toEqual({ tamCandidates: 1, sourcedPeople: 0, dossierRefreshes: 0 })
    expect(batch2.hasMore).toBe(false)

    expect(stores.tamCandidates[0]).toMatchObject({
      organizationRef: 'organization@1:c:o1',
      personRef: 'person@1:c:p1',
      targetAccountRef: 'target-account@1:p:ta1',
      leadV2Ref: 'lead@2:p:l1',
    })
    expect(stores.tamCandidates[1]).toMatchObject({
      organizationRef: 'organization@1:c:o2',
      targetAccountRef: 'target-account@1:p:ta2',
    })
    expect(stores.sourcedPeople[0]).toMatchObject({
      organizationRef: 'organization@1:c:o1',
      personRef: 'person@1:c:p1',
      targetAccountRef: 'target-account@1:p:ta1',
      leadV2Ref: 'lead@2:p:l1',
    })
    expect(stores.dossierRefreshes[0]).toMatchObject({
      organizationRef: 'organization@1:c:o1',
      personRef: 'person@1:c:p1',
      targetAccountRef: 'target-account@1:p:ta1',
      leadV2Ref: 'lead@2:p:l1',
    })
    expect(legacyWhereCalls.some((c) => c.format === 'target-account@1' && c.where?.legacyAccount === legacyAcc1)).toBe(true)
    expect(legacyWhereCalls.some((c) => c.format === 'lead@2' && c.where?.legacyLead === legacyLead1)).toBe(true)

    // 2. End-to-end integration: reconcileCrmRefs action, dailyCrmReconcile trigger, and record:organization@1 / record:person@1 surfaces.
    const orgs = await fakeHolder(
      'organization@1',
      {
        records: [{ id: orgUuid, name: 'Legacy Nordic AS', domain: 'legacynordic.no' }],
        answers: { upsert: { result: { id: orgUuid, created: false } } },
      },
      adm,
    )
    cleanups.push(() => orgs.remove())
    const people = await fakeHolder(
      'person@1',
      {
        records: [{ id: personUuid, name: 'Astrid Holm', email: 'astrid@legacynordic.no', organization: orgs.refs[0]! }],
      },
      adm,
    )
    cleanups.push(() => people.remove())
    const targetAccounts = await fakeHolder(
      'target-account@1',
      {
        records: [{ id: taUuid, organization: orgs.refs[0]!, outboundStatus: 'signaled', legacyAccount: legacyAcc1 }],
        answers: {
          upsert: { result: { id: taUuid, created: false } },
          signal: { result: { id: taUuid, intentScore: 40 } },
        },
      },
      adm,
    )
    cleanups.push(() => targetAccounts.remove())
    const leads = await fakeHolder(
      'lead@2',
      {
        records: [
          {
            id: leadV2Uuid,
            person: people.refs[0]!,
            organization: orgs.refs[0]!,
            targetAccount: targetAccounts.refs[0]!,
            email: 'astrid@legacynordic.no',
            stage: 'new',
            suppression: 'active',
            legacyLead: legacyLead1,
          },
        ],
        answers: {
          ingest: {
            result: {
              id: leadV2Uuid,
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
    cleanups.push(() => leads.remove())

    const recAction = (await ana.action('reconcileCrmRefs', { batchSize: 10 })) as {
      holderMissing: boolean
      hasMore: boolean
    }
    expect(recAction.holderMissing).toBe(false)
    expect(recAction.hasMore).toBe(false)

    await adm.triggers.fire('dailyCrmReconcile')
    await adm.triggers.settle()
    const syncRows = await adm.collection('crmSyncState').list({ limit: 1 })
    expect(syncRows).toHaveLength(1)
    expect(syncRows[0]!.lastReconciledAt).toBeTruthy()

    const queued = (await ana.action('queueTamAccounts', {
      companyName: 'Legacy Nordic AS',
      domain: 'legacynordic.no',
      tier: 'tier_1',
      championName: 'Astrid Holm',
      championEmail: 'astrid@legacynordic.no',
    })) as { candidate: { id: string } }
    await adm.ai.script(
      [
        {
          text: JSON.stringify({
            industry: 'Maritime',
            employeeCount: 180,
            fundingStage: 'Series A',
            techStack: 'Postgres',
            icpFitScore: 88,
            dossierSummary: 'Nordic maritime operator expanding telemetry.',
          }),
        },
      ],
      { reset: true },
    )
    await ana.action('enrichCandidate', { candidateId: queued.candidate.id })

    const orgView = (await ana.action('accountSignalsView', { ref: orgs.refs[0] })) as {
      dossier: { companyName: string } | null
      events: Array<{ summary: string }>
    }
    expect(orgView.dossier?.companyName).toBe('Legacy Nordic AS')
    expect(orgView.events.some((e) => e.summary.includes('maritime'))).toBe(true)

    const personView = (await ana.action('accountSignalsView', { ref: people.refs[0] })) as {
      dossier: { companyName: string } | null
      events: Array<{ summary: string }>
    }
    expect(personView.dossier?.companyName).toBe('Legacy Nordic AS')
    expect(personView.events.some((e) => e.summary.includes('maritime'))).toBe(true)

    // 3. `reconcileLeadChanges` advances cursor and catches up missed `dossierRequestedAt` entries.
    const savedCursors: Array<string | null> = []
    const timersSet: Array<{ trigger: string; key: string }> = []
    const changesCtx = {
      formats: {
        changes: async (_format: string, q?: { cursor?: string }) => ({
          items: q?.cursor
            ? []
            : [
                {
                  ref: 'lead@2:app:l-catchup',
                  format: 'lead@2',
                  state: 'new',
                  version: 3,
                  person: 'person@1:app:p1',
                  organization: 'organization@1:app:o1',
                  targetAccount: 'target-account@1:app:ta1',
                  email: 'catchup@nordic.no',
                  dossierRequestedAt: '2026-12-09T10:00:00.000Z',
                },
              ],
          cursor: 'cur-2',
          more: false,
        }),
        get: async (ref: string) => {
          if (ref === 'lead@2:app:l-catchup') {
            return {
              ref,
              format: 'lead@2',
              state: 'new',
              person: 'person@1:app:p1',
              organization: 'organization@1:app:o1',
              targetAccount: 'target-account@1:app:ta1',
              email: 'catchup@nordic.no',
              dossierRequestedAt: '2026-12-09T10:00:00.000Z',
            }
          }
          if (ref === 'organization@1:app:o1') {
            return { ref, format: 'organization@1', state: 'prospect', name: 'Nordic Co', domain: 'nordic.no', website: 'https://nordic.no' }
          }
          return null
        },
      },
      timers: {
        set: async (args: { trigger: string; key: string }) => {
          timersSet.push({ trigger: args.trigger, key: args.key })
        },
      },
      db: {
        collection: (name: string) => {
          if (name === 'crmSyncState') {
            return {
              list: async () => [],
              insert: async (data: { leadSyncCursor?: string | null }) => {
                savedCursors.push(data.leadSyncCursor ?? null)
                return { id: 'sync-1', scope: 'workspace', leadSyncCursor: data.leadSyncCursor ?? null }
              },
              update: async (_id: string, patch: { leadSyncCursor?: string | null }) => {
                savedCursors.push(patch.leadSyncCursor ?? null)
                return { id: 'sync-1', scope: 'workspace', leadSyncCursor: patch.leadSyncCursor ?? null }
              },
            }
          }
          if (name === 'dossierRefreshes') {
            return {
              list: async () => [],
              insert: async (data: Record<string, unknown>) => ({ id: 'dr-catchup', ...data }),
              update: async (id: string, patch: Record<string, unknown>) => ({ id, ...patch }),
            }
          }
          return { list: async () => [] }
        },
      },
    } as unknown as Ctx

    const handled = await reconcileLeadChanges(changesCtx)
    expect(handled).toBe(1)
    expect(timersSet).toHaveLength(1)
    expect(timersSet[0]!.trigger).toBe('dossierRefreshStep')
    expect(savedCursors).toContain('cur-2')
  })

  it('[S21] refuses reconcileCrmRefs to employees and returns a four-language Pipeline+OpenCRM hint without crashing when no holders exist', async () => {
    const adm = admin()
    const ana = analyst()
    const emp = employee()

    // Ensure no holders are installed for the CRM/outbound contracts.
    for (const contract of ['organization@1', 'person@1', 'target-account@1', 'lead@2']) {
      await adm.fakeHolders.remove(contract).catch(() => null)
    }

    // 1. Unauthorized employee cannot call reconcileCrmRefs.
    await expect(emp.action('reconcileCrmRefs', {})).rejects.toThrow()

    // 2. reconcileCrmRefs with no holder does not crash and returns the 4-language hint.
    const rec = (await ana.action('reconcileCrmRefs', {})) as {
      holderMissing: boolean
      hint?: Record<string, string>
    }
    expect(rec.holderMissing).toBe(true)
    expect(rec.hint).toEqual(PIPELINE_CRM_REQUIRED_HINT)
    for (const lang of ['en', 'de', 'pl', 'nb'] as const) {
      expect(rec.hint?.[lang]).toContain('Pipeline')
      expect(rec.hint?.[lang]).toContain('OpenCRM')
    }

    // 3. enrichCandidate with no holders does not crash, stays enriched (not promoted), and returns the 4-language hint.
    const queued = (await ana.action('queueTamAccounts', {
      companyName: 'No Holder Co',
      domain: 'no-holder.example',
      tier: 'tier_2',
      championName: 'Pat Nobody',
      championEmail: 'pat@no-holder.example',
    })) as { candidate: { id: string } }

    await adm.ai.script(
      [
        {
          text: JSON.stringify({
            industry: 'Software',
            employeeCount: 25,
            fundingStage: 'Seed',
            techStack: 'TypeScript',
            icpFitScore: 80,
            dossierSummary: 'Enriched without holders.',
          }),
        },
      ],
      { reset: true },
    )

    const enriched = (await ana.action('enrichCandidate', { candidateId: queued.candidate.id })) as {
      status: string
      targetAccountRef: string | null
      leadV2Ref: string | null
      holderMissing?: boolean
      hint?: Record<string, string>
    }
    expect(enriched.status).toBe('enriched')
    expect(enriched.targetAccountRef).toBeNull()
    expect(enriched.leadV2Ref).toBeNull()
    expect(enriched.holderMissing).toBe(true)
    expect(enriched.hint).toEqual(PIPELINE_CRM_REQUIRED_HINT)

    // 4. proposeSocialReply with no lead@2 holder does not crash and returns the 4-language hint.
    const evs = await adm.collection('signalEvents').list({ where: { domain: 'no-holder.example' }, limit: 1 })
    const prop = (await ana.action('proposeSocialReply', {
      signalEventId: evs[0]!.id,
      leadRef: 'lead@2:11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222',
      channel: 'social',
    })) as { status: string; proposalId: string | null; holderMissing?: boolean; hint?: Record<string, string> }
    expect(prop.status).toBe('queued_locally')
    expect(prop.proposalId).toBeNull()
    expect(prop.holderMissing).toBe(true)
    expect(prop.hint).toEqual(PIPELINE_CRM_REQUIRED_HINT)
  })
})
