import { boundedDeleted, boundedHistory, HISTORY_SCAN_LIMIT } from '../src/recovery-limits'
import { createWorker, defineAction, defineTrigger, OpenBaseError, pageSize, type ActionContext, type AtomicRecordOperation } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { encrypted, invalid, publicKey, uuid } from './envelopes'
import { MAX_BATCH, MAX_BATCH_CHARS } from '../src/batches'
import { MAX_CLI_KEYS, MAX_CLI_KEY_DAYS, MAX_CLI_KEY_VAULTS } from '../src/cli-keys'
import { dateValid } from '../src/field-kinds'
import { IDLE_OPTIONS } from '../src/preferences'
import type { ShareLink } from '@openbase/app-sdk/server'
import { requests, type Batch, type Changed, type DeletedItem, type HistoryVersion, type ImportRow, type ListedCliKey, type ListedShare, type Removed, type Responses, type RotateRow, type SealedVaultKey, type ShareRecord, type UpdateRow } from '../src/dtos'

type Context = ActionContext<typeof app.collections>
type Operation = AtomicRecordOperation<typeof app.collections>
const PROFILE_FORMAT = 'vault-profile-argon2id-3-64m-v1'
const MAX_SHARE_TTL_MS = 30 * 24 * 60 * 60 * 1000
const ISO_DATETIME = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/
function forbidden(): never { throw new OpenBaseError(403, 'forbidden', 'You do not have permission for this operation') }
function conflict(): never { throw new OpenBaseError(409, 'conflict', 'The vault changed. Refresh and try again.') }

async function vaultRecord(ctx: Context, id: string, expectedVersion?: number) {
  const vault = await ctx.db.collection('vaults').get(id)
  if (!vault) throw new OpenBaseError(404, 'not_found', 'Vault not found')
  if (expectedVersion !== undefined && expectedVersion !== vault.version) conflict()
  return vault
}
async function vaultFor(ctx: Context, id: string, expectedVersion?: number) {
  const vault = await vaultRecord(ctx, id, expectedVersion)
  if (vault.deletionPending) throw new OpenBaseError(409, 'vault_deletion_pending', 'Finish removing this vault in Vault for Mac')
  return vault
}
function owner(ctx: Context, vault: Awaited<ReturnType<typeof vaultFor>>) {
  if (vault.owner !== ctx.user.id) forbidden()
}
function canWriteVault(ctx: Context, vault: Awaited<ReturnType<typeof vaultFor>>) {
  return vault.owner === ctx.user.id || !!vault.editors?.includes(ctx.user.id)
}
function editor(ctx: Context, vault: Awaited<ReturnType<typeof vaultFor>>) {
  if (!canWriteVault(ctx, vault)) forbidden()
  if (vault.rotationRequired) throw new OpenBaseError(409, 'rotation_required', 'Rotate the vault key before making changes')
}
function shareExpiry(value: string, now = Date.now()): string {
  const match = ISO_DATETIME.exec(value)
  if (!match || !dateValid(match[1]!)) invalid('Expiry must be in the future and at most 30 days ahead')
  const [hours, minutes, seconds] = [Number(match[2]), Number(match[3]), Number(match[4])]
  if (hours > 23 || minutes > 59 || seconds > 59) invalid('Expiry must be in the future and at most 30 days ahead')
  const ms = Date.parse(value)
  if (Number.isNaN(ms) || ms <= now || ms > now + MAX_SHARE_TTL_MS) invalid('Expiry must be in the future and at most 30 days ahead')
  return value
}
function linkActive(link: ShareLink, now: number): boolean {
  if (link.revokedAt !== null) return false
  if (link.expiresAt !== null && Date.parse(link.expiresAt) <= now) return false
  // A used-up view-once link stays listed until it expires, so the sharer sees it was opened; nobody can read it any more.
  return true
}
async function destroyShare(ctx: Context, share: Pick<ShareRecord, 'id' | 'version'>, knownLinks?: ShareLink[]): Promise<void> {
  const links = knownLinks ?? await ctx.links.list({ collection: 'shares', id: share.id })
  for (const link of links) {
    if (!link.revokedAt) await ctx.links.revoke(link.id)
  }
  await ctx.db.collection('shares').delete(share.id)
  await ctx.db.collection('shares').purge(share.id)
}
async function collectActiveShares(ctx: Context, vaultId: string, itemKeyId?: string): Promise<ListedShare[]> {
  const now = Date.now()
  const shares = await ctx.db.collection('shares').list({
    where: { vault: vaultId, ...(itemKeyId ? { item: itemKeyId } : {}) },
    limit: 200,
  })
  const active: ListedShare[] = []
  for (const share of shares) {
    const links = await ctx.links.list({ collection: 'shares', id: share.id })
    const live = Date.parse(share.expiresAt) > now ? links.find((link) => linkActive(link, now)) : undefined
    if (!live) {
      await destroyShare(ctx, share, links).catch(() => {})
      continue
    }
    active.push({
      id: share.id,
      vault: share.vault,
      item: share.item,
      linkId: live.id,
      createdBy: live.createdBy,
      createdAt: live.createdAt,
      expiresAt: live.expiresAt ?? share.expiresAt,
      revokedAt: live.revokedAt,
      maxOpens: live.maxOpens,
      opened: live.opened,
    })
  }
  return active.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
}
async function purgeMemberShares(ctx: Context, vaultId: string, member: string): Promise<void> {
  let offset = 0
  for (;;) {
    const shares = await ctx.db.collection('shares').list({ where: { vault: vaultId }, limit: 200, offset })
    if (!shares.length) break
    let removed = 0
    for (const share of shares) {
      if (share.createdBy === member) {
        // Purging removes the share's links with it, so this needs no ctx.links call an agent could be refused.
        await ctx.db.collection('shares').delete(share.id)
        await ctx.db.collection('shares').purge(share.id)
        removed++
      }
    }
    if (shares.length < 200) break
    offset += shares.length - removed
  }
}
async function itemsById(ctx: Context, ids: string[]) {
  const size = pageSize(ctx, 50)
  const parts = Array.from({ length: Math.ceil(ids.length / size) }, (_, i) => ids.slice(i * size, (i + 1) * size))
  const found = new Map((await Promise.all(parts.map((part) => ctx.db.collection('items').list({ where: { id: { in: part } }, limit: size })))).flat().map((item) => [item.id, item]))
  return ids.map((id) => found.get(id))
}
const memberIds = (v: Awaited<ReturnType<typeof vaultFor>>) => [...new Set([v.owner, ...(v.editors ?? []), ...(v.viewers ?? [])])]
type Row = Record<string, unknown>
function batch<T>(value: unknown, keys: string[], id: string, check: (row: Row) => void, optional?: string): T[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_BATCH) invalid(`Send 1 to ${MAX_BATCH} items per batch`)
  const seen = new Set<unknown>()
  let chars = 0
  for (const row of value as Row[]) {
    if (!row || typeof row !== 'object' || Array.isArray(row) || seen.has(row[id])) invalid()
    const expected = optional && Object.hasOwn(row, optional) ? [...keys, optional] : keys
    if (Object.keys(row).sort().join(',') !== [...expected].sort().join(',')) invalid()
    if (optional && Object.hasOwn(row, optional)) chars += encrypted(row[optional] as string, 'item').length
    seen.add(row[id])
    chars += encrypted(row.payload as string, 'item').length
    check(row)
  }
  if (chars > MAX_BATCH_CHARS) invalid('This batch is too large')
  return value as T[]
}
function grantSet(value: unknown): Map<string, string> {
  if (!Array.isArray(value) || value.length > 20) invalid()
  const result = new Map<string, string>()
  for (const row of value as Row[]) {
    if (!row || typeof row !== 'object' || Object.keys(row).sort().join(',') !== 'recipient,wrappedKey' || typeof row.recipient !== 'string' || result.has(row.recipient)) invalid()
    result.set(row.recipient, encrypted(row.wrappedKey as string, 'grant'))
  }
  return result
}
const slim = (results: Array<Row>) => results.map((r): Changed | Removed => ('deleted' in r ? r as Removed : { id: r.id as string, version: r.version as number, ...(typeof r.keyId === 'string' ? { keyId: r.keyId } : {}) }))
async function enrolled(ctx: Context, person: string) {
  const key = (await ctx.db.collection('publicKeys').list({ where: { person }, limit: 1 }))[0]
  if (!key) invalid('This member must set up Vault before receiving access')
  return key
}

