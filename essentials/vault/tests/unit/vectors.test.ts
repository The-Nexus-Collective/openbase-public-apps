import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { beforeAll, describe, expect, it } from 'vitest'
import sodium from 'libsodium-wrappers-sumo'
import { base64urlnopad } from '@scure/base'
import { Identity, MAX_ITEM_BYTES, PROFILE_FORMAT, VaultKey, publicKeyFingerprint, type Ciphertext, type GrantContext, type ItemContext, type KeyGrant, type LockedProfile } from '../../src/crypto/vault'
import { EMPTY, MAX_ITEM_TEXT, readContents, type Contents } from '../../src/item'
import { encrypt, nameContext, readLabel, sealLabel, type VaultLabel } from '../../src/sealing'

const FORMAT = 'vault-vectors-v1'
const dir = fileURLToPath(new URL('../../desktop/vectors/', import.meta.url))
const paths = { profile: `${dir}profile.json`, ts: `${dir}ts.json`, rust: `${dir}rust.json` }

type ProfileVector = { personId: string; password: string; salt: string; privateKey: string; publicKey: string; masterKey: string; profile: LockedProfile }
type IdentityVector = { personId: string; password: string; publicKey: string; profile: LockedProfile }
type GrantVector = { name: string; vaultKey: string; context: GrantContext; senderPublicKey: string; recipientPublicKey: string; grant: KeyGrant }
type ItemVector = { name: string; vaultKey: string; context: ItemContext; envelope: Ciphertext; payload: unknown; contents: Contents | null }
type OversizedVector = { name: string; bytes: number; payload: unknown }
type NameVector = { name: string; vaultKey: string; keyId: string; keyVersion: number; context: ItemContext; envelope: Ciphertext; payload: unknown; label: VaultLabel | null }
type DerivedIdVector = { vaultKey: string; vaultId: string; keyVersion: number; label: string; id: string }
type FingerprintVector = { publicKey: string; fingerprint: string }
type RotationVector = { name: string; fromKey: string; toKey: string; from: ItemContext; to: ItemContext; before: Ciphertext; after: Ciphertext; payload: unknown }
type Vectors = {
  format: string
  generator: string
  maxItemText: number
  maxItemBytes: number
  identities: IdentityVector[]
  grants: GrantVector[]
  items: ItemVector[]
  oversized: OversizedVector[]
  names: NameVector[]
  derivedIds: DerivedIdVector[]
  fingerprints: FingerprintVector[]
  rotations: RotationVector[]
}

