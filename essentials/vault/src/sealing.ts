import type { Ciphertext, Identity, ItemContext, KeyGrant, VaultKey } from './crypto/vault'
import { MAX_ITEM_TEXT } from './item'

export const nameContext = (v: { keyId: string; keyVersion: number }): ItemContext => ({ vaultId: v.keyId, itemId: 'name', keyVersion: v.keyVersion, revision: 1 })
export function decode<T>(bytes: Uint8Array): T { try { return JSON.parse(new TextDecoder().decode(bytes)) as T } finally { bytes.fill(0) } }
export function encrypt(key: VaultKey, value: unknown, context: ItemContext): string {
  const plain = new TextEncoder().encode(JSON.stringify(value))
  try {
    if (plain.length > MAX_ITEM_TEXT) throw new Error('An item can contain up to 7 KiB of text')
    return JSON.stringify(key.encrypt(plain, context))
  } finally { plain.fill(0) }
}

export const VAULT_COLORS = ['gray', 'red', 'orange', 'amber', 'green', 'teal', 'blue', 'indigo', 'violet', 'pink'] as const
export const VAULT_ICONS = ['lock', 'briefcase', 'building', 'code', 'globe', 'home', 'mail', 'monitor', 'plane', 'star', 'chart', 'folder', 'gift', 'ship', 'map'] as const
export type VaultAvatar = { color: (typeof VAULT_COLORS)[number]; icon: (typeof VAULT_ICONS)[number] }
export type VaultLabel = { name: string; avatar: VaultAvatar; description?: string }

const isAvatar = (v: unknown): v is VaultAvatar => {
  const a = v as Partial<VaultAvatar> | null
  return !!a && VAULT_COLORS.some((c) => c === a.color) && VAULT_ICONS.some((i) => i === a.icon)
}

export function defaultAvatar(keyId: string): VaultAvatar {
  let h = 0
  for (const c of keyId) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return { color: VAULT_COLORS[h % VAULT_COLORS.length]!, icon: VAULT_ICONS[Math.floor(h / VAULT_COLORS.length) % VAULT_ICONS.length]! }
}

export function readLabel(bytes: Uint8Array, keyId: string): VaultLabel {
  const value = decode<unknown>(bytes)
  if (typeof value === 'string') return { name: value, avatar: defaultAvatar(keyId) }
  const label = value as Partial<VaultLabel> | null
  if (label && typeof label.name === 'string' && isAvatar(label.avatar)) return { name: label.name, avatar: { color: label.avatar.color, icon: label.avatar.icon }, ...(typeof label.description === 'string' && { description: label.description }) }
  throw new Error('Invalid vault name')
}

export const sealLabel = (key: VaultKey, label: VaultLabel, context: ItemContext): string => encrypt(key, { name: label.name, avatar: label.avatar, description: label.description }, context)

export const validVaultLabel = (draft: VaultLabel): VaultLabel | null => {
  const name = draft.name.trim()
  return name ? { ...draft, name } : null
}

type NamedVault = { keyId: string; keyVersion: number; encryptedName: string; owner: string }
export function grantedLabel(identity: Identity, vault: NamedVault, grants: Array<{ wrappedKey: string; keyVersion: number; sender: string }>, senderPublicKey: string): VaultLabel | null {
  const grant = grants.find((g) => g.keyVersion === vault.keyVersion && g.sender === vault.owner)
  if (!grant) return null
  const key = identity.accept(JSON.parse(grant.wrappedKey) as KeyGrant, senderPublicKey, { vaultId: vault.keyId, keyVersion: vault.keyVersion, recipientId: identity.personId })
  try { return readLabel(key.decrypt(JSON.parse(vault.encryptedName) as Ciphertext, nameContext(vault)), vault.keyId) } finally { key.lock() }
}
