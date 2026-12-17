import type { HistoryTruncation } from './recovery-limits'
import { MAX_CLI_KEY_LABEL } from './cli-keys'
import type { ShareLink } from '@openbase/app-sdk/server'
import { f, type InputOfFields, type RecordOf } from '@openbase/app-sdk'
import type app from '../openbase.app'

const required = () => f.string({ required: true })
const ciphertext = (kind: 'item' | 'grant' | 'share') =>
  kind === 'share' ? f.text({ required: true, maxLength: 14000 }) : f.string({ required: true, maxLength: kind === 'item' ? 10000 : 4096 })
const versionField = () => f.number({ required: true, integer: true, min: 1 })
const role = () => f.enum(['editor', 'viewer'] as const, { required: true })

export const requests = {
  setupProfile: { publicKey: required(), salt: required(), encryptedPrivateKey: ciphertext('grant'), format: required() },
  getProfile: {},
  getPreferences: {},
  savePreferences: { sortBy: f.enum(['title', 'modified', 'created', 'recent'] as const, { required: true }), ascending: f.boolean({ required: true }), idleMinutes: f.number({ required: true, integer: true, min: 1, max: 240 }), recent: f.string({ maxLength: 10000 }) },
  getPublicKey: { person: required() },
  listVaults: {},
  listVaultRecovery: { offset: f.number({ integer: true, min: 0 }) },
  deleteSharedVault: { vault: required(), expectedVersion: versionField(), confirmed: f.boolean({ required: true }) },
  restoreSharedVault: { vault: required(), expectedVersion: versionField() },
  createVault: { kind: f.enum(['personal', 'shared'] as const, { required: true }), keyId: required(), encryptedName: ciphertext('item'), wrappedKey: ciphertext('grant') },
  listItems: { vault: required(), after: f.string({ maxLength: 1000 }), limit: f.number({ integer: true, min: 1, max: 500 }) },
  resolveItemLink: { item: required() },
  saveItem: { vault: required(), expectedVersion: versionField(), keyId: required(), keyVersion: versionField(), payload: ciphertext('item'), item: f.string(), expectedItemVersion: f.number({ integer: true, min: 1 }), movedFrom: f.string(), movedFromVault: f.string(), movedFromVersion: f.number({ integer: true, min: 1 }) },
  getAttachment: { vault: required(), item: required() },
  prepareAttachment: { vault: required(), item: required(), expectedItemVersion: versionField() },
  saveAttachment: { vault: required(), item: required(), expectedItemVersion: versionField(), keyVersion: versionField(), payload: ciphertext('item'), descriptor: f.string({ required: true, maxLength: 4096 }), blob: f.file({ required: true }) },
  importItems: { vault: required(), expectedVersion: versionField(), keyVersion: versionField(), items: f.json({ required: true, description: 'Array of { keyId: client UUID, payload: serialized authenticated ciphertext envelope }, 1 to 90 rows. Requires an unlocked local client.' }) },
  updateItems: { vault: required(), expectedVersion: versionField(), keyVersion: versionField(), items: f.json({ required: true, description: 'Array of { id: item record UUID, keyId: its client UUID, expectedItemVersion: its current version, payload: serialized authenticated ciphertext envelope for the next revision }, 1 to 90 rows. Requires an unlocked local client.' }) },
  deleteItem: { vault: required(), expectedVersion: versionField(), item: required(), expectedItemVersion: versionField() },
  listDeletedItems: { vault: required() },
  restoreItem: { vault: required(), expectedVersion: versionField(), item: required(), keyId: required(), expectedItemVersion: versionField(), payload: ciphertext('item') },
  itemHistory: { vault: required(), item: required() },
  grantAccess: { vault: required(), expectedVersion: versionField(), recipient: required(), role: role(), wrappedKey: ciphertext('grant'), keyVersion: versionField() },
  revokeAccess: { vault: required(), expectedVersion: versionField(), recipient: required() },
  changeRole: { vault: required(), expectedVersion: versionField(), recipient: required(), role: role() },
  startRotation: { vault: required(), expectedVersion: versionField(), keyVersion: versionField(), grants: f.json({ required: true, description: 'Array of { recipient: member UUID, wrappedKey: serialized encrypted key grant } for exactly the remaining members. Requires an unlocked local client.' }) },
  rotateItems: { vault: required(), keyVersion: versionField(), items: f.json({ required: true, description: 'Array of { id: item record UUID, expectedItemVersion: its current version, payload: serialized authenticated ciphertext envelope under the pending key }, 1 to 90 rows. Requires an unlocked local client.' }) },
  finishRotation: { vault: required(), expectedVersion: versionField(), keyVersion: versionField(), encryptedName: ciphertext('item') },
  relabelVault: { vault: required(), expectedVersion: versionField(), encryptedName: ciphertext('item') },
  abortRotation: { vault: required(), expectedVersion: versionField() },
  rotationStatus: { vault: required() },
  shareItem: { vault: required(), expectedVersion: f.number({ integer: true, min: 1 }), item: required(), keyId: required(), payload: ciphertext('share'), expiresAt: f.string({ required: true, maxLength: 40 }), maxOpens: f.number({ integer: true, min: 1, max: 1 }) },
  createCliKey: { keyId: required(), label: f.string({ required: true, maxLength: MAX_CLI_KEY_LABEL }), vaults: f.json({ required: true, description: 'Array of { id: vault record UUID, keyId: its client UUID, keyVersion: its current key version, key: that vault key sealed under the access key } for 1 to 20 vaults. Requires an unlocked local client; the access key itself never reaches the server.' }), expiresAt: f.string({ required: true, maxLength: 40 }) },
  listCliKeys: {},
  getCliKey: { keyId: required() },
  revokeCliKey: { keyId: required() },
  listShares: { vault: required(), item: f.string({ maxLength: 36 }) },
  revokeShare: { id: required() },
}