const utf8 = (s: string) => new TextEncoder().encode(s)
const b64 = (b: Uint8Array) => base64urlnopad.encode(b)
const unb64 = (s: string) => base64urlnopad.decode(s)
const seq = (length: number, start: number) => Uint8Array.from({ length }, (_, i) => (start + i) & 0xff)
const random = (length: number) => crypto.getRandomValues(new Uint8Array(length))
const read = <T>(path: string) => JSON.parse(readFileSync(path, 'utf8')) as T
const write = (path: string, value: unknown) => { mkdirSync(dir, { recursive: true }); writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`) }
const vaultKey = (bytes: string, context: { vaultId: string; keyVersion: number }) => VaultKey.fromGrant(unb64(bytes), { ...context, recipientId: 'vectors' })

async function profiles(): Promise<ProfileVector[]> {
  await sodium.ready
  const inputs = [
    { personId: 'person-ascii', password: 'correct horse battery staple', salt: seq(16, 0), privateKey: seq(32, 0x20), nonce: seq(24, 0x40) },
    { personId: 'person-unicode', password: 'zażółć gęślą jaźń 🔐 ✓', salt: seq(16, 0x80), privateKey: seq(32, 0xa0), nonce: seq(24, 0xc0) },
  ]
  return inputs.map(({ personId, password, salt, privateKey, nonce }) => {
    const publicKey = b64(sodium.crypto_scalarmult_base(privateKey))
    const masterKey = sodium.crypto_pwhash(32, utf8(password), salt, 3, 64 * 1024 * 1024, sodium.crypto_pwhash_ALG_ARGON2ID13)
    const data = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(privateKey, utf8(JSON.stringify([PROFILE_FORMAT, personId, publicKey])), null, nonce, masterKey)
    return {
      personId, password, salt: b64(salt), privateKey: b64(privateKey), publicKey, masterKey: b64(masterKey),
      profile: { format: PROFILE_FORMAT, personId, publicKey, salt: b64(salt), encryptedPrivateKey: { format: 'xchacha20poly1305-v1', nonce: b64(nonce), data: b64(data) } },
    }
  })
}

const login = { title: 'Email', kind: 'login', username: 'me@example.test', password: 'pä$$wörd 🔑', url: 'https://mail.example.test', notes: '' }
const full = {
  ...login,
  favorite: true,
  type: 'Login',
  urls: [{ label: 'Admin', url: 'https://admin.example.test' }, { label: '', url: 'https://alt.example.test/login?a=1&b=2' }],
  totp: 'otpauth://totp/Example:me?secret=GEZDGNBVGY3TQOJQ&issuer=Example',
  tags: ['work', 'żółw'],
  notes: 'line one\nline two "quoted" \\ backslash',
  sections: [
    { title: 'Card', fields: [{ label: 'Number', value: '4111 1111 1111 1111', concealed: false }, { label: 'CVV', value: '123', concealed: true }] },
    { title: '', fields: [] },
  ],
}
const passkey = { v: 1, rpId: 'mail.example.test', credentialId: 'q83vEjRWeJCrze8SNFZ4kA', userHandle: 'bWUtYXQtZXhhbXBsZQ', userName: 'me@example.test', userDisplayName: 'Me', algorithm: -7, privateKey: 'ZmFrZS1wa2NzOC1ub3QtYS1yZWFsLWtleQ', created: 1764000000000 }
const typeLabels = ['', 'Item', 'Login', 'Password', 'Credit Card', 'Secure Note', 'Identity', 'Document', 'Software License', 'Bank Account', 'Database', 'Driver License', 'Outdoor License', 'Membership', 'Passport', 'Reward Program', 'Social Security Number', 'Wireless Router', 'Server', 'Email Account', 'API Credential', 'Medical Record', 'SSH Key', 'Crypto Wallet']

function sized(bytes: number, over: object = {}) {
  const base = { ...EMPTY, title: 'Largest item', notes: '', ...over }
  const pad = bytes - utf8(JSON.stringify(base)).length
  const wide = Math.floor(pad / 4)
  return { ...base, notes: 'ż'.repeat(wide) + 'x'.repeat(pad - wide * 2) }
}

function payloads(): Array<{ name: string; payload: unknown }> {
  return [
    { name: 'login-before-extended-format', payload: login },
    { name: 'login-every-field', payload: full },
    { name: 'note', payload: { ...EMPTY, title: 'Wi-Fi', kind: 'note', type: 'Secure Note', notes: 'SSID: home\nKey: hunter2', tags: ['home'] } },
    { name: 'favorite-false-explicit', payload: { ...full, favorite: false } },
    { name: 'favorite-non-boolean', payload: { ...login, favorite: 'yes' } },
    ...typeLabels.map((type) => ({ name: `type-${type || 'none'}`, payload: { ...EMPTY, title: `A ${type || 'plain'} item`, kind: type === 'Login' || type === 'Password' ? 'login' : 'note', type } })),
    { name: 'unknown-extra-field', payload: { ...full, color: 'teal', attachments: [{ id: 'a1', size: 3 }] } },
    { name: 'unknown-type-label', payload: { ...EMPTY, title: 'Boarding pass', kind: 'note', type: 'Boarding Pass' } },
    { name: 'unknown-kind', payload: { ...login, kind: 'card' } },
    { name: 'invalid-field-shape', payload: { ...login, sections: [{ title: 'x', fields: [{ label: 'a', value: 'b' }] }] } },
    { name: 'max-size', payload: sized(MAX_ITEM_TEXT) },
    { name: 'login-with-passkey', payload: { ...full, passkey } },
    { name: 'passkey-unknown-field', payload: { ...login, passkey: { ...passkey, backupState: true } } },
    { name: 'passkey-on-note', payload: { ...login, kind: 'note', passkey } },
    { name: 'passkey-malformed', payload: { ...login, passkey: { ...passkey, privateKey: '' } } },
    { name: 'max-size-with-passkey', payload: sized(MAX_ITEM_TEXT, { passkey }) },
    { name: 'archived-login', payload: { ...full, archived: true, color: 'teal' } },
    { name: 'archived-not-true', payload: { ...login, archived: 'yes' } },
  ]
}

async function generate(): Promise<Vectors> {
  const vaultId = crypto.randomUUID()
  const keys = [1, 2].map((keyVersion) => ({ vaultId, keyVersion, bytes: b64(random(32)) }))
  const owner = await Identity.create('person-owner', utf8('owner master password ✓ żółw'))
  const member = await Identity.create('person-member', utf8('member master password 1234'))
  const identities = [
    { personId: 'person-owner', password: 'owner master password ✓ żółw', publicKey: owner.profile.publicKey, profile: owner.profile },
    { personId: 'person-member', password: 'member master password 1234', publicKey: member.profile.publicKey, profile: member.profile },
  ]
  const grants = keys.flatMap((k) => [owner, member].map((recipient) => {
    const context = { vaultId, keyVersion: k.keyVersion, recipientId: recipient.identity.personId }
    const grant = owner.identity.grant(vaultKey(k.bytes, k), recipient.profile.publicKey, context)
    return { name: `owner-to-${recipient.identity.personId}-v${k.keyVersion}`, vaultKey: k.bytes, context, senderPublicKey: owner.profile.publicKey, recipientPublicKey: recipient.profile.publicKey, grant }
  }))
  const items = payloads().map(({ name, payload }, i) => {
    const k = keys[i % keys.length]!
    const context = { vaultId, itemId: crypto.randomUUID(), keyVersion: k.keyVersion, revision: 1 + (i % 3) }
    const key = vaultKey(k.bytes, k)
    const envelope = JSON.parse(encrypt(key, payload, context)) as Ciphertext
    return { name, vaultKey: k.bytes, context, envelope, payload, contents: readContents(() => key.decrypt(envelope, context)) }
  })
  const oversized = [{ name: 'one-byte-over', bytes: MAX_ITEM_TEXT + 1, payload: sized(MAX_ITEM_TEXT + 1) }]
  const labels: Array<{ name: string; payload: unknown; seal: (key: VaultKey, context: ItemContext) => string }> = [
    { name: 'label-with-avatar', payload: { name: 'Engineering 🛠', avatar: { color: 'amber', icon: 'code' } }, seal: (key, c) => sealLabel(key, { name: 'Engineering 🛠', avatar: { color: 'amber', icon: 'code' } }, c) },
    { name: 'legacy-string-name', payload: 'Personal', seal: (key, c) => encrypt(key, 'Personal', c) },
    { name: 'avatar-outside-set', payload: { name: 'x', avatar: { color: '#f00', icon: 'globe' } }, seal: (key, c) => encrypt(key, { name: 'x', avatar: { color: '#f00', icon: 'globe' } }, c) },
  ]
  const names = keys.flatMap((k) => labels.map(({ name, payload, seal }) => {
    const context = nameContext({ keyId: vaultId, keyVersion: k.keyVersion })
    const key = vaultKey(k.bytes, k)
    const envelope = JSON.parse(seal(key, context)) as Ciphertext
    let label: VaultLabel | null = null
    try { label = readLabel(key.decrypt(envelope, context), vaultId) } catch { label = null }
    return { name: `${name}-v${k.keyVersion}`, vaultKey: k.bytes, keyId: vaultId, keyVersion: k.keyVersion, context, envelope, payload, label }
  }))
  const derivedIds = keys.flatMap((k) => ['1password:abc123', 'żółw\u0000label', ''].map((label) => ({ vaultKey: k.bytes, vaultId, keyVersion: k.keyVersion, label, id: vaultKey(k.bytes, k).deriveId(label) })))
  const fingerprints = await Promise.all(identities.map(async (p) => ({ publicKey: p.publicKey, fingerprint: await publicKeyFingerprint(p.publicKey) })))
  const rotations = payloads().filter(({ name }) => ['login-every-field', 'unknown-extra-field', 'max-size', 'login-with-passkey', 'archived-login'].includes(name)).map(({ name, payload }, i) => {
    const from = { vaultId, itemId: crypto.randomUUID(), keyVersion: 1, revision: 1 + i }
    const to = { ...from, keyVersion: 2, revision: from.revision + 1 }
    const before = JSON.parse(encrypt(vaultKey(keys[0]!.bytes, keys[0]!), payload, from)) as Ciphertext
    const content = readContents(() => vaultKey(keys[0]!.bytes, keys[0]!).decrypt(before, from))!
    const after = JSON.parse(encrypt(vaultKey(keys[1]!.bytes, keys[1]!), content, to)) as Ciphertext
    return { name, fromKey: keys[0]!.bytes, toKey: keys[1]!.bytes, from, to, before, after, payload }
  })
  owner.identity.lock(); member.identity.lock()
  return { format: FORMAT, generator: 'ts', maxItemText: MAX_ITEM_TEXT, maxItemBytes: MAX_ITEM_BYTES, identities, grants, items, oversized, names, derivedIds, fingerprints, rotations }
}

if (process.env.VAULT_WRITE_VECTORS === '1') {
  write(paths.profile, { format: FORMAT, profiles: await profiles() })
  write(paths.ts, await generate())
}

describe('profile vectors', () => {
  const file = read<{ format: string; profiles: ProfileVector[] }>(paths.profile)
  it('are reproduced byte for byte by an independent Argon2id and XChaCha20-Poly1305', async () => {
    expect(file).toEqual({ format: FORMAT, profiles: await profiles() })
  }, 60_000)
  it.each(file.profiles)('unlocks $personId to the expected public key', async (p) => {
    const identity = await Identity.unlock(p.profile, p.personId, utf8(p.password))
    expect(identity.publicKey).toBe(p.publicKey)
    identity.lock()
  }, 60_000)
})

describe.each([['ts', paths.ts], ['rust', paths.rust]].filter(([, path]) => existsSync(path!)))('%s vectors', (generator, path) => {
  const v = read<Vectors>(path!)
  const unlocked = new Map<string, Identity>()

  beforeAll(async () => {
    for (const p of v.identities) unlocked.set(p.personId, await Identity.unlock(p.profile, p.personId, utf8(p.password)))
  }, 120_000)

  it('declare the format and the item limit this code uses', () => {
    expect({ format: v.format, generator: v.generator, maxItemText: v.maxItemText, maxItemBytes: v.maxItemBytes }).toEqual({ format: FORMAT, generator, maxItemText: MAX_ITEM_TEXT, maxItemBytes: MAX_ITEM_BYTES })
  })
  it('unlock every profile to its public key', () => {
    for (const p of v.identities) expect(unlocked.get(p.personId)!.publicKey).toBe(p.publicKey)
  })
  it('open every key grant to its vault key', () => {
    for (const g of v.grants) {
      const key = unlocked.get(g.context.recipientId)!.accept(g.grant, g.senderPublicKey, g.context)
      expect(unlocked.get(g.context.recipientId)!.publicKey).toBe(g.recipientPublicKey)
      expect(key.equals(vaultKey(g.vaultKey, g.context))).toBe(true)
    }
  })
  it('open every item to its payload and read it as the app does', () => {
    for (const item of v.items) {
      const key = vaultKey(item.vaultKey, item.context)
      expect(JSON.parse(new TextDecoder().decode(key.decrypt(item.envelope, item.context))), item.name).toEqual(item.payload)
      expect(readContents(() => key.decrypt(item.envelope, item.context)), item.name).toEqual(item.contents)
    }
  })
  it('hold an item of exactly the limit and refuse one byte more', () => {
    const largest = v.items.find((i) => i.name === 'max-size')!
    for (const item of v.items.filter((i) => i.name.startsWith('max-size'))) expect(vaultKey(item.vaultKey, item.context).decrypt(item.envelope, item.context).length, item.name).toBe(MAX_ITEM_TEXT)
    expect(v.items.find((i) => i.name === 'max-size-with-passkey')?.contents?.passkey).toEqual(passkey)
    for (const o of v.oversized) {
      expect(utf8(JSON.stringify(o.payload)).length).toBe(o.bytes)
      expect(() => encrypt(vaultKey(b64(random(32)), largest.context), o.payload, largest.context)).toThrow(/7 KiB/)
    }
  })
  it('open every vault name to its label', () => {
    for (const n of v.names) {
      const key = vaultKey(n.vaultKey, n.context)
      expect(n.context).toEqual(nameContext(n))
      expect(JSON.parse(new TextDecoder().decode(key.decrypt(n.envelope, n.context))), n.name).toEqual(n.payload)
      if (n.label) expect(readLabel(key.decrypt(n.envelope, n.context), n.keyId), n.name).toEqual(n.label)
      else expect(() => readLabel(key.decrypt(n.envelope, n.context), n.keyId), n.name).toThrow(/Invalid vault name/)
    }
  })
  it('open every rotated item under the next key with the next revision', () => {
    expect(v.rotations.length).toBeGreaterThan(0)
    for (const r of v.rotations) {
      expect(r.to, r.name).toEqual({ ...r.from, keyVersion: r.from.keyVersion + 1, revision: r.from.revision + 1 })
      const from = vaultKey(r.fromKey, r.from), to = vaultKey(r.toKey, r.to)
      expect(JSON.parse(new TextDecoder().decode(from.decrypt(r.before, r.from))), r.name).toEqual(r.payload)
      expect(JSON.parse(new TextDecoder().decode(to.decrypt(r.after, r.to))), r.name).toEqual(r.payload)
      expect(() => to.decrypt(r.before, r.from), r.name).toThrow()
    }
  })
  it('derive every import id and fingerprint', async () => {
    for (const d of v.derivedIds) expect(vaultKey(d.vaultKey, d).deriveId(d.label)).toBe(d.id)
    for (const f of v.fingerprints) expect(await publicKeyFingerprint(f.publicKey)).toBe(f.fingerprint)
  })
})
