import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import sodium from 'libsodium-wrappers-sumo'
import { Identity, VaultKey, VaultCryptoError, publicKeyFingerprint, MAX_ITEM_BYTES } from '../../src/crypto/vault'
import { testIdentity } from '../identity'

vi.mock('@noble/hashes/argon2.js', () => import('../argon2'))

const bytes = (s: string) => new TextEncoder().encode(s)
const password = bytes('correct horse battery staple')
const context = { vaultId: 'vault-a', itemId: 'item-a', keyVersion: 1, revision: 1 }
const grantContext = { vaultId: 'vault-a', keyVersion: 1, recipientId: 'bob' }
let alice: Awaited<ReturnType<typeof Identity.create>>
let bob: Identity
let mallory: Identity
let vault: VaultKey
const cleanup: Array<{ lock(): void }> = []

beforeAll(async () => {
  alice = await Identity.create('alice', password)
  bob = testIdentity('bob')
  mallory = testIdentity('mallory')
  vault = await VaultKey.create('vault-a')
  cleanup.push(alice.identity, bob, mallory, vault)
})
afterAll(() => cleanup.forEach((secret) => secret.lock()))

describe('profile encryption', () => {
  it('unlocks a profile and preserves its public identity', async () => {
    const identity = await Identity.unlock(alice.profile, 'alice', password)
    cleanup.push(identity)
    expect(identity.publicKey).toBe(alice.profile.publicKey)
    expect(JSON.stringify(alice.profile)).not.toContain(new TextDecoder().decode(password))
  })
  it('rejects a wrong password', async () => {
    await expect(Identity.unlock(alice.profile, 'alice', bytes('wrong master password'))).rejects.toThrow(VaultCryptoError)
  })
  it('rejects profile substitution, public-key replacement and unknown formats', async () => {
    await expect(Identity.unlock(alice.profile, 'bob', password)).rejects.toThrow(VaultCryptoError)
    await expect(Identity.unlock({ ...alice.profile, publicKey: bob.publicKey }, 'alice', password)).rejects.toThrow(VaultCryptoError)
    await expect(Identity.unlock({ ...alice.profile, format: 'unknown' as never }, 'alice', password)).rejects.toThrow(VaultCryptoError)
  })
  it('restores an identity from its exported secret only with the matching public key', () => {
    const secret = alice.identity.exportSecret()
    const restored = Identity.fromSecret('alice', secret, alice.profile.publicKey)
    cleanup.push(restored)
    expect(restored.publicKey).toBe(alice.profile.publicKey)
    secret.fill(0)
    expect(restored.exportSecret().some((b) => b !== 0)).toBe(true)
    expect(() => Identity.fromSecret('alice', alice.identity.exportSecret(), bob.publicKey)).toThrow(VaultCryptoError)
    expect(() => Identity.fromSecret('alice', new Uint8Array(31), alice.profile.publicKey)).toThrow(VaultCryptoError)
    const locked = Identity.fromSecret('alice', alice.identity.exportSecret(), alice.profile.publicKey)
    locked.lock()
    expect(() => locked.exportSecret()).toThrow(VaultCryptoError)
  })
  it('does not serialize unlocked private keys', () => {
    expect(() => JSON.stringify(alice.identity)).toThrow(/cannot be serialized/)
    expect(() => JSON.stringify(vault)).toThrow(/cannot be serialized/)
  })
})

describe('authenticated item encryption', () => {
  it('round-trips Unicode secrets and uses fresh nonces', () => {
    const plain = bytes('login: żółw@example.test; password: 🔐 secret')
    const first = vault.encrypt(plain, context)
    const second = vault.encrypt(plain, context)
    expect(vault.decrypt(first, context)).toEqual(plain)
    expect(first.nonce).not.toBe(second.nonce)
    expect(first.data).not.toBe(second.data)
    expect(JSON.stringify(first)).not.toContain('secret')
  })
  it('rejects ciphertext and nonce tampering', () => {
    const original = vault.encrypt(bytes('secret'), context)
    const data = sodium.from_base64(original.data, sodium.base64_variants.URLSAFE_NO_PADDING)
    data[0] = data[0]! ^ 1
    expect(() => vault.decrypt({ ...original, data: sodium.to_base64(data, sodium.base64_variants.URLSAFE_NO_PADDING) }, context)).toThrow(VaultCryptoError)
    const other = vault.encrypt(bytes('other'), context)
    expect(() => vault.decrypt({ ...original, nonce: other.nonce }, context)).toThrow(VaultCryptoError)
  })
  it('binds ciphertext to vault, item, key version and revision', () => {
    const cipher = vault.encrypt(bytes('secret'), context)
    for (const changed of [
      { ...context, vaultId: 'vault-b' }, { ...context, itemId: 'item-b' },
      { ...context, keyVersion: 2 }, { ...context, revision: 2 },
    ]) expect(() => vault.decrypt(cipher, changed)).toThrow(VaultCryptoError)
  })
  it('refuses oversized plaintext and malformed envelopes', () => {
    expect(() => vault.encrypt(new Uint8Array(MAX_ITEM_BYTES + 1), context)).toThrow(/too large/)
    const cipher = vault.encrypt(bytes('secret'), context)
    expect(() => vault.decrypt({ ...cipher, data: 'x'.repeat(100_000) }, context)).toThrow(VaultCryptoError)
    expect(() => vault.decrypt({ ...cipher, nonce: 'bad!' }, context)).toThrow(VaultCryptoError)
    expect(() => vault.decrypt({ ...cipher, format: 'unknown' as never }, context)).toThrow(VaultCryptoError)
  })
})

