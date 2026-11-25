import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { VaultSession } from '../../src/crypto/session'
import { Identity, VaultCryptoError, VaultKey, publicKeyFingerprint } from '../../src/crypto/vault'
import { EMPTY_TRUST, type Trust } from '../src/store'
import { INCONSISTENT, NO_PROFILE, acceptProfile, confirmOwner, openVault, type VaultAccess } from '../src/trust'
import { MEMBER, OWNER } from '../fixtures/platform'

const utf8 = (s: string) => new TextEncoder().encode(s)
let owner: Identity
let member: Identity
let key: VaultKey

beforeAll(async () => {
  owner = await Identity.unlock(OWNER.profile, OWNER.personId, utf8(OWNER.password))
  member = await Identity.unlock(MEMBER.profile, MEMBER.personId, utf8(MEMBER.password))
  key = await VaultKey.create('vault-key', 1)
}, 30_000)
afterAll(() => [owner, member, key].forEach((s) => s.lock()))

const session = () => new VaultSession(Identity.fromSecret(OWNER.personId, owner.exportSecret(), OWNER.publicKey), 60_000)
const grant = (from: Identity, keyVersion = 1, vault = key) =>
  ({ keyVersion, sender: from.personId, wrappedKey: JSON.stringify(from.grant(vault, OWNER.publicKey, { vaultId: 'vault-key', keyVersion, recipientId: OWNER.personId })) })
const access = (from: Identity, over: Partial<VaultAccess> = {}): VaultAccess => ({
  keyId: 'vault-key',
  owner: from.personId,
  keyVersion: 1,
  pendingKeyVersion: null,
  senderPublicKey: from.publicKey,
  grants: [grant(from)],
  ...over,
})
const inconsistent = new VaultCryptoError(INCONSISTENT)

describe('opening a vault (the rules of Vault for Mac’s device trust)', () => {
  it('opens the person’s own vault and remembers its key version', async () => {
    const s = session()
    const opened = await openVault(EMPTY_TRUST, s, access(owner))
    expect(opened).toEqual({ access: { kind: 'opened' }, trust: { ...EMPTY_TRUST, versions: { 'vault-key': 1 } } })
    expect(s.vault('vault-key', 1).equals(key)).toBe(true)
  })

  it('asks to check the fingerprint of an owner it has not pinned', async () => {
    expect(await openVault(EMPTY_TRUST, session(), access(member))).toEqual({ access: { kind: 'verify', owner: MEMBER.personId, fingerprint: await publicKeyFingerprint(MEMBER.publicKey) }, trust: EMPTY_TRUST })
  })

  it('opens a pinned owner’s vault, and blocks it when the owner’s key changed', async () => {
    const pinned = confirmOwner(EMPTY_TRUST, MEMBER.personId, MEMBER.publicKey)
    expect((await openVault(pinned, session(), access(member))).access).toEqual({ kind: 'opened' })
    const changed: Trust = { ...pinned, pins: { [MEMBER.personId]: OWNER.publicKey } }
    expect((await openVault(changed, session(), access(member))).access).toEqual({
      kind: 'changed',
      owner: MEMBER.personId,
      pinned: await publicKeyFingerprint(OWNER.publicKey),
      current: await publicKeyFingerprint(MEMBER.publicKey),
    })
  })

  it('refuses a key version older than one seen before', async () => {
    await expect(openVault({ ...EMPTY_TRUST, versions: { 'vault-key': 2 } }, session(), access(owner))).rejects.toThrow(inconsistent)
  })

  it('refuses grants that are missing, from someone else or for another version', async () => {
    await expect(openVault(EMPTY_TRUST, session(), access(owner, { grants: [] }))).rejects.toThrow(inconsistent)
    const pinned = confirmOwner(EMPTY_TRUST, MEMBER.personId, MEMBER.publicKey)
    await expect(openVault(pinned, session(), access(member, { grants: [grant(member), { ...grant(owner), sender: OWNER.personId }] }))).rejects.toThrow(inconsistent)
    await expect(openVault(EMPTY_TRUST, session(), access(owner, { grants: [grant(owner), { ...grant(owner), keyVersion: 3 }] }))).rejects.toThrow(inconsistent)
    await expect(openVault(EMPTY_TRUST, session(), access(owner, { pendingKeyVersion: 3 }))).rejects.toThrow(inconsistent)
  })

  it('refuses two different keys for one vault version in one session', async () => {
    const s = session()
    await openVault(EMPTY_TRUST, s, access(owner))
    const other = await VaultKey.create('vault-key', 1)
    await expect(openVault(EMPTY_TRUST, s, access(owner, { grants: [grant(owner, 1, other)] }))).rejects.toThrow(inconsistent)
    other.lock()
  })
})

describe('profiles and pins', () => {
  it('takes the first served profile and keeps it', () => {
    const trust = acceptProfile(EMPTY_TRUST, OWNER.profile)
    expect(trust.profile).toEqual(OWNER.profile)
    expect(acceptProfile(trust, OWNER.profile)).toEqual(trust)
    expect(acceptProfile(trust, null)).toEqual(trust)
  })

  it('refuses a changed profile of the same person and starts over for another person', () => {
    const trust = { ...acceptProfile(EMPTY_TRUST, OWNER.profile), pins: { x: 'y' } }
    expect(() => acceptProfile(trust, { ...OWNER.profile, publicKey: MEMBER.publicKey })).toThrow(inconsistent)
    expect(acceptProfile(trust, MEMBER.profile)).toEqual({ ...EMPTY_TRUST, profile: MEMBER.profile })
  })

  it('needs a profile set up on OpenBase.one', () => {
    expect(() => acceptProfile(EMPTY_TRUST, null)).toThrow(NO_PROFILE)
  })

  it('never replaces a pinned owner key', () => {
    const pinned = confirmOwner(EMPTY_TRUST, MEMBER.personId, MEMBER.publicKey)
    expect(confirmOwner(pinned, MEMBER.personId, MEMBER.publicKey)).toBe(pinned)
    expect(() => confirmOwner(pinned, MEMBER.personId, OWNER.publicKey)).toThrow(inconsistent)
  })
})
