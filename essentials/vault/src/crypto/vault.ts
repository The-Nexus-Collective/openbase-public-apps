import { xchacha20poly1305 } from '@noble/ciphers/chacha.js'
import { argon2idAsync } from '@noble/hashes/argon2.js'
import { blake2b } from '@noble/hashes/blake2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { base64urlnopad } from '@scure/base'
import nacl from 'tweetnacl'

// This module is client-only. Never import it into a server action.
// All serialized objects below contain public metadata or ciphertext only.
export const PROFILE_FORMAT = 'vault-profile-argon2id-3-64m-v1' as const
export const MAX_ITEM_BYTES = 32_768
const MEMORY_BYTES = 64 * 1024 * 1024
const OPERATIONS = 3
const KEY_BYTES = 32
const NONCE_BYTES = 24
const TAG_BYTES = 16

export interface Ciphertext {
  format: 'xchacha20poly1305-v1'
  nonce: string
  data: string
}
export interface LockedProfile {
  format: typeof PROFILE_FORMAT
  personId: string
  publicKey: string
  salt: string
  encryptedPrivateKey: Ciphertext
}
export interface ItemContext {
  vaultId: string
  itemId: string
  keyVersion: number
  revision: number
}
export interface GrantContext {
  vaultId: string
  keyVersion: number
  recipientId: string
}
export interface KeyGrant {
  format: 'curve25519-xsalsa20poly1305-v1'
  nonce: string
  data: string
}

export class VaultCryptoError extends Error {
  constructor(message = 'Unable to unlock or authenticate encrypted data') {
    super(message)
    this.name = 'VaultCryptoError'
  }
}

export const SHARE_CRYPTO_ERROR = 'Unable to open shared item'

export class ShareCryptoError extends VaultCryptoError {
  constructor() {
    super(SHARE_CRYPTO_ERROR)
    this.name = 'ShareCryptoError'
  }
}

async function ready() {
  if (typeof globalThis.crypto?.getRandomValues !== 'function') throw new VaultCryptoError('Secure random generation is unavailable')
}
function randomBytes(length: number): Uint8Array { return globalThis.crypto.getRandomValues(new Uint8Array(length)) }
const utf8 = (value: string) => new TextEncoder().encode(value)
const wipe = (value: Uint8Array) => value.fill(0)

function id(value: string): string {
  if (typeof value !== 'string' || !value.length || value.length > 200) throw new VaultCryptoError('Invalid identifier')
  return value
}
function version(value: number): number {
  if (!Number.isSafeInteger(value) || value < 1) throw new VaultCryptoError('Invalid version')
  return value
}
function encode(value: Uint8Array): string {
  return base64urlnopad.encode(value)
}
function decode(value: string, min: number, max = min): Uint8Array {
  if (typeof value !== 'string' || value.length > Math.ceil(max * 4 / 3)) throw new VaultCryptoError()
  try {
    const bytes = base64urlnopad.decode(value)
    if (bytes.length < min || bytes.length > max || encode(bytes) !== value) throw new VaultCryptoError()
    return bytes
  } catch { throw new VaultCryptoError() }
}
function assertPeerKey(publicKey: Uint8Array, privateKey: Uint8Array): void {
  const shared = nacl.scalarMult(privateKey, publicKey)
  try {
    if (shared.every((byte) => byte === 0)) throw new VaultCryptoError('Invalid recipient key')
  } finally { wipe(shared) }
}
function itemContext(c: ItemContext): string {
  return JSON.stringify(['vault-item-v1', id(c.vaultId), id(c.itemId), version(c.keyVersion), version(c.revision)])
}
function grantContext(c: GrantContext, sender: string, recipient: string): string {
  return JSON.stringify(['vault-grant-v1', id(c.vaultId), version(c.keyVersion), id(c.recipientId), sender, recipient])
}
function profileContext(p: Pick<LockedProfile, 'personId' | 'publicKey'>): string {
  return JSON.stringify([PROFILE_FORMAT, id(p.personId), p.publicKey])
}
function ownContext(p: Pick<Identity, 'personId' | 'publicKey'>, purpose: string): string {
  return JSON.stringify(['vault-own-v1', id(p.personId), p.publicKey, id(purpose)])
}
function cliKeyContext(cliKeyId: string, vaultId: string, keyVersion: number): string {
  return JSON.stringify(['vault-cli-key-v1', id(cliKeyId), id(vaultId), version(keyVersion)])
}
function seal(plain: Uint8Array, key: Uint8Array, context: string): Ciphertext {
  const nonce = randomBytes(NONCE_BYTES)
  const encrypted = xchacha20poly1305(key, nonce, utf8(context)).encrypt(plain)
  return { format: 'xchacha20poly1305-v1', nonce: encode(nonce), data: encode(encrypted) }
}
function open(envelope: Ciphertext, key: Uint8Array, context: string, max: number): Uint8Array {
  try {
    if (!envelope || envelope.format !== 'xchacha20poly1305-v1') throw new VaultCryptoError()
    return xchacha20poly1305(key, decode(envelope.nonce, NONCE_BYTES), utf8(context))
      .decrypt(decode(envelope.data, TAG_BYTES, max + TAG_BYTES))
  } catch { throw new VaultCryptoError() }
}
async function derive(password: Uint8Array, salt: Uint8Array): Promise<Uint8Array> {
  // Parameters are fixed by the format, not controlled by an untrusted record.
  if (!(password instanceof Uint8Array) || !password.length || password.length > 1024) {
    throw new VaultCryptoError('Invalid master password length')
  }
  return argon2idAsync(password, salt, { t: OPERATIONS, m: MEMORY_BYTES / 1024, p: 1, dkLen: KEY_BYTES, version: 0x13 })
}

