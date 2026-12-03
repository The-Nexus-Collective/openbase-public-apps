import type { VaultSession } from './crypto/session'
import type { Ciphertext, ItemContext, KeyGrant, VaultKey } from './crypto/vault'
import { readContents, type Contents } from './item'
import type { NamePage } from './naming'

type HeldVault = { keyId: string; keyVersion: number; owner: string; editors?: string[] | null; rotationRequired: boolean }
type ItemRecord = { id: string; vault: string; keyId: string; keyVersion: number; version: number; payload: string }
export type Deleted = ItemRecord & { deletedAt: string; deletedBy?: string | null }
export type SavedVersion = { version: number; at: string; actor: string | null; keyId: string; keyVersion: number; payload: string }
export type VersionRow = { version: number; at: string; actor: string | null; current: boolean; contents: Contents; passwordChanged: boolean }

export const writer = (v: Pick<HeldVault, 'owner' | 'editors'>, me: string) => v.owner === me || !!v.editors?.includes(me)
export const restorable = (v: Pick<HeldVault, 'owner' | 'editors' | 'rotationRequired'>, me: string) => writer(v, me) && !v.rotationRequired

const context = (v: Pick<HeldVault, 'keyId'>, itemId: string, keyVersion: number, revision: number): ItemContext => ({ vaultId: v.keyId, itemId, keyVersion, revision })

function reseal(from: VaultKey, to: VaultKey, payload: string, was: ItemContext, next: ItemContext): string {
  const plain = from.decrypt(JSON.parse(payload) as Ciphertext, was)
  try { return JSON.stringify(to.encrypt(plain, next)) } finally { plain.fill(0) }
}

export function vaultKey(session: VaultSession, page: NamePage, ownerKey: string | undefined, keyVersion = page.vault.keyVersion): VaultKey | null {
  const v = page.vault
  const trusted = !!ownerKey && ownerKey === page.senderPublicKey
  const grant = page.grants.find((g) => g.keyVersion === keyVersion && g.sender === v.owner)
  // Process trusted version metadata even if the current handle is cached.
  if (trusted && grant) session.observe(v.keyId, v.keyVersion, v.pendingKeyVersion)
  try { return session.vault(v.keyId, keyVersion) } catch { if (!trusted || !grant) return null }
  if (!grant) return null
  const key = session.identity().accept(JSON.parse(grant.wrappedKey) as KeyGrant, page.senderPublicKey, { vaultId: v.keyId, keyVersion, recipientId: session.identity().personId })
  session.attach(key)
  return key
}

const offered = (v: Pick<HeldVault, 'keyVersion'>, vaultId: string, d: ItemRecord) => d.vault === vaultId && d.keyVersion === v.keyVersion && d.version >= 2

export function readDeleted(key: VaultKey, v: Pick<HeldVault, 'keyId' | 'keyVersion'>, vaultId: string, d: ItemRecord): Contents | null {
  if (!offered(v, vaultId, d)) return null
  return readContents(() => key.decrypt(JSON.parse(d.payload) as Ciphertext, context(v, d.keyId, d.keyVersion, d.version - 1)))
}

export function restoredPayload(key: VaultKey, v: Pick<HeldVault, 'keyId' | 'keyVersion'>, vaultId: string, d: ItemRecord): string {
  if (!offered(v, vaultId, d)) throw new Error('This item was deleted before the vault key was rotated, so it can no longer be restored')
  return reseal(key, key, d.payload, context(v, d.keyId, d.keyVersion, d.version - 1), context(v, d.keyId, v.keyVersion, d.version + 2))
}

export function readVersions(keyFor: (keyVersion: number) => VaultKey | null, v: Pick<HeldVault, 'keyId'>, item: ItemRecord, versions: SavedVersion[]): { rows: VersionRow[]; unreadable: number } {
  const mine = versions.filter((s) => s.keyId === item.keyId && s.version <= item.version)
  const read = mine.map((s) => {
    const key = keyFor(s.keyVersion)
    const contents = key ? readContents(() => key.decrypt(JSON.parse(s.payload) as Ciphertext, context(v, s.keyId, s.keyVersion, s.version))) : null
    return { s, contents }
  })
  const readable = read.filter((r): r is { s: SavedVersion; contents: Contents } => r.contents !== null)
  const rows = readable.map(({ s, contents }, n) => {
    const older = readable[n + 1]
    return { version: s.version, at: s.at, actor: s.actor, current: s.version === item.version, contents, passwordChanged: !!older && older.contents.password !== contents.password }
  })
  return { rows, unreadable: mine.length - rows.length }
}

export function restoredVersion(from: VaultKey, to: VaultKey, v: Pick<HeldVault, 'keyId' | 'keyVersion'>, item: ItemRecord, saved: SavedVersion): string {
  if (saved.keyId !== item.keyId) throw new Error('This version belongs to another item')
  return reseal(from, to, saved.payload, context(v, item.keyId, saved.keyVersion, saved.version), context(v, item.keyId, v.keyVersion, item.version + 1))
}

export type Slot = { kind: 'password' } | { kind: 'field'; id?: string; section: string; label: string }

export function slotValue(c: Contents, slot: Slot): string {
  if (slot.kind === 'password') return c.password
  for (const s of c.sections) {
    const found = s.fields.find((f) => slot.id ? f.id === slot.id : !f.id && s.title === slot.section && f.label === slot.label)
    if (found) return found.value
  }
  return ''
}

export function oldPasswords(rows: Array<{ at: string; contents: Contents }>, slot: Slot): Array<{ replaced: string; value: string }> {
  const values = rows.map((row) => ({ at: row.at, value: slotValue(row.contents, slot) }))
  return values.slice(1).flatMap((older, n) => older.value && older.value !== values[n]!.value ? [{ replaced: values[n]!.at, value: older.value }] : [])
}
