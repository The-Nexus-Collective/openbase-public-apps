import { expect, it } from 'vitest'
import { Identity, VaultKey } from '../../src/crypto/vault'
import { MAX_ITEM_TEXT } from '../../src/item'
import { decode, defaultAvatar, encrypt, grantedLabel, nameContext, readLabel, sealLabel, VAULT_COLORS, VAULT_ICONS } from '../../src/sealing'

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

it('reads a vault name from the member\'s own key grant without opening the vault, and only from the owner\'s key', async () => {
  const { identity: alice } = await Identity.create('alice', new TextEncoder().encode('alice master password'))
  const { identity: mallory } = await Identity.create('mallory', new TextEncoder().encode('mallory master password'))
  const key = await VaultKey.create(crypto.randomUUID())
  const label = { name: 'teambe-prod', avatar: { color: 'amber' as const, icon: 'mail' as const } }
  const vault = { keyId: key.vaultId, keyVersion: 1, owner: 'alice', encryptedName: sealLabel(key, label, nameContext({ keyId: key.vaultId, keyVersion: 1 })) }
  const context = { vaultId: key.vaultId, keyVersion: 1, recipientId: 'alice' }
  const grants = [{ wrappedKey: JSON.stringify(alice.grant(key, alice.publicKey, context)), keyVersion: 1, sender: 'alice' }]
  expect(grantedLabel(alice, vault, grants, alice.publicKey)).toEqual(label)
  expect(grantedLabel(alice, vault, [{ ...grants[0]!, sender: 'mallory' }], alice.publicKey)).toBeNull()
  expect(grantedLabel(alice, { ...vault, keyVersion: 2 }, grants, alice.publicKey)).toBeNull()
  const forged = [{ wrappedKey: JSON.stringify(mallory.grant(key, alice.publicKey, context)), keyVersion: 1, sender: 'alice' }]
  expect(() => grantedLabel(alice, vault, forged, alice.publicKey)).toThrow()
  expect(grantedLabel(alice, vault, [], alice.publicKey)).toBeNull()
  expect(() => grantedLabel(alice, vault, [{ ...grants[0]!, wrappedKey: 'not json' }], alice.publicKey)).toThrow()
  expect(() => grantedLabel(alice, { ...vault, encryptedName: 'not json' }, grants, alice.publicKey)).toThrow()
  alice.lock(); mallory.lock(); key.lock()
}, 60_000)

it('reads the name of a vault shared by another person while a new key is pending, and gives nothing to someone else holding the grant', async () => {
  const { identity: alice } = await Identity.create('alice', new TextEncoder().encode('alice master password'))
  const { identity: bob } = await Identity.create('bob', new TextEncoder().encode('bob master password'))
  const { identity: mallory } = await Identity.create('mallory', new TextEncoder().encode('mallory master password'))
  const id = crypto.randomUUID()
  const key = await VaultKey.create(id), next = await VaultKey.create(id, 2)
  const label = { name: 'shared-infra', avatar: { color: 'amber' as const, icon: 'ship' as const } }
  const vault = { keyId: id, keyVersion: 1, owner: 'alice', encryptedName: sealLabel(key, label, nameContext({ keyId: id, keyVersion: 1 })) }
  const wrap = (k: VaultKey, keyVersion: number) => ({ wrappedKey: JSON.stringify(alice.grant(k, bob.publicKey, { vaultId: id, keyVersion, recipientId: 'bob' })), keyVersion, sender: 'alice' })
  const grants = [wrap(next, 2), wrap(key, 1)]
  expect(grantedLabel(bob, vault, grants, alice.publicKey)).toEqual(label)
  expect(() => grantedLabel(mallory, vault, grants, alice.publicKey)).toThrow()
  expect(() => grantedLabel(bob, vault, grants, mallory.publicKey)).toThrow()
  alice.lock(); bob.lock(); mallory.lock(); key.lock(); next.lock()
}, 60_000)