const setupProfile = defineAction(app, {
  description: 'Register your public key and locally encrypted private key once. Existing profile keys cannot be replaced. Requires encryption in the Vault screen; the assistant must guide the user there, never request passwords or keys, and never invent ciphertext. There is no master-password reset or recovery.', effect: 'write',
  input: requests.setupProfile,
}, async (input, ctx): Promise<Responses['setupProfile']> => {
  if (input.format !== PROFILE_FORMAT || !/^[A-Za-z0-9_-]{22}$/.test(input.salt)) invalid()
  publicKey(input.publicKey); encrypted(input.encryptedPrivateKey, 'profile')
  // Unique person keys and one atomic commit protect concurrent setup requests.
  return ctx.db.atomic({ operations: [
    { op: 'insert', collection: 'profiles', data: { person: ctx.user.id, salt: input.salt, encryptedPrivateKey: input.encryptedPrivateKey, keyVersion: 1 } },
    { op: 'insert', collection: 'publicKeys', data: { person: ctx.user.id, publicKey: input.publicKey, keyVersion: 1 } },
  ] }) as Promise<Responses['setupProfile']>
})
const getProfile = defineAction(app, { description: 'Read your encrypted profile for local unlocking. Does not decrypt it.', effect: 'read', input: requests.getProfile }, async (_input, ctx): Promise<Responses['getProfile']> => {
  const [profiles, own] = await Promise.all([ctx.db.collection('profiles').list({ where: { person: ctx.user.id }, limit: 1 }), enrolled(ctx, ctx.user.id).catch(() => null)])
  const profile = profiles[0]
  if (!profile) return null
  const key = own ?? await enrolled(ctx, ctx.user.id)
  return { format: PROFILE_FORMAT, personId: ctx.user.id, publicKey: key.publicKey, salt: profile.salt, encryptedPrivateKey: JSON.parse(profile.encryptedPrivateKey) }
})
const getPreferences = defineAction(app, { description: 'Read your own Vault list sort, the time after which Vault locks itself, and your encrypted list of recently opened items.', effect: 'read', input: requests.getPreferences }, async (_input, ctx): Promise<Responses['getPreferences']> => {
  const saved = (await ctx.db.collection('preferences').list({ where: { person: ctx.user.id }, limit: 1 }))[0]
  return saved ? { sortBy: saved.sortBy, ascending: saved.ascending, idleMinutes: saved.idleMinutes, ...(saved.recent ? { recent: saved.recent } : {}) } : null
})
const savePreferences = defineAction(app, {
  description: 'Keep your own Vault list sort, the time after which Vault locks itself and, when given, your list of recently opened items encrypted in the Vault screen, for your next visit.', effect: 'write',
  input: requests.savePreferences,
}, async (input, ctx): Promise<Responses['savePreferences']> => {
  if (!IDLE_OPTIONS.includes(input.idleMinutes)) invalid('Choose one of the offered lock times')
  const data = { sortBy: input.sortBy, ascending: input.ascending, idleMinutes: input.idleMinutes, ...(typeof input.recent === 'string' ? { recent: encrypted(input.recent, 'item') } : {}) }
  const saved = (await ctx.db.collection('preferences').list({ where: { person: ctx.user.id }, limit: 1 }))[0]
  if (saved) await ctx.db.collection('preferences').update(saved.id, data, { expectedVersion: saved.version })
  else await ctx.db.collection('preferences').insert({ person: ctx.user.id, ...data })
  return data
})
const getPublicKey = defineAction(app, { description: 'Read a workspace member public key for fingerprint verification before sharing.', effect: 'read', input: requests.getPublicKey }, (input, ctx): Promise<Responses['getPublicKey']> => enrolled(ctx, input.person))
const listVaults = defineAction(app, { description: 'List your accessible vaults. Names require local unlocking in the Vault app. The assistant cannot encrypt, decrypt, create vaults from names, or handle passwords or keys. Guide users to the Vault screen for setup, unlock, creation, item edits, sharing and rotation. There is NO master-password reset or recovery, including by administrators or support.', effect: 'read', api: true, input: requests.listVaults }, async (_input, ctx): Promise<Responses['listVaults']> =>
  (await ctx.db.collection('vaults').list({ limit: 500 })).filter((vault) => !vault.deletionPending))
