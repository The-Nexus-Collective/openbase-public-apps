import { expect, it } from 'vitest'
import { VaultKey } from '../../src/crypto/vault'
import { MAX_ITEM_TEXT } from '../../src/item'
import { decode, defaultAvatar, encrypt, nameContext, readLabel, sealLabel, VAULT_COLORS, VAULT_ICONS } from '../../src/sealing'

const ctx = nameContext({ keyId: 'k1', keyVersion: 1 })

it('reads a vault name saved before pictures, with a picture worked out from the vault', async () => {
  const key = await VaultKey.create('k1')
  const sealed = encrypt(key, 'Engineering', ctx)
  expect(readLabel(key.decrypt(JSON.parse(sealed), ctx), 'k1')).toEqual({ name: 'Engineering', avatar: defaultAvatar('k1') })
  key.lock()
})

it('round-trips a name with its picture and refuses a picture outside the set', async () => {
  const key = await VaultKey.create('k1')
  const label = { name: 'aws', avatar: { color: 'amber' as const, icon: 'globe' as const } }
  expect(readLabel(key.decrypt(JSON.parse(sealLabel(key, label, ctx)), ctx), 'k1')).toEqual(label)
  expect(() => readLabel(key.decrypt(JSON.parse(encrypt(key, { name: 'x', avatar: { color: '#f00', icon: 'globe' } }, ctx)), ctx), 'k1')).toThrow(/Invalid vault name/)
  key.lock()
})

it('seals text up to 7 KiB within the stored size and refuses more', async () => {
  const key = await VaultKey.create('k1')
  const largest = 'x'.repeat(MAX_ITEM_TEXT - 2)
  const sealed = encrypt(key, largest, ctx)
  expect(sealed.length).toBeLessThanOrEqual(10_000)
  expect(decode<string>(key.decrypt(JSON.parse(sealed), ctx))).toBe(largest)
  expect(() => encrypt(key, `${largest}x`, ctx)).toThrow(/7 KiB/)
  expect(() => encrypt(key, 'ż'.repeat(MAX_ITEM_TEXT / 2), ctx)).toThrow(/7 KiB/)
  key.lock()
})

it('picks a stable picture from the set for each vault', () => {
  const a = defaultAvatar('3f1c2d4e-0000-4000-8000-000000000000')
  expect(defaultAvatar('3f1c2d4e-0000-4000-8000-000000000000')).toEqual(a)
  expect(VAULT_COLORS).toContain(a.color)
  expect(VAULT_ICONS).toContain(a.icon)
})
