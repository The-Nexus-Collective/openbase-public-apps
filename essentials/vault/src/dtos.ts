import type { HistoryTruncation } from './recovery-limits'
import { f, type InputOfFields, type RecordOf } from '@openbase/app-sdk'
import type app from '../openbase.app'

const required = () => f.string({ required: true })
const ciphertext = (kind: 'item' | 'grant') => f.string({ required: true, maxLength: kind === 'item' ? 10000 : 4096 })
const versionField = () => f.number({ required: true, integer: true, min: 1 })
const role = () => f.enum(['editor', 'viewer'] as const, { required: true })

export const requests = {
  setupProfile: { publicKey: required(), salt: required(), encryptedPrivateKey: ciphertext('grant'), format: required() },
  getProfile: {},
  getPreferences: {},
  savePreferences: { sortBy: f.enum(['title', 'modified', 'created', 'recent'] as const, { required: true }), ascending: f.boolean({ required: true }), idleMinutes: f.number({ required: true, integer: true, min: 1, max: 240 }), recent: f.string({ maxLength: 10000 }) },
  getPublicKey: { person: required() },
  listVaults: {},
  createVault: { kind: f.enum(['personal', 'shared'] as const, { required: true }), keyId: required(), encryptedName: ciphertext('item'), wrappedKey: ciphertext('grant') },
  listItems: { vault: required(), after: f.string({ maxLength: 1000 }), limit: f.number({ integer: true, min: 1, max: 500 }) },
  resolveItemLink: { item: required() },
  saveItem: { vault: required(), expectedVersion: versionField(), keyId: required(), keyVersion: versionField(), payload: ciphertext('item'), item: f.string(), expectedItemVersion: f.number({ integer: true, min: 1 }), movedFrom: f.string(), movedFromVault: f.string(), movedFromVersion: f.number({ integer: true, min: 1 }) },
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
}

export type ActionName = keyof typeof requests
export type Request<A extends ActionName> = InputOfFields<(typeof requests)[A]>

export type ImportRow = { keyId: string; payload: string }
export type UpdateRow = { id: string; keyId: string; expectedItemVersion: number; payload: string }
export type RotateRow = { id: string; expectedItemVersion: number; payload: string }
export type GrantRow = { recipient: string; wrappedKey: string }

type Collections = typeof app.collections
export type VaultRecord = RecordOf<Collections['vaults']>
export type ItemRecord = RecordOf<Collections['items']>
export type GrantRecord = RecordOf<Collections['keyGrants']>
export type ProfileRecord = RecordOf<Collections['profiles']>
export type PublicKeyRecord = RecordOf<Collections['publicKeys']>
export type DeletedItem = ItemRecord & { deletedAt: string; deletedBy?: string | null }

export type Removed = { deleted: boolean }
export type Changed = { id: string; version: number; keyId?: string }
export type Batch = { results: [Changed, ...Changed[]] }

export type Profile = { format: string; personId: string; publicKey: string; salt: string; encryptedPrivateKey: unknown }
export type Preferences = { sortBy: Request<'savePreferences'>['sortBy']; ascending: boolean; idleMinutes: number; recent?: string }
export type ItemsPage = { vault: VaultRecord; items: ItemRecord[]; grant: GrantRecord; grants: GrantRecord[]; senderPublicKey: string; next: string | null }
export type HistoryVersion = { version: number; at: string; actor: string | null; keyId: string; keyVersion: number; payload: string }
export type RotationStatus = { keyVersion: number; pendingKeyVersion: number | null; total: number; remaining: number }

export type Responses = {
  setupProfile: { results: [ProfileRecord, PublicKeyRecord] }
  getProfile: Profile | null
  getPreferences: Preferences | null
  savePreferences: Preferences
  getPublicKey: PublicKeyRecord
  listVaults: VaultRecord[]
  createVault: { results: [VaultRecord, GrantRecord] }
  listItems: ItemsPage
  resolveItemLink: { vault: string; item: string } | null,
  saveItem: { results: [VaultRecord, ItemRecord] }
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
}