const createVault = defineAction(app, {
  description: 'Create a vault with a locally encrypted name and a key encrypted for you: your one personal vault, which is never shared, or a vault you may share. Requires the unlocked Vault screen to encrypt locally; assistants must guide users there, never request secrets or invent encrypted inputs.', effect: 'write',
  input: requests.createVault,
}, async (input, ctx): Promise<Responses['createVault']> => {
  await enrolled(ctx, ctx.user.id)
  uuid(input.keyId); encrypted(input.encryptedName, 'item'); encrypted(input.wrappedKey, 'grant')
  if (input.kind === 'personal' && await ctx.db.collection('vaults').count({ owner: ctx.user.id, kind: 'personal' })) invalid('You already have a personal vault')
  return ctx.db.atomic({ operations: [
    { op: 'insert', collection: 'vaults', as: 'vault', data: { owner: ctx.user.id, kind: input.kind, ...(input.kind === 'personal' ? { personalOwner: ctx.user.id } : {}), keyId: input.keyId, encryptedName: input.encryptedName, keyVersion: 1, rotationRequired: false, editors: [], viewers: [] } },
    { op: 'insert', collection: 'keyGrants', data: { vault: { result: 'vault' }, recipient: ctx.user.id, sender: ctx.user.id, wrappedKey: input.wrappedKey, keyVersion: 1 } },
  ] }) as Promise<Responses['createVault']>
})
const listItems = defineAction(app, {
  description: 'Read one page of encrypted items and your encrypted vault-key grants (current and, during a rotation, pending). Pass `next` as `after` for the following page. No plaintext credentials are returned.', effect: 'read', api: true,
  input: requests.listItems,
}, async (input, ctx): Promise<Responses['listItems']> => {
  const vault = await vaultFor(ctx, input.vault)
  const versions = [vault.keyVersion, vault.pendingKeyVersion]
  const [page, held, owned] = await Promise.all([
    ctx.db.collection('items').window({ where: { vault: vault.id }, ...(input.after ? { after: input.after } : {}), limit: input.limit ?? pageSize(ctx, 200) }),
    ctx.db.collection('keyGrants').list({ where: { vault: vault.id, recipient: ctx.user.id }, limit: 5 }),
    enrolled(ctx, vault.owner).catch(() => null),
  ])
  const grants = held.filter((g) => versions.includes(g.keyVersion))
  const grant = grants.find((g) => g.keyVersion === vault.keyVersion)
  if (!grant) forbidden()
  if (grants.some((g) => g.sender !== vault.owner)) conflict()
  const sender = owned ?? await enrolled(ctx, vault.owner)
  return { vault, items: page.items, grant, grants, senderPublicKey: sender.publicKey, next: page.hasAfter ? page.after : null }
})
const resolveItemLink = defineAction(app, {
  description: 'Resolve a selected “Sign in with” link to an individual Vault item the current person can open. No names or encrypted contents are returned.',
  effect: 'read', input: requests.resolveItemLink,
}, async (input, ctx): Promise<Responses['resolveItemLink']> => {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(input.item)) return null
  const items = ctx.db.collection('items')
  const visible = async (item: { id: string; vault: string }) => {
    const vault = await ctx.db.collection('vaults').get(item.vault)
    return vault && !vault.deletionPending && memberIds(vault).includes(ctx.user.id) ? { vault: vault.id, item: item.id } : null
  }
  const exact = await items.get(input.item)
  if (exact) {
    const result = await visible(exact)
    if (result) return result
  }
  const aliases = await items.list({ where: { linkId: input.item }, limit: 2 })
  if (aliases.length !== 1) return null
  return visible(aliases[0]!)
})
const saveItem = defineAction(app, {
  description: 'Save a locally encrypted login or note. Owners and editors only; refuses stale versions and pending key rotation. Requires the unlocked Vault screen to encrypt locally; assistants must guide users there, never request secrets or invent encrypted inputs.', effect: 'write', api: true,
  input: requests.saveItem,
}, async (input, ctx): Promise<Responses['saveItem']> => {
  const vault = await vaultFor(ctx, input.vault, input.expectedVersion)
  editor(ctx, vault)
  if (input.keyVersion !== vault.keyVersion) conflict()
  uuid(input.keyId); encrypted(input.payload, 'item')
  const moved = input.movedFrom !== undefined || input.movedFromVault !== undefined || input.movedFromVersion !== undefined
  let linkId: string | undefined
  if (moved) {
    if (input.item || !input.movedFrom || !input.movedFromVault || !input.movedFromVersion || input.movedFromVault === vault.id) invalid()
    const source = await vaultFor(ctx, input.movedFromVault)
    editor(ctx, source)
    const previous = await ctx.db.collection('items').get(input.movedFrom)
    if (!previous || previous.vault !== source.id || previous.version !== input.movedFromVersion) conflict()
    if (previous.attachmentRecord) throw new OpenBaseError(409, 'attachment_move_unsupported', 'This entry cannot be moved with its attachment yet')
    linkId = previous.linkId || previous.id
  }
  const ops: Operation[] = [{ op: 'update', collection: 'vaults', id: vault.id, expectedVersion: vault.version, patch: {} }]
  if (input.item) {
    const item = await ctx.db.collection('items').get(input.item)
    if (!item || item.vault !== vault.id || item.keyId !== input.keyId || item.version !== input.expectedItemVersion) conflict()
    ops.push({ op: 'update', collection: 'items', id: item.id, expectedVersion: item.version, patch: { payload: input.payload, keyVersion: vault.keyVersion, contentModifiedAt: new Date().toISOString() } })
  } else {
    ops.push({ op: 'insert', collection: 'items', data: { vault: vault.id, keyId: input.keyId, keyVersion: vault.keyVersion, payload: input.payload, ...(linkId ? { linkId } : {}) } })
  }
  return ctx.db.atomic({ operations: ops }) as Promise<Responses['saveItem']>
})
async function attachmentItem(ctx: Context, vaultId: string, itemId: string, expectedVersion?: number) {
  const vault = await vaultFor(ctx, vaultId)
  const item = await ctx.db.collection('items').get(itemId)
  if (!item || item.vault !== vault.id || (expectedVersion !== undefined && item.version !== expectedVersion)) conflict()
  return { vault, item }
}

const getAttachment = defineAction(app, {
  description: 'Read an encrypted attachment descriptor for a current Vault entry. The original filename, type and content require local unlocking.', effect: 'read',
  input: requests.getAttachment,
}, async (input, ctx): Promise<Responses['getAttachment']> => {
  const { item } = await attachmentItem(ctx, input.vault, input.item)
  if (!item.attachmentRecord || !item.attachmentDescriptor) return null
  const record = await ctx.db.collection('attachments').get(item.attachmentRecord)
  if (!record || record.item !== item.id) conflict()
  return { id: record.id, blob: record.blob, keyVersion: item.keyVersion, descriptor: item.attachmentDescriptor }
})

const prepareAttachment = defineAction(app, {
  description: 'Verify current Vault edit access before uploading a locally encrypted attachment.', effect: 'read',
  input: requests.prepareAttachment,
}, async (input, ctx): Promise<Responses['prepareAttachment']> => {
  const { vault, item } = await attachmentItem(ctx, input.vault, input.item, input.expectedItemVersion)
  editor(ctx, vault)
  if (item.attachmentRecord) conflict()
  return { keyVersion: vault.keyVersion }
})

const saveAttachment = defineAction(app, {
  description: 'Attach one locally encrypted file to a current Vault entry. Only the unlocked Vault client should call this with opaque storage and descriptor data.', effect: 'write',
  input: requests.saveAttachment,
}, async (input, ctx): Promise<Responses['saveAttachment']> => {
  const { vault, item } = await attachmentItem(ctx, input.vault, input.item, input.expectedItemVersion)
  editor(ctx, vault)
  if (item.attachmentRecord || input.keyVersion !== vault.keyVersion || item.keyVersion !== input.keyVersion) conflict()
  encrypted(input.descriptor, 'item')
  encrypted(input.payload, 'item')
  if (input.blob.name !== 'vault-attachment.bin' || input.blob.contentType !== 'application/octet-stream' || input.blob.size < 40 || input.blob.size > 10 * 1024 * 1024 + 40) invalid()
  const files = ctx.db.collection('attachments')
  const record = await files.insert({ item: item.id, blob: input.blob })
  const results = await ctx.db.atomic({ operations: [
    { op: 'update', collection: 'vaults', id: vault.id, expectedVersion: vault.version, patch: {} },
    { op: 'update', collection: 'items', id: item.id, expectedVersion: item.version, patch: {
      payload: input.payload, attachmentRecord: record.id, attachmentDescriptor: input.descriptor,
    } },
  ] }).catch(async (error: unknown) => {
    // The failed save never exposes the descriptor or changes the entry.
    // The new ciphertext-only holder is ours; its Trash policy releases the blob.
    await files.delete(record.id).catch(() => undefined)
    throw error
  })
  return { ...results as Pick<Responses['saveAttachment'], 'results'>, attachment: {
    id: record.id, blob: record.blob, keyVersion: item.keyVersion, descriptor: input.descriptor,
  } }
})

