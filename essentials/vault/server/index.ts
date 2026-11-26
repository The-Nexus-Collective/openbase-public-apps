import { createWorker, defineAction, OpenBaseError, type ActionContext, type AtomicRecordOperation } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { encrypted, invalid, publicKey, uuid } from './envelopes'
import { MAX_BATCH, MAX_BATCH_CHARS } from '../src/batches'
import { IDLE_OPTIONS } from '../src/preferences'

type Context = ActionContext<typeof app.collections>
type Operation = AtomicRecordOperation<typeof app.collections>
const required = () => f.string({ required: true })
const ciphertext = (kind: 'item' | 'grant') => f.string({ required: true, maxLength: kind === 'item' ? 10000 : 4096 })
const versionField = () => f.number({ required: true, integer: true, min: 1 })
const PROFILE_FORMAT = 'vault-profile-argon2id-3-64m-v1'
function forbidden(): never { throw new OpenBaseError(403, 'forbidden', 'You do not have permission for this operation') }
function conflict(): never { throw new OpenBaseError(409, 'conflict', 'The vault changed. Refresh and try again.') }

async function vaultFor(ctx: Context, id: string, expectedVersion?: number) {
  const vault = await ctx.db.collection('vaults').get(id)
  if (!vault) throw new OpenBaseError(404, 'not_found', 'Vault not found')
  if (expectedVersion !== undefined && expectedVersion !== vault.version) conflict()
  return vault
}
function owner(ctx: Context, vault: Awaited<ReturnType<typeof vaultFor>>) {
  if (vault.owner !== ctx.user.id) forbidden()
}
function editor(ctx: Context, vault: Awaited<ReturnType<typeof vaultFor>>) {
  if (vault.owner !== ctx.user.id && !vault.editors?.includes(ctx.user.id)) forbidden()
  if (vault.rotationRequired) throw new OpenBaseError(409, 'rotation_required', 'Rotate the vault key before making changes')
}
const memberIds = (v: Awaited<ReturnType<typeof vaultFor>>) => [...new Set([v.owner, ...(v.editors ?? []), ...(v.viewers ?? [])])]
type Row = Record<string, unknown>
function batch(value: unknown, keys: string[], id: string, check: (row: Row) => void): Row[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_BATCH) invalid(`Send 1 to ${MAX_BATCH} items per batch`)
  const seen = new Set<unknown>()
  let chars = 0
  for (const row of value as Row[]) {
    if (!row || typeof row !== 'object' || Object.keys(row).sort().join(',') !== [...keys].sort().join(',') || seen.has(row[id])) invalid()
    seen.add(row[id])
    chars += encrypted(row.payload as string, 'item').length
    check(row)
  }
  if (chars > MAX_BATCH_CHARS) invalid('This batch is too large')
  return value as Row[]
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
const slim = (results: Array<Row>) => results.map((r) => ('deleted' in r ? r : { id: r.id, version: r.version, ...(typeof r.keyId === 'string' ? { keyId: r.keyId } : {}) }))
async function enrolled(ctx: Context, person: string) {
  const key = (await ctx.db.collection('publicKeys').list({ where: { person }, limit: 1 }))[0]
  if (!key) invalid('This member must set up Vault before receiving access')
  return key
}

