import { describe, expect, it, vi } from 'vitest'
import { actions } from '../../server'
import { buildShareSnapshot, sealShare } from '../../src/crypto/share'
import { EMPTY } from '../../src/item'
import type { ShareLink } from '@openbase/app-sdk/server'

type StoredShare = {
  id: string
  version: number
  createdBy: string | null
  createdAt: string
  updatedAt: string
  vault: string
  item: string
  keyId: string
  payload: string
  expiresAt: string
}

type StoredVault = {
  id: string
  kind: 'personal' | 'shared'
  owner: string
  editors: string[]
  viewers: string[]
  version: number
  keyVersion: number
  rotationRequired: boolean
  pendingKeyVersion?: number | null
}

function makeHarness() {
  const vaults = new Map<string, StoredVault>()
  const items = new Map<string, { id: string; vault: string; keyId: string; version: number }>()
  const keyGrants = new Map<string, { id: string; vault: string; recipient: string; version: number }>()
  const shares = new Map<string, StoredShare>()
  const deletedShares = new Map<string, StoredShare>()
  const purgedShares = new Set<string>()
  const links = new Map<string, ShareLink>()
  const createLinkHook: { fn?: () => void } = {}

  const shareFor = (userId: string) => ({
    user: { id: userId },
    db: {
      collection: (name: string) => {
        if (name === 'vaults') {
          return { get: async (id: string) => vaults.get(id) ?? null }
        }
        if (name === 'items') {
          return {
            list: async (q: { where?: { vault?: string; keyId?: string } } = {}) =>
              [...items.values()].filter((row) =>
                (!q.where?.vault || row.vault === q.where.vault)
                && (!q.where?.keyId || row.keyId === q.where.keyId)),
          }
        }
        if (name === 'keyGrants') {
          return {
            list: async (q: { where?: { vault?: string; recipient?: string } } = {}) =>
              [...keyGrants.values()].filter((row) =>
                (!q.where?.vault || row.vault === q.where.vault)
                && (!q.where?.recipient || row.recipient === q.where.recipient)),
          }
        }
        if (name === 'shares') {
          return {
            get: async (id: string) => shares.get(id) ?? null,
            list: async (q: { where?: { vault?: string; item?: string }; offset?: number; limit?: number } = {}) => {
              const matched = [...shares.values()].filter((row) =>
                (!q.where?.vault || row.vault === q.where.vault)
                && (!q.where?.item || row.item === q.where.item))
              const start = q.offset ?? 0
              return matched.slice(start, start + (q.limit ?? 200))
            },
            delete: async (id: string) => {
              const existing = shares.get(id)
              if (!existing) throw new Error('missing share')
              shares.delete(id)
              deletedShares.set(id, existing)
              return true
            },
            purge: async (id: string) => {
              if (!deletedShares.has(id)) throw new Error('must delete before purge')
              deletedShares.delete(id)
              purgedShares.add(id)
              for (const [linkId, link] of links) {
                if (link.record === id) links.delete(linkId)
              }
            },
          }
        }
        throw new Error(`unexpected collection ${name}`)
      },
      atomic: async ({ operations }: { operations: Array<Record<string, unknown>> }) => {
        const results: unknown[] = []
        for (const op of operations) {
          if (op.op === 'update' && op.collection === 'vaults') {
            const v = vaults.get(op.id as string)
            if (!v || v.version !== op.expectedVersion) throw Object.assign(new Error('conflict'), { code: 'conflict' })
            const next = { ...v, ...(op.patch as Partial<StoredVault>), version: v.version + 1 }
            vaults.set(v.id, next)
            results.push(next)
          } else if (op.op === 'insert' && op.collection === 'shares') {
            const now = new Date().toISOString()
            const id = crypto.randomUUID()
            const row: StoredShare = {
              id,
              version: 1,
              createdBy: userId,
              createdAt: now,
              updatedAt: now,
              ...(op.data as Omit<StoredShare, 'id' | 'version' | 'createdBy' | 'createdAt' | 'updatedAt'>),
            }
            shares.set(id, row)
            results.push(row)
          } else if (op.op === 'delete' && op.collection === 'keyGrants') {
            keyGrants.delete(op.id as string)
            results.push({ deleted: true })
          }
        }
        return { results }
      },
    },
    links: {
      create: vi.fn(async (input: { collection: string; id: string; expiresAt?: string; maxOpens?: number }) => {
        createLinkHook.fn?.()
        const id = crypto.randomUUID()
        const link: ShareLink = {
          id,
          prefix: 'obl_test',
          collection: input.collection,
          record: input.id,
          createdBy: userId,
          createdAt: new Date().toISOString(),
          expiresAt: input.expiresAt ?? null,
          revokedAt: null,
          level: 'read',
          maxOpens: input.maxOpens ?? null,
          opened: 0,
        }
        links.set(id, link)
        return { url: `https://vault.example.test/l/obl_${id.slice(0, 8)}`, link }
      }),
      list: vi.fn(async (query: { collection: string; id: string }) => {
        const matched = [...links.values()].filter((l) => l.collection === query.collection && l.record === query.id)
        return matched
      }),
      revoke: vi.fn(async (linkId: string) => {
        const existing = links.get(linkId)
        if (existing) links.set(linkId, { ...existing, revokedAt: new Date().toISOString() })
        return { revoked: !!existing }
      }),
    },
  })

  const vault: StoredVault = {
    id: 'vault-1',
    kind: 'shared',
    owner: 'owner-1',
    editors: ['editor-1'],
    viewers: ['viewer-1'],
    version: 1,
    keyVersion: 1,
    rotationRequired: false,
  }
  const otherVault: StoredVault = {
    id: 'vault-2',
    kind: 'shared',
    owner: 'owner-1',
    editors: ['editor-1'],
    viewers: [],
    version: 1,
    keyVersion: 1,
    rotationRequired: false,
  }
  const itemKeyId = crypto.randomUUID()
  const otherItemKeyId = crypto.randomUUID()
  vaults.set(vault.id, vault)
  vaults.set(otherVault.id, otherVault)
  items.set('item-1', { id: 'item-1', vault: vault.id, keyId: itemKeyId, version: 1 })
  items.set('item-2', { id: 'item-2', vault: otherVault.id, keyId: otherItemKeyId, version: 1 })
  keyGrants.set('grant-editor', { id: 'grant-editor', vault: vault.id, recipient: 'editor-1', version: 1 })

  return { vaults, items, shares, deletedShares, purgedShares, links, itemKeyId, otherItemKeyId, createLinkHook, ctxFor: shareFor }
}