const importItems = defineAction(app, {
  description: 'Insert up to 90 locally encrypted items in one batch, for imports. Owners and editors only; refuses stale versions and pending key rotation. Requires the unlocked Vault screen to encrypt locally; assistants must guide users there, never request secrets or invent encrypted inputs.', effect: 'write',
  input: requests.importItems,
}, async (input, ctx): Promise<Responses['importItems']> => {
  const vault = await vaultFor(ctx, input.vault, input.expectedVersion)
  editor(ctx, vault)
  if (input.keyVersion !== vault.keyVersion) conflict()
  const rows = batch<ImportRow>(input.items, ['keyId', 'payload'], 'keyId', (row) => { uuid(row.keyId as string) })
  // The unique index only covers live rows. Preserve a matching Trash entry
  // so this import cannot take the ID that Restore needs.
  const keyIds = rows.map((row) => row.keyId)
  const items = ctx.db.collection('items')
  const existing = new Set<string>(), deleted = new Set<string>()
  for (let at = 0; at < keyIds.length; at += 45) {
    const ids = keyIds.slice(at, at + 45)
    const query = { where: { vault: vault.id, keyId: { in: ids } }, limit: ids.length } as const
    const active = await items.list(query)
    active.forEach((row) => existing.add(row.keyId))
    let absent = ids.filter((id) => !existing.has(id))
    while (absent.length) {
      // Old clients may have left more than one deleted record for an ID.
      // Keep querying unmatched IDs rather than assuming one result per ID.
      const trash = await items.list({ where: { vault: vault.id, keyId: { in: absent } }, limit: absent.length, deleted: true })
      if (!trash.length) break
      trash.forEach((row) => deleted.add(row.keyId))
      absent = absent.filter((id) => !deleted.has(id))
    }
  }
  const inTrash = rows.filter((row) => deleted.has(row.keyId) && !existing.has(row.keyId)).length
  const fresh = rows.filter((row) => !existing.has(row.keyId) && !deleted.has(row.keyId))
  if (!fresh.length) return { results: [{ id: vault.id, version: vault.version }], inTrash }
  const { results } = await ctx.db.atomic({ operations: [
    { op: 'update', collection: 'vaults', id: vault.id, expectedVersion: vault.version, patch: {} },
    ...fresh.map((row): Operation => ({ op: 'insert', collection: 'items', data: { vault: vault.id, keyId: row.keyId, keyVersion: vault.keyVersion, payload: row.payload } })),
  ] })
  return { results: slim(results as Row[]) as Batch['results'], inTrash }
})
const updateItems = defineAction(app, {
  description: 'Replace up to 90 items of one vault in one atomic batch, each re-encrypted locally for its next revision, for changes to many items at once such as renaming a tag. Owners and editors only; refuses stale versions and pending key rotation. Requires the unlocked Vault screen to encrypt locally; assistants must guide users there, never request secrets or invent encrypted inputs.', effect: 'write',
  input: requests.updateItems,
}, async (input, ctx): Promise<Responses['updateItems']> => {
  const vault = await vaultFor(ctx, input.vault, input.expectedVersion)
  editor(ctx, vault)
  if (input.keyVersion !== vault.keyVersion) conflict()
  const rows = batch<UpdateRow>(input.items, ['id', 'keyId', 'expectedItemVersion', 'payload'], 'id', (row) => { if (typeof row.id !== 'string' || !Number.isSafeInteger(row.expectedItemVersion)) invalid(); uuid(row.keyId as string) })
  const records = await itemsById(ctx, rows.map((row) => row.id as string))
  records.forEach((item, i) => { if (!item || item.vault !== vault.id || item.keyId !== rows[i]!.keyId || item.keyVersion !== vault.keyVersion || item.version !== rows[i]!.expectedItemVersion) conflict() })
  const { results } = await ctx.db.atomic({ operations: [
    { op: 'update', collection: 'vaults', id: vault.id, expectedVersion: vault.version, patch: {} },
    ...records.map((item, i): Operation => ({ op: 'update', collection: 'items', id: item!.id, expectedVersion: item!.version, patch: { payload: rows[i]!.payload, contentModifiedAt: new Date().toISOString() } })),
  ] })
  return { results: slim(results as Row[]) as Batch['results'] }
})
const deleteItem = defineAction(app, {
  description: 'Delete an encrypted item as its vault owner or editor, with concurrency checks. Editors cannot delete while a key rotation is required; the owner can, so an item that cannot be re-encrypted never blocks the rotation.', effect: 'write', api: true,
  input: requests.deleteItem,
}, async (input, ctx): Promise<Responses['deleteItem']> => {
  const vault = await vaultFor(ctx, input.vault, input.expectedVersion)
  if (vault.owner !== ctx.user.id) editor(ctx, vault)
  const item = await ctx.db.collection('items').get(input.item)
  if (!item || item.vault !== vault.id || item.version !== input.expectedItemVersion) conflict()
  return ctx.db.atomic({ operations: [
    { op: 'update', collection: 'vaults', id: vault.id, expectedVersion: vault.version, patch: {} },
    { op: 'delete', collection: 'items', id: item.id, expectedVersion: item.version },
  ] }) as Promise<Responses['deleteItem']>
})
const listDeletedItems = defineAction(app, {
  description: 'Owners and editors: read the encrypted items deleted from a vault that can still be restored, newest deletion first, with when and by whom. Items deleted before the vault key was rotated are left out, because their key no longer exists. No plaintext credentials are returned.', effect: 'read',
  input: requests.listDeletedItems,
}, async (input, ctx): Promise<Responses['listDeletedItems']> => {
  const vault = await vaultFor(ctx, input.vault)
  if (vault.owner !== ctx.user.id && !vault.editors?.includes(ctx.user.id)) forbidden()
  return boundedDeleted(async (limit, offset) => await ctx.db.collection('items')
    .list({ where: { vault: vault.id, keyVersion: vault.keyVersion }, deleted: true, limit, offset }) as DeletedItem[])
})
const restoreItem = defineAction(app, {
  description: 'Owners and editors: bring back a deleted item, with its contents encrypted again locally for its next revision. Refuses stale versions, pending key rotation and items deleted before the vault key was rotated. Requires the unlocked Vault screen to encrypt locally; assistants must guide users there, never request secrets or invent encrypted inputs.', effect: 'write',
  input: requests.restoreItem,
}, async (input, ctx): Promise<Responses['restoreItem']> => {
  const vault = await vaultFor(ctx, input.vault, input.expectedVersion)
  editor(ctx, vault)
  uuid(input.keyId); encrypted(input.payload, 'item')
  const deleted = await ctx.db.collection('items').list({ where: { vault: vault.id, keyId: input.keyId }, deleted: true, limit: 20 })
  const item = deleted.find((i) => i.id === input.item)
  if (!item || item.version !== input.expectedItemVersion) conflict()
  if (item.keyVersion !== vault.keyVersion) invalid('This item was deleted before the vault key was rotated, so it can no longer be restored')
  const { results } = await ctx.db.atomic({ operations: [
    { op: 'update', collection: 'vaults', id: vault.id, expectedVersion: vault.version, patch: {} },
    { op: 'restore', collection: 'items', id: item.id, expectedVersion: item.version },
    { op: 'update', collection: 'items', id: item.id, expectedVersion: item.version + 1, patch: { payload: input.payload, contentModifiedAt: new Date().toISOString() } },
  ] })
  return { results: [results[0], results[2]] } as Responses['restoreItem']
})
const itemHistory = defineAction(app, {
  description: 'Read the saved encrypted versions of an item in a vault you can open, newest first, with when and by whom each was saved. Versions encrypted with a vault key that a rotation replaced can no longer be opened. No plaintext credentials are returned.', effect: 'read',
  input: requests.itemHistory,
}, async (input, ctx): Promise<Responses['itemHistory']> => {
  const vault = await vaultFor(ctx, input.vault)
  const entries = await ctx.db.collection('items').history(input.item, { limit: HISTORY_SCAN_LIMIT })
  let state: Row = {}
  const versions: HistoryVersion[] = []
  for (const entry of entries) {
    if (entry.op !== 'insert' && entry.op !== 'update') continue
    const after = entry.changes.after ?? {}
    state = { ...state, ...after }
    if ('payload' in after) versions.push({ version: entry.version, at: entry.at, actor: entry.actor, keyId: state.keyId as string, keyVersion: state.keyVersion as number, payload: state.payload as string })
  }
  if (state.vault !== vault.id) throw new OpenBaseError(404, 'not_found', 'Item not found')
  return boundedHistory(entries.length, versions)
})
const grantAccess = defineAction(app, {
  description: 'Owner only: share a team vault with an enrolled member as editor or viewer using a locally encrypted key grant. Requires the unlocked Vault screen to encrypt locally; assistants must guide users there, never request secrets or invent encrypted inputs.', effect: 'write',
  input: requests.grantAccess,
}, async (input, ctx): Promise<Responses['grantAccess']> => {
  const vault = await vaultFor(ctx, input.vault, input.expectedVersion)
  owner(ctx, vault); editor(ctx, vault)
  if (vault.kind !== 'shared' || input.recipient === vault.owner) invalid('Only shared vaults can invite other members')
  if (input.keyVersion !== vault.keyVersion) conflict()
  await enrolled(ctx, input.recipient); encrypted(input.wrappedKey, 'grant')
  if (memberIds(vault).includes(input.recipient)) invalid('This person already has access; revoke access before inviting again')
  if (memberIds(vault).length >= 20) invalid('This version supports up to 20 people per vault')
  const editors = [...(vault.editors ?? [])], viewers = [...(vault.viewers ?? [])]
  ;(input.role === 'editor' ? editors : viewers).push(input.recipient)
  return ctx.db.atomic({ operations: [
    { op: 'update', collection: 'vaults', id: vault.id, expectedVersion: vault.version, patch: { editors, viewers } },
    { op: 'insert', collection: 'keyGrants', data: { vault: vault.id, recipient: input.recipient, sender: ctx.user.id, wrappedKey: input.wrappedKey, keyVersion: vault.keyVersion } },
  ] }) as Promise<Responses['grantAccess']>
})
const revokeAccess = defineAction(app, {
  description: 'Owner only: revoke a member immediately and freeze writes until all remaining keys and items are rotated. Refused while the vault is frozen by an earlier revocation, until its rotation finishes. Also revokes and purges any shared item links that member created in this vault.', effect: 'write',
  input: requests.revokeAccess,
}, async (input, ctx): Promise<Responses['revokeAccess']> => {
  const vault = await vaultFor(ctx, input.vault, input.expectedVersion)
  owner(ctx, vault)
  if (vault.rotationRequired || vault.pendingKeyVersion) throw new OpenBaseError(409, 'rotation_required', 'Finish the key rotation before removing someone else')
  if (vault.kind !== 'shared' || input.recipient === vault.owner || !memberIds(vault).includes(input.recipient)) invalid('Invalid member removal')
  const grants = await ctx.db.collection('keyGrants').list({ where: { vault: vault.id, recipient: input.recipient }, limit: 5 })
  if (!grants.length) conflict()
  // Before the removal commits: if erasing the member's shares fails, the member stays and the owner can retry.
  await purgeMemberShares(ctx, vault.id, input.recipient)
  const result = await ctx.db.atomic({ operations: [
    ...grants.map((grant): Operation => ({ op: 'delete', collection: 'keyGrants', id: grant.id, expectedVersion: grant.version })),
    { op: 'update', collection: 'vaults', id: vault.id, expectedVersion: vault.version, patch: { editors: vault.editors?.filter((p) => p !== input.recipient) ?? [], viewers: vault.viewers?.filter((p) => p !== input.recipient) ?? [], rotationRequired: true } },
  ] }) as Responses['revokeAccess']
  return result
})
const changeRole = defineAction(app, {
  description: 'Owner only: make a member of a shared vault an editor or a viewer. Both roles already hold the vault key, so no key changes. Refused while the vault is frozen by a revocation.', effect: 'write',
  input: requests.changeRole,
}, async (input, ctx): Promise<Responses['changeRole']> => {
  const vault = await vaultFor(ctx, input.vault, input.expectedVersion)
  owner(ctx, vault)
  if (vault.kind !== 'shared' || input.recipient === vault.owner || !memberIds(vault).includes(input.recipient)) invalid('Only members of a shared vault other than its owner have a role')
  if (vault.rotationRequired || vault.pendingKeyVersion) throw new OpenBaseError(409, 'rotation_required', 'Rotate the vault key before changing roles')
  const editors = (vault.editors ?? []).filter((p) => p !== input.recipient), viewers = (vault.viewers ?? []).filter((p) => p !== input.recipient)
  ;(input.role === 'editor' ? editors : viewers).push(input.recipient)
  const { results } = await ctx.db.atomic({ operations: [
    { op: 'update', collection: 'vaults', id: vault.id, expectedVersion: vault.version, patch: { editors, viewers } },
  ] })
  return { results: slim(results as Row[]) as [Changed] }
})
const startRotation = defineAction(app, {
  description: 'Owner only, after a revocation: begin a key rotation by granting the next vault key to exactly the remaining members. Items are then re-encrypted in batches with rotateItems and the rotation completes with finishRotation. Requires the unlocked Vault screen to encrypt locally; assistants must guide users there, never request secrets or invent encrypted inputs.', effect: 'write',
  input: requests.startRotation,
}, async (input, ctx): Promise<Responses['startRotation']> => {
  const vault = await vaultFor(ctx, input.vault, input.expectedVersion)
  owner(ctx, vault)
  if (!vault.rotationRequired || vault.pendingKeyVersion || input.keyVersion !== vault.keyVersion + 1) conflict()
  const grants = grantSet(input.grants)
  const members = memberIds(vault)
  if (grants.size !== members.length || members.some((m) => !grants.has(m))) invalid('Rotation must include every remaining member exactly once')
  await Promise.all(members.map((m) => enrolled(ctx, m)))
  const { results } = await ctx.db.atomic({ operations: [
    { op: 'update', collection: 'vaults', id: vault.id, expectedVersion: vault.version, patch: { pendingKeyVersion: input.keyVersion } },
    ...members.map((recipient): Operation => ({ op: 'insert', collection: 'keyGrants', data: { vault: vault.id, recipient, sender: ctx.user.id, wrappedKey: grants.get(recipient)!, keyVersion: input.keyVersion } })),
  ] })
  return { results: slim(results as Row[]) as Batch['results'] }
})
const rotateItems = defineAction(app, {
  description: 'Owner only, during a key rotation: replace up to 90 items still on the old key with payloads encrypted under the pending key. Requires an unlocked local client; assistants must never invent encrypted inputs.', effect: 'write',
  input: requests.rotateItems,
}, async (input, ctx): Promise<Responses['rotateItems']> => {
  const vault = await vaultFor(ctx, input.vault)
  owner(ctx, vault)
  if (!vault.pendingKeyVersion || input.keyVersion !== vault.pendingKeyVersion) conflict()
  const rows = batch<RotateRow>(input.items, ['id', 'expectedItemVersion', 'payload'], 'id', (row) => { if (typeof row.id !== 'string' || !Number.isSafeInteger(row.expectedItemVersion)) invalid() }, 'attachmentDescriptor')
  const records = await itemsById(ctx, rows.map((row) => row.id as string))
  records.forEach((item, i) => {
    if (!item || item.vault !== vault.id || item.keyVersion !== vault.keyVersion || item.version !== rows[i]!.expectedItemVersion) conflict()
    if (!!item.attachmentRecord !== !!rows[i]!.attachmentDescriptor) throw new OpenBaseError(409, 'attachment_rotation_required', 'Continue the rotation in Web Vault to re-encrypt its attachments')
  })
  const { results } = await ctx.db.atomic({ operations: [
    { op: 'update', collection: 'vaults', id: vault.id, expectedVersion: vault.version, patch: {} },
    ...records.map((item, i): Operation => ({ op: 'update', collection: 'items', id: item!.id, expectedVersion: item!.version, patch: { payload: rows[i]!.payload, keyVersion: input.keyVersion, contentModifiedAt: item!.contentModifiedAt || item!.updatedAt || item!.createdAt, ...(rows[i]!.attachmentDescriptor ? { attachmentDescriptor: rows[i]!.attachmentDescriptor } : {}) } })),
  ] })
  return { results: slim(results as Row[]) as Batch['results'] }
})
const finishRotation = defineAction(app, {
  description: 'Owner only: complete a key rotation once every item uses the pending key. Switches the vault to the new key, re-enables writes and deletes old key grants. Requires an unlocked local client; assistants must never invent encrypted inputs.', effect: 'write',
  input: requests.finishRotation,
}, async (input, ctx): Promise<Responses['finishRotation']> => {
  const vault = await vaultFor(ctx, input.vault, input.expectedVersion)
  owner(ctx, vault)
  if (!vault.pendingKeyVersion || input.keyVersion !== vault.pendingKeyVersion) conflict()
  encrypted(input.encryptedName, 'item')
  const [total, rotated, grants] = await Promise.all([
    ctx.db.collection('items').count({ vault: vault.id }),
    ctx.db.collection('items').count({ vault: vault.id, keyVersion: input.keyVersion }),
    ctx.db.collection('keyGrants').list({ where: { vault: vault.id }, limit: 100 }),
  ])
  if (total !== rotated) invalid('Re-encrypt every item before finishing the rotation')
  const members = memberIds(vault)
  const next = grants.filter((g) => g.keyVersion === input.keyVersion)
  if (next.length !== members.length || members.some((m) => !next.some((g) => g.recipient === m))) invalid('Rotation must include every remaining member exactly once')
  const { results } = await ctx.db.atomic({ operations: [
    ...grants.filter((g) => g.keyVersion !== input.keyVersion).map((g): Operation => ({ op: 'delete', collection: 'keyGrants', id: g.id, expectedVersion: g.version })),
    { op: 'update', collection: 'vaults', id: vault.id, expectedVersion: vault.version, patch: { encryptedName: input.encryptedName, keyVersion: input.keyVersion, pendingKeyVersion: null, rotationRequired: false } },
  ] })
  return { results: slim(results as Row[]) }
})
const relabelVault = defineAction(app, {
  description: 'Owner only: replace the locally encrypted name, picture and optional description of a vault. Requires the unlocked Vault screen to encrypt locally; assistants must never invent encrypted inputs.', effect: 'write',
  input: requests.relabelVault,
}, async (input, ctx): Promise<Responses['relabelVault']> => {
  const vault = await vaultFor(ctx, input.vault, input.expectedVersion)
  owner(ctx, vault)
  if (vault.rotationRequired || vault.pendingKeyVersion) invalid('Rotate the vault key before changing the vault')
  encrypted(input.encryptedName, 'item')
  const { results } = await ctx.db.atomic({ operations: [
    { op: 'update', collection: 'vaults', id: vault.id, expectedVersion: vault.version, patch: { encryptedName: input.encryptedName } },
  ] })
  return { results: slim(results as Row[]) as [Changed] }
})
const abortRotation = defineAction(app, {
  description: 'Owner only: cancel a key rotation before any item was re-encrypted, e.g. after a fingerprint mistake. Writes stay frozen until a new rotation completes.', effect: 'write',
  input: requests.abortRotation,
}, async (input, ctx): Promise<Responses['abortRotation']> => {
  const vault = await vaultFor(ctx, input.vault, input.expectedVersion)
  owner(ctx, vault)
  if (!vault.pendingKeyVersion) conflict()
  const pending = vault.pendingKeyVersion
  if (await ctx.db.collection('items').count({ vault: vault.id, keyVersion: pending })) invalid('Items already use the new key; continue the rotation instead')
  const grants = await ctx.db.collection('keyGrants').list({ where: { vault: vault.id, keyVersion: pending }, limit: 100 })
  const { results } = await ctx.db.atomic({ operations: [
    ...grants.map((g): Operation => ({ op: 'delete', collection: 'keyGrants', id: g.id, expectedVersion: g.version })),
    { op: 'update', collection: 'vaults', id: vault.id, expectedVersion: vault.version, patch: { pendingKeyVersion: null } },
  ] })
  return { results: slim(results as Row[]) }
})
const rotationStatus = defineAction(app, { description: 'Progress of a running key rotation: total items and how many still use the old key.', effect: 'read', input: requests.rotationStatus }, async (input, ctx): Promise<Responses['rotationStatus']> => {
  const vault = await vaultFor(ctx, input.vault)
  const total = await ctx.db.collection('items').count({ vault: vault.id })
  const pending = vault.pendingKeyVersion ?? null
  return { keyVersion: vault.keyVersion, pendingKeyVersion: pending, total, remaining: pending ? total - await ctx.db.collection('items').count({ vault: vault.id, keyVersion: pending }) : 0 }
})
const shareItem = defineAction(app, {
  description: 'Owners and editors only: create an expiring, optionally one-time link for a locally encrypted snapshot of one item. Requires encryption in the Vault screen; assistants must guide users there, never request secrets or invent encrypted inputs. Refused during key rotation.', effect: 'write',
  input: requests.shareItem,
}, async (input, ctx): Promise<Responses['shareItem']> => {
  const vault = await vaultFor(ctx, input.vault, input.expectedVersion ?? undefined)
  editor(ctx, vault)
  uuid(input.item); uuid(input.keyId); encrypted(input.payload, 'share')
  const expiresAt = shareExpiry(input.expiresAt)
  const maxOpens = input.maxOpens ?? undefined
  if (maxOpens !== undefined && maxOpens !== 1) invalid('Only one-time links are supported')
  const existing = (await ctx.db.collection('items').list({ where: { vault: vault.id, keyId: input.item }, limit: 1 }))[0]
  if (!existing) throw new OpenBaseError(404, 'not_found', 'Item not found')
  await collectActiveShares(ctx, vault.id)
  const { results } = await ctx.db.atomic({ operations: [
    { op: 'update', collection: 'vaults', id: vault.id, expectedVersion: vault.version, patch: {} },
    { op: 'insert', collection: 'shares', data: { vault: vault.id, item: input.item, keyId: input.keyId, payload: input.payload, expiresAt } },
  ] })
  const share = results[1] as ShareRecord
  try {
    const { url, link } = await ctx.links.create({
      collection: 'shares',
      id: share.id,
      expiresAt,
      ...(maxOpens !== undefined ? { maxOpens } : {}),
    })
    return { url, share: { id: share.id, item: share.item, expiresAt: share.expiresAt }, link }
  } catch (error) {
    await ctx.db.collection('shares').delete(share.id)
      .then(() => ctx.db.collection('shares').purge(share.id))
      .catch(() => {})
    throw error
  }
})
const listShares = defineAction(app, {
  description: 'Owners and editors: list active shared links of a vault or one item with their expiry and view-once state. Never returns encrypted payloads; lazily purges ended shares.', effect: 'read',
  input: requests.listShares,
}, async (input, ctx): Promise<Responses['listShares']> => {
  const vault = await vaultFor(ctx, input.vault)
  if (!canWriteVault(ctx, vault)) forbidden()
  const item = input.item ?? undefined
  if (item !== undefined) uuid(item)
  return { items: await collectActiveShares(ctx, vault.id, item) }
})
const revokeShare = defineAction(app, {
  description: 'Owners and editors: revoke every open link of a shared item and purge its encrypted snapshot immediately.', effect: 'write',
  input: requests.revokeShare,
}, async (input, ctx): Promise<Responses['revokeShare']> => {
  const share = await ctx.db.collection('shares').get(input.id)
  if (!share) throw new OpenBaseError(404, 'not_found', 'Shared link not found')
  const vault = await vaultFor(ctx, share.vault)
  if (!canWriteVault(ctx, vault)) forbidden()
  await destroyShare(ctx, share)
  return { revoked: true }
})