const setupProfile = defineAction(app, {
  description: 'Register your public key and locally encrypted private key once. Existing profile keys cannot be replaced. Requires encryption in the Vault screen; the assistant must guide the user there, never request passwords or keys, and never invent ciphertext. There is no master-password reset or recovery.', effect: 'write',
  input: { publicKey: required(), salt: required(), encryptedPrivateKey: ciphertext('grant'), format: required() },
}, async (input, ctx) => {
  if (input.format !== PROFILE_FORMAT || !/^[A-Za-z0-9_-]{22}$/.test(input.salt)) invalid()
  publicKey(input.publicKey); encrypted(input.encryptedPrivateKey, 'profile')
  // Unique person keys and one atomic commit protect concurrent setup requests.
  return ctx.db.atomic({ operations: [
    { op: 'insert', collection: 'profiles', data: { person: ctx.user.id, salt: input.salt, encryptedPrivateKey: input.encryptedPrivateKey, keyVersion: 1 } },
    { op: 'insert', collection: 'publicKeys', data: { person: ctx.user.id, publicKey: input.publicKey, keyVersion: 1 } },
  ] })
})
const getProfile = defineAction(app, { description: 'Read your encrypted profile for local unlocking. Does not decrypt it.', effect: 'read', input: {} }, async (_input, ctx) => {
  const profile = (await ctx.db.collection('profiles').list({ where: { person: ctx.user.id }, limit: 1 }))[0]
  if (!profile) return null
  const key = await enrolled(ctx, ctx.user.id)
  return { format: PROFILE_FORMAT, personId: ctx.user.id, publicKey: key.publicKey, salt: profile.salt, encryptedPrivateKey: JSON.parse(profile.encryptedPrivateKey) }
})
const getPreferences = defineAction(app, { description: 'Read your own Vault list sort, the time after which Vault locks itself, and your encrypted list of recently opened items.', effect: 'read', input: {} }, async (_input, ctx) => {
  const saved = (await ctx.db.collection('preferences').list({ where: { person: ctx.user.id }, limit: 1 }))[0]
  return saved ? { sortBy: saved.sortBy, ascending: saved.ascending, idleMinutes: saved.idleMinutes, ...(saved.recent ? { recent: saved.recent } : {}) } : null
})
const savePreferences = defineAction(app, {
  description: 'Keep your own Vault list sort, the time after which Vault locks itself and, when given, your list of recently opened items encrypted in the Vault screen, for your next visit.', effect: 'write',
  input: { sortBy: f.enum(['title', 'modified', 'created', 'recent'] as const, { required: true }), ascending: f.boolean({ required: true }), idleMinutes: f.number({ required: true, integer: true, min: 1, max: 240 }), recent: f.string({ maxLength: 10000 }) },
}, async (input, ctx) => {
  if (!IDLE_OPTIONS.includes(input.idleMinutes)) invalid('Choose one of the offered lock times')
  const data = { sortBy: input.sortBy, ascending: input.ascending, idleMinutes: input.idleMinutes, ...(typeof input.recent === 'string' ? { recent: encrypted(input.recent, 'item') } : {}) }
  const saved = (await ctx.db.collection('preferences').list({ where: { person: ctx.user.id }, limit: 1 }))[0]
  if (saved) await ctx.db.collection('preferences').update(saved.id, data, { expectedVersion: saved.version })
  else await ctx.db.collection('preferences').insert({ person: ctx.user.id, ...data })
  return data
})
const getPublicKey = defineAction(app, { description: 'Read a workspace member public key for fingerprint verification before sharing.', effect: 'read', input: { person: required() } }, (input, ctx) => enrolled(ctx, input.person))
const listVaults = defineAction(app, { description: 'List your accessible vaults. Names require local unlocking in the Vault app. The assistant cannot encrypt, decrypt, create vaults from names, or handle passwords or keys. Guide users to the Vault screen for setup, unlock, creation, item edits, sharing and rotation. There is NO master-password reset or recovery, including by administrators or support.', effect: 'read', input: {} }, async (_input, ctx) => ctx.db.collection('vaults').list({ limit: 500 }))
const createVault = defineAction(app, {
  description: 'Create a vault with a locally encrypted name and a key encrypted for you: your one personal vault, which is never shared, or a vault you may share. Requires the unlocked Vault screen to encrypt locally; assistants must guide users there, never request secrets or invent encrypted inputs.', effect: 'write',
  input: { kind: f.enum(['personal', 'shared'] as const, { required: true }), keyId: required(), encryptedName: ciphertext('item'), wrappedKey: ciphertext('grant') },
}, async (input, ctx) => {
  await enrolled(ctx, ctx.user.id)
  uuid(input.keyId); encrypted(input.encryptedName, 'item'); encrypted(input.wrappedKey, 'grant')
  if (input.kind === 'personal' && await ctx.db.collection('vaults').count({ owner: ctx.user.id, kind: 'personal' })) invalid('You already have a personal vault')
  return ctx.db.atomic({ operations: [
    { op: 'insert', collection: 'vaults', as: 'vault', data: { owner: ctx.user.id, kind: input.kind, ...(input.kind === 'personal' ? { personalOwner: ctx.user.id } : {}), keyId: input.keyId, encryptedName: input.encryptedName, keyVersion: 1, rotationRequired: false, editors: [], viewers: [] } },
    { op: 'insert', collection: 'keyGrants', data: { vault: { result: 'vault' }, recipient: ctx.user.id, sender: ctx.user.id, wrappedKey: input.wrappedKey, keyVersion: 1 } },
  ] })
})
const listItems = defineAction(app, {
  description: 'Read one page of encrypted items and your encrypted vault-key grants (current and, during a rotation, pending). Pass `next` as `after` for the following page. No plaintext credentials are returned.', effect: 'read',
  input: { vault: required(), after: f.string({ maxLength: 1000 }), limit: f.number({ integer: true, min: 1, max: 500 }) },
}, async (input, ctx) => {
  const vault = await vaultFor(ctx, input.vault)
  const versions = [vault.keyVersion, vault.pendingKeyVersion]
  const [page, held] = await Promise.all([
    ctx.db.collection('items').window({ where: { vault: vault.id }, ...(input.after ? { after: input.after } : {}), limit: input.limit ?? 200 }),
    ctx.db.collection('keyGrants').list({ where: { vault: vault.id, recipient: ctx.user.id }, limit: 5 }),
  ])
  const grants = held.filter((g) => versions.includes(g.keyVersion))
  const grant = grants.find((g) => g.keyVersion === vault.keyVersion)
  if (!grant) forbidden()
  if (grants.some((g) => g.sender !== vault.owner)) conflict()
  const sender = await enrolled(ctx, vault.owner)
  return { vault, items: page.items, grant, grants, senderPublicKey: sender.publicKey, next: page.hasAfter ? page.after : null }
})
const saveItem = defineAction(app, {
  description: 'Save a locally encrypted login or note. Owners and editors only; refuses stale versions and pending key rotation. Requires the unlocked Vault screen to encrypt locally; assistants must guide users there, never request secrets or invent encrypted inputs.', effect: 'write',
  input: { vault: required(), expectedVersion: versionField(), keyId: required(), keyVersion: versionField(), payload: ciphertext('item'), item: f.string(), expectedItemVersion: f.number({ integer: true, min: 1 }) },
}, async (input, ctx) => {
  const vault = await vaultFor(ctx, input.vault, input.expectedVersion)
  editor(ctx, vault)
  if (input.keyVersion !== vault.keyVersion) conflict()
  uuid(input.keyId); encrypted(input.payload, 'item')
  const ops: Operation[] = [{ op: 'update', collection: 'vaults', id: vault.id, expectedVersion: vault.version, patch: {} }]
  if (input.item) {
    const item = await ctx.db.collection('items').get(input.item)
    if (!item || item.vault !== vault.id || item.keyId !== input.keyId || item.version !== input.expectedItemVersion) conflict()
    ops.push({ op: 'update', collection: 'items', id: item.id, expectedVersion: item.version, patch: { payload: input.payload, keyVersion: vault.keyVersion } })
  } else {
    ops.push({ op: 'insert', collection: 'items', data: { vault: vault.id, keyId: input.keyId, keyVersion: vault.keyVersion, payload: input.payload } })
  }
  return ctx.db.atomic({ operations: ops })
})
const importItems = defineAction(app, {
  description: 'Insert up to 90 locally encrypted items in one batch, for imports. Owners and editors only; refuses stale versions and pending key rotation. Requires the unlocked Vault screen to encrypt locally; assistants must guide users there, never request secrets or invent encrypted inputs.', effect: 'write',
  input: { vault: required(), expectedVersion: versionField(), keyVersion: versionField(), items: f.json({ required: true, description: 'Array of { keyId: client UUID, payload: serialized authenticated ciphertext envelope }, 1 to 90 rows. Requires an unlocked local client.' }) },
}, async (input, ctx) => {
  const vault = await vaultFor(ctx, input.vault, input.expectedVersion)
  editor(ctx, vault)
  if (input.keyVersion !== vault.keyVersion) conflict()
  const rows = batch(input.items, ['keyId', 'payload'], 'keyId', (row) => { uuid(row.keyId as string) })
  const { results } = await ctx.db.atomic({ operations: [
    { op: 'update', collection: 'vaults', id: vault.id, expectedVersion: vault.version, patch: {} },
    ...rows.map((row): Operation => ({ op: 'insert', collection: 'items', data: { vault: vault.id, keyId: row.keyId, keyVersion: vault.keyVersion, payload: row.payload } })),
  ] })
  return { results: slim(results as Row[]) }
})
const updateItems = defineAction(app, {
  description: 'Replace up to 90 items of one vault in one atomic batch, each re-encrypted locally for its next revision, for changes to many items at once such as renaming a tag. Owners and editors only; refuses stale versions and pending key rotation. Requires the unlocked Vault screen to encrypt locally; assistants must guide users there, never request secrets or invent encrypted inputs.', effect: 'write',
  input: { vault: required(), expectedVersion: versionField(), keyVersion: versionField(), items: f.json({ required: true, description: 'Array of { id: item record UUID, keyId: its client UUID, expectedItemVersion: its current version, payload: serialized authenticated ciphertext envelope for the next revision }, 1 to 90 rows. Requires an unlocked local client.' }) },
}, async (input, ctx) => {
  const vault = await vaultFor(ctx, input.vault, input.expectedVersion)
  editor(ctx, vault)
  if (input.keyVersion !== vault.keyVersion) conflict()
  const rows = batch(input.items, ['id', 'keyId', 'expectedItemVersion', 'payload'], 'id', (row) => { if (typeof row.id !== 'string' || !Number.isSafeInteger(row.expectedItemVersion)) invalid(); uuid(row.keyId as string) })
  const records = await Promise.all(rows.map((row) => ctx.db.collection('items').get(row.id as string)))
  records.forEach((item, i) => { if (!item || item.vault !== vault.id || item.keyId !== rows[i]!.keyId || item.keyVersion !== vault.keyVersion || item.version !== rows[i]!.expectedItemVersion) conflict() })
  const { results } = await ctx.db.atomic({ operations: [
    { op: 'update', collection: 'vaults', id: vault.id, expectedVersion: vault.version, patch: {} },
    ...records.map((item, i): Operation => ({ op: 'update', collection: 'items', id: item!.id, expectedVersion: item!.version, patch: { payload: rows[i]!.payload } })),
  ] })
  return { results: slim(results as Row[]) }
})
const deleteItem = defineAction(app, {
  description: 'Delete an encrypted item as its vault owner or editor, with concurrency checks. Editors cannot delete while a key rotation is required; the owner can, so an item that cannot be re-encrypted never blocks the rotation.', effect: 'write',
  input: { vault: required(), expectedVersion: versionField(), item: required(), expectedItemVersion: versionField() },
}, async (input, ctx) => {
  const vault = await vaultFor(ctx, input.vault, input.expectedVersion)
  if (vault.owner !== ctx.user.id) editor(ctx, vault)
  const item = await ctx.db.collection('items').get(input.item)
  if (!item || item.vault !== vault.id || item.version !== input.expectedItemVersion) conflict()
  return ctx.db.atomic({ operations: [
    { op: 'update', collection: 'vaults', id: vault.id, expectedVersion: vault.version, patch: {} },
    { op: 'delete', collection: 'items', id: item.id, expectedVersion: item.version },
  ] })
})
const listDeletedItems = defineAction(app, {
  description: 'Owners and editors: read the encrypted items deleted from a vault that can still be restored, newest deletion first, with when and by whom. Items deleted before the vault key was rotated are left out, because their key no longer exists. No plaintext credentials are returned.', effect: 'read',
  input: { vault: required() },
}, async (input, ctx) => {
  const vault = await vaultFor(ctx, input.vault)
  if (vault.owner !== ctx.user.id && !vault.editors?.includes(ctx.user.id)) forbidden()
  const items = await ctx.db.collection('items').list({ where: { vault: vault.id, keyVersion: vault.keyVersion }, deleted: true, limit: 500 })
  return { items }
})
const restoreItem = defineAction(app, {
  description: 'Owners and editors: bring back a deleted item, with its contents encrypted again locally for its next revision. Refuses stale versions, pending key rotation and items deleted before the vault key was rotated. Requires the unlocked Vault screen to encrypt locally; assistants must guide users there, never request secrets or invent encrypted inputs.', effect: 'write',
  input: { vault: required(), expectedVersion: versionField(), item: required(), keyId: required(), expectedItemVersion: versionField(), payload: ciphertext('item') },
}, async (input, ctx) => {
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
    { op: 'update', collection: 'items', id: item.id, expectedVersion: item.version + 1, patch: { payload: input.payload } },
  ] })
  return { results: [results[0], results[2]] }
})
const itemHistory = defineAction(app, {
  description: 'Read the saved encrypted versions of an item in a vault you can open, newest first, with when and by whom each was saved. Versions encrypted with a vault key that a rotation replaced can no longer be opened. No plaintext credentials are returned.', effect: 'read',
  input: { vault: required(), item: required() },
}, async (input, ctx) => {
  const vault = await vaultFor(ctx, input.vault)
  const entries = await ctx.db.collection('items').history(input.item, { limit: 500 })
  let state: Row = {}
  const versions: Array<{ version: number; at: string; actor: string | null; keyId: unknown; keyVersion: unknown; payload: unknown }> = []
  for (const entry of entries) {
    if (entry.op !== 'insert' && entry.op !== 'update') continue
    const after = entry.changes.after ?? {}
    state = { ...state, ...after }
    if ('payload' in after) versions.push({ version: entry.version, at: entry.at, actor: entry.actor, keyId: state.keyId, keyVersion: state.keyVersion, payload: state.payload })
  }
  if (state.vault !== vault.id) throw new OpenBaseError(404, 'not_found', 'Item not found')
  return { versions: versions.reverse().slice(0, 100) }
})
const grantAccess = defineAction(app, {
  description: 'Owner only: share a team vault with an enrolled member as editor or viewer using a locally encrypted key grant. Requires the unlocked Vault screen to encrypt locally; assistants must guide users there, never request secrets or invent encrypted inputs.', effect: 'write',
  input: { vault: required(), expectedVersion: versionField(), recipient: required(), role: f.enum(['editor', 'viewer'] as const, { required: true }), wrappedKey: ciphertext('grant'), keyVersion: versionField() },
}, async (input, ctx) => {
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
  ] })
})
const revokeAccess = defineAction(app, {
  description: 'Owner only: revoke a member immediately and freeze writes until all remaining keys and items are rotated. Refused while the vault is frozen by an earlier revocation, until its rotation finishes.', effect: 'write',
  input: { vault: required(), expectedVersion: versionField(), recipient: required() },
}, async (input, ctx) => {
  const vault = await vaultFor(ctx, input.vault, input.expectedVersion)
  owner(ctx, vault)
  if (vault.rotationRequired || vault.pendingKeyVersion) throw new OpenBaseError(409, 'rotation_required', 'Finish the key rotation before removing someone else')
  if (vault.kind !== 'shared' || input.recipient === vault.owner || !memberIds(vault).includes(input.recipient)) invalid('Invalid member removal')
  const grants = await ctx.db.collection('keyGrants').list({ where: { vault: vault.id, recipient: input.recipient }, limit: 5 })
  if (!grants.length) conflict()
  return ctx.db.atomic({ operations: [
    ...grants.map((grant): Operation => ({ op: 'delete', collection: 'keyGrants', id: grant.id, expectedVersion: grant.version })),
    { op: 'update', collection: 'vaults', id: vault.id, expectedVersion: vault.version, patch: { editors: vault.editors?.filter((p) => p !== input.recipient) ?? [], viewers: vault.viewers?.filter((p) => p !== input.recipient) ?? [], rotationRequired: true } },
  ] })
})
const changeRole = defineAction(app, {
  description: 'Owner only: make a member of a shared vault an editor or a viewer. Both roles already hold the vault key, so no key changes. Refused while the vault is frozen by a revocation.', effect: 'write',
  input: { vault: required(), expectedVersion: versionField(), recipient: required(), role: f.enum(['editor', 'viewer'] as const, { required: true }) },
}, async (input, ctx) => {
  const vault = await vaultFor(ctx, input.vault, input.expectedVersion)
  owner(ctx, vault)
  if (vault.kind !== 'shared' || input.recipient === vault.owner || !memberIds(vault).includes(input.recipient)) invalid('Only members of a shared vault other than its owner have a role')
  if (vault.rotationRequired || vault.pendingKeyVersion) throw new OpenBaseError(409, 'rotation_required', 'Rotate the vault key before changing roles')
  const editors = (vault.editors ?? []).filter((p) => p !== input.recipient), viewers = (vault.viewers ?? []).filter((p) => p !== input.recipient)
  ;(input.role === 'editor' ? editors : viewers).push(input.recipient)
  const { results } = await ctx.db.atomic({ operations: [
    { op: 'update', collection: 'vaults', id: vault.id, expectedVersion: vault.version, patch: { editors, viewers } },
  ] })
  return { results: slim(results as Row[]) }
})
const startRotation = defineAction(app, {
  description: 'Owner only, after a revocation: begin a key rotation by granting the next vault key to exactly the remaining members. Items are then re-encrypted in batches with rotateItems and the rotation completes with finishRotation. Requires the unlocked Vault screen to encrypt locally; assistants must guide users there, never request secrets or invent encrypted inputs.', effect: 'write',
  input: { vault: required(), expectedVersion: versionField(), keyVersion: versionField(), grants: f.json({ required: true, description: 'Array of { recipient: member UUID, wrappedKey: serialized encrypted key grant } for exactly the remaining members. Requires an unlocked local client.' }) },
}, async (input, ctx) => {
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
  return { results: slim(results as Row[]) }
})
const rotateItems = defineAction(app, {
  description: 'Owner only, during a key rotation: replace up to 90 items still on the old key with payloads encrypted under the pending key. Requires an unlocked local client; assistants must never invent encrypted inputs.', effect: 'write',
  input: { vault: required(), keyVersion: versionField(), items: f.json({ required: true, description: 'Array of { id: item record UUID, expectedItemVersion: its current version, payload: serialized authenticated ciphertext envelope under the pending key }, 1 to 90 rows. Requires an unlocked local client.' }) },
}, async (input, ctx) => {
  const vault = await vaultFor(ctx, input.vault)
  owner(ctx, vault)
  if (!vault.pendingKeyVersion || input.keyVersion !== vault.pendingKeyVersion) conflict()
  const rows = batch(input.items, ['id', 'expectedItemVersion', 'payload'], 'id', (row) => { if (typeof row.id !== 'string' || !Number.isSafeInteger(row.expectedItemVersion)) invalid() })
  const records = await Promise.all(rows.map((row) => ctx.db.collection('items').get(row.id as string)))
  records.forEach((item, i) => { if (!item || item.vault !== vault.id || item.keyVersion !== vault.keyVersion || item.version !== rows[i]!.expectedItemVersion) conflict() })
  const { results } = await ctx.db.atomic({ operations: [
    { op: 'update', collection: 'vaults', id: vault.id, expectedVersion: vault.version, patch: {} },
    ...records.map((item, i): Operation => ({ op: 'update', collection: 'items', id: item!.id, expectedVersion: item!.version, patch: { payload: rows[i]!.payload, keyVersion: input.keyVersion } })),
  ] })
  return { results: slim(results as Row[]) }
})
const finishRotation = defineAction(app, {
  description: 'Owner only: complete a key rotation once every item uses the pending key. Switches the vault to the new key, re-enables writes and deletes old key grants. Requires an unlocked local client; assistants must never invent encrypted inputs.', effect: 'write',
  input: { vault: required(), expectedVersion: versionField(), keyVersion: versionField(), encryptedName: ciphertext('item') },
}, async (input, ctx) => {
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
  description: 'Owner only: replace the locally encrypted name and picture of a vault. Requires the unlocked Vault screen to encrypt locally; assistants must never invent encrypted inputs.', effect: 'write',
  input: { vault: required(), expectedVersion: versionField(), encryptedName: ciphertext('item') },
}, async (input, ctx) => {
  const vault = await vaultFor(ctx, input.vault, input.expectedVersion)
  owner(ctx, vault)
  if (vault.rotationRequired || vault.pendingKeyVersion) invalid('Rotate the vault key before changing the vault')
  encrypted(input.encryptedName, 'item')
  const { results } = await ctx.db.atomic({ operations: [
    { op: 'update', collection: 'vaults', id: vault.id, expectedVersion: vault.version, patch: { encryptedName: input.encryptedName } },
  ] })
  return { results: slim(results as Row[]) }
})
const abortRotation = defineAction(app, {
  description: 'Owner only: cancel a key rotation before any item was re-encrypted, e.g. after a fingerprint mistake. Writes stay frozen until a new rotation completes.', effect: 'write',
  input: { vault: required(), expectedVersion: versionField() },
}, async (input, ctx) => {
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
const rotationStatus = defineAction(app, { description: 'Progress of a running key rotation: total items and how many still use the old key.', effect: 'read', input: { vault: required() } }, async (input, ctx) => {
  const vault = await vaultFor(ctx, input.vault)
  const total = await ctx.db.collection('items').count({ vault: vault.id })
  const pending = vault.pendingKeyVersion ?? null
  return { keyVersion: vault.keyVersion, pendingKeyVersion: pending, total, remaining: pending ? total - await ctx.db.collection('items').count({ vault: vault.id, keyVersion: pending }) : 0 }
})

export const actions = { setupProfile, getProfile, getPreferences, savePreferences, getPublicKey, createVault, listVaults, listItems, saveItem, importItems, updateItems, deleteItem, listDeletedItems, restoreItem, itemHistory, grantAccess, revokeAccess, changeRole, startRotation, rotateItems, finishRotation, relabelVault, abortRotation, rotationStatus }
export default createWorker(app, { actions })
