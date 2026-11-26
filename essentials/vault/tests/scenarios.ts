import { beforeAll, afterAll, expect, it } from 'vitest'
import { createClient } from '@openbase/app-sdk/client'
import { TEST_PEOPLE } from '@openbase/app-sdk/testing'
import type { RecordOf } from '@openbase/app-sdk'
import app from '../openbase.app'
import { Identity, VaultKey, type LockedProfile } from '../src/crypto/vault'
import { readDeleted, readVersions, restoredPayload, restoredVersion } from '../src/recover'
import { readOpened, sealOpened } from '../src/recent'
import { testIdentity, testProfile } from './identity'

type Api = ReturnType<typeof createClient<typeof app.collections>>
type Vault = RecordOf<typeof app.collections.vaults>
type Item = RecordOf<typeof app.collections.items>
type Grant = RecordOf<typeof app.collections.keyGrants>
type ItemsPage = { vault: Vault; items: Item[]; grant: Grant; grants: Grant[]; senderPublicKey: string; next: string | null }
type Deleted = Item & { deletedAt: string; deletedBy: string }
type Version = { version: number; at: string; actor: string; keyId: string; keyVersion: number; payload: string }
export function vaultScenarios(makeClient: (as: 'employee' | 'colleague' | 'member' | 'admin') => Api) {
  let alice: Api, bob: Api, viewer: Api, admin: Api
  let identity: Identity, bobIdentity: Identity, viewerIdentity: Identity, aliceProfile: LockedProfile, privateVault: Vault, privateKey: VaultKey, shared: Vault, key: VaultKey
  const cleanup: Array<{ lock(): void }> = []
  const testSecret = crypto.randomUUID()
  const envelope = (vaultKey: VaultKey, value: unknown, itemId: string, revision = 1) => {
    const plain = new TextEncoder().encode(JSON.stringify(value))
    try { return JSON.stringify(vaultKey.encrypt(plain, { vaultId: vaultKey.vaultId, keyVersion: vaultKey.keyVersion, itemId, revision })) }
    finally { plain.fill(0) }
  }
  const refresh = async () => { shared = (await alice.collection('vaults').get(shared.id))! }
  const allItems = async (api: Api, vault: string, limit = 50) => {
    const items: Item[] = []
    let page: ItemsPage | undefined
    do {
      page = await api.action<ItemsPage>('listItems', { vault, limit, ...(page?.next ? { after: page.next } : {}) })
      items.push(...page.items)
    } while (page.next)
    return { ...page, items }
  }
  const imports = (count: number, notes = '') => Array.from({ length: count }, (_, i) => { const keyId = crypto.randomUUID(); return { keyId, payload: envelope(key, { title: `Imported ${i}`, kind: 'note', notes }, keyId) } })
  const rotated = (records: Item[], nextKey: VaultKey) => records.map((record) => {
    const plain = key.decrypt(JSON.parse(record.payload), { vaultId: key.vaultId, itemId: record.keyId, keyVersion: 1, revision: record.version })
    try { return { id: record.id, expectedItemVersion: record.version, payload: JSON.stringify(nextKey.encrypt(plain, { vaultId: key.vaultId, itemId: record.keyId, keyVersion: 2, revision: record.version + 1 })) } }
    finally { plain.fill(0) }
  })
  let nextKey: VaultKey
  const grant = (target: Identity, vaultKey = key) => JSON.stringify(identity.grant(vaultKey, target.publicKey, { vaultId: vaultKey.vaultId, keyVersion: vaultKey.keyVersion, recipientId: target.personId }))
  const create = async (kind: 'personal' | 'shared') => {
    const localKey = await VaultKey.create(crypto.randomUUID()); cleanup.push(localKey)
    const result = await alice.action<{ results: [Vault] }>('createVault', { kind, keyId: localKey.vaultId, encryptedName: envelope(localKey, kind, 'name'), wrappedKey: JSON.stringify(identity.grant(localKey, identity.publicKey, { vaultId: localKey.vaultId, keyVersion: 1, recipientId: identity.personId })) })
    return { vault: result.results[0], key: localKey }
  }
  const team = async () => {
    const created = await create('shared'); shared = created.vault; key = created.key
    await alice.action('grantAccess', { vault: shared.id, expectedVersion: shared.version, recipient: bobIdentity.personId, role: 'editor', wrappedKey: grant(bobIdentity), keyVersion: 1 }); await refresh()
    await alice.action('grantAccess', { vault: shared.id, expectedVersion: shared.version, recipient: viewerIdentity.personId, role: 'viewer', wrappedKey: grant(viewerIdentity), keyVersion: 1 }); await refresh()
  }
  const save = async (api: Api, value: unknown) => {
    const keyId = crypto.randomUUID()
    const saved = await api.action<{ results: [Vault, Item] }>('saveItem', { vault: shared.id, expectedVersion: shared.version, keyId, keyVersion: 1, payload: envelope(key, value, keyId) })
    await refresh()
    return saved.results[1]
  }
  const remove = async (record: Item) => {
    await alice.action('deleteItem', { vault: shared.id, expectedVersion: shared.version, item: record.id, expectedItemVersion: record.version }); await refresh()
  }
  const revoke = async (person: Identity) => {
    await alice.action('revokeAccess', { vault: shared.id, expectedVersion: shared.version, recipient: person.personId }); await refresh()
  }
  const startRotation = async () => {
    nextKey = await VaultKey.create(key.vaultId, 2); cleanup.push(nextKey)
    await alice.action('startRotation', { vault: shared.id, expectedVersion: shared.version, keyVersion: 2, grants: [identity, viewerIdentity].map((target) => ({ recipient: target.personId, wrappedKey: grant(target, nextKey) })) }); await refresh()
  }
  const rotating = async () => {
    await team()
    await alice.action('importItems', { vault: shared.id, expectedVersion: shared.version, keyVersion: 1, items: imports(3) }); await refresh()
    await revoke(bobIdentity)
    await startRotation()
    return (await allItems(alice, shared.id)).items
  }
  const finishRotation = async (records: Item[]) => {
    await alice.action('rotateItems', { vault: shared.id, keyVersion: 2, items: rotated(records, nextKey) }); await refresh()
    await alice.action('finishRotation', { vault: shared.id, expectedVersion: shared.version, keyVersion: 2, encryptedName: envelope(nextKey, 'Shared', 'name') }); await refresh()
  }
  beforeAll(async () => {
    alice = makeClient('employee'); bob = makeClient('colleague'); viewer = makeClient('member'); admin = makeClient('admin')
    identity = testIdentity(TEST_PEOPLE.employee.id); bobIdentity = testIdentity(TEST_PEOPLE.colleague.id); viewerIdentity = testIdentity(TEST_PEOPLE.member.id)
    cleanup.push(identity, bobIdentity, viewerIdentity)
    const profiles = await Promise.all([identity, bobIdentity, viewerIdentity].map(testProfile))
    for (const [i, api] of [alice, bob, viewer].entries()) {
      const profile = profiles[i]!
      await api.action('setupProfile', { format: profile.format, publicKey: profile.publicKey, salt: profile.salt, encryptedPrivateKey: JSON.stringify(profile.encryptedPrivateKey) })
    }
    aliceProfile = profiles[0]!
    const personal = await create('personal'); privateVault = personal.vault; privateKey = personal.key
  })
  afterAll(() => { cleanup.forEach((x) => x.lock()) })

  it('[S1] personal vaults are invisible to other members and workspace admins', async () => {
    for (const api of [bob, admin]) {
      expect(await api.collection('vaults').get(privateVault.id)).toBeNull()
      await expect(api.action('listItems', { vault: privateVault.id })).rejects.toThrow()
      const listed = await api.action<Vault[]>('listVaults')
      expect(listed.map((v) => v.id)).not.toContain(privateVault.id)
    }
  })
  it('[S5] creates a shared encrypted item that the invited editor can decrypt', async () => {
    await team()
    const itemKeyId = crypto.randomUUID()
    const payload = envelope(key, { title: 'Email', password: testSecret }, itemKeyId)
    await bob.action('saveItem', { vault: shared.id, expectedVersion: shared.version, keyId: itemKeyId, keyVersion: 1, payload })
    const data = await bob.action<{ items: Item[]; grant: { wrappedKey: string }; senderPublicKey: string }>('listItems', { vault: shared.id })
    expect(JSON.stringify(data)).not.toContain(testSecret)
    const received = bobIdentity.accept(JSON.parse(data.grant.wrappedKey), identity.publicKey, { vaultId: key.vaultId, keyVersion: 1, recipientId: bobIdentity.personId }); cleanup.push(received)
    const plain = received.decrypt(JSON.parse(data.items[0]!.payload), { vaultId: key.vaultId, itemId: itemKeyId, keyVersion: 1, revision: 1 })
    expect(new TextDecoder().decode(plain)).toContain(testSecret); plain.fill(0)
  })
  it('[S5] a member reads another member\'s public key', async () => {
    expect((await bob.action<{ publicKey: string }>('getPublicKey', { person: identity.personId })).publicKey).toBe(identity.publicKey)
  })
  it('[S5] a person gets back the encrypted profile they set up', async () => {
    const { format, publicKey, salt, encryptedPrivateKey } = aliceProfile
    expect(await alice.action<LockedProfile>('getProfile')).toMatchObject({ format, publicKey, salt, encryptedPrivateKey })
  })
  it('[S5] an editor deletes an encrypted item', async () => {
    await team()
    const temporary = await save(bob, { title: 'Temporary' })
    await bob.action('deleteItem', { vault: shared.id, expectedVersion: shared.version, item: temporary.id, expectedItemVersion: temporary.version })
    expect(await bob.collection('items').get(temporary.id)).toBeNull()
  })
  it('[S5] saves a 4 KiB encrypted note', async () => {
    await team()
    const noteId = crypto.randomUUID()
    const payload = envelope(key, { title: 'Long note', kind: 'note', notes: 'x'.repeat(4096) }, noteId)
    expect(payload.length).toBeGreaterThan(5000)
    const saved = await alice.action<{ results: [Vault, Item] }>('saveItem', { vault: shared.id, expectedVersion: shared.version, keyId: noteId, keyVersion: 1, payload })
    expect(saved.results[1].payload).toBe(payload)
  })
  it('[S2] viewers cannot write and editors cannot manage membership', async () => {
    await team()
    const item = await save(bob, { title: 'Email', password: testSecret })
    await expect(viewer.action('saveItem', { vault: shared.id, expectedVersion: shared.version, keyId: crypto.randomUUID(), keyVersion: 1, payload: item.payload })).rejects.toThrow()
    await expect(bob.action('grantAccess', { vault: shared.id, expectedVersion: shared.version, recipient: TEST_PEOPLE.admin.id, role: 'editor', wrappedKey: grant(identity), keyVersion: 1 })).rejects.toThrow()
    await expect(viewer.action('deleteItem', { vault: shared.id, expectedVersion: shared.version, item: item.id, expectedItemVersion: item.version })).rejects.toThrow()
    await expect(bob.action('revokeAccess', { vault: shared.id, expectedVersion: shared.version, recipient: viewerIdentity.personId })).rejects.toThrow()
    await expect(bob.collection('vaults').update(shared.id, { owner: bobIdentity.personId })).rejects.toThrow()
    await expect(bob.collection('keyGrants').insert({ vault: shared.id, recipient: TEST_PEOPLE.admin.id, sender: bobIdentity.personId, wrappedKey: grant(identity), keyVersion: 1 })).rejects.toThrow()
  })
  it('[S3] rejects stale writes and deletions without changing records', async () => {
    await team()
    const item = await save(bob, { title: 'Email', password: testSecret })
    await expect(alice.action('importItems', { vault: shared.id, expectedVersion: shared.version - 1, keyVersion: 1, items: imports(1) })).rejects.toThrow()
    await expect(alice.action('rotateItems', { vault: shared.id, keyVersion: 2, items: [{ id: item.id, expectedItemVersion: item.version, payload: item.payload }] })).rejects.toThrow()
    await expect(alice.action('deleteItem', { vault: shared.id, expectedVersion: shared.version + 1, item: item.id, expectedItemVersion: item.version })).rejects.toThrow()
    await expect(alice.action('saveItem', { vault: shared.id, expectedVersion: shared.version, keyId: item.keyId, keyVersion: 1, payload: item.payload, item: item.id, expectedItemVersion: item.version + 1 })).rejects.toThrow()
    expect((await alice.collection('items').get(item.id))?.payload).toBe(item.payload)
    const payload = envelope(key, { title: 'Edited email', password: testSecret }, item.keyId, item.version + 1)
    const edited = await alice.action<{ results: [Vault, Item] }>('saveItem', { vault: shared.id, expectedVersion: shared.version, keyId: item.keyId, keyVersion: 1, payload, item: item.id, expectedItemVersion: item.version })
    expect(edited.results[0].version).toBe(shared.version + 1)
    expect(edited.results[1].version).toBe(item.version + 1)
    expect(edited.results[1]).not.toHaveProperty('revision')
    const saved = edited.results[1]
    const plain = key.decrypt(JSON.parse(saved.payload), { vaultId: key.vaultId, itemId: saved.keyId, keyVersion: 1, revision: saved.version })
    expect(new TextDecoder().decode(plain)).toContain('Edited email'); plain.fill(0)
  })
  it('[S20] an editor deletes an item, the owner restores it re-encrypted, and members read its versions', async () => {
    await team()
    const keyId = crypto.randomUUID()
    const first = (await alice.action<{ results: [Vault, Item] }>('saveItem', { vault: shared.id, expectedVersion: shared.version, keyId, keyVersion: 1, payload: envelope(key, { title: 'Router', password: 'first' }, keyId) })).results[1]; await refresh()
    const second = (await alice.action<{ results: [Vault, Item] }>('saveItem', { vault: shared.id, expectedVersion: shared.version, keyId, keyVersion: 1, payload: envelope(key, { title: 'Router', password: 'second' }, keyId, 2), item: first.id, expectedItemVersion: 1 })).results[1]; await refresh()
    await bob.action('deleteItem', { vault: shared.id, expectedVersion: shared.version, item: second.id, expectedItemVersion: second.version }); await refresh()
    await expect(viewer.action('listDeletedItems', { vault: shared.id })).rejects.toThrow()
    const listed = (await alice.action<{ items: Deleted[] }>('listDeletedItems', { vault: shared.id })).items
    const gone = listed.find((i) => i.id === second.id)!
    expect(gone).toMatchObject({ version: 3, keyId, keyVersion: 1, deletedBy: bobIdentity.personId })
    expect(gone.deletedAt).toEqual(expect.any(String))
    const opened = key.decrypt(JSON.parse(gone.payload), { vaultId: key.vaultId, itemId: keyId, keyVersion: 1, revision: gone.version - 1 })
    expect(new TextDecoder().decode(opened)).toContain('second'); opened.fill(0)
    const payload = envelope(key, { title: 'Router', password: 'second' }, keyId, gone.version + 2)
    const restore = (api: Api, input: Record<string, unknown> = {}) => api.action<{ results: [Vault, Item] }>('restoreItem', { vault: shared.id, expectedVersion: shared.version, item: gone.id, keyId, expectedItemVersion: gone.version, payload, ...input })
    await expect(restore(viewer)).rejects.toThrow()
    await expect(restore(alice, { expectedItemVersion: gone.version - 1 })).rejects.toThrow(/changed/)
    await expect(restore(alice, { expectedVersion: shared.version - 1 })).rejects.toThrow(/changed/)
    await expect(restore(alice, { payload: 'plaintext-password' })).rejects.toThrow()
    await expect(restore(alice, { keyId: crypto.randomUUID() })).rejects.toThrow(/changed/)
    expect(await alice.collection('items').get(gone.id)).toBeNull()
    const restored = await restore(alice)
    expect(restored.results[0].version).toBe(shared.version + 1)
    expect(restored.results[1]).toMatchObject({ id: gone.id, version: gone.version + 2, keyId, keyVersion: 1, payload })
    await refresh()
    const back = (await allItems(viewer, shared.id)).items.find((i) => i.id === gone.id)!
    key.decrypt(JSON.parse(back.payload), { vaultId: key.vaultId, itemId: keyId, keyVersion: 1, revision: back.version }).fill(0)
    expect((await alice.action<{ items: Deleted[] }>('listDeletedItems', { vault: shared.id })).items.map((i) => i.id)).not.toContain(gone.id)
    await expect(restore(alice)).rejects.toThrow()
    const { versions } = await viewer.action<{ versions: Version[] }>('itemHistory', { vault: shared.id, item: gone.id })
    expect(versions.map((v) => [v.version, v.actor, v.keyVersion, v.keyId])).toEqual([[5, identity.personId, 1, keyId], [2, identity.personId, 1, keyId], [1, identity.personId, 1, keyId]])
    const passwords = versions.map((v) => {
      const plain = key.decrypt(JSON.parse(v.payload), { vaultId: key.vaultId, itemId: v.keyId, keyVersion: v.keyVersion, revision: v.version })
      try { return (JSON.parse(new TextDecoder().decode(plain)) as { password: string }).password } finally { plain.fill(0) }
    })
    expect(passwords).toEqual(['second', 'second', 'first'])
    await expect(viewer.action('itemHistory', { vault: privateVault.id, item: gone.id })).rejects.toThrow()
    await expect(alice.action('itemHistory', { vault: privateVault.id, item: gone.id })).rejects.toThrow(/not found/i)
    await expect(bob.action('itemHistory', { vault: privateVault.id, item: gone.id })).rejects.toThrow()
  })
  it('[S20] the web client restores a deleted item and an earlier version with its own recover code', async () => {
    await team()
    const keyId = crypto.randomUUID()
    const first = (await bob.action<{ results: [Vault, Item] }>('saveItem', { vault: shared.id, expectedVersion: shared.version, keyId, keyVersion: 1, payload: envelope(key, { title: 'Printer', kind: 'login', username: 'admin', password: 'one', url: '', notes: '', sections: [{ title: 'Extra', collapsed: true, fields: [{ label: 'PIN', value: '1', concealed: true, kind: 'pin' }] }] }, keyId) })).results[1]; await refresh()
    const second = (await bob.action<{ results: [Vault, Item] }>('saveItem', { vault: shared.id, expectedVersion: shared.version, keyId, keyVersion: 1, payload: envelope(key, { title: 'Printer', kind: 'login', username: 'admin', password: 'two', url: '', notes: '' }, keyId, 2), item: first.id, expectedItemVersion: 1 })).results[1]; await refresh()
    await bob.action('deleteItem', { vault: shared.id, expectedVersion: shared.version, item: second.id, expectedItemVersion: second.version }); await refresh()
    const gone = (await bob.action<{ items: Deleted[] }>('listDeletedItems', { vault: shared.id })).items.find((i) => i.id === second.id)!
    expect(readDeleted(key, shared, shared.id, gone)).toMatchObject({ title: 'Printer', password: 'two' })
    const back = (await bob.action<{ results: [Vault, Item] }>('restoreItem', { vault: shared.id, expectedVersion: shared.version, item: gone.id, keyId, expectedItemVersion: gone.version, payload: restoredPayload(key, shared, shared.id, gone) })).results[1]; await refresh()
    const history = async (current: Item) => readVersions(() => key, shared, current, (await viewer.action<{ versions: Version[] }>('itemHistory', { vault: shared.id, item: current.id })).versions)
    const before = await history(back)
    expect(before.rows.map((r) => [r.version, r.current, r.contents.password, r.passwordChanged])).toEqual([[5, true, 'two', false], [2, false, 'two', true], [1, false, 'one', false]])
    expect(before.unreadable).toBe(0)
    const { versions } = await viewer.action<{ versions: Version[] }>('itemHistory', { vault: shared.id, item: back.id })
    const oldest = versions.find((v) => v.version === 1)!
    const restored = (await bob.action<{ results: [Vault, Item] }>('saveItem', { vault: shared.id, expectedVersion: shared.version, keyId, keyVersion: 1, payload: restoredVersion(key, key, shared, back, oldest), item: back.id, expectedItemVersion: back.version })).results[1]; await refresh()
    const after = await history(restored)
    expect(after.rows[0]).toMatchObject({ version: 6, current: true, passwordChanged: true, contents: { password: 'one', sections: [{ title: 'Extra', collapsed: true, fields: [{ label: 'PIN', value: '1', concealed: true, kind: 'pin' }] }] } })
  })
  it('[S13] imports encrypted items in atomic batches and pages through them', async () => {
    await team()
    const before = shared.version
    const first = await bob.action<{ results: Array<{ id: string; version: number; keyId?: string }> }>('importItems', { vault: shared.id, expectedVersion: shared.version, keyVersion: 1, items: imports(2) })
    expect(first.results).toHaveLength(3)
    expect(JSON.stringify(first)).not.toContain('payload')
    await refresh()
    await bob.action('importItems', { vault: shared.id, expectedVersion: shared.version, keyVersion: 1, items: imports(1, 'n'.repeat(400)) })
    await refresh()
    expect(shared.version).toBe(before + 2)
    const count = async () => (await allItems(alice, shared.id)).items.length
    const total = await count()
    expect(total).toBe(3)
    const paged = await allItems(viewer, shared.id, 2)
    expect(new Set(paged.items.map((i) => i.id)).size).toBe(total)
    const duplicate = imports(2); duplicate[1]!.keyId = duplicate[0]!.keyId
    const large = imports(90, 'z'.repeat(6700))
    for (const [api, items, expectedVersion, keyVersion] of [
      [bob, imports(1), shared.version - 1, 1],
      [bob, imports(1), shared.version, 2],
      [bob, duplicate, shared.version, 1],
      [bob, imports(91), shared.version, 1],
      [bob, large, shared.version, 1],
      [bob, [{ keyId: crypto.randomUUID(), payload: 'plaintext-password' }], shared.version, 1],
      [viewer, imports(1), shared.version, 1],
    ] as const) await expect(api.action('importItems', { vault: shared.id, expectedVersion, keyVersion, items })).rejects.toThrow()
    expect(await count()).toBe(total)
    await refresh(); expect(shared.version).toBe(before + 2)
  })
  it('[S23] re-encrypts several items in one atomic batch and refuses bad batches whole', { timeout: 30_000 }, async () => {
    await refresh()
    const before = shared.version
    const records = (await allItems(alice, shared.id, 500)).items.filter((record) => record.keyVersion === 1).slice(0, 3)
    const next = (record: Item, extra = '') => {
      const plain = key.decrypt(JSON.parse(record.payload), { vaultId: key.vaultId, itemId: record.keyId, keyVersion: 1, revision: record.version })
      try {
        const value = { ...JSON.parse(new TextDecoder().decode(plain)), tags: ['renamed'], notes: extra }
        return { id: record.id, keyId: record.keyId, expectedItemVersion: record.version, payload: envelope(key, value, record.keyId, record.version + 1) }
      } finally { plain.fill(0) }
    }
    const rows = records.map((record) => next(record))
    for (const [api, items, expectedVersion, keyVersion] of [
      [bob, rows, shared.version - 1, 1],
      [bob, rows, shared.version, 2],
      [bob, [rows[0]!, { ...rows[1]!, expectedItemVersion: rows[1]!.expectedItemVersion + 1 }], shared.version, 1],
      [bob, [rows[0]!, { ...rows[1]!, keyId: crypto.randomUUID() }], shared.version, 1],
      [bob, [rows[0]!, rows[0]!], shared.version, 1],
      [bob, [rows[0]!, { ...rows[1]!, payload: 'plaintext-password' }], shared.version, 1],
      [bob, [rows[0]!, { ...rows[1]!, id: crypto.randomUUID() }], shared.version, 1],
      [bob, Array.from({ length: 91 }, () => rows[0]!), shared.version, 1],
      [viewer, rows, shared.version, 1],
    ] as const) await expect(api.action('updateItems', { vault: shared.id, expectedVersion, keyVersion, items })).rejects.toThrow()
    await refresh(); expect(shared.version).toBe(before)
    const { results } = await bob.action<{ results: Array<{ id: string; version: number }> }>('updateItems', { vault: shared.id, expectedVersion: shared.version, keyVersion: 1, items: rows })
    expect(JSON.stringify(results)).not.toContain('payload')
    await refresh(); expect(shared.version).toBe(before + 1)
    const after = new Map((await allItems(viewer, shared.id, 500)).items.map((record) => [record.id, record]))
    for (const record of records) {
      const saved = after.get(record.id)!
      expect(saved.version).toBe(record.version + 1)
      const plain = key.decrypt(JSON.parse(saved.payload), { vaultId: key.vaultId, itemId: saved.keyId, keyVersion: 1, revision: saved.version })
      try { expect(JSON.parse(new TextDecoder().decode(plain)).tags).toEqual(['renamed']) } finally { plain.fill(0) }
    }
  })
  it('[S4] rejects plaintext fields and malformed envelopes', async () => {
    await team()
    const profile = await alice.action<LockedProfile>('getProfile')
    await expect(admin.action('setupProfile', { format: profile.format, publicKey: profile.publicKey, salt: profile.salt, encryptedPrivateKey: 'plaintext' })).rejects.toThrow()
    await expect(alice.action('grantAccess', { vault: shared.id, expectedVersion: shared.version, recipient: TEST_PEOPLE.admin.id, role: 'viewer', wrappedKey: 'plaintext', keyVersion: 1 })).rejects.toThrow()
    await expect(alice.action('saveItem', { vault: shared.id, expectedVersion: shared.version, keyId: crypto.randomUUID(), keyVersion: 1, payload: 'plaintext-password' })).rejects.toThrow()
    await expect(alice.action('createVault', { kind: 'personal', keyId: crypto.randomUUID(), encryptedName: privateVault.encryptedName, wrappedKey: grant(identity), password: 'plaintext' })).rejects.toThrow()
  })
  it('[S6] revocation removes access and freezes old-key writes', async () => {
    await team()
    const item = await save(bob, { title: 'Email', password: testSecret })
    const spare = await save(alice, { title: 'Spare' })
    await revoke(bobIdentity)
    expect(shared.rotationRequired).toBe(true)
    await expect(alice.action('grantAccess', { vault: shared.id, expectedVersion: shared.version, recipient: bobIdentity.personId, role: 'viewer', wrappedKey: grant(bobIdentity), keyVersion: 1 })).rejects.toThrow(/Rotate/)
    expect(await bob.collection('vaults').get(shared.id)).toBeNull()
    expect(await bob.collection('items').get(item.id)).toBeNull()
    await expect(bob.action('listItems', { vault: shared.id })).rejects.toThrow()
    await expect(alice.action('saveItem', { vault: shared.id, expectedVersion: shared.version, keyId: crypto.randomUUID(), keyVersion: 1, payload: item.payload })).rejects.toThrow(/Rotate/)
    await expect(viewer.action('deleteItem', { vault: shared.id, expectedVersion: shared.version, item: spare.id, expectedItemVersion: spare.version })).rejects.toThrow()
    await expect(alice.action('importItems', { vault: shared.id, expectedVersion: shared.version, keyVersion: 1, items: imports(1) })).rejects.toThrow(/Rotate/)
  })
  it('[S17] the owner deletes an item while the vault is frozen', async () => {
    await team()
    const spare = await save(alice, { title: 'Spare' })
    await revoke(bobIdentity)
    await remove(spare)
    expect(await alice.collection('items').get(spare.id)).toBeNull()
    expect(shared.rotationRequired).toBe(true)
  })
  it('[S21] no one restores an item while a revocation has frozen the vault', async () => {
    await team()
    await remove(await save(alice, { title: 'Old router' }))
    const binned = (await alice.action<{ items: Deleted[] }>('listDeletedItems', { vault: shared.id })).items[0]!
    await revoke(bobIdentity)
    await expect(alice.action('restoreItem', { vault: shared.id, expectedVersion: shared.version, item: binned.id, keyId: binned.keyId, expectedItemVersion: binned.version, payload: envelope(key, { title: 'Old router' }, binned.keyId, binned.version + 2) })).rejects.toThrow(/Rotate/)
    expect(await alice.collection('items').get(binned.id)).toBeNull()
  })
  it('[S8] refuses rotation starts that do not match the remaining members', async () => {
    await team()
    const item = await save(bob, { title: 'Email', password: testSecret })
    await revoke(bobIdentity)
    nextKey = await VaultKey.create(key.vaultId, 2); cleanup.push(nextKey)
    const before = await alice.collection('items').get(item.id)
    const start = (api: Api, recipients: Identity[], keyVersion = 2) => api.action('startRotation', { vault: shared.id, expectedVersion: shared.version, keyVersion, grants: recipients.map((target) => ({ recipient: target.personId, wrappedKey: grant(target, nextKey) })) })
    await expect(start(alice, [identity])).rejects.toThrow(/every/)
    await expect(start(alice, [identity, viewerIdentity, bobIdentity])).rejects.toThrow(/every/)
    await expect(start(alice, [identity, viewerIdentity], 3)).rejects.toThrow()
    await expect(start(viewer, [identity, viewerIdentity])).rejects.toThrow()
    await expect(alice.action('startRotation', { vault: shared.id, expectedVersion: shared.version, keyVersion: 2, grants: [identity, viewerIdentity].map((t) => ({ recipient: t.personId, wrappedKey: 'plaintext' })) })).rejects.toThrow()
    await expect(alice.action('finishRotation', { vault: shared.id, expectedVersion: shared.version, keyVersion: 2, encryptedName: envelope(nextKey, 'Shared', 'name') })).rejects.toThrow()
    expect(await alice.collection('items').get(item.id)).toEqual(before)
    await refresh(); expect(shared.rotationRequired).toBe(true); expect(shared.pendingKeyVersion ?? null).toBeNull()
  })
  it('[S14] holds one grant per member and key version while a rotation is pending', async () => {
    await team()
    await revoke(bobIdentity)
    nextKey = await VaultKey.create(key.vaultId, 2); cleanup.push(nextKey)
    const grants = [identity, viewerIdentity].map((target) => ({ recipient: target.personId, wrappedKey: grant(target, nextKey) }))
    await alice.action('startRotation', { vault: shared.id, expectedVersion: shared.version, keyVersion: 2, grants }); await refresh()
    expect(shared.pendingKeyVersion).toBe(2)
    await expect(alice.action('startRotation', { vault: shared.id, expectedVersion: shared.version, keyVersion: 2, grants })).rejects.toThrow()
    const held = await viewer.action<ItemsPage>('listItems', { vault: shared.id, limit: 1 })
    expect(held.grants.map((g) => g.keyVersion).sort()).toEqual([1, 2])
    await alice.action('abortRotation', { vault: shared.id, expectedVersion: shared.version }); await refresh()
    expect(shared.pendingKeyVersion ?? null).toBeNull()
    expect((await viewer.action<ItemsPage>('listItems', { vault: shared.id, limit: 1 })).grants.map((g) => g.keyVersion)).toEqual([1])
  })
  it('[S8] refuses unfinished, repeated and foreign rotation batches', async () => {
    const items = await rotating()
    const batch = rotated(items.slice(0, 2), nextKey)
    await expect(viewer.action('rotateItems', { vault: shared.id, keyVersion: 2, items: batch })).rejects.toThrow()
    await expect(alice.action('rotateItems', { vault: shared.id, keyVersion: 2, items: [{ ...batch[0]!, expectedItemVersion: batch[0]!.expectedItemVersion + 1 }] })).rejects.toThrow()
    await expect(alice.action('rotateItems', { vault: shared.id, keyVersion: 2, items: [{ ...batch[0]!, payload: 'plaintext-password' }] })).rejects.toThrow()
    const beforeBatch = shared.version
    await alice.action('rotateItems', { vault: shared.id, keyVersion: 2, items: batch })
    await expect(alice.action('abortRotation', { vault: shared.id, expectedVersion: beforeBatch })).rejects.toThrow()
    await refresh(); expect(shared.version).toBeGreaterThan(beforeBatch)
    await expect(alice.action('rotateItems', { vault: shared.id, keyVersion: 2, items: rotated([items[0]!], nextKey) })).rejects.toThrow()
    await expect(alice.action('finishRotation', { vault: shared.id, expectedVersion: shared.version, keyVersion: 2, encryptedName: envelope(nextKey, 'Shared', 'name') })).rejects.toThrow(/every item/)
    await expect(alice.action('finishRotation', { vault: shared.id, expectedVersion: shared.version, keyVersion: 2, encryptedName: 'plaintext' })).rejects.toThrow()
    await expect(alice.action('abortRotation', { vault: shared.id, expectedVersion: shared.version })).rejects.toThrow(/continue/)
    await refresh(); expect(shared.rotationRequired).toBe(true); expect(shared.keyVersion).toBe(1)
  })
  it('[S12] a fresh client resumes an interrupted rotation', async () => {
    const items = await rotating()
    await alice.action('rotateItems', { vault: shared.id, keyVersion: 2, items: rotated(items.slice(0, 2), nextKey) }); await refresh()
    const secret = identity.exportSecret()
    const unlocked = Identity.fromSecret(identity.personId, secret, (await alice.action<LockedProfile>('getProfile')).publicKey); cleanup.push(unlocked)
    secret.fill(0)
    const data = await allItems(alice, shared.id, 2)
    expect(data.grants.map((g) => g.keyVersion).sort()).toEqual([1, 2])
    const keys = new Map(data.grants.map((g) => [g.keyVersion, unlocked.accept(JSON.parse(g.wrappedKey), data.senderPublicKey, { vaultId: key.vaultId, keyVersion: g.keyVersion, recipientId: unlocked.personId })]))
    keys.forEach((k) => cleanup.push(k))
    for (const record of data.items) keys.get(record.keyVersion)!.decrypt(JSON.parse(record.payload), { vaultId: key.vaultId, itemId: record.keyId, keyVersion: record.keyVersion, revision: record.version }).fill(0)
    const status = await alice.action<{ total: number; remaining: number; pendingKeyVersion: number }>('rotationStatus', { vault: shared.id })
    expect(status).toMatchObject({ total: 3, remaining: 1, pendingKeyVersion: 2 })
    await expect(alice.action('saveItem', { vault: shared.id, expectedVersion: shared.version, keyId: crypto.randomUUID(), keyVersion: 1, payload: items[0]!.payload })).rejects.toThrow()
    await expect(alice.action('importItems', { vault: shared.id, expectedVersion: shared.version, keyVersion: 1, items: imports(1) })).rejects.toThrow()
    await expect(alice.action('revokeAccess', { vault: shared.id, expectedVersion: shared.version, recipient: viewerIdentity.personId })).rejects.toThrow(/rotation/)
    const resumedKey = keys.get(2)!
    const left = data.items.filter((record) => record.keyVersion === 1)
    await alice.action('rotateItems', { vault: shared.id, keyVersion: 2, items: rotated(left, resumedKey) })
    await refresh()
    await alice.action('finishRotation', { vault: shared.id, expectedVersion: shared.version, keyVersion: 2, encryptedName: envelope(resumedKey, 'Shared', 'name') })
  })
  it('[S7] batched rotation switches keys, drops old grants and re-enables writes', async () => {
    const items = await rotating()
    await finishRotation(items)
    const item = items[0]!
    expect(shared).toMatchObject({ keyVersion: 2, rotationRequired: false })
    expect(shared.pendingKeyVersion ?? null).toBeNull()
    expect((await alice.action<{ remaining: number }>('rotationStatus', { vault: shared.id })).remaining).toBe(0)
    const remaining = await allItems(viewer, shared.id)
    expect(remaining.grants.map((g) => g.keyVersion)).toEqual([2])
    expect(remaining.items.every((record) => record.keyVersion === 2)).toBe(true)
    const received = viewerIdentity.accept(JSON.parse(remaining.grant.wrappedKey), identity.publicKey, { vaultId: key.vaultId, keyVersion: 2, recipientId: viewerIdentity.personId }); cleanup.push(received)
    const updated = remaining.items.find((record) => record.id === item.id)!
    received.decrypt(JSON.parse(updated.payload), { vaultId: key.vaultId, itemId: item.keyId, keyVersion: 2, revision: updated.version }).fill(0)
    expect(() => key.decrypt(JSON.parse(updated.payload), { vaultId: key.vaultId, itemId: item.keyId, keyVersion: 1, revision: updated.version })).toThrow()
    await expect(bob.action('listItems', { vault: shared.id })).rejects.toThrow()
    await alice.action('deleteItem', { vault: shared.id, expectedVersion: shared.version, item: item.id, expectedItemVersion: updated.version })
    expect(await alice.collection('items').get(item.id)).toBeNull()
    await refresh()
    const freshId = crypto.randomUUID()
    await alice.action('saveItem', { vault: shared.id, expectedVersion: shared.version, keyId: freshId, keyVersion: 2, payload: envelope(nextKey, { title: 'After rotation' }, freshId) })
  })
  it('[S21] items deleted before a key rotation are no longer offered or restored; later versions still are', async () => {
    await team()
    await remove(await save(alice, { title: 'Old router' }))
    const binned = (await alice.action<{ items: Deleted[] }>('listDeletedItems', { vault: shared.id })).items[0]!
    const spare = await save(alice, { title: 'Spare' })
    const item = await save(alice, { title: 'Email' })
    await revoke(bobIdentity)
    await remove(spare)
    await startRotation()
    await finishRotation([item])
    await remove((await alice.collection('items').get(item.id))!)
    const listed = (await alice.action<{ items: Deleted[] }>('listDeletedItems', { vault: shared.id })).items
    expect(listed.map((i) => i.id)).not.toContain(binned.id)
    expect(listed.map((i) => i.id)).not.toContain(spare.id)
    expect(listed.map((i) => i.id)).toContain(item.id)
    expect(listed.every((i) => i.keyVersion === 2)).toBe(true)
    await expect(alice.action('restoreItem', { vault: shared.id, expectedVersion: shared.version, item: binned.id, keyId: binned.keyId, expectedItemVersion: binned.version, payload: envelope(nextKey, { title: 'Old router' }, binned.keyId, binned.version + 2) })).rejects.toThrow(/rotated/)
    const { versions } = await viewer.action<{ versions: Version[] }>('itemHistory', { vault: shared.id, item: item.id })
    expect(versions[0]!.keyVersion).toBe(2)
    expect(versions.slice(1).every((v) => v.keyVersion === 1)).toBe(true)
  })
  it('[S9] profile setup cannot replace existing keys or spoof ownership', async () => {
    const original = await alice.action<LockedProfile>('getProfile')
    await expect(alice.action('setupProfile', { format: original.format, publicKey: bobIdentity.publicKey, salt: original.salt, encryptedPrivateKey: JSON.stringify(original.encryptedPrivateKey) })).rejects.toThrow()
    expect((await alice.action<LockedProfile>('getProfile')).publicKey).toBe(identity.publicKey)
    await expect(admin.action('setupProfile', { format: original.format, publicKey: original.publicKey, salt: original.salt, encryptedPrivateKey: JSON.stringify(original.encryptedPrivateKey), person: identity.personId })).rejects.toThrow()
  })
  it('[S10] other users cannot read encrypted private profiles', async () => {
    const profile = (await alice.collection('profiles').list())[0]!
    expect(await bob.collection('profiles').get(profile.id)).toBeNull()
    expect(await admin.collection('profiles').get(profile.id)).toBeNull()
  })
  it('[S22] only the person reads and changes their own sort and idle lock time', async () => {
    await alice.action('savePreferences', { sortBy: 'modified', ascending: false, idleMinutes: 60 })
    await expect(alice.action('savePreferences', { sortBy: 'title', ascending: true, idleMinutes: 7 })).rejects.toThrow(/lock times/)
    await alice.action('savePreferences', { sortBy: 'created', ascending: false, idleMinutes: 240 })
    expect(await alice.action('getPreferences')).toEqual({ sortBy: 'created', ascending: false, idleMinutes: 240 })
    const saved = await alice.collection('preferences').list()
    expect(saved).toHaveLength(1)
    expect(await bob.collection('preferences').get(saved[0]!.id)).toBeNull()
    expect(await admin.collection('preferences').get(saved[0]!.id)).toBeNull()
    await expect(bob.collection('preferences').update(saved[0]!.id, { idleMinutes: 1 })).rejects.toThrow()
    expect(await bob.action('getPreferences')).toBeNull()
    await bob.action('savePreferences', { sortBy: 'title', ascending: true, idleMinutes: 1 })
    expect(await bob.action('getPreferences')).toEqual({ sortBy: 'title', ascending: true, idleMinutes: 1 })
    expect(await alice.action('getPreferences')).toEqual({ sortBy: 'created', ascending: false, idleMinutes: 240 })
  })
  it('[S24] the recently opened list is stored only as the person\'s own encrypted envelope', async () => {
    const sealed = sealOpened(identity, ['item-1', 'item-2'])
    await expect(alice.action('savePreferences', { sortBy: 'recent', ascending: false, idleMinutes: 5, recent: JSON.stringify(['item-1', 'item-2']) })).rejects.toThrow()
    await alice.action('savePreferences', { sortBy: 'recent', ascending: false, idleMinutes: 5, recent: sealed })
    await alice.action('savePreferences', { sortBy: 'title', ascending: true, idleMinutes: 5 })
    const read = await alice.action<{ recent?: string }>('getPreferences')
    expect(read).toEqual({ sortBy: 'title', ascending: true, idleMinutes: 5, recent: sealed })
    expect(readOpened(identity, read.recent)).toEqual(['item-1', 'item-2'])
    const [record] = await alice.collection('preferences').list()
    expect(await bob.collection('preferences').get(record!.id)).toBeNull()
    expect(await admin.collection('preferences').get(record!.id)).toBeNull()
  })
  it('[S15] a person has one personal vault', async () => {
    const extra = await VaultKey.create(crypto.randomUUID()); cleanup.push(extra)
    await expect(alice.action('createVault', { kind: 'personal', keyId: extra.vaultId, encryptedName: envelope(extra, { name: 'Second', avatar: { color: 'red', icon: 'lock' } }, 'name'), wrappedKey: grant(identity, extra) })).rejects.toThrow(/personal vault/)
  })
  it('[S16] only the owner replaces a vault name and picture', async () => {
    const { vault, key: own } = await create('shared')
    await alice.action('grantAccess', { vault: vault.id, expectedVersion: vault.version, recipient: viewerIdentity.personId, role: 'viewer', wrappedKey: grant(viewerIdentity, own), keyVersion: 1 })
    const granted = (await alice.collection('vaults').get(vault.id))!
    const label = envelope(own, { name: 'Renamed', avatar: { color: 'teal', icon: 'code' } }, 'name')
    await expect(viewer.action('relabelVault', { vault: vault.id, expectedVersion: granted.version, encryptedName: label })).rejects.toThrow()
    await expect(alice.action('relabelVault', { vault: vault.id, expectedVersion: granted.version, encryptedName: 'plaintext' })).rejects.toThrow()
    await alice.action('relabelVault', { vault: vault.id, expectedVersion: granted.version, encryptedName: label })
    expect((await alice.collection('vaults').get(vault.id))!.encryptedName).toBe(label)
  })
  it('[S18] only the owner changes a member role, never the owner, a non-member, a personal vault, a stale version or a frozen vault', async () => {
    await team()
    const latest = async () => (await alice.collection('vaults').get(shared.id))!
    const before = await latest()
    await expect(bob.action('changeRole', { vault: before.id, expectedVersion: before.version, recipient: viewerIdentity.personId, role: 'editor' })).rejects.toThrow()
    await expect(viewer.action('changeRole', { vault: before.id, expectedVersion: before.version, recipient: viewerIdentity.personId, role: 'editor' })).rejects.toThrow()
    await expect(alice.action('changeRole', { vault: before.id, expectedVersion: before.version, recipient: identity.personId, role: 'viewer' })).rejects.toThrow(/owner/)
    await expect(alice.action('changeRole', { vault: before.id, expectedVersion: before.version, recipient: TEST_PEOPLE.admin.id, role: 'viewer' })).rejects.toThrow(/owner/)
    await expect(alice.action('changeRole', { vault: privateVault.id, expectedVersion: privateVault.version, recipient: bobIdentity.personId, role: 'viewer' })).rejects.toThrow(/shared/)
    await expect(alice.action('changeRole', { vault: before.id, expectedVersion: before.version - 1, recipient: bobIdentity.personId, role: 'viewer' })).rejects.toThrow(/changed/)
    expect(await latest()).toMatchObject({ version: before.version, editors: [bobIdentity.personId], viewers: [viewerIdentity.personId] })
    await alice.action('changeRole', { vault: before.id, expectedVersion: before.version, recipient: bobIdentity.personId, role: 'viewer' })
    const changed = await latest()
    expect(changed).toMatchObject({ editors: [], viewers: [viewerIdentity.personId, bobIdentity.personId], keyVersion: 1 })
    expect((await allItems(bob, changed.id)).grants.map((g) => g.keyVersion)).toEqual([1])
    const keyId = crypto.randomUUID()
    await expect(bob.action('saveItem', { vault: changed.id, expectedVersion: changed.version, keyId, keyVersion: 1, payload: envelope(key, { title: 'Downgraded' }, keyId) })).rejects.toThrow()
    await alice.action('changeRole', { vault: changed.id, expectedVersion: changed.version, recipient: bobIdentity.personId, role: 'editor' })
    await alice.action('revokeAccess', { vault: changed.id, expectedVersion: (await latest()).version, recipient: viewerIdentity.personId })
    const frozen = await latest()
    await expect(alice.action('changeRole', { vault: frozen.id, expectedVersion: frozen.version, recipient: bobIdentity.personId, role: 'viewer' })).rejects.toThrow(/Rotate/)
    expect(await latest()).toMatchObject({ version: frozen.version, editors: [bobIdentity.personId], viewers: [] })
  })
  it('[S19] after a revocation no one else is removed until the rotation finishes', async () => {
    await team()
    await revoke(viewerIdentity)
    const latest = async () => (await alice.collection('vaults').get(shared.id))!
    const frozen = await latest()
    expect(frozen).toMatchObject({ rotationRequired: true })
    await expect(alice.action('revokeAccess', { vault: frozen.id, expectedVersion: frozen.version, recipient: bobIdentity.personId })).rejects.toThrow(/rotation/)
    const next = await VaultKey.create(key.vaultId, 2); cleanup.push(next)
    await alice.action('startRotation', { vault: frozen.id, expectedVersion: frozen.version, keyVersion: 2, grants: [identity, bobIdentity].map((p) => ({ recipient: p.personId, wrappedKey: grant(p, next) })) })
    const pending = await latest()
    await expect(alice.action('revokeAccess', { vault: pending.id, expectedVersion: pending.version, recipient: bobIdentity.personId })).rejects.toThrow(/rotation/)
    await alice.action('finishRotation', { vault: pending.id, expectedVersion: pending.version, keyVersion: 2, encryptedName: envelope(next, { name: 'Team', avatar: { color: 'teal', icon: 'code' } }, 'name') })
    const settled = await latest()
    expect(settled).toMatchObject({ keyVersion: 2, rotationRequired: false, editors: [bobIdentity.personId] })
    await alice.action('revokeAccess', { vault: settled.id, expectedVersion: settled.version, recipient: bobIdentity.personId })
    expect(await latest()).toMatchObject({ rotationRequired: true, editors: [] })
  })
  it('[S11] personal vaults cannot be shared', async () => {
    await expect(alice.action('grantAccess', { vault: privateVault.id, expectedVersion: privateVault.version, recipient: bobIdentity.personId, role: 'viewer', wrappedKey: grant(bobIdentity, privateKey), keyVersion: 1 })).rejects.toThrow(/shared/)
  })
}