const MAX_CLI_KEY_TTL_MS = MAX_CLI_KEY_DAYS * 24 * 60 * 60 * 1000
function cliKeyExpiry(value: string, now = Date.now()): string {
  const match = ISO_DATETIME.exec(value)
  if (!match || !dateValid(match[1]!)) invalid(`An access key expires in the future, at most ${MAX_CLI_KEY_DAYS} days ahead`)
  const ms = Date.parse(value)
  if (Number.isNaN(ms) || ms <= now || ms > now + MAX_CLI_KEY_TTL_MS) invalid(`An access key expires in the future, at most ${MAX_CLI_KEY_DAYS} days ahead`)
  return value
}
async function sealedVaults(ctx: Context, value: unknown): Promise<SealedVaultKey[]> {
  if (!Array.isArray(value) || !value.length || value.length > MAX_CLI_KEY_VAULTS) invalid(`An access key carries 1 to ${MAX_CLI_KEY_VAULTS} vaults`)
  const rows = value.map((row): SealedVaultKey => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) invalid()
    const { id, keyId, keyVersion, key } = row as Record<string, unknown>
    if (typeof id !== 'string' || typeof keyId !== 'string' || typeof key !== 'string') invalid()
    if (!Number.isSafeInteger(keyVersion) || (keyVersion as number) < 1) invalid()
    return { id: uuid(id), keyId: uuid(keyId), keyVersion: keyVersion as number, key: encrypted(key, 'item') }
  })
  const ids = rows.map((row) => row.id)
  if (new Set(ids).size !== rows.length) invalid('An access key names each vault once')
  const named = new Map((await ctx.db.collection('vaults').list({ where: { id: { in: ids } }, limit: ids.length })).map((vault) => [vault.id, vault]))
  for (const row of rows) {
    const vault = named.get(row.id)
    if (!vault) throw new OpenBaseError(404, 'not_found', 'Vault not found')
    if (vault.deletionPending || vault.rotationRequired || vault.pendingKeyVersion) invalid('Finish or cancel the key rotation of this vault before making an access key for it')
    // A key sealed under a version a rotation has replaced would open nothing.
    if (vault.keyId !== row.keyId || vault.keyVersion !== row.keyVersion) conflict()
  }
  return rows
}
const listedCliKey = (key: { keyId: string; label: string; vaults: string; createdAt: string; expiresAt: string }): ListedCliKey => ({
  keyId: key.keyId,
  label: key.label,
  vaults: (JSON.parse(key.vaults) as SealedVaultKey[]).map((vault) => vault.id),
  createdAt: key.createdAt,
  expiresAt: key.expiresAt,
})
async function ownCliKeys(ctx: Context) {
  const keys = await ctx.db.collection('cliKeys').list({ where: { person: ctx.user.id }, limit: 100 })
  return keys.filter((key) => Date.parse(key.expiresAt) > Date.now())
}
const createCliKey = defineAction(app, {
  description: 'Make an access key for the command-line tool: the keys of the vaults you name, each sealed locally under a key only you hold, so a headless run never needs your master password. Requires the unlocked Vault screen; assistants must guide users there, never request secrets or invent sealed keys.', effect: 'write',
  input: requests.createCliKey,
}, async (input, ctx): Promise<Responses['createCliKey']> => {
  uuid(input.keyId)
  const label = input.label.trim()
  if (!label) invalid('An access key needs a name')
  const expiresAt = cliKeyExpiry(input.expiresAt)
  const [vaults, held] = await Promise.all([sealedVaults(ctx, input.vaults), ownCliKeys(ctx)])
  if (held.length >= MAX_CLI_KEYS) invalid(`At most ${MAX_CLI_KEYS} access keys; revoke one first`)
  if (held.some((key) => key.keyId === input.keyId)) conflict()
  const saved = await ctx.db.collection('cliKeys').insert({ person: ctx.user.id, keyId: input.keyId, label, vaults: JSON.stringify(vaults), expiresAt })
  return { key: listedCliKey(saved) }
})
const listCliKeys = defineAction(app, {
  description: 'List your own access keys for the command-line tool: name, vaults and expiry. The sealed vault keys themselves are never returned here.', effect: 'read',
  input: requests.listCliKeys,
}, async (_input, ctx): Promise<Responses['listCliKeys']> => {
  const keys = await ownCliKeys(ctx)
  return { keys: keys.map(listedCliKey).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)) }
})
const getCliKey = defineAction(app, {
  description: 'Read the sealed vault keys of one of your own access keys, for a headless command-line run. They open only with the access key itself, which the server never sees; an expired key returns nothing.', effect: 'read', api: true,
  input: requests.getCliKey,
}, async (input, ctx): Promise<Responses['getCliKey']> => {
  const key = (await ctx.db.collection('cliKeys').list({ where: { person: ctx.user.id, keyId: uuid(input.keyId) }, limit: 1 }))[0]
  if (!key) throw new OpenBaseError(404, 'not_found', 'Access key not found')
  if (Date.parse(key.expiresAt) <= Date.now()) throw new OpenBaseError(403, 'expired', 'This access key has expired')
  return { keyId: key.keyId, vaults: JSON.parse(key.vaults) as SealedVaultKey[], expiresAt: key.expiresAt }
})
const revokeCliKey = defineAction(app, {
  description: 'Revoke one of your own access keys for the command-line tool and remove its sealed vault keys at once. A run holding that key stops at its next call.', effect: 'write',
  input: requests.revokeCliKey,
}, async (input, ctx): Promise<Responses['revokeCliKey']> => {
  const key = (await ctx.db.collection('cliKeys').list({ where: { person: ctx.user.id, keyId: uuid(input.keyId) }, limit: 1 }))[0]
  if (!key) return { revoked: false }
  await ctx.db.collection('cliKeys').delete(key.id)
  await ctx.db.collection('cliKeys').purge(key.id).catch(() => {})
  return { revoked: true }
})

