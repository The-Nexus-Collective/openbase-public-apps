import { expect, it, vi } from 'vitest'
import { actions } from '../../server'
import { VaultKey } from '../../src/crypto/vault'
import { encrypt } from '../../src/sealing'

it('an editor importing trashed and new rows keeps the original Trash record untouched', async () => {
  const key = await VaultKey.create(crypto.randomUUID())
  const rows = ['Existing', 'In Trash', 'New'].map((title) => {
    const keyId = crypto.randomUUID()
    return { keyId, payload: encrypt(key, { title }, { vaultId: key.vaultId, itemId: keyId, keyVersion: 1, revision: 1 }) }
  })
  key.lock()
  const [active, deleted, fresh] = rows
  const vault = { id: 'target', owner: 'owner', editors: ['editor'], version: 3, keyVersion: 1, rotationRequired: false }
  const list = vi.fn(async (query: { where: { vault: string; keyId: { in: string[] } }; deleted?: boolean }) => {
    expect(query.where.vault).toBe(vault.id)
    const row = query.deleted ? deleted! : active!
    return query.where.keyId.in.includes(row.keyId) ? [row] : []
  })
  const atomic = vi.fn().mockResolvedValue({ results: [{ id: vault.id, version: 4 }, { id: 'new', version: 1, keyId: fresh!.keyId }] })
  const ctx = { user: { id: 'editor' }, db: { collection: (collection: string) => {
    if (collection === 'vaults') return { get: async () => vault }
    if (collection === 'items') return { list }
    throw new Error('unexpected collection')
  }, atomic } } as unknown as Parameters<typeof actions.importItems>[1]
  expect(await actions.importItems({ vault: vault.id, expectedVersion: 3, keyVersion: 1, items: rows }, ctx)).toEqual({
    results: [{ id: vault.id, version: 4 }, { id: 'new', version: 1, keyId: fresh!.keyId }], inTrash: 1,
  })
  expect(atomic).toHaveBeenCalledExactlyOnceWith({ operations: [
    { op: 'update', collection: 'vaults', id: vault.id, expectedVersion: 3, patch: {} },
    { op: 'insert', collection: 'items', data: { vault: vault.id, keyVersion: 1, ...fresh } },
  ] })
  expect(await actions.importItems({ vault: vault.id, expectedVersion: 3, keyVersion: 1, items: [deleted] }, ctx)).toEqual({
    results: [{ id: vault.id, version: 3 }], inTrash: 1,
  })
  expect(atomic).toHaveBeenCalledTimes(1)
})