describe('shared vault keys', () => {
  it('allows the intended recipient to decrypt shared items', () => {
    const grant = alice.identity.grant(vault, bob.publicKey, grantContext)
    const received = bob.accept(grant, alice.identity.publicKey, grantContext)
    cleanup.push(received)
    expect(received.decrypt(vault.encrypt(bytes('shared secret'), context), context)).toEqual(bytes('shared secret'))
  })
  it('rejects an unauthorized recipient and an untrusted sender', () => {
    const grant = alice.identity.grant(vault, bob.publicKey, grantContext)
    expect(() => mallory.accept(grant, alice.identity.publicKey, { ...grantContext, recipientId: 'mallory' })).toThrow(VaultCryptoError)
    expect(() => bob.accept(grant, mallory.publicKey, grantContext)).toThrow(VaultCryptoError)
    const forged = mallory.grant(vault, bob.publicKey, grantContext)
    expect(() => bob.accept(forged, alice.identity.publicKey, grantContext)).toThrow(VaultCryptoError)
  })
  it('rejects key-grant substitution across vaults, epochs or recipients', () => {
    const grant = alice.identity.grant(vault, bob.publicKey, grantContext)
    for (const changed of [
      { ...grantContext, vaultId: 'vault-b' }, { ...grantContext, keyVersion: 2 },
      { ...grantContext, recipientId: 'alice' },
    ]) expect(() => bob.accept(grant, alice.identity.publicKey, changed)).toThrow(VaultCryptoError)
  })
  it('old keys cannot decrypt data encrypted with a fresh rotation key', async () => {
    const rotated = await VaultKey.create('vault-a', 2)
    cleanup.push(rotated)
    const nextContext = { ...context, keyVersion: 2 }
    const newCipher = rotated.encrypt(bytes('new secret'), nextContext)
    expect(() => vault.decrypt(newCipher, nextContext)).toThrow(VaultCryptoError)
    // Even lying about the epoch cannot make the old key decrypt the new data.
    expect(() => vault.decrypt(newCipher, context)).toThrow(VaultCryptoError)
  })
})

it('locking destroys access and is idempotent', async () => {
  const identity = testIdentity('alice')
  const key = await VaultKey.create('vault-a')
  const grant = identity.grant(key, bob.publicKey, grantContext)
  identity.lock(); identity.lock(); key.lock(); key.lock()
  expect(identity.locked).toBe(true)
  expect(key.locked).toBe(true)
  expect(() => identity.grant(vault, bob.publicKey, grantContext)).toThrow(/locked/)
  expect(() => identity.accept(grant, bob.publicKey, { ...grantContext, recipientId: 'alice' })).toThrow(/locked/)
  expect(() => key.encrypt(bytes('secret'), context)).toThrow(/locked/)
})
it('refuses master passwords outside the allowed length', async () => {
  await expect(Identity.create('alice', bytes('13 bytes long'))).rejects.toThrow(/at least 14/)
  const accented = await Identity.create('alice', bytes('żółw żółw '))
  cleanup.push(accented.identity)
  expect(accented.profile.personId).toBe('alice')
  expect(accented.profile.salt).not.toBe(alice.profile.salt)
  await expect(Identity.create('alice', new Uint8Array(1025).fill(97))).rejects.toThrow(/master password length/)
  await expect(Identity.unlock(alice.profile, 'alice', new Uint8Array(0))).rejects.toThrow(/master password length/)
})
it('fingerprints public keys consistently', async () => {
  expect(await publicKeyFingerprint(alice.identity.publicKey)).toMatch(/^[a-f0-9]{64}$/)
  expect(await publicKeyFingerprint(alice.identity.publicKey)).not.toBe(await publicKeyFingerprint(bob.publicKey))
})

it('matches libsodium profile encryption and key derivation', async () => {
  const decode = (text: string) => sodium.from_base64(text, sodium.base64_variants.URLSAFE_NO_PADDING)
  const master = sodium.crypto_pwhash(32, password, decode(alice.profile.salt), 3, 64 * 1024 * 1024, sodium.crypto_pwhash_ALG_ARGON2ID13)
  const aad = JSON.stringify([alice.profile.format, 'alice', alice.profile.publicKey])
  const privateKey = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, decode(alice.profile.encryptedPrivateKey.data), aad, decode(alice.profile.encryptedPrivateKey.nonce), master)
  expect(sodium.to_base64(sodium.crypto_scalarmult_base(privateKey), sodium.base64_variants.URLSAFE_NO_PADDING)).toBe(alice.profile.publicKey)
  sodium.memzero(privateKey); sodium.memzero(master)
})
it('derives keys with the same Argon2id as libsodium', async () => {
  const { argon2idAsync } = await vi.importActual<typeof import('@noble/hashes/argon2.js')>('@noble/hashes/argon2.js')
  await sodium.ready
  for (const [secret, salt, t, m] of [[password, new Uint8Array(16), 3, 64], [bytes('zażółć gęślą jaźń 🔐'), Uint8Array.from({ length: 16 }, (_, i) => i * 7), 1, 256]] as const) {
    const ours = await argon2idAsync(secret, salt, { t, m, p: 1, dkLen: 32, version: 0x13 })
    expect(ours).toEqual(sodium.crypto_pwhash(32, secret, salt, t, m * 1024, sodium.crypto_pwhash_ALG_ARGON2ID13))
  }
})
it('rejects low-order Curve25519 recipient keys', () => {
  const zero = sodium.to_base64(new Uint8Array(32), sodium.base64_variants.URLSAFE_NO_PADDING)
  expect(() => alice.identity.grant(vault, zero, grantContext)).toThrow(/recipient key/)
})