const VAULT_RECOVERY_MS = 30 * 24 * 60 * 60 * 1000
const listVaultRecovery = defineAction(app, {
  description: 'Owner only: list encrypted labels of your shared vaults awaiting deletion or still in their 30-day recovery period. Only an unlocked Vault client may decrypt labels.',
  effect: 'read',
  input: requests.listVaultRecovery,
}, async (input, ctx): Promise<Responses['listVaultRecovery']> => {
  const vaults = ctx.db.collection('vaults')
  const limit = pageSize(ctx, 40)
  const offset = input.offset ?? 0
  const filter = { owner: ctx.user.id, kind: 'shared' }
  const [pending, removed] = await Promise.all([
    vaults.list({ where: { ...filter, deletionPending: true }, limit, offset }),
    vaults.list({ where: filter, deleted: true, limit, offset }),
  ])
  const now = Date.now()
  return {
    vaults: [...pending, ...removed].flatMap((vault) => {
      if (!vault.recoveryGrant || (!vault.deletionPending && (!vault.recoveryUntil || Date.parse(vault.recoveryUntil) <= now))) return []
      return [{
        id: vault.id, version: vault.version, keyId: vault.keyId, keyVersion: vault.keyVersion,
        encryptedName: vault.encryptedName, wrappedKey: vault.recoveryGrant, recoverUntil: vault.recoveryUntil ?? null,
      }]
    }),
    next: pending.length === limit || removed.length === limit ? offset + limit : null,
  }
})

