import { afterAll, beforeAll, expect, it } from 'vitest'
import { OpenBaseError } from '@openbase/app-sdk/server'
import { encrypted, publicKey, uuid } from '../../server/envelopes'
import { Identity, VaultKey, type LockedProfile } from '../../src/crypto/vault'
import { MAX_ITEM_TEXT } from '../../src/item'
import { encrypt, nameContext } from '../../src/sealing'

type Kind = 'profile' | 'item' | 'grant'
const ITEM = 'xchacha20poly1305-v1'
const GRANT = 'curve25519-xsalsa20poly1305-v1'
const nonce = 'A'.repeat(32)
const shaped = (format: string, data: string, extra: Record<string, unknown> = {}) => JSON.stringify({ format, nonce, data, ...extra })
const refusal = (run: () => unknown) => { try { run() } catch (error) { return error } return null }
const password = new TextEncoder().encode('envelope test master password')
let identity: Identity, profile: LockedProfile, key: VaultKey, item: string, grant: string

beforeAll(async () => {
  const created = await Identity.create('alice', password)
  identity = created.identity; profile = created.profile
  key = await VaultKey.create(crypto.randomUUID())
  item = encrypt(key, { title: 'Mail', password: 'secret' }, { vaultId: key.vaultId, itemId: 'item-a', keyVersion: 1, revision: 1 })
  grant = JSON.stringify(identity.grant(key, identity.publicKey, { vaultId: key.vaultId, keyVersion: 1, recipientId: 'alice' }))
}, 60_000)
afterAll(() => { identity.lock(); key.lock() })

it('accepts the envelopes, keys and identifiers the client produces', () => {
  expect(encrypted(item, 'item')).toBe(item)
  expect(encrypted(grant, 'grant')).toBe(grant)
  expect(encrypted(JSON.stringify(profile.encryptedPrivateKey), 'profile')).toBe(JSON.stringify(profile.encryptedPrivateKey))
  expect(publicKey(identity.publicKey)).toBe(identity.publicKey)
  expect(uuid(key.vaultId)).toBe(key.vaultId)
  expect(uuid(key.deriveId('1p-1'))).toBe(key.deriveId('1p-1'))
})

it('accepts an item of the largest text the client allows', () => {
  const largest = encrypt(key, 'x'.repeat(MAX_ITEM_TEXT - 2), nameContext({ keyId: key.vaultId, keyVersion: 1 }))
  expect(encrypted(largest, 'item')).toBe(largest)
})

it('refuses an envelope sealed for another purpose', () => {
  for (const [value, kind] of [[item, 'grant'], [grant, 'item'], [grant, 'profile'], [item, 'profile']] as Array<[string, Kind]>) {
    expect(refusal(() => encrypted(value, kind))).toMatchObject({ status: 422, code: 'invalid' })
  }
})

it.each<[string, string, Kind]>([
  ['plain text', 'plaintext-password', 'item'],
  ['a JSON string', '"plaintext-password"', 'item'],
  ['null', 'null', 'item'],
  ['a list', '[]', 'item'],
  ['an extra plaintext field', shaped(ITEM, 'A'.repeat(64), { password: 'pw' }), 'item'],
  ['a missing nonce', JSON.stringify({ format: ITEM, data: 'A'.repeat(64) }), 'item'],
  ['an unknown format', shaped('aes-256-gcm', 'A'.repeat(64)), 'item'],
  ['a short nonce', JSON.stringify({ format: ITEM, nonce: 'A'.repeat(31), data: 'A'.repeat(64) }), 'item'],
  ['a nonce outside the alphabet', JSON.stringify({ format: ITEM, nonce: `${'A'.repeat(31)}+`, data: 'A'.repeat(64) }), 'item'],
  ['data that is not text', JSON.stringify({ format: ITEM, nonce, data: 5 }), 'item'],
  ['data outside the alphabet', shaped(ITEM, `${'A'.repeat(63)}=`), 'item'],
  ['data shorter than an authentication tag', shaped(ITEM, 'A'.repeat(21)), 'item'],
  ['an item over 10,000 characters', shaped(ITEM, 'A'.repeat(10_000)), 'item'],
  ['a grant over 4,096 characters', shaped(GRANT, 'A'.repeat(4_096)), 'grant'],
  ['a profile key of the wrong length', shaped(ITEM, 'A'.repeat(65)), 'profile'],
])('refuses %s', (_name, value, kind) => {
  const error = refusal(() => encrypted(value, kind))
  expect(error).toBeInstanceOf(OpenBaseError)
  expect(error).toMatchObject({ status: 422, code: 'invalid' })
})

it('accepts shaped envelopes at the size limits', () => {
  const overhead = shaped(ITEM, '').length
  expect(() => encrypted(shaped(ITEM, 'A'.repeat(10_000 - overhead)), 'item')).not.toThrow()
  expect(() => encrypted(shaped(GRANT, 'A'.repeat(4_096 - shaped(GRANT, '').length)), 'grant')).not.toThrow()
  expect(() => encrypted(shaped(ITEM, 'A'.repeat(22)), 'item')).not.toThrow()
})

it('refuses public keys and key identifiers of the wrong shape', () => {
  for (const value of ['', identity.publicKey.slice(1), `${identity.publicKey}A`, `${identity.publicKey.slice(1)}=`, `${identity.publicKey.slice(1)}+`]) {
    expect(refusal(() => publicKey(value))).toMatchObject({ status: 422, code: 'invalid', message: 'Invalid public key' })
  }
  for (const value of ['', 'vault-a', key.vaultId.replaceAll('-', ''), '3f1c2d4e-0000-1000-8000-000000000000', '3f1c2d4e-0000-4000-c000-000000000000', `${key.vaultId}0`]) {
    expect(refusal(() => uuid(value))).toMatchObject({ status: 422, code: 'invalid', message: 'Invalid key identifier' })
  }
})
