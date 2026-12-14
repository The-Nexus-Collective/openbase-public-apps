import { fakeHolder } from '@openbase/app-sdk/testing'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { buildCrmActivityPayload, recordCrmActivity } from '../server/crm'
import type { Ctx, DocumentRecord } from '../server/model'
import type { Placement } from '../shared/types'
import { as, client, email, people, samplePdf, send, settle, signature, SITE, siteSettings, tokenOf, upload, visitor } from './helpers'

const ACT_UUID = '55555555-5555-4555-8555-555555555201'
const DEAL_REF_A = 'deal@2:11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222221'
const ORG_REF_A = 'organization@1:11111111-1111-4111-8111-111111111111:33333333-3333-4333-8333-333333333331'

type SubjectRow = {
  id: string
  title: string
  state: string
  status: string
  signerCount: number
  signedCount: number
  sentAt: string | null
  completedAt: string | null
  owner: string
}
type SubjectPage = { items: SubjectRow[]; next: string | null }
type ReadDoc = {
  document: { id: string; title: string; status: string; subject: string | null; sentAt: string | null; completedAt: string | null }
  signers: Array<{ id: string }>
}
type GuestView = { fields: Array<{ id: string }> }

const colleague = as('colleague')
const employee = as('employee')

const cleanups: Array<() => Promise<unknown>> = []
let pdfDriveId = ''
let templateId = ''

async function installActivityFake(forbid = false) {
  const activity = await fakeHolder(
    'activity@1',
    {
      name: 'OpenCRM',
      answers: {
        record: forbid
          ? { error: { status: 403, message: 'OpenSignature is not granted caller access in OpenCRM' } }
          : { result: { id: ACT_UUID, created: true } },
      },
    },
    client,
  )
  cleanups.push(() => activity.remove())
  return activity
}

async function createFastDoc(extra: Record<string, unknown> = {}): Promise<string> {
  const { id } = await client.action<{ id: string }>('createDocument', {
    drive: pdfDriveId,
    title: 'CRM Agreement',
    language: 'en',
    ...extra,
  })
  return id
}

async function sendFromCrmTemplate(title: string, subject?: string): Promise<{ id: string; signerId: string }> {
  const { id } = await client.action<{ id: string }>('sendFromTemplate', {
    template: templateId,
    title,
    signers: [{ role: 'Customer', name: 'Ada Lovelace', address: email() }],
    ...(subject ? { subject } : {}),
  })
  await settle()
  const doc = await client.action<ReadDoc>('readDocument', { document: id })
  return { id, signerId: doc.signers[0]!.id }
}

async function completeGuest(id: string, signerId: string): Promise<void> {
  const token = await tokenOf(id, signerId)
  const g = await visitor.action<GuestView>('signing', { token })
  await visitor.action('sign', { token, values: { [g.fields[0]!.id]: signature }, consent: true })
  await settle()
}

async function failedMoves(since: string) {
  const runs = await client.triggers.runs({ trigger: 'documentMoved', limit: 50 })
  return runs.filter((r) => r.createdAt >= since && r.status === 'failed').map((r) => r.error)
}

beforeAll(async () => {
  await siteSettings()
  pdfDriveId = await upload(client, await samplePdf(1))
  templateId = await createFastDoc({ kind: 'template', title: 'CRM MSA Template' })
  const { signers } = await client.action<{ signers: Array<{ id: string }> }>('setSigners', {
    document: templateId,
    signers: [{ role: 'Customer' }],
  })
  const fields: Placement[] = [
    { signer: signers[0]!.id, type: 'signature', page: 1, x: 0.1, y: 0.75, w: 0.3, h: 0.07, required: true },
  ]
  await client.action('saveFields', { document: templateId, fields })
  await client.action('updateDocument', { document: templateId, public: true })

  // Warm up the workspace signing certificate once so individual tests stay fast (< 1 s).
  await sendFromCrmTemplate('Warmup cert')
})

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!
    await fn().catch(() => null)
  }
})