const deleteSharedVault = defineAction(app, {
  title: 'Delete shared vault for everyone',
  description: 'Owner only. Do not call without explicit user confirmation for this exact shared vault. The prompt must explain loss of everyone’s online access, share links and 30-day owner-only recovery. Prefer the Mac Vault confirmation.',
  effect: 'write',
  input: requests.deleteSharedVault,
}, async (input, ctx): Promise<Responses['deleteSharedVault']> => {
  if (ctx.user.agent || ctx.user.app) forbidden()
  if (input.confirmed !== true) invalid('Confirm this shared vault removal in Vault for Mac')
  const vaults = ctx.db.collection('vaults')
  let vault = await vaultRecord(ctx, input.vault, input.expectedVersion)
  owner(ctx, vault)
  if (vault.kind !== 'shared') invalid('The personal vault cannot be deleted')
  if (vault.pendingKeyVersion) invalid('Finish the current key rotation before deleting the vault')
  if (!vault.deletionPending) {
    const ownGrant = (await ctx.db.collection('keyGrants').list({
      where: { vault: vault.id, recipient: ctx.user.id, keyVersion: vault.keyVersion }, limit: 1,
    }))[0]
    if (!ownGrant || ownGrant.sender !== ctx.user.id) conflict()
    // Freeze first. Every ordinary writer uses the vault's version or the
    // pending gate. The membership cut also closes attachment reads on old clients.
    vault = await vaults.update(vault.id, {
      deletionPending: true, editors: [], viewers: [],
      rotationRequired: vault.rotationRequired || memberIds(vault).length > 1,
      recoveryGrant: ownGrant.wrappedKey,
    }, { expectedVersion: vault.version })
  }
  // Visitors hold link-scoped shares, not a vault grant. Drain them before
  // committing removal. Reviving the vault can never revive these snapshots.
  const shares = ctx.db.collection('shares')
  const limit = pageSize(ctx, 40)
  const batch = await shares.list({ where: { vault: vault.id }, limit })
  if (batch.length) {
    await ctx.db.atomic({
      checks: [{ collection: 'vaults', id: vault.id, expectedVersion: vault.version }],
      operations: batch.map((share) => ({ op: 'delete', collection: 'shares', id: share.id, expectedVersion: share.version })),
    })
  }
  if (batch.length === limit) return { state: 'preparing', version: vault.version }
  const recoverUntil = new Date(Date.now() + VAULT_RECOVERY_MS).toISOString()
  await ctx.db.atomic({ operations: [
    { op: 'update', collection: 'vaults', id: vault.id, expectedVersion: vault.version, patch: { deletionPending: false, recoveryUntil: recoverUntil } },
    { op: 'delete', collection: 'vaults', id: vault.id, expectedVersion: vault.version + 1 },
    { op: 'insert', collection: 'vaultPurgeJobs', data: { owner: ctx.user.id, vault: vault.id, due: recoverUntil, started: false } },
  ] })
  return { state: 'deleted', version: vault.version + 2 }
})

