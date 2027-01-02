import { beforeAll, describe, expect, it } from 'vitest'
import { advance, finishWaiting } from '../server/complete'
import type { Ctx } from '../server/model'
import { client, draft, email, samplePdf, send, settle, siteSettings } from './helpers'

type Row = Record<string, unknown> & { id: string }
type Timer = { trigger: string; key: string; at: Date; data: { document: string; tried: number } }

/** A workspace in memory with one document both signers signed, whose PDF cannot be read while `broken`. */
async function signedDocument() {
  const pdf = await samplePdf()
  const at = '2027-01-01T21:33:00.000Z'
  const store: Record<string, Row[]> = {
    documents: [{ id: 'd1', kind: 'document', status: 'sent', title: 'Amendment No. 1 — (1)', language: 'en', owner: 'o1', file: { id: 'f1', name: 'Amendment.pdf' }, signerCount: 2, sentAt: at }],
    signers: [1, 2].map((n) => ({ id: `s${n}`, document: 'd1', position: n, name: `Signer ${n}`, address: `s${n}@example.com`, status: 'signed', signedAt: at })),
    fields: [],
    keys: [],
    activities: [],
  }
  const state = { broken: true, timers: [] as Timer[] }
  const collection = (name: string) => {
    const rows = store[name]!
    const found = (where: Record<string, unknown> = {}) => rows.filter((r) => Object.entries(where).every(([k, v]) => r[k] === v))
    return {
      get: async (id: string) => rows.find((r) => r.id === id) ?? null,
      list: async ({ where }: { where?: Record<string, unknown> }) => found(where),
      count: async (where: Record<string, unknown>) => found(where).length,
      insert: async (data: Record<string, unknown>) => {
        const row = { id: `${name}-${rows.length}`, createdAt: at, ...data }
        rows.push(row)
        return row
      },
      transition: async (id: string, _name: string, { data }: { data: Record<string, unknown> }) => Object.assign(rows.find((r) => r.id === id)!, data, { status: 'completed' }),
    }
  }
  const ctx = {
    db: { collection },
    people: { get: async () => ({ id: 'o1', name: 'Owner' }) },
    timers: { set: async (t: Timer) => void state.timers.push(t) },
    files: {
      read: async () => {
        if (state.broken) throw new Error('The file store did not answer')
        return { bytes: pdf }
      },
      versions: async () => [],
      upload: async ({ field }: { field: string }) => ({ id: field }),
    },
  } as unknown as Ctx
  return { ctx, store, state }
}

const kinds = (rows: Row[]) => rows.map((a) => a.kind)

describe('finishing a document everyone signed', () => {
  it('[S53] a failed try is noted and the next one finishes the document', async () => {
    const { ctx, store, state } = await signedDocument()
    await advance(ctx, 'd1')
    expect(store.documents![0]!.status).toBe('sent')
    expect(store.activities).toMatchObject([{ kind: 'finish_failed', detail: 'The file store did not answer' }])
    state.broken = false
    const next = state.timers[0]!
    expect(next).toMatchObject({ trigger: 'finish', data: { document: 'd1', tried: 1 } })
    await advance(ctx, next.data.document, next.data.tried)
    expect(store.documents![0]).toMatchObject({ status: 'completed', signedCount: 2 })
    expect(kinds(store.activities!)).toEqual(['finish_failed', 'completed'])
  })

  it('a finished document is not finished a second time', async () => {
    const { ctx, store, state } = await signedDocument()
    state.broken = false
    await advance(ctx, 'd1')
    await advance(ctx, 'd1', 1)
    expect(kinds(store.activities!)).toEqual(['completed'])
  })

  it('the same reason is noted once, however often it is tried', async () => {
    const { ctx, store } = await signedDocument()
    await advance(ctx, 'd1', 3)
    await advance(ctx, 'd1', 3)
    expect(kinds(store.activities!)).toEqual(['finish_failed'])
  })

  it('the hourly run picks up a document whose last step was cut off, and leaves one that waits for a signer', async () => {
    const { ctx, store, state } = await signedDocument()
    store.documents!.push({ ...store.documents![0]!, id: 'd2' })
    store.signers!.push({ id: 's3', document: 'd2', position: 1, status: 'pending' })
    await finishWaiting(ctx)
    expect(state.timers.map((t) => t.data.document)).toEqual(['d1'])
  })
})

describe('asking to finish', () => {
  beforeAll(siteSettings)

  it('[S54] is refused while someone still has to sign, and the hourly run leaves the document out', async () => {
    const { id } = await draft([{ name: 'Ada', address: email() }])
    await send(id)
    await expect(client.action('finishDocument', { document: id })).rejects.toMatchObject({ status: 409 })
    await client.triggers.fire('finishOverdue')
    await settle()
    const { document } = await client.action<{ document: { status: string } }>('readDocument', { document: id })
    expect(document.status).toBe('sent')
  })

  it('is refused for a withdrawn document', async () => {
    const { id } = await draft([{ name: 'Ada', address: email() }])
    await send(id)
    await client.action('cancelDocument', { document: id })
    await expect(client.action('finishDocument', { document: id })).rejects.toMatchObject({ status: 409 })
  })
})