describe('OpenCRM subject linking and requestsForSubject', () => {
  it('[S46] links requests to deal@2 and organization@1, lists newest first with paging and enforces read access', async () => {
    const d1 = await createFastDoc({ title: 'First MSA', subject: DEAL_REF_A })
    await client.action('setSigners', { document: d1, signers: [{ name: 'Ada', address: email() }] })

    const d2 = (await client.action<{ id: string }>('createFromTemplate', {
      template: templateId,
      title: 'Second SOW',
      signers: [{ name: 'Grace', address: email() }],
      subject: DEAL_REF_A,
    })).id
    await client.action('updateDocument', { document: d2, viewers: [people.colleague.id] })

    const { id: d3 } = await sendFromCrmTemplate('Third Order Form', DEAL_REF_A)

    const orgDoc = await createFastDoc({ title: 'Org NDA' })
    await client.action('updateDocument', { document: orgDoc, subject: ORG_REF_A })

    expect((await client.action<ReadDoc>('readDocument', { document: d3 })).document.subject).toBe(DEAL_REF_A)
    expect((await client.action<ReadDoc>('readDocument', { document: orgDoc })).document.subject).toBe(ORG_REF_A)

    const page1 = await client.action<SubjectPage>('requestsForSubject', { subject: DEAL_REF_A, limit: 2 })
    expect(page1.items.map((i) => i.id)).toEqual([d3, d2])
    expect(page1.items[0]).toMatchObject({
      title: 'Third Order Form',
      state: 'sent',
      signerCount: 1,
      signedCount: 0,
      owner: people.admin.id,
    })
    expect(page1.items[0]!.sentAt).toBeTruthy()
    expect(page1.items[0]!.completedAt).toBeNull()
    expect(page1.next).toBeTruthy()

    const page2 = await client.action<SubjectPage>('requestsForSubject', { subject: DEAL_REF_A, limit: 2, cursor: page1.next! })
    expect(page2.items.map((i) => i.id)).toEqual([d1])
    expect(page2.items[0]).toMatchObject({ title: 'First MSA', state: 'draft', signerCount: 1, signedCount: 0 })
    expect(page2.next).toBeNull()

    const orgPage = await client.action<SubjectPage>('requestsForSubject', { subject: ORG_REF_A })
    expect(orgPage.items.map((i) => i.id)).toEqual([orgDoc])

    // Access control: colleague sees only the shared document; unrelated employee sees none; visitor is refused.
    const colleaguePage = await colleague.action<SubjectPage>('requestsForSubject', { subject: DEAL_REF_A })
    expect(colleaguePage.items.map((i) => i.id)).toEqual([d2])

    const employeePage = await employee.action<SubjectPage>('requestsForSubject', { subject: DEAL_REF_A })
    expect(employeePage.items).toEqual([])

    await expect(visitor.action('requestsForSubject', { subject: DEAL_REF_A })).rejects.toMatchObject({ status: expect.any(Number) })
  })

  it('[S47] refuses malformed or unsupported subject refs and subjects on templates', async () => {
    const badSubjects = [
      'person@1:11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222',
      'deal@1:11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222',
      'deal@2:not-a-uuid:still-bad',
      'plain-string',
    ]
    for (const bad of badSubjects) {
      await expect(client.action('requestsForSubject', { subject: bad })).rejects.toMatchObject({ status: 422 })
      await expect(client.action('createDocument', { drive: pdfDriveId, title: 'Bad', subject: bad })).rejects.toMatchObject({ status: 422 })
    }
    await expect(
      client.action('createFromTemplate', { template: templateId, signers: [{ name: 'Ada', address: email() }], subject: badSubjects[0] }),
    ).rejects.toMatchObject({ status: 422 })
    await expect(
      client.action('sendFromTemplate', { template: templateId, signers: [{ role: 'Customer', name: 'Ada', address: email() }], subject: badSubjects[1] }),
    ).rejects.toMatchObject({ status: 422 })

    const draftId = await createFastDoc({ title: 'Draft to update' })
    await expect(client.action('updateDocument', { document: draftId, subject: badSubjects[2] })).rejects.toMatchObject({ status: 422 })

    // Templates never carry a CRM subject.
    await expect(client.action('createDocument', { drive: pdfDriveId, kind: 'template', title: 'Bad template', subject: DEAL_REF_A })).rejects.toMatchObject({ status: 422 })
    await expect(client.action('updateDocument', { document: templateId, subject: DEAL_REF_A })).rejects.toMatchObject({ status: 422 })
  })
})