const restoreSharedVault = defineAction(app, {
  description: 'Owner only: restore a deleted shared vault during its 30-day recovery period, without re-granting access or restoring old sharing links.',
  effect: 'write',
  input: requests.restoreSharedVault,
}, async (input, ctx): Promise<Responses['restoreSharedVault']> => {
  const vault = (await ctx.db.collection('vaults').list({
    where: { id: input.vault, owner: ctx.user.id, kind: 'shared' }, deleted: true, limit: 1,
  }))[0]
  if (!vault || !vault.recoveryUntil || Date.parse(vault.recoveryUntil) <= Date.now()) {
    throw new OpenBaseError(404, 'not_found', 'This vault is not available for recovery')
  }
  if (vault.version !== input.expectedVersion) conflict()
  const job = (await ctx.db.collection('vaultPurgeJobs').list({ where: { owner: ctx.user.id, vault: vault.id }, limit: 1 }))[0]
  if (!job || job.started || Date.parse(job.due) <= Date.now()) conflict()
  await ctx.db.atomic({ operations: [
    { op: 'delete', collection: 'vaultPurgeJobs', id: job.id, expectedVersion: job.version },
    { op: 'restore', collection: 'vaults', id: vault.id, expectedVersion: vault.version },
    { op: 'update', collection: 'vaults', id: vault.id, expectedVersion: vault.version + 1, patch: { recoveryUntil: null, recoveryGrant: null } },
  ] })
  return { restored: true }
})

// The platform purges complete inherited trees within its transaction
// limit. For a larger vault this maintenance job clears child trees in
// bounded chunks. It runs only after the recovery deadline and does not
// need an app role on the Vault parent or access to a recovery grant.
export async function purgeRetiredVaultChunk(ctx: Context, id: string): Promise<boolean> {
  const queue = ctx.db.collection('vaultPurgeJobs')
  const job = await queue.get(id)
  if (!job || Date.parse(job.due) > Date.now()) return false
  if (!job.started) await queue.update(job.id, { started: true }, { expectedVersion: job.version })

  const limit = pageSize(ctx, 10)
  let changed = false
  // Item purge includes its inherited file holder and revision history.
  const descendants = [ctx.db.collection('shares'), ctx.db.collection('items'), ctx.db.collection('keyGrants')]
  for (const records of descendants) {
    const where = { vault: job.vault }
    const [live, deleted] = await Promise.all([records.list({ where, limit }), records.list({ where, limit, deleted: true })])
    for (const row of live) await records.delete(row.id)
    for (const row of [...live, ...deleted]) {
      await records.purge(row.id).catch((error: unknown) => {
        if (!(error instanceof OpenBaseError && error.status === 404)) throw error
      })
    }
    changed ||= live.length + deleted.length > 0
  }
  if (!changed) await queue.delete(job.id)
  return changed
}

const purgeVaultBatch = defineTrigger(app, { on: { timer: true }, as: 'app', description: 'Clear a bounded batch of records from a retired Vault after its recovery period.' }, async (event, ctx) => {
  if (event.kind !== 'timer' || !Array.isArray(event.data)) return
  const [id, ...remaining] = event.data.filter((value): value is string => typeof value === 'string').slice(0, 40)
  if (!id) return
  try {
    if (await purgeRetiredVaultChunk(ctx, id)) remaining.push(id)
  } finally {
    // At most one timer and one bounded batch per invocation; other vaults
    // are not held behind a large or temporarily failing purge.
    if (remaining.length) await ctx.timers.set({
      trigger: 'purgeVaultBatch', key: 'vault-recovery', at: new Date(Date.now() + 10_000).toISOString(), data: remaining,
    })
  }
})

const sweepRetiredVaults = defineTrigger(app, { on: { schedule: 'hourly', minute: 17 }, as: 'app', description: 'Schedule bounded cleanup of Vault records whose recovery windows have ended.' }, async (_event, ctx) => {
  const now = new Date(Date.now()).toISOString()
  const jobs = await ctx.db.collection('vaultPurgeJobs').list({ where: { due: { lte: now } }, limit: pageSize(ctx, 40) })
  if (jobs.length) await ctx.timers.set({ trigger: 'purgeVaultBatch', key: 'vault-recovery', at: now, data: jobs.map((job) => job.id) })
})

export const actions = { listVaultRecovery, deleteSharedVault, restoreSharedVault, setupProfile, getProfile, getPreferences, savePreferences, getPublicKey, createVault, listVaults, listItems, resolveItemLink, saveItem, getAttachment, prepareAttachment, saveAttachment, importItems, updateItems, deleteItem, listDeletedItems, restoreItem, itemHistory, grantAccess, revokeAccess, changeRole, startRotation, rotateItems, finishRotation, relabelVault, abortRotation, rotationStatus, shareItem, listShares, revokeShare, createCliKey, listCliKeys, getCliKey, revokeCliKey }
export default createWorker(app, { actions, triggers: { purgeVaultBatch, sweepRetiredVaults } })
