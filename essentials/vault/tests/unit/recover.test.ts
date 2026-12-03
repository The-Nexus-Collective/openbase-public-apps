import { afterEach, expect, it } from 'vitest'
import { VaultKey, type ItemContext } from '../../src/crypto/vault'
import { VaultSession } from '../../src/crypto/session'
import { EMPTY, parseContents } from '../../src/item'
import { oldPasswords, readDeleted, readVersions, restorable, restoredPayload, restoredVersion, slotValue, vaultKey, writer, type SavedVersion } from '../../src/recover'
import type { NamePage } from '../../src/naming'
import { testIdentity } from '../identity'

const bob = testIdentity('bob')
const locks: Array<{ lock(): void }> = [bob]
afterEach(() => { locks.splice(1).forEach((x) => x.lock()) })

const vault = { id: 'v1', keyId: 'key-1', keyVersion: 1, owner: 'alice', editors: ['ed'], rotationRequired: false }
const item = (title: string, password = '') => ({ ...EMPTY, title, password })
const ctx = (keyVersion: number, revision: number, itemId = 'item-key'): ItemContext => ({ vaultId: vault.keyId, itemId, keyVersion, revision })
const seal = (key: VaultKey, value: unknown, c: ItemContext) => JSON.stringify(key.encrypt(new TextEncoder().encode(JSON.stringify(value)), c))
const open = (key: VaultKey, payload: string, c: ItemContext) => parseContents(JSON.parse(new TextDecoder().decode(key.decrypt(JSON.parse(payload), c))))
async function key(keyVersion = 1) { const k = await VaultKey.create(vault.keyId, keyVersion); locks.push(k); return k }

it('only owners and editors restore, and not while a revocation has frozen the vault', () => {
  expect([writer(vault, 'alice'), writer(vault, 'ed'), writer(vault, 'viewer')]).toEqual([true, true, false])
  expect(restorable(vault, 'ed')).toBe(true)
  expect(restorable({ ...vault, rotationRequired: true }, 'alice')).toBe(false)
  expect(restorable({ ...vault, editors: null }, 'ed')).toBe(false)
})

it('reads a deleted item at the revision before its deletion and restores it sealed for the revision after the restore', async () => {
  const k = await key()
  const deleted = { id: 'i1', vault: 'v1', keyId: 'item-key', keyVersion: 1, version: 3, payload: seal(k, { ...item('Mail', 'pw'), extra: 'kept' }, ctx(1, 2)) }
  expect(readDeleted(k, vault, 'v1', deleted)).toMatchObject({ title: 'Mail', password: 'pw', extra: 'kept' })
  const payload = restoredPayload(k, vault, 'v1', deleted)
  expect(open(k, payload, ctx(1, 5))).toMatchObject({ title: 'Mail', extra: 'kept' })
  expect(() => open(k, payload, ctx(1, 4))).toThrow()
})

it('does not offer items deleted before a key rotation, from another vault, or without a saved revision', async () => {
  const k = await key(2)
  const rotated = { ...vault, keyVersion: 2 }
  const old = { id: 'i1', vault: 'v1', keyId: 'item-key', keyVersion: 1, version: 3, payload: seal(k, item('Old'), ctx(2, 2)) }
  expect(readDeleted(k, rotated, 'v1', old)).toBeNull()
  expect(() => restoredPayload(k, rotated, 'v1', old)).toThrow(/before the vault key was rotated/)
  expect(readDeleted(k, rotated, 'v2', { ...old, keyVersion: 2 })).toBeNull()
  expect(readDeleted(k, rotated, 'v1', { ...old, keyVersion: 2, version: 1 })).toBeNull()
  expect(readDeleted(k, rotated, 'v1', { ...old, keyVersion: 2 })).toMatchObject({ title: 'Old' })
})

it('reads every saved version with its own revision, newest first, marks the current one and password changes, and counts what the retired key sealed', async () => {
  const k2 = await key(2), k1 = await key(1)
  const at = (n: number) => `2026-11-0${n}T10:00:00Z`
  const versions: SavedVersion[] = [
    { version: 5, at: at(5), actor: 'bob', keyId: 'item-key', keyVersion: 2, payload: seal(k2, item('Mail', 'new'), ctx(2, 5)) },
    { version: 4, at: at(4), actor: 'alice', keyId: 'item-key', keyVersion: 2, payload: seal(k2, item('Mail', 'old'), ctx(2, 4)) },
    { version: 3, at: at(3), actor: 'alice', keyId: 'item-key', keyVersion: 2, payload: seal(k2, item('Mail renamed', 'old'), ctx(2, 3)) },
    { version: 2, at: at(2), actor: 'alice', keyId: 'item-key', keyVersion: 1, payload: seal(k1, item('Mail', 'first'), ctx(1, 2)) },
    { version: 1, at: at(1), actor: null, keyId: 'other-key', keyVersion: 2, payload: seal(k2, item('Other'), ctx(2, 1, 'other-key')) },
  ]
  const current = { id: 'i1', vault: 'v1', keyId: 'item-key', keyVersion: 2, version: 5, payload: versions[0]!.payload }
  const { rows, unreadable } = readVersions((n) => (n === 2 ? k2 : null), vault, current, versions)
  expect(rows.map((r) => [r.version, r.actor, r.current, r.contents.title, r.passwordChanged])).toEqual([
    [5, 'bob', true, 'Mail', true],
    [4, 'alice', false, 'Mail', false],
    [3, 'alice', false, 'Mail renamed', false],
  ])
  expect(unreadable).toBe(1)
  expect(readVersions(() => k2, vault, { ...current, version: 4 }, versions).rows[0]).toMatchObject({ version: 4, current: true })
  expect(readVersions(() => k2, vault, { ...current, version: 6 }, versions).rows[0]).toMatchObject({ version: 5, current: false })
})

