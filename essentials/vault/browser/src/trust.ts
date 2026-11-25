import { VaultSession } from '../../src/crypto/session'
import { VaultCryptoError, publicKeyFingerprint, type KeyGrant, type LockedProfile } from '../../src/crypto/vault'
import { EMPTY_TRUST, type Trust } from './store'

export const INCONSISTENT = 'Vault key metadata is inconsistent'
export const NO_PROFILE = 'no_profile'

export type VaultAccess = {
  keyId: string
  owner: string
  keyVersion: number
  pendingKeyVersion: number | null
  senderPublicKey: string
  grants: Array<{ keyVersion: number; sender: string; wrappedKey: string }>
}

export type Access =
  | { kind: 'opened' }
  | { kind: 'verify'; owner: string; fingerprint: string }
  | { kind: 'changed'; owner: string; pinned: string; current: string }

const inconsistent = () => new VaultCryptoError(INCONSISTENT)

const sameProfile = (a: LockedProfile, b: LockedProfile) =>
  a.publicKey === b.publicKey && a.salt === b.salt && a.encryptedPrivateKey.nonce === b.encryptedPrivateKey.nonce && a.encryptedPrivateKey.data === b.encryptedPrivateKey.data

export function acceptProfile(trust: Trust, served: LockedProfile | null | undefined): Trust & { profile: LockedProfile } {
  const stored = trust.profile
  if (!served) {
    if (stored) return { ...trust, profile: stored }
    throw new Error(NO_PROFILE)
  }
  if (!stored) return { ...trust, profile: served }
  if (stored.personId !== served.personId) return { ...EMPTY_TRUST, profile: served }
  if (!sameProfile(stored, served)) throw inconsistent()
  return { ...trust, profile: stored }
}

export function confirmOwner(trust: Trust, owner: string, publicKey: string): Trust {
  const pinned = trust.pins[owner]
  if (pinned === publicKey) return trust
  if (pinned) throw inconsistent()
  return { ...trust, pins: { ...trust.pins, [owner]: publicKey } }
}

export async function openVault(trust: Trust, session: VaultSession, access: VaultAccess): Promise<{ access: Access; trust: Trust }> {
  const stored = trust.versions[access.keyId] ?? 0
  if (access.keyVersion < stored) throw inconsistent()
  const identity = session.identity()
  const me = identity.personId
  const pinned = access.owner === me ? identity.publicKey : trust.pins[access.owner]
  if (!pinned) return { access: { kind: 'verify', owner: access.owner, fingerprint: await publicKeyFingerprint(access.senderPublicKey) }, trust }
  if (pinned !== access.senderPublicKey) {
    return { access: { kind: 'changed', owner: access.owner, pinned: await publicKeyFingerprint(pinned), current: await publicKeyFingerprint(access.senderPublicKey) }, trust }
  }
  const versions = [access.keyVersion, access.pendingKeyVersion].filter((n): n is number => n !== null)
  if (!access.grants.some((g) => g.keyVersion === access.keyVersion) || access.grants.some((g) => g.sender !== access.owner || !versions.includes(g.keyVersion))) throw inconsistent()
  const keys = access.grants.map((g) =>
    identity.accept(JSON.parse(g.wrappedKey) as KeyGrant, access.senderPublicKey, { vaultId: access.keyId, keyVersion: g.keyVersion, recipientId: me }),
  )
  try {
    keys.forEach((key) => session.check(key))
    session.observe(access.keyId, access.keyVersion, access.pendingKeyVersion)
  } catch (error) {
    keys.forEach((key) => key.lock())
    throw error
  }
  const next = access.keyVersion > stored ? { ...trust, versions: { ...trust.versions, [access.keyId]: access.keyVersion } } : trust
  keys.forEach((key) => session.attach(key))
  session.retain(access.keyId, versions)
  return { access: { kind: 'opened' }, trust: next }
}
