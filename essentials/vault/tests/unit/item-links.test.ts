import { expect, it, vi } from 'vitest'
import { actions } from '../../server'
import { VaultKey } from '../../src/crypto/vault'
import { linkIdFor, localItemLink } from '../../src/item-links'
import { modifiedAt, sortRows } from '../../src/listing'
import { EMPTY } from '../../src/item'
import { encrypt } from '../../src/sealing'

it('keeps the original link ID across moves and prefers a still-live original', () => {
  const original = { record: { id: 'one' } }
  const moved = { record: { id: 'two', linkId: linkIdFor(original.record) } }
  const movedAgain = { record: { id: 'three', linkId: linkIdFor(moved.record) } }
  expect(localItemLink(new Map([['one', original], ['two', moved]]), 'one')).toBe(original)
  expect(localItemLink(new Map([['three', movedAgain]]), 'one')).toBe(movedAgain)
  expect(localItemLink(new Map([['two', moved], ['three', movedAgain]]), 'one')).toBeUndefined()
})

it('resolves a moved login to its current record and vault without returning contents', async () => {
  const original = crypto.randomUUID(), moved = crypto.randomUUID()
  const items = { get: async () => null, list: vi.fn().mockResolvedValue([{ id: moved, vault: 'destination', linkId: original, payload: 'not in response' }]) }
  const vaults = { get: async () => ({ id: 'destination', owner: 'owner', editors: ['editor'] }) }
  const ctx = { user: { id: 'editor' }, db: { collection: (collection: string) => collection === 'items' ? items : vaults } } as unknown as Parameters<typeof actions.resolveItemLink>[1]
  expect(await actions.resolveItemLink({ item: original }, ctx)).toEqual({ vault: 'destination', item: moved })
  expect(items.list).toHaveBeenCalledWith({ where: { linkId: original }, limit: 2 })
})

it('keeps the date and date sort unchanged after re-encryption', async () => {
  const id = crypto.randomUUID(), keyId = crypto.randomUUID()
  const key = await VaultKey.create(crypto.randomUUID(), 2)
  const payload = encrypt(key, { title: 'Synthetic login' }, { vaultId: key.vaultId, itemId: keyId, keyVersion: 2, revision: 3 })
  key.lock()
  const edited = '2026-03-16T08:00:00.000Z', rotated = '2026-04-17T09:00:00.000Z'
  const original = { id, createdAt: '2026-02-13T08:00:00.000Z', updatedAt: edited, vault: 'mine', keyVersion: 1, version: 2 }
  const atomic = vi.fn().mockResolvedValue({ results: [] })
  const ctx = { env: 'test-unit', user: { id: 'owner' }, db: { collection: (collection: string) => collection === 'vaults'
    ? { get: async () => ({ id: 'mine', owner: 'owner', version: 7, keyVersion: 1, pendingKeyVersion: 2 }) }
    : { list: async () => [original] }, atomic } } as unknown as Parameters<typeof actions.rotateItems>[1]
  await actions.rotateItems({ vault: 'mine', keyVersion: 2, items: [{ id, expectedItemVersion: 2, payload }] }, ctx)
  expect(atomic).toHaveBeenCalledWith({ operations: [
    { op: 'update', collection: 'vaults', id: 'mine', expectedVersion: 7, patch: {} },
    { op: 'update', collection: 'items', id, expectedVersion: 2, patch: { payload, keyVersion: 2, contentModifiedAt: edited } },
  ] })
  const record = { ...original, updatedAt: rotated, contentModifiedAt: edited }
  const newer = { id: 'other', createdAt: '2026-04-01T10:00:00.000Z' }
  expect(modifiedAt(record)).toBe(edited)
  expect(sortRows([{ record, content: EMPTY }, { record: newer, content: EMPTY }], { by: 'modified', ascending: true }, 'en', (row) => row.content.title).map((row) => row.record.id)).toEqual([id, 'other'])
})