describe('OpenCRM activity@1 timeline writes', () => {
  it('[S48] writes no activity@1 call for requests without a subject', async () => {
    const activity = await installActivityFake()
    await sendFromCrmTemplate('Standalone Doc')
    expect(await activity.calls()).toHaveLength(0)
  })

  it('[S48] writes activity@1 entries on sent and completed for a deal@2 subject', async () => {
    const activity = await installActivityFake()
    const draftId = await createFastDoc({ title: 'Enterprise MSA', subject: DEAL_REF_A })
    const { signers } = await client.action<{ signers: Array<{ id: string }> }>('setSigners', {
      document: draftId,
      signers: [{ name: 'Ada Lovelace', address: email() }],
    })
    await client.action('saveFields', {
      document: draftId,
      fields: [{ signer: signers[0]!.id, type: 'signature', page: 1, x: 0.1, y: 0.75, w: 0.3, h: 0.07, required: true }],
    })
    await send(draftId)

    const afterSend = (await activity.calls()).filter((c) => c.action === 'record')
    expect(afterSend).toHaveLength(1)
    const sentDoc = (await client.action<ReadDoc>('readDocument', { document: draftId })).document
    expect(afterSend[0]!.input).toEqual({
      kind: 'signature',
      title: 'Enterprise MSA',
      direction: 'outbound',
      occurredAt: sentDoc.sentAt,
      deal: DEAL_REF_A,
      sourceUrl: `${SITE}/documents/${draftId}`,
      externalId: `signature:${draftId}:sent`,
    })

    await completeGuest(draftId, signers[0]!.id)
    const doneDoc = (await client.action<ReadDoc>('readDocument', { document: draftId })).document
    expect(doneDoc.status).toBe('completed')

    const afterComplete = (await activity.calls()).filter((c) => c.action === 'record')
    expect(afterComplete).toHaveLength(2)
    expect(afterComplete[1]!.input).toEqual({
      kind: 'signature',
      title: 'Enterprise MSA',
      occurredAt: doneDoc.completedAt,
      deal: DEAL_REF_A,
      sourceUrl: `${SITE}/documents/${draftId}`,
      externalId: `signature:${draftId}:completed`,
    })
  })

  it('[S48] writes activity@1 entries on sent and completed for an organization@1 subject', async () => {
    const activity = await installActivityFake()
    const { id } = await sendFromCrmTemplate('Org DPA', ORG_REF_A)

    const calls = (await activity.calls()).filter((c) => c.action === 'record')
    expect(calls).toHaveLength(1)
    expect(calls[0]!.input).toMatchObject({
      kind: 'signature',
      title: 'Org DPA',
      direction: 'outbound',
      organization: ORG_REF_A,
      sourceUrl: `${SITE}/documents/${id}`,
      externalId: `signature:${id}:sent`,
    })
    expect((calls[0]!.input as Record<string, unknown>).deal).toBeUndefined()

    const sent = (await client.action<ReadDoc>('readDocument', { document: id })).document
    const completedAt = new Date().toISOString()
    const { payload } = buildCrmActivityPayload(
      { id, title: sent.title, sentAt: sent.sentAt ?? undefined, completedAt, updatedAt: completedAt },
      { ref: ORG_REF_A, kind: 'organization' },
      'completed',
      `${SITE}/documents/${id}`,
    )
    expect(payload).toEqual({
      kind: 'signature',
      title: 'Org DPA',
      occurredAt: completedAt,
      organization: ORG_REF_A,
      sourceUrl: `${SITE}/documents/${id}`,
      externalId: `signature:${id}:completed`,
    })
  })

  it('[S48] keeps activity@1 retries idempotent with deterministic payload and idempotency key', async () => {
    const doc = {
      id: '99999999-9999-4999-8999-999999999999',
      title: 'Org DPA',
      subject: ORG_REF_A,
      sentAt: '2026-12-09T10:00:00.000Z',
      completedAt: '2026-12-09T10:05:00.000Z',
      updatedAt: '2026-12-09T10:05:00.000Z',
    } as DocumentRecord
    const seen: Array<{ input: Record<string, unknown>; idempotencyKey?: string }> = []
    const store = new Map<string, { status: 'ok'; result: Record<string, unknown> }>()
    const mockCtx = {
      db: { collection: () => ({ list: async () => [{ scope: 'site', siteUrl: SITE }] }) },
      formats: {
        call: async (_format: string, _action: string, input: Record<string, unknown>, options?: { idempotencyKey?: string }) => {
          const key = options?.idempotencyKey ?? ''
          if (store.has(key)) return store.get(key)!
          seen.push({ input, idempotencyKey: options?.idempotencyKey })
          const res = { status: 'ok' as const, result: { id: ACT_UUID, created: true } }
          store.set(key, res)
          return res
        },
      },
    } as unknown as Ctx

    await recordCrmActivity(mockCtx, doc, 'sent')
    await recordCrmActivity(mockCtx, doc, 'sent')
    await recordCrmActivity(mockCtx, doc, 'completed')
    await recordCrmActivity(mockCtx, doc, 'completed')
    expect(seen).toHaveLength(2)
    expect(seen[0]!.idempotencyKey).toBe(`signature:${doc.id}:sent`)
    expect(seen[1]!.idempotencyKey).toBe(`signature:${doc.id}:completed`)
    expect(buildCrmActivityPayload(doc, { ref: ORG_REF_A, kind: 'organization' }, 'sent', `${SITE}/documents/${doc.id}`)).toEqual(
      buildCrmActivityPayload(doc, { ref: ORG_REF_A, kind: 'organization' }, 'sent', `${SITE}/documents/${doc.id}`),
    )
  })

  it('[S49] succeeds silently when OpenCRM is not installed', async () => {
    const since = new Date().toISOString()
    const { id } = await sendFromCrmTemplate('Without OpenCRM', DEAL_REF_A)
    expect((await client.action<ReadDoc>('readDocument', { document: id })).document.status).toBe('sent')
    expect(await failedMoves(since)).toEqual([])
  })

  it('[S49] succeeds silently when OpenCRM refuses activity@1.record with forbidden', async () => {
    const activity = await installActivityFake(true)
    const since = new Date().toISOString()
    const { id } = await sendFromCrmTemplate('Caller Not Granted', DEAL_REF_A)
    expect((await activity.calls()).filter((c) => c.action === 'record')).toHaveLength(1)
    expect((await client.action<ReadDoc>('readDocument', { document: id })).document.status).toBe('sent')
    expect(await failedMoves(since)).toEqual([])
  })
})
