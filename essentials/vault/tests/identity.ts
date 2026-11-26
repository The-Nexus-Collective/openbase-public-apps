import nacl from 'tweetnacl'
import { base64urlnopad } from '@scure/base'
import { Identity, PROFILE_FORMAT, VaultKey, type LockedProfile } from '../src/crypto/vault'

export function testIdentity(personId: string): Identity {
  const secret = crypto.getRandomValues(new Uint8Array(32))
  try { return Identity.fromSecret(personId, secret, base64urlnopad.encode(nacl.scalarMult.base(secret))) }
  finally { secret.fill(0) }
}

export async function testProfile(identity: Identity): Promise<LockedProfile> {
  const key = await VaultKey.create(identity.personId)
  try {
    const encryptedPrivateKey = key.encrypt(new Uint8Array(32), { vaultId: identity.personId, itemId: 'profile', keyVersion: 1, revision: 1 })
    return { format: PROFILE_FORMAT, personId: identity.personId, publicKey: identity.publicKey, salt: base64urlnopad.encode(crypto.getRandomValues(new Uint8Array(16))), encryptedPrivateKey }
  } finally { key.lock() }
}