/** Mutable secrets remain private and cannot accidentally serialize to JSON. */
export class Identity {
  #secret: Uint8Array | null
  readonly personId: string
  readonly publicKey: string
  private constructor(personId: string, secret: Uint8Array) {
    this.personId = id(personId)
    this.#secret = secret
    this.publicKey = encode(nacl.scalarMult.base(secret))
  }
  static async create(personId: string, password: Uint8Array): Promise<{ profile: LockedProfile; identity: Identity }> {
    await ready()
    id(personId)
    if (password.length < 14) throw new VaultCryptoError('Use a master password of at least 14 UTF-8 bytes')
    const salt = randomBytes(16)
    const masterKey = await derive(password, salt)
    let identity: Identity | undefined
    try {
      identity = new Identity(personId, randomBytes(KEY_BYTES))
      const profile: LockedProfile = {
        format: PROFILE_FORMAT, personId, publicKey: identity.publicKey, salt: encode(salt),
        encryptedPrivateKey: seal(identity.#key(), masterKey, profileContext(identity)),
      }
      return { profile, identity }
    } catch (error) {
      identity?.lock()
      throw error
    } finally { wipe(masterKey) }
  }
  static async unlock(profile: LockedProfile, expectedPersonId: string, password: Uint8Array): Promise<Identity> {
    await ready()
    if (!profile || profile.format !== PROFILE_FORMAT || profile.personId !== id(expectedPersonId)) throw new VaultCryptoError()
    decode(profile.publicKey, KEY_BYTES)
    const masterKey = await derive(password, decode(profile.salt, 16))
    let secret: Uint8Array | undefined
    try {
      secret = open(profile.encryptedPrivateKey, masterKey, profileContext(profile), KEY_BYTES)
      if (secret.length !== KEY_BYTES || encode(nacl.scalarMult.base(secret)) !== profile.publicKey) throw new VaultCryptoError()
      return new Identity(profile.personId, secret)
    } catch {
      if (secret) wipe(secret)
      throw new VaultCryptoError()
    } finally { wipe(masterKey) }
  }
  static fromSecret(personId: string, secret: Uint8Array, expectedPublicKey: string): Identity {
    if (!(secret instanceof Uint8Array) || secret.length !== KEY_BYTES) throw new VaultCryptoError()
    const identity = new Identity(personId, secret.slice())
    if (identity.publicKey !== expectedPublicKey) {
      identity.lock()
      throw new VaultCryptoError()
    }
    return identity
  }
  exportSecret(): Uint8Array { return this.#key().slice() }
  sealOwn(plaintext: Uint8Array, purpose: string): Ciphertext {
    if (!(plaintext instanceof Uint8Array) || plaintext.length > MAX_ITEM_BYTES) throw new VaultCryptoError('Item is too large')
    const key = this.#ownKey(purpose)
    try { return seal(plaintext, key, ownContext(this, purpose)) } finally { wipe(key) }
  }
  openOwn(envelope: Ciphertext, purpose: string): Uint8Array {
    const key = this.#ownKey(purpose)
    try { return open(envelope, key, ownContext(this, purpose), MAX_ITEM_BYTES) } finally { wipe(key) }
  }
  #ownKey(purpose: string): Uint8Array {
    return blake2b(utf8(`vault-own-key-v1\u0000${id(purpose)}`), { key: this.#key(), dkLen: KEY_BYTES })
  }
  #key(): Uint8Array {
    if (!this.#secret) throw new VaultCryptoError('Vault is locked')
    return this.#secret
  }
  get locked(): boolean { return this.#secret === null }
  lock(): void {
    if (this.#secret) wipe(this.#secret)
    this.#secret = null
  }
  toJSON(): never { throw new VaultCryptoError('An unlocked identity cannot be serialized') }

  /** Caller must verify/pin the recipient key before granting access. */
  grant(vault: VaultKey, recipientPublicKey: string, context: GrantContext): KeyGrant {
    const recipient = decode(recipientPublicKey, KEY_BYTES)
    assertPeerKey(recipient, this.#key())
    const nonce = randomBytes(NONCE_BYTES)
    const binding = utf8(grantContext(context, this.publicKey, recipientPublicKey))
    // Fixed 32-byte key followed by authenticated context; no secret JSON strings.
    const payload = vault.grantPayload(binding, context)
    try {
      const data = nacl.box(payload, nonce, recipient, this.#key())
      return { format: 'curve25519-xsalsa20poly1305-v1', nonce: encode(nonce), data: encode(data) }
    } finally { wipe(payload) }
  }
  /** expectedSenderPublicKey must come from a verified/pinned identity, not the grant. */
  accept(grant: KeyGrant, expectedSenderPublicKey: string, context: GrantContext): VaultKey {
    this.#key()
    let payload: Uint8Array | null | undefined
    try {
      if (!grant || grant.format !== 'curve25519-xsalsa20poly1305-v1' || context.recipientId !== this.personId) throw new VaultCryptoError()
      assertPeerKey(decode(expectedSenderPublicKey, KEY_BYTES), this.#key())
      payload = nacl.box.open(decode(grant.data, KEY_BYTES + TAG_BYTES, 2048),
        decode(grant.nonce, NONCE_BYTES), decode(expectedSenderPublicKey, KEY_BYTES), this.#key())
      const expected = utf8(grantContext(context, expectedSenderPublicKey, this.publicKey))
      if (!payload || payload.length !== KEY_BYTES + expected.length || !nacl.verify(payload.subarray(KEY_BYTES), expected)) throw new VaultCryptoError()
      return VaultKey.fromGrant(payload.slice(0, KEY_BYTES), context)
    } catch { throw new VaultCryptoError() }
    finally { if (payload) wipe(payload) }
  }
}

export class VaultKey {
  #key: Uint8Array | null
  readonly vaultId: string
  readonly keyVersion: number
  private constructor(bytes: Uint8Array, context: Pick<GrantContext, 'vaultId' | 'keyVersion'>) {
    this.vaultId = id(context.vaultId)
    this.keyVersion = version(context.keyVersion)
    this.#key = bytes
  }
  static async create(vaultId: string, keyVersion = 1): Promise<VaultKey> {
    await ready()
    id(vaultId); version(keyVersion)
    return new VaultKey(randomBytes(KEY_BYTES), { vaultId, keyVersion })
  }
  /** Internal transport boundary; takes ownership of the decrypted key buffer. */
  static fromGrant(bytes: Uint8Array, context: GrantContext): VaultKey {
    if (bytes.length !== KEY_BYTES) throw new VaultCryptoError()
    return new VaultKey(bytes, context)
  }
  #assertContext(context: Pick<GrantContext, 'vaultId' | 'keyVersion'>): Uint8Array {
    if (!this.#key) throw new VaultCryptoError('Vault is locked')
    if (context.vaultId !== this.vaultId || context.keyVersion !== this.keyVersion) throw new VaultCryptoError()
    return this.#key
  }
  grantPayload(binding: Uint8Array, context: GrantContext): Uint8Array {
    const bytes = this.#assertContext(context)
    const payload = new Uint8Array(KEY_BYTES + binding.length)
    payload.set(bytes); payload.set(binding, KEY_BYTES)
    return payload
  }
  encrypt(plaintext: Uint8Array, context: ItemContext): Ciphertext {
    if (!(plaintext instanceof Uint8Array) || plaintext.length > MAX_ITEM_BYTES) throw new VaultCryptoError('Item is too large')
    return seal(plaintext, this.#assertContext(context), itemContext(context))
  }
  decrypt(envelope: Ciphertext, context: ItemContext): Uint8Array {
    return open(envelope, this.#assertContext(context), itemContext(context), MAX_ITEM_BYTES)
  }
  deriveId(label: string): string {
    const key = this.#assertContext(this)
    const bytes = blake2b(utf8(`vault-import-id-v1\u0000${this.vaultId}\u0000${label}`), { key, dkLen: 16 })
    bytes[6] = (bytes[6]! & 0x0f) | 0x40
    bytes[8] = (bytes[8]! & 0x3f) | 0x80
    const hex = bytesToHex(bytes)
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
  }
  /** Seals this key under an access key of the command-line tool, bound to that key's id and this vault's version. */
  sealUnder(accessKey: Uint8Array, cliKeyId: string): Ciphertext {
    if (accessKey.length !== KEY_BYTES) throw new VaultCryptoError()
    return seal(this.#assertContext(this), accessKey, cliKeyContext(cliKeyId, this.vaultId, this.keyVersion))
  }
  /** The other side of [`sealUnder`]: what a headless client opens with the access key it was given. */
  static openSealed(envelope: Ciphertext, accessKey: Uint8Array, cliKeyId: string, context: Pick<GrantContext, 'vaultId' | 'keyVersion'>): VaultKey {
    if (accessKey.length !== KEY_BYTES) throw new VaultCryptoError()
    const bytes = open(envelope, accessKey, cliKeyContext(cliKeyId, id(context.vaultId), version(context.keyVersion)), KEY_BYTES)
    if (bytes.length !== KEY_BYTES) throw new VaultCryptoError()
    return new VaultKey(bytes, context)
  }
  equals(other: VaultKey): boolean {
    if (!this.#key || !other.#key) throw new VaultCryptoError('Vault is locked')
    return this.vaultId === other.vaultId && this.keyVersion === other.keyVersion && nacl.verify(this.#key, other.#key)
  }
  get locked(): boolean { return this.#key === null }
  lock(): void {
    if (this.#key) wipe(this.#key)
    this.#key = null
  }
  toJSON(): never { throw new VaultCryptoError('An unlocked vault key cannot be serialized') }
}

export async function createAccessKey(): Promise<{ bytes: Uint8Array; token: string }> {
  await ready()
  const bytes = randomBytes(KEY_BYTES)
  return { bytes, token: encode(bytes) }
}

export function accessKeyBytes(token: string): Uint8Array {
  return decode(token, KEY_BYTES)
}

export async function publicKeyFingerprint(publicKey: string): Promise<string> {
  await ready()
  return bytesToHex(blake2b(decode(publicKey, KEY_BYTES), { dkLen: 32 }))
}

function shareContext(keyId: string): string {
  return `vault-share-v1:${id(keyId)}`
}

export async function sealShareBytes(plaintext: Uint8Array, keyId: string, maxBytes: number): Promise<{ envelope: Ciphertext; fragment: string }> {
  await ready()
  if (!(plaintext instanceof Uint8Array) || plaintext.length > maxBytes) throw new VaultCryptoError('Item is too large')
  const context = shareContext(keyId)
  const key = randomBytes(KEY_BYTES)
  try {
    return { envelope: seal(plaintext, key, context), fragment: encode(key) }
  } finally {
    wipe(key)
  }
}

export function openShareBytes(envelope: unknown, fragment: string, keyId: string, maxBytes: number): Uint8Array {
  let key: Uint8Array | undefined
  try {
    if (typeof fragment !== 'string' || !fragment || typeof keyId !== 'string' || !keyId) throw new ShareCryptoError()
    const context = shareContext(keyId)
    key = decode(fragment, KEY_BYTES)
    if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) throw new ShareCryptoError()
    return open(envelope as Ciphertext, key, context, maxBytes)
  } catch {
    throw new ShareCryptoError()
  } finally {
    if (key) wipe(key)
  }
}
