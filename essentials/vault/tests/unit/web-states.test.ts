import { expect, it, vi } from 'vitest'
import { VaultKey } from '../../src/crypto/vault'
import { EMPTY } from '../../src/item'
import { readItem } from '../../src/item-reading'
import { emptyItemList, NO_FILTER } from '../../src/listing'
import { profileView } from '../../src/screen'

it('offers the Archive when every item is archived, not a favorites prompt', () => {
  const record = { id: 'moved', createdAt: '2026-01-01' }
  const archived = { record, content: { ...EMPTY, archived: true as const, favorite: true } }
  const normal = { record: { ...record, id: 'normal' }, content: EMPTY }
  expect(emptyItemList([archived], NO_FILTER)).toBe('onlyArchived')
  expect(emptyItemList([archived], { ...NO_FILTER, favorites: true })).toBe('onlyArchived')
  expect(emptyItemList([normal], { ...NO_FILTER, archive: true })).toBe('archiveEmpty')
  expect(emptyItemList([normal], { ...NO_FILTER, favorites: true })).toBe('noFavorites')
  expect(emptyItemList([normal], { ...NO_FILTER, query: 'other' })).toBe('noMatches')
  expect(emptyItemList([], NO_FILTER)).toBe('noItems')
})

it('only offers setup after the profile lookup succeeds with no profile', () => {
  expect(profileView({ data: null, loading: true })).toBe('loading')
  expect(profileView({ data: null, loading: false, error: new Error('test: offline') })).toBe('error')
  expect(profileView({ data: undefined, loading: false })).toBe('error')
  expect(profileView({ data: null, loading: false, refreshing: true })).toBe('loading')
  expect(profileView({ data: null, loading: false })).toBe('setup')
  expect(profileView({ data: {}, loading: false })).toBe('unlock')
})

it('distinguishes unsupported encrypted content from a record that cannot authenticate', async () => {
  const key = await VaultKey.create(crypto.randomUUID())
  const context = { vaultId: key.vaultId, itemId: crypto.randomUUID(), keyVersion: 1, revision: 1 }
  const seal = (value: unknown) => JSON.stringify(key.encrypt(new TextEncoder().encode(JSON.stringify(value)), context))
  const future = seal({ title: 'Synthetic future item', kind: 'new-kind' })
  const decrypt = (envelope: Parameters<typeof key.decrypt>[0]) => key.decrypt(envelope, context)
  const plain = decrypt(JSON.parse(future))
  try {
    expect(readItem(future, () => plain)).toMatchObject({ damaged: true, unsupported: true })
    expect(plain.every((byte) => byte === 0)).toBe(true)
    expect(readItem(seal({ ...EMPTY, title: 'Known' }), decrypt)).toEqual({ content: { ...EMPTY, title: 'Known' } })
    const unknown = vi.fn()
    expect(readItem(JSON.stringify({ format: 'future-format', nonce: 'synthetic', data: 'synthetic' }), unknown)).toMatchObject({ damaged: true, unsupported: true })
    expect(unknown).not.toHaveBeenCalled()
    const anotherItem = (envelope: Parameters<typeof key.decrypt>[0]) => key.decrypt(envelope, { ...context, itemId: crypto.randomUUID() })
    expect(readItem(future, anotherItem)).toMatchObject({ damaged: true })
    expect(readItem(future, anotherItem)).not.toHaveProperty('unsupported')
  } finally { key.lock() }
})