export type ActionName = keyof typeof requests
export type Request<A extends ActionName> = InputOfFields<(typeof requests)[A]>

export type SealedVaultKey = { id: string; keyId: string; keyVersion: number; key: string }
export type ListedCliKey = { keyId: string; label: string; vaults: string[]; createdAt: string; expiresAt: string }
export type ImportRow = { keyId: string; payload: string }
export type UpdateRow = { id: string; keyId: string; expectedItemVersion: number; payload: string }
export type RotateRow = { id: string; expectedItemVersion: number; payload: string; attachmentDescriptor?: string }
export type GrantRow = { recipient: string; wrappedKey: string }

type Collections = typeof app.collections
export type VaultRecord = RecordOf<Collections['vaults']>
export type ItemRecord = RecordOf<Collections['items']>
export type AttachmentRecord = Pick<RecordOf<Collections['attachments']>, 'id' | 'blob'> & { keyVersion: number; descriptor: string }
export type GrantRecord = RecordOf<Collections['keyGrants']>
export type ProfileRecord = RecordOf<Collections['profiles']>
export type PublicKeyRecord = RecordOf<Collections['publicKeys']>
export type ShareRecord = RecordOf<Collections['shares']>
export type DeletedItem = ItemRecord & { deletedAt: string; deletedBy?: string | null }

export type VaultRecovery = {
  id: string
  version: number
  keyId: string
  keyVersion: number
  encryptedName: string
  wrappedKey: string
  recoverUntil: string | null
}

export type Removed = { deleted: boolean }
export type Changed = { id: string; version: number; keyId?: string }
export type Batch = { results: [Changed, ...Changed[]] }

export type Profile = { format: string; personId: string; publicKey: string; salt: string; encryptedPrivateKey: unknown }
export type Preferences = { sortBy: Request<'savePreferences'>['sortBy']; ascending: boolean; idleMinutes: number; recent?: string }
export type ItemsPage = { vault: VaultRecord; items: ItemRecord[]; grant: GrantRecord; grants: GrantRecord[]; senderPublicKey: string; next: string | null }
export type HistoryVersion = { version: number; at: string; actor: string | null; keyId: string; keyVersion: number; payload: string }
export type RotationStatus = { keyVersion: number; pendingKeyVersion: number | null; total: number; remaining: number }
export type ShareSummary = { id: string; item: string; expiresAt: string }
export type ListedShare = {
  id: string
  vault: string
  item: string
  linkId: string
  createdBy: string | null
  createdAt: string
  expiresAt: string
  revokedAt: string | null
  maxOpens: number | null
  opened: number
}

export type Responses = {
  setupProfile: { results: [ProfileRecord, PublicKeyRecord] }
  getProfile: Profile | null
  getPreferences: Preferences | null
  savePreferences: Preferences
  getPublicKey: PublicKeyRecord
  listVaults: VaultRecord[]
  listVaultRecovery: { vaults: VaultRecovery[]; next: number | null }
  deleteSharedVault: { state: 'preparing' | 'deleted'; version: number }
  restoreSharedVault: { restored: true }
  createVault: { results: [VaultRecord, GrantRecord] }
  listItems: ItemsPage
  resolveItemLink: { vault: string; item: string } | null,
  saveItem: { results: [VaultRecord, ItemRecord] }
  getAttachment: AttachmentRecord | null
  prepareAttachment: { keyVersion: number }
  saveAttachment: { attachment: AttachmentRecord; results: [VaultRecord, ItemRecord] }
  importItems: Batch & { inTrash?: number }
  updateItems: Batch
  deleteItem: { results: [VaultRecord, Removed] }
  listDeletedItems: { items: DeletedItem[]; hasMore?: boolean }
  restoreItem: { results: [VaultRecord, ItemRecord] }
  itemHistory: { versions: HistoryVersion[]; truncation?: HistoryTruncation }
  grantAccess: { results: [VaultRecord, GrantRecord] }
  revokeAccess: { results: Array<Removed | VaultRecord> }
  changeRole: { results: [Changed] }
  startRotation: Batch
  rotateItems: Batch
  finishRotation: { results: Array<Removed | Changed> }
  relabelVault: { results: [Changed] }
  abortRotation: { results: Array<Removed | Changed> }
  rotationStatus: RotationStatus
  shareItem: { url: string; share: ShareSummary; link: ShareLink }
  createCliKey: { key: ListedCliKey }
  listCliKeys: { keys: ListedCliKey[] }
  getCliKey: { keyId: string; vaults: SealedVaultKey[]; expiresAt: string }
  revokeCliKey: { revoked: boolean }
  listShares: { items: ListedShare[] }
  revokeShare: { revoked: boolean }
}