async function sealedPayload() {
  const keyId = crypto.randomUUID()
  const snapshot = buildShareSnapshot({ ...EMPTY, title: 'API Key', password: 'secret' })
  const { payload } = await sealShare(snapshot, keyId)
  return { keyId, payload }
}

const futureIso = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString()

describe('shareItem, listShares, revokeShare and revokeAccess', () => {
  it('creates an encrypted share link, lists it without payload, and purges on revoke', async () => {
    const h = makeHarness()
    const editorCtx = h.ctxFor('editor-1') as unknown as Parameters<typeof actions.shareItem>[1]
    const { keyId, payload } = await sealedPayload()
    const expiresAt = futureIso(24)

    const created = await actions.shareItem({
      vault: 'vault-1',
      item: h.itemKeyId,
      keyId,
      payload,
      expiresAt,
      maxOpens: 1,
    }, editorCtx)

    expect(created.url).toMatch(/^https:\/\/vault\.example\.test\/l\//)
    expect(created.share).toEqual({ id: created.share.id, item: h.itemKeyId, expiresAt })
    expect(created.link).toMatchObject({ maxOpens: 1, opened: 0, createdBy: 'editor-1' })
    expect(h.vaults.get('vault-1')!.version).toBe(2)

    const listed = await actions.listShares({ vault: 'vault-1', item: h.itemKeyId }, editorCtx as unknown as Parameters<typeof actions.listShares>[1])
    expect(listed.items).toHaveLength(1)
    expect(listed.items[0]).toMatchObject({
      id: created.share.id,
      item: h.itemKeyId,
      createdBy: 'editor-1',
      expiresAt,
      maxOpens: 1,
      opened: 0,
      revokedAt: null,
    })
    expect(JSON.stringify(listed)).not.toContain('payload')
    expect(JSON.stringify(listed)).not.toContain(payload)

    const revoked = await actions.revokeShare({ id: created.share.id }, editorCtx as unknown as Parameters<typeof actions.revokeShare>[1])
    expect(revoked).toEqual({ revoked: true })
    expect(h.shares.has(created.share.id)).toBe(false)
    expect(h.deletedShares.has(created.share.id)).toBe(false)
    expect(h.purgedShares.has(created.share.id)).toBe(true)
  })

  it('refuses viewers, rotation, foreign items, bad expiries, invalid maxOpens and plaintext payloads', async () => {
    const h = makeHarness()
    const editorCtx = h.ctxFor('editor-1') as unknown as Parameters<typeof actions.shareItem>[1]
    const viewerCtx = h.ctxFor('viewer-1') as unknown as Parameters<typeof actions.shareItem>[1]
    const { keyId, payload } = await sealedPayload()
    const valid = { vault: 'vault-1', item: h.itemKeyId, keyId, payload, expiresAt: futureIso(24) }

    await expect(actions.shareItem(valid, viewerCtx)).rejects.toMatchObject({ code: 'forbidden' })
    await expect(actions.listShares({ vault: 'vault-1' }, viewerCtx as unknown as Parameters<typeof actions.listShares>[1])).rejects.toMatchObject({ code: 'forbidden' })
    await expect(actions.shareItem({ ...valid, item: h.otherItemKeyId }, editorCtx)).rejects.toMatchObject({ code: 'not_found' })
    await expect(actions.shareItem({ ...valid, expiresAt: new Date(Date.now() - 60_000).toISOString() }, editorCtx)).rejects.toMatchObject({ code: 'invalid' })
    await expect(actions.shareItem({ ...valid, expiresAt: new Date(Date.now() + 31 * 86_400_000).toISOString() }, editorCtx)).rejects.toMatchObject({ code: 'invalid' })
    await expect(actions.shareItem({ ...valid, expiresAt: 'not-a-date' }, editorCtx)).rejects.toMatchObject({ code: 'invalid' })
    await expect(actions.shareItem({ ...valid, maxOpens: 2 }, editorCtx)).rejects.toMatchObject({ code: 'invalid' })
    await expect(actions.shareItem({ ...valid, maxOpens: 0 }, editorCtx)).rejects.toMatchObject({ code: 'invalid' })
    await expect(actions.shareItem({ ...valid, payload: 'plaintext-secret' }, editorCtx)).rejects.toMatchObject({ code: 'invalid' })

    const created = await actions.shareItem(valid, editorCtx)
    await expect(actions.revokeShare({ id: created.share.id }, viewerCtx as unknown as Parameters<typeof actions.revokeShare>[1])).rejects.toMatchObject({ code: 'forbidden' })

    h.vaults.set('vault-1', { ...h.vaults.get('vault-1')!, rotationRequired: true })
    await expect(actions.shareItem(valid, editorCtx)).rejects.toMatchObject({ code: 'rotation_required' })
    expect(h.shares.size).toBe(1)
  })

  it('deletes and purges the share record if link creation throws', async () => {
    const h = makeHarness()
    const editorCtx = h.ctxFor('editor-1') as unknown as Parameters<typeof actions.shareItem>[1]
    const { keyId, payload } = await sealedPayload()
    h.createLinkHook.fn = () => { throw new Error('link service unavailable') }

    await expect(actions.shareItem({ vault: 'vault-1', item: h.itemKeyId, keyId, payload, expiresAt: futureIso(1) }, editorCtx))
      .rejects.toThrow('link service unavailable')
    expect(h.shares.size).toBe(0)
    expect(h.deletedShares.size).toBe(0)
    expect(h.purgedShares.size).toBe(1)
  })

  it('lazily purges expired and revoked shares on listShares, and keeps a used-up view-once share listed as opened', async () => {
    const h = makeHarness()
    const editorCtx = h.ctxFor('editor-1') as unknown as Parameters<typeof actions.shareItem>[1]
    const first = await sealedPayload()
    const second = await sealedPayload()
    const third = await sealedPayload()

    const exhausted = await actions.shareItem({ vault: 'vault-1', item: h.itemKeyId, keyId: first.keyId, payload: first.payload, expiresAt: futureIso(24), maxOpens: 1 }, editorCtx)
    const expired = await actions.shareItem({ vault: 'vault-1', item: h.itemKeyId, keyId: second.keyId, payload: second.payload, expiresAt: futureIso(24) }, editorCtx)
    const live = await actions.shareItem({ vault: 'vault-1', item: h.itemKeyId, keyId: third.keyId, payload: third.payload, expiresAt: futureIso(24) }, editorCtx)

    // Mark the first link opened (exhausted) and the second share expired.
    h.links.set(exhausted.link.id, { ...h.links.get(exhausted.link.id)!, opened: 1 })
    h.shares.set(expired.share.id, { ...h.shares.get(expired.share.id)!, expiresAt: new Date(Date.now() - 1000).toISOString() })

    const listed = await actions.listShares({ vault: 'vault-1' }, editorCtx as unknown as Parameters<typeof actions.listShares>[1])
    expect(listed.items.map((s) => s.id).sort()).toEqual([exhausted.share.id, live.share.id].sort())
    expect(listed.items.find((s) => s.id === exhausted.share.id)).toMatchObject({ opened: 1, maxOpens: 1 })
    expect(h.purgedShares.has(exhausted.share.id)).toBe(false)
    expect(h.purgedShares.has(expired.share.id)).toBe(true)
    expect(h.shares.has(live.share.id)).toBe(true)
  })

  it('purges shares created by a removed member during revokeAccess while keeping owner shares', async () => {
    const h = makeHarness()
    const ownerCtx = h.ctxFor('owner-1') as unknown as Parameters<typeof actions.shareItem>[1]
    const editorCtx = h.ctxFor('editor-1') as unknown as Parameters<typeof actions.shareItem>[1]
    const editorData = await sealedPayload()
    const ownerData = await sealedPayload()

    const editorShare = await actions.shareItem({ vault: 'vault-1', item: h.itemKeyId, keyId: editorData.keyId, payload: editorData.payload, expiresAt: futureIso(24) }, editorCtx)
    const ownerShare = await actions.shareItem({ vault: 'vault-1', item: h.itemKeyId, keyId: ownerData.keyId, payload: ownerData.payload, expiresAt: futureIso(24) }, ownerCtx)

    const currentVersion = h.vaults.get('vault-1')!.version
    await actions.revokeAccess(
      { vault: 'vault-1', expectedVersion: currentVersion, recipient: 'editor-1' },
      ownerCtx as unknown as Parameters<typeof actions.revokeAccess>[1],
    )

    expect(h.shares.has(editorShare.share.id)).toBe(false)
    expect(h.purgedShares.has(editorShare.share.id)).toBe(true)
    expect(h.shares.has(ownerShare.share.id)).toBe(true)
    expect(h.purgedShares.has(ownerShare.share.id)).toBe(false)
  })
})