it('restores a version as the next revision under the current key', async () => {
  const k1 = await key(1), k2 = await key(2)
  const rotated = { ...vault, keyVersion: 2 }
  const saved: SavedVersion = { version: 2, at: '', actor: 'alice', keyId: 'item-key', keyVersion: 1, payload: seal(k1, item('Mail', 'first'), ctx(1, 2)) }
  const current = { id: 'i1', vault: 'v1', keyId: 'item-key', keyVersion: 2, version: 6, payload: '' }
  expect(open(k2, restoredVersion(k1, k2, rotated, current, saved), ctx(2, 7))).toMatchObject({ title: 'Mail', password: 'first' })
  expect(() => restoredVersion(k1, k2, rotated, current, { ...saved, keyId: 'other' })).toThrow()
})

it('opens a vault key only from a grant by the verified owner, or one the session already holds', async () => {
  const alice = testIdentity('alice')
  const session = new VaultSession(alice)
  locks.push(session)
  const k = await key()
  const page: NamePage = {
    vault: { id: 'v1', owner: 'bob', keyId: vault.keyId, keyVersion: 1, encryptedName: '' },
    grants: [{ wrappedKey: JSON.stringify(bob.grant(k, alice.publicKey, { vaultId: vault.keyId, keyVersion: 1, recipientId: 'alice' })), keyVersion: 1, sender: 'bob' }],
    senderPublicKey: bob.publicKey,
  }
  expect(vaultKey(session, page, undefined)).toBeNull()
  expect(vaultKey(session, page, alice.publicKey)).toBeNull()
  expect(vaultKey(session, { ...page, grants: [{ ...page.grants[0]!, sender: 'mallory' }] }, bob.publicKey)).toBeNull()
  const opened = vaultKey(session, page, bob.publicKey)!
  expect(opened.equals(k)).toBe(true)
  expect(vaultKey(session, page, undefined)).toBe(opened)
})

it('password history lists each replaced password newest first with the time it was replaced', () => {
  const rows = [['t5', 'pw-3'], ['t4', 'pw-3'], ['t3', 'pw-2'], ['t2', ''], ['t1', 'pw-1']].map(([at, pw]) => ({ at: at!, contents: item('Bank', pw) }))
  expect(oldPasswords(rows, { kind: 'password' })).toEqual([{ replaced: 't4', value: 'pw-2' }, { replaced: 't2', value: 'pw-1' }])
  expect(oldPasswords(rows.slice(0, 1), { kind: 'password' })).toEqual([])
})

it('a field slot follows its field by id, or by section and label when it has none', () => {
  const c = { ...item('Server'), sections: [
    { title: '', fields: [{ label: 'Renamed', value: 'key-2', concealed: true, id: 'k' }] },
    { title: 'Admin', fields: [{ label: 'Root', value: 'root-2', concealed: true, kind: 'password' }] },
  ] }
  expect(slotValue(c, { kind: 'field', id: 'k', section: 'x', label: 'Key' })).toBe('key-2')
  expect(slotValue(c, { kind: 'field', section: 'Admin', label: 'Root' })).toBe('root-2')
  expect(slotValue(c, { kind: 'field', section: '', label: 'Root' })).toBe('')
})

it('retires the historical key when trusted rotation metadata arrives with a cached current key', async () => {
  const identity = testIdentity('alice')
  const session = new VaultSession(identity)
  const old = await key(1), current = await key(2)
  try {
    session.observe(vault.keyId, 1, 2)
    session.attach(old); session.attach(current)
    const page: NamePage = {
      vault: { ...vault, keyVersion: 2, encryptedName: 'not needed to look up cached key' },
      senderPublicKey: identity.publicKey,
      grants: [{ keyVersion: 2, sender: identity.personId, wrappedKey: 'not needed to look up cached key' }],
    }
    expect(vaultKey(session, page, identity.publicKey)).toBe(current)
    expect(old.locked).toBe(true)
    expect(current.locked).toBe(false)
  } finally { session.lock() }
})
