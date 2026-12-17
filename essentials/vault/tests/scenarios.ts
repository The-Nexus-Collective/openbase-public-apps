import { beforeAll, afterAll, expect, it } from 'vitest'
import { createClient } from '@openbase/app-sdk/client'
import { createTestClient, TEST_PAGE_SIZE, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import type { RecordOf } from '@openbase/app-sdk'
import app from '../openbase.app'
import { createAccessKey, Identity, VaultKey, type LockedProfile } from '../src/crypto/vault'
import { openCliKey, sealCliKey } from '../src/crypto/cli-keys'
import { cliKeyExpiry, MAX_CLI_KEY_DAYS } from '../src/cli-keys'
import { buildShareSnapshot, openShare, sealShare } from '../src/crypto/share'
import { EMPTY } from '../src/item'
import type { Responses } from '../src/dtos'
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
type Team = { vault: Vault; key: VaultKey; next: VaultKey }
type Saved = { id: string; version: number }
type Answer = { results: Array<{ id?: string; version?: number }> }
export function vaultScenarios(makeClient: (as: 'employee' | 'colleague' | 'member' | 'admin') => Api) {
  let alice: Api, bob: Api, viewer: Api, admin: Api
  let identity: Identity, bobIdentity: Identity, viewerIdentity: Identity, aliceProfile: LockedProfile, privateVault: Vault, privateKey: VaultKey
  const teams: Team[] = []
  const cleanup: Array<{ lock(): void }> = []
  const testSecret = crypto.randomUUID()
  const envelope = (vaultKey: VaultKey, value: unknown, itemId: string, revision = 1) => {
    const plain = new TextEncoder().encode(JSON.stringify(value))
    try { return JSON.stringify(vaultKey.encrypt(plain, { vaultId: vaultKey.vaultId, keyVersion: vaultKey.keyVersion, itemId, revision })) }
    finally { plain.fill(0) }
  }
  const refresh = async (t: Team) => { t.vault = (await alice.collection('vaults').get(t.vault.id))! }
  const moved = <T extends Answer>(t: Team, answer: T) => {
    t.vault = { ...t.vault, version: answer.results.find((r) => r.id === t.vault.id)!.version! }
    return answer
  }
  const allItems = async (api: Api, vault: string, limit = 50) => {
    const items: Item[] = []
    let page: ItemsPage | undefined
    do {
      page = await api.action<ItemsPage>('listItems', { vault, limit, ...(page?.next ? { after: page.next } : {}) })
      items.push(...page.items)
    } while (page.next)
    return { ...page, items }
  }
  const imports = (t: Team, count: number, notes = '') => Array.from({ length: count }, (_, i) => { const keyId = crypto.randomUUID(); return { keyId, payload: envelope(t.key, { title: `Imported ${i}`, kind: 'note', notes }, keyId) } })
  const rotated = (t: Team, records: Item[], nextKey = t.next) => records.map((record) => {
    const plain = t.key.decrypt(JSON.parse(record.payload), { vaultId: t.key.vaultId, itemId: record.keyId, keyVersion: 1, revision: record.version })
    try { return { id: record.id, expectedItemVersion: record.version, payload: JSON.stringify(nextKey.encrypt(plain, { vaultId: t.key.vaultId, itemId: record.keyId, keyVersion: 2, revision: record.version + 1 })) } }
    finally { plain.fill(0) }
  })
  const grant = (target: Identity, vaultKey: VaultKey) => JSON.stringify(identity.grant(vaultKey, target.publicKey, { vaultId: vaultKey.vaultId, keyVersion: vaultKey.keyVersion, recipientId: target.personId }))
  const create = async (kind: 'personal' | 'shared') => {
    const localKey = await VaultKey.create(crypto.randomUUID()); cleanup.push(localKey)
    const result = await alice.action<{ results: [Vault] }>('createVault', { kind, keyId: localKey.vaultId, encryptedName: envelope(localKey, kind, 'name'), wrappedKey: JSON.stringify(identity.grant(localKey, identity.publicKey, { vaultId: localKey.vaultId, keyVersion: 1, recipientId: identity.personId })) })
    return { vault: result.results[0], key: localKey }
  }
  const build = async (): Promise<Team> => {
    const { vault, key } = await create('shared')
    const next = await VaultKey.create(key.vaultId, 2); cleanup.push(next)
    const t = { vault, key, next }
    moved(t, await alice.action<Answer>('grantAccess', { vault: vault.id, expectedVersion: t.vault.version, recipient: bobIdentity.personId, role: 'editor', wrappedKey: grant(bobIdentity, key), keyVersion: 1 }))
    moved(t, await alice.action<Answer>('grantAccess', { vault: vault.id, expectedVersion: t.vault.version, recipient: viewerIdentity.personId, role: 'viewer', wrappedKey: grant(viewerIdentity, key), keyVersion: 1 }))
    return t
  }
  const team = async (): Promise<Team> => teams.pop() ?? build()
  const save = async (t: Team, api: Api, value: unknown) => {
    const keyId = crypto.randomUUID()
    return moved(t, await api.action<{ results: [Vault, Item] }>('saveItem', { vault: t.vault.id, expectedVersion: t.vault.version, keyId, keyVersion: 1, payload: envelope(t.key, value, keyId) })).results[1]
  }
  const remove = async (t: Team, record: Saved) => {
    moved(t, await alice.action<Answer>('deleteItem', { vault: t.vault.id, expectedVersion: t.vault.version, item: record.id, expectedItemVersion: record.version }))
  }
  const revoke = async (t: Team, person: Identity) => {
    moved(t, await alice.action<Answer>('revokeAccess', { vault: t.vault.id, expectedVersion: t.vault.version, recipient: person.personId }))
  }
  const startRotation = async (t: Team) => {
    moved(t, await alice.action<Answer>('startRotation', { vault: t.vault.id, expectedVersion: t.vault.version, keyVersion: 2, grants: [identity, viewerIdentity].map((target) => ({ recipient: target.personId, wrappedKey: grant(target, t.next) })) }))
  }
  const rotating = async (count = 3) => {
    const t = await team()
    moved(t, await alice.action<Answer>('importItems', { vault: t.vault.id, expectedVersion: t.vault.version, keyVersion: 1, items: imports(t, count) }))
    const [, page] = await Promise.all([revoke(t, bobIdentity), allItems(alice, t.vault.id)])
    await startRotation(t)
    return { t, items: page.items }
  }
  const finishRotation = async (t: Team, records: Item[]) => {
    const rotation = moved(t, await alice.action<{ results: Saved[] }>('rotateItems', { vault: t.vault.id, keyVersion: 2, items: rotated(t, records) }))
    moved(t, await alice.action<Answer>('finishRotation', { vault: t.vault.id, expectedVersion: t.vault.version, keyVersion: 2, encryptedName: envelope(t.next, 'Shared', 'name') }))
    return rotation
  }
  beforeAll(async () => {
    alice = makeClient('employee'); bob = makeClient('colleague'); viewer = makeClient('member'); admin = makeClient('admin')
    identity = testIdentity(TEST_PEOPLE.employee.id); bobIdentity = testIdentity(TEST_PEOPLE.colleague.id); viewerIdentity = testIdentity(TEST_PEOPLE.member.id)
    cleanup.push(identity, bobIdentity, viewerIdentity)
    const profiles = await Promise.all([identity, bobIdentity, viewerIdentity].map(testProfile))
    await Promise.all([alice, bob, viewer].map((api, i) => {
      const profile = profiles[i]!
      return api.action('setupProfile', { format: profile.format, publicKey: profile.publicKey, salt: profile.salt, encryptedPrivateKey: JSON.stringify(profile.encryptedPrivateKey) })
    }))
    aliceProfile = profiles[0]!
    const [personal, built] = await Promise.all([create('personal'), Promise.all(Array.from({ length: 22 }, build))])
    privateVault = personal.vault; privateKey = personal.key
    teams.push(...built)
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
    const t = await team()
    const itemKeyId = crypto.randomUUID()
    const payload = envelope(t.key, { title: 'Email', password: testSecret }, itemKeyId)
    await bob.action('saveItem', { vault: t.vault.id, expectedVersion: t.vault.version, keyId: itemKeyId, keyVersion: 1, payload })
    const data = await bob.action<{ items: Item[]; grant: { wrappedKey: string }; senderPublicKey: string }>('listItems', { vault: t.vault.id })
    expect(JSON.stringify(data)).not.toContain(testSecret)
    const received = bobIdentity.accept(JSON.parse(data.grant.wrappedKey), identity.publicKey, { vaultId: t.key.vaultId, keyVersion: 1, recipientId: bobIdentity.personId }); cleanup.push(received)
    const plain = received.decrypt(JSON.parse(data.items[0]!.payload), { vaultId: t.key.vaultId, itemId: itemKeyId, keyVersion: 1, revision: 1 })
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
    const t = await team()
    const temporary = await save(t, bob, { title: 'Temporary' })
    await bob.action('deleteItem', { vault: t.vault.id, expectedVersion: t.vault.version, item: temporary.id, expectedItemVersion: temporary.version })
    expect(await bob.collection('items').get(temporary.id)).toBeNull()
  })
  it('[S5] saves a 4 KiB encrypted note', async () => {
    const t = await team()
    const noteId = crypto.randomUUID()
    const payload = envelope(t.key, { title: 'Long note', kind: 'note', notes: 'x'.repeat(4096) }, noteId)
    expect(payload.length).toBeGreaterThan(5000)
    const saved = await alice.action<{ results: [Vault, Item] }>('saveItem', { vault: t.vault.id, expectedVersion: t.vault.version, keyId: noteId, keyVersion: 1, payload })
    expect(saved.results[1].payload).toBe(payload)
  })
  it('[S2] viewers cannot write and editors cannot manage membership', async () => {
    const t = await team()
    const item = await save(t, bob, { title: 'Email', password: testSecret })
    await Promise.all([
      expect(viewer.action('saveItem', { vault: t.vault.id, expectedVersion: t.vault.version, keyId: crypto.randomUUID(), keyVersion: 1, payload: item.payload })).rejects.toThrow(),
      expect(bob.action('grantAccess', { vault: t.vault.id, expectedVersion: t.vault.version, recipient: TEST_PEOPLE.admin.id, role: 'editor', wrappedKey: grant(identity, t.key), keyVersion: 1 })).rejects.toThrow(),
      expect(viewer.action('deleteItem', { vault: t.vault.id, expectedVersion: t.vault.version, item: item.id, expectedItemVersion: item.version })).rejects.toThrow(),
      expect(bob.action('revokeAccess', { vault: t.vault.id, expectedVersion: t.vault.version, recipient: viewerIdentity.personId })).rejects.toThrow(),
      expect(bob.collection('vaults').update(t.vault.id, { owner: bobIdentity.personId })).rejects.toThrow(),
      expect(bob.collection('keyGrants').insert({ vault: t.vault.id, recipient: TEST_PEOPLE.admin.id, sender: bobIdentity.personId, wrappedKey: grant(identity, t.key), keyVersion: 1 })).rejects.toThrow(),
    ])
  })
  it('[S3] rejects stale writes and deletions without changing records', async () => {
    const t = await team()
    const item = await save(t, bob, { title: 'Email', password: testSecret })
    await Promise.all([
      expect(alice.action('importItems', { vault: t.vault.id, expectedVersion: t.vault.version - 1, keyVersion: 1, items: imports(t, 1) })).rejects.toThrow(),
      expect(alice.action('rotateItems', { vault: t.vault.id, keyVersion: 2, items: [{ id: item.id, expectedItemVersion: item.version, payload: item.payload }] })).rejects.toThrow(),
      expect(alice.action('deleteItem', { vault: t.vault.id, expectedVersion: t.vault.version + 1, item: item.id, expectedItemVersion: item.version })).rejects.toThrow(),
      expect(alice.action('saveItem', { vault: t.vault.id, expectedVersion: t.vault.version, keyId: item.keyId, keyVersion: 1, payload: item.payload, item: item.id, expectedItemVersion: item.version + 1 })).rejects.toThrow(),
    ])
    expect((await alice.collection('items').get(item.id))?.payload).toBe(item.payload)
    const payload = envelope(t.key, { title: 'Edited email', password: testSecret }, item.keyId, item.version + 1)
    const edited = await alice.action<{ results: [Vault, Item] }>('saveItem', { vault: t.vault.id, expectedVersion: t.vault.version, keyId: item.keyId, keyVersion: 1, payload, item: item.id, expectedItemVersion: item.version })
    expect(edited.results[0].version).toBe(t.vault.version + 1)
    expect(edited.results[1].version).toBe(item.version + 1)
    expect(edited.results[1]).not.toHaveProperty('revision')
    const saved = edited.results[1]
    const plain = t.key.decrypt(JSON.parse(saved.payload), { vaultId: t.key.vaultId, itemId: saved.keyId, keyVersion: 1, revision: saved.version })
    expect(new TextDecoder().decode(plain)).toContain('Edited email'); plain.fill(0)
  })
  it('[S20] an editor deletes an item, the owner restores it re-encrypted, and members read its versions', async () => {
    const t = await team()
    const keyId = crypto.randomUUID()
    const first = moved(t, await alice.action<{ results: [Vault, Item] }>('saveItem', { vault: t.vault.id, expectedVersion: t.vault.version, keyId, keyVersion: 1, payload: envelope(t.key, { title: 'Router', password: 'first' }, keyId) })).results[1]
    const second = moved(t, await alice.action<{ results: [Vault, Item] }>('saveItem', { vault: t.vault.id, expectedVersion: t.vault.version, keyId, keyVersion: 1, payload: envelope(t.key, { title: 'Router', password: 'second' }, keyId, 2), item: first.id, expectedItemVersion: 1 })).results[1]
    moved(t, await bob.action<Answer>('deleteItem', { vault: t.vault.id, expectedVersion: t.vault.version, item: second.id, expectedItemVersion: second.version }))
    const [, deleted] = await Promise.all([
      expect(viewer.action('listDeletedItems', { vault: t.vault.id })).rejects.toThrow(),
      alice.action<{ items: Deleted[] }>('listDeletedItems', { vault: t.vault.id }),
      expect(alice.collection('items').get(second.id)).resolves.toBeNull(),
    ])
    const gone = deleted.items.find((i) => i.id === second.id)!
    expect(gone).toMatchObject({ version: 3, keyId, keyVersion: 1, deletedBy: bobIdentity.personId })
    expect(gone.deletedAt).toEqual(expect.any(String))
    const opened = t.key.decrypt(JSON.parse(gone.payload), { vaultId: t.key.vaultId, itemId: keyId, keyVersion: 1, revision: gone.version - 1 })
    expect(new TextDecoder().decode(opened)).toContain('second'); opened.fill(0)
    const payload = envelope(t.key, { title: 'Router', password: 'second' }, keyId, gone.version + 2)
    const restore = (api: Api, input: Record<string, unknown> = {}) => api.action<{ results: [Vault, Item] }>('restoreItem', { vault: t.vault.id, expectedVersion: t.vault.version, item: gone.id, keyId, expectedItemVersion: gone.version, payload, ...input })
    await Promise.all([
      expect(restore(viewer)).rejects.toThrow(),
      expect(restore(alice, { expectedItemVersion: gone.version - 1 })).rejects.toThrow(/changed/),
      expect(restore(alice, { expectedVersion: t.vault.version - 1 })).rejects.toThrow(/changed/),
      expect(restore(alice, { payload: 'plaintext-password' })).rejects.toThrow(),
      expect(restore(alice, { keyId: crypto.randomUUID() })).rejects.toThrow(/changed/),
    ])
    const restored = await restore(alice)
    expect(restored.results[0].version).toBe(t.vault.version + 1)
    expect(restored.results[1]).toMatchObject({ id: gone.id, version: gone.version + 2, keyId, keyVersion: 1, payload })
    moved(t, restored)
    const [listed, deletedAfter, , { versions }] = await Promise.all([
      allItems(viewer, t.vault.id),
      alice.action<{ items: Deleted[] }>('listDeletedItems', { vault: t.vault.id }),
      expect(restore(alice)).rejects.toThrow(),
      viewer.action<{ versions: Version[] }>('itemHistory', { vault: t.vault.id, item: gone.id }),
      expect(viewer.action('itemHistory', { vault: privateVault.id, item: gone.id })).rejects.toThrow(),
      expect(alice.action('itemHistory', { vault: privateVault.id, item: gone.id })).rejects.toThrow(/not found/i),
      expect(bob.action('itemHistory', { vault: privateVault.id, item: gone.id })).rejects.toThrow(),
    ])
    const back = listed.items.find((i) => i.id === gone.id)!
    t.key.decrypt(JSON.parse(back.payload), { vaultId: t.key.vaultId, itemId: keyId, keyVersion: 1, revision: back.version }).fill(0)
    expect(deletedAfter.items.map((i) => i.id)).not.toContain(gone.id)
    expect(versions.map((v) => [v.version, v.actor, v.keyVersion, v.keyId])).toEqual([[5, identity.personId, 1, keyId], [2, identity.personId, 1, keyId], [1, identity.personId, 1, keyId]])
    const passwords = versions.map((v) => {
      const plain = t.key.decrypt(JSON.parse(v.payload), { vaultId: t.key.vaultId, itemId: v.keyId, keyVersion: v.keyVersion, revision: v.version })
      try { return (JSON.parse(new TextDecoder().decode(plain)) as { password: string }).password } finally { plain.fill(0) }
    })
    expect(passwords).toEqual(['second', 'second', 'first'])
  })
  it('[S20] the web client restores a deleted item and an earlier version with its own recover code', async () => {
    const t = await team()
    const keyId = crypto.randomUUID()
    const first = moved(t, await bob.action<{ results: [Vault, Item] }>('saveItem', { vault: t.vault.id, expectedVersion: t.vault.version, keyId, keyVersion: 1, payload: envelope(t.key, { title: 'Printer', kind: 'login', username: 'admin', password: 'one', url: '', notes: '', sections: [{ title: 'Extra', collapsed: true, fields: [{ label: 'PIN', value: '1', concealed: true, kind: 'pin' }] }] }, keyId) })).results[1]
    const second = moved(t, await bob.action<{ results: [Vault, Item] }>('saveItem', { vault: t.vault.id, expectedVersion: t.vault.version, keyId, keyVersion: 1, payload: envelope(t.key, { title: 'Printer', kind: 'login', username: 'admin', password: 'two', url: '', notes: '' }, keyId, 2), item: first.id, expectedItemVersion: 1 })).results[1]
    moved(t, await bob.action<Answer>('deleteItem', { vault: t.vault.id, expectedVersion: t.vault.version, item: second.id, expectedItemVersion: second.version }))
    const gone = (await bob.action<{ items: Deleted[] }>('listDeletedItems', { vault: t.vault.id })).items.find((i) => i.id === second.id)!
    expect(readDeleted(t.key, t.vault, t.vault.id, gone)).toMatchObject({ title: 'Printer', password: 'two' })
    const back = moved(t, await bob.action<{ results: [Vault, Item] }>('restoreItem', { vault: t.vault.id, expectedVersion: t.vault.version, item: gone.id, keyId, expectedItemVersion: gone.version, payload: restoredPayload(t.key, t.vault, t.vault.id, gone) })).results[1]
    const history = async (current: Item) => (await viewer.action<{ versions: Version[] }>('itemHistory', { vault: t.vault.id, item: current.id })).versions
    const versions = await history(back)
    const before = readVersions(() => t.key, t.vault, back, versions)
    expect(before.rows.map((r) => [r.version, r.current, r.contents.password, r.passwordChanged])).toEqual([[5, true, 'two', false], [2, false, 'two', true], [1, false, 'one', false]])
    expect(before.unreadable).toBe(0)
    const oldest = versions.find((v) => v.version === 1)!
    const restored = moved(t, await bob.action<{ results: [Vault, Item] }>('saveItem', { vault: t.vault.id, expectedVersion: t.vault.version, keyId, keyVersion: 1, payload: restoredVersion(t.key, t.key, t.vault, back, oldest), item: back.id, expectedItemVersion: back.version })).results[1]
    const after = readVersions(() => t.key, t.vault, restored, await history(restored))
    expect(after.rows[0]).toMatchObject({ version: 6, current: true, passwordChanged: true, contents: { password: 'one', sections: [{ title: 'Extra', collapsed: true, fields: [{ label: 'PIN', value: '1', concealed: true, kind: 'pin' }] }] } })
  })
  it('keeps a previously imported item in Trash and allows its original record to be restored', async () => {
    const t = await team()
    const rows = imports(t, 2)
    const send = (items: typeof rows) => bob.action<{ results: Saved[]; inTrash?: number }>('importItems', { vault: t.vault.id, expectedVersion: t.vault.version, keyVersion: 1, items })
    moved(t, await send(rows.slice(0, 1)))
    const [item] = (await allItems(bob, t.vault.id)).items
    moved(t, await bob.action<Answer>('deleteItem', { vault: t.vault.id, expectedVersion: t.vault.version, item: item!.id, expectedItemVersion: item!.version }))
    const before = t.vault.version
    expect(await send(rows.slice(0, 1))).toEqual({ results: [{ id: t.vault.id, version: before }], inTrash: 1 })
    const resumed = moved(t, await send(rows))
    expect(resumed.results).toHaveLength(2)
    expect(resumed.inTrash).toBe(1)
    const { items: [gone] } = await bob.action<{ items: Deleted[] }>('listDeletedItems', { vault: t.vault.id })
    expect(gone?.id).toBe(item!.id)
    const restored = moved(t, await bob.action<{ results: [Vault, Item] }>('restoreItem', {
      vault: t.vault.id, expectedVersion: t.vault.version, item: gone!.id, keyId: gone!.keyId,
      expectedItemVersion: gone!.version, payload: restoredPayload(t.key, t.vault, t.vault.id, gone!),
    })).results[1]
    expect(restored.id).toBe(item!.id)
    expect((await allItems(bob, t.vault.id)).items).toHaveLength(2)
  })
  it('[S13] imports encrypted items in atomic batches and pages through them', async () => {
    const t = await team()
    const before = t.vault.version
    const first = await bob.action<{ results: Array<{ id: string; version: number; keyId?: string }> }>('importItems', { vault: t.vault.id, expectedVersion: t.vault.version, keyVersion: 1, items: imports(t, 2) })
    expect(first.results).toHaveLength(3)
    expect(JSON.stringify(first)).not.toContain('payload')
    moved(t, first)
    moved(t, await bob.action<Answer>('importItems', { vault: t.vault.id, expectedVersion: t.vault.version, keyVersion: 1, items: imports(t, 1, 'n'.repeat(400)) }))
    expect(t.vault.version).toBe(before + 2)
    const count = async () => (await allItems(alice, t.vault.id)).items.length
    const [total, paged] = await Promise.all([count(), allItems(viewer, t.vault.id, 2)])
    expect(total).toBe(3)
    expect(new Set(paged.items.map((i) => i.id)).size).toBe(total)
    const duplicate = imports(t, 2); duplicate[1]!.keyId = duplicate[0]!.keyId
    const large = imports(t, 90, 'z'.repeat(6700))
    await Promise.all(([
      [bob, imports(t, 1), t.vault.version - 1, 1],
      [bob, imports(t, 1), t.vault.version, 2],
      [bob, duplicate, t.vault.version, 1],
      [bob, imports(t, 91), t.vault.version, 1],
      [bob, large, t.vault.version, 1],
      [bob, [{ keyId: crypto.randomUUID(), payload: 'plaintext-password' }], t.vault.version, 1],
      [viewer, imports(t, 1), t.vault.version, 1],
    ] as const).map(([api, items, expectedVersion, keyVersion]) => expect(api.action('importItems', { vault: t.vault.id, expectedVersion, keyVersion, items })).rejects.toThrow()))
    const [counted] = await Promise.all([count(), refresh(t)])
    expect(counted).toBe(total)
    expect(t.vault.version).toBe(before + 2)
  })
  it('[S23] re-encrypts several items in one atomic batch and refuses bad batches whole', async () => {
    const t = await team()
    moved(t, await alice.action<Answer>('importItems', { vault: t.vault.id, expectedVersion: t.vault.version, keyVersion: 1, items: imports(t, 3) }))
    const before = t.vault.version
    const records = (await allItems(alice, t.vault.id, 500)).items.filter((record) => record.keyVersion === 1).slice(0, 3)
    const next = (record: Item, extra = '') => {
      const plain = t.key.decrypt(JSON.parse(record.payload), { vaultId: t.key.vaultId, itemId: record.keyId, keyVersion: 1, revision: record.version })
      try {
        const value = { ...JSON.parse(new TextDecoder().decode(plain)), tags: ['renamed'], notes: extra }
        return { id: record.id, keyId: record.keyId, expectedItemVersion: record.version, payload: envelope(t.key, value, record.keyId, record.version + 1) }
      } finally { plain.fill(0) }
    }
    const rows = records.map((record) => next(record))
    await Promise.all(([
      [bob, rows, t.vault.version - 1, 1],
      [bob, rows, t.vault.version, 2],
      [bob, [rows[0]!, { ...rows[1]!, expectedItemVersion: rows[1]!.expectedItemVersion + 1 }], t.vault.version, 1],
      [bob, [rows[0]!, { ...rows[1]!, keyId: crypto.randomUUID() }], t.vault.version, 1],
      [bob, [rows[0]!, rows[0]!], t.vault.version, 1],
      [bob, [rows[0]!, { ...rows[1]!, payload: 'plaintext-password' }], t.vault.version, 1],
      [bob, [rows[0]!, { ...rows[1]!, id: crypto.randomUUID() }], t.vault.version, 1],
      [bob, Array.from({ length: 91 }, () => rows[0]!), t.vault.version, 1],
      [viewer, rows, t.vault.version, 1],
    ] as const).map(([api, items, expectedVersion, keyVersion]) => expect(api.action('updateItems', { vault: t.vault.id, expectedVersion, keyVersion, items })).rejects.toThrow()))
    await refresh(t); expect(t.vault.version).toBe(before)
    const { results } = await bob.action<{ results: Array<{ id: string; version: number }> }>('updateItems', { vault: t.vault.id, expectedVersion: t.vault.version, keyVersion: 1, items: rows })
    expect(JSON.stringify(results)).not.toContain('payload')
    const [, page] = await Promise.all([refresh(t), allItems(viewer, t.vault.id, 500)])
    expect(t.vault.version).toBe(before + 1)
    const after = new Map(page.items.map((record) => [record.id, record]))
    for (const record of records) {
      const saved = after.get(record.id)!
      expect(saved.version).toBe(record.version + 1)
      const plain = t.key.decrypt(JSON.parse(saved.payload), { vaultId: t.key.vaultId, itemId: saved.keyId, keyVersion: 1, revision: saved.version })
      try { expect(JSON.parse(new TextDecoder().decode(plain)).tags).toEqual(['renamed']) } finally { plain.fill(0) }
    }
  })
  it('[S4] rejects plaintext fields and malformed envelopes', async () => {
    const t = await team()
    const profile = await alice.action<LockedProfile>('getProfile')
    await Promise.all([
      expect(admin.action('setupProfile', { format: profile.format, publicKey: profile.publicKey, salt: profile.salt, encryptedPrivateKey: 'plaintext' })).rejects.toThrow(),
      expect(alice.action('grantAccess', { vault: t.vault.id, expectedVersion: t.vault.version, recipient: TEST_PEOPLE.admin.id, role: 'viewer', wrappedKey: 'plaintext', keyVersion: 1 })).rejects.toThrow(),
      expect(alice.action('saveItem', { vault: t.vault.id, expectedVersion: t.vault.version, keyId: crypto.randomUUID(), keyVersion: 1, payload: 'plaintext-password' })).rejects.toThrow(),
      expect(alice.action('createVault', { kind: 'personal', keyId: crypto.randomUUID(), encryptedName: privateVault.encryptedName, wrappedKey: grant(identity, t.key), password: 'plaintext' })).rejects.toThrow(),
    ])
  })
  it('[S6] revocation removes access and freezes old-key writes', async () => {
    const t = await team()
    const item = await save(t, bob, { title: 'Email', password: testSecret })
    const spare = await save(t, alice, { title: 'Spare' })
    await revoke(t, bobIdentity)
    await Promise.all([
      refresh(t),
      expect(alice.action('grantAccess', { vault: t.vault.id, expectedVersion: t.vault.version, recipient: bobIdentity.personId, role: 'viewer', wrappedKey: grant(bobIdentity, t.key), keyVersion: 1 })).rejects.toThrow(/Rotate/),
      expect(bob.collection('vaults').get(t.vault.id)).resolves.toBeNull(),
      expect(bob.collection('items').get(item.id)).resolves.toBeNull(),
      expect(bob.action('listItems', { vault: t.vault.id })).rejects.toThrow(),
      expect(alice.action('saveItem', { vault: t.vault.id, expectedVersion: t.vault.version, keyId: crypto.randomUUID(), keyVersion: 1, payload: item.payload })).rejects.toThrow(/Rotate/),
      expect(viewer.action('deleteItem', { vault: t.vault.id, expectedVersion: t.vault.version, item: spare.id, expectedItemVersion: spare.version })).rejects.toThrow(),
      expect(alice.action('importItems', { vault: t.vault.id, expectedVersion: t.vault.version, keyVersion: 1, items: imports(t, 1) })).rejects.toThrow(/Rotate/),
    ])
    expect(t.vault.rotationRequired).toBe(true)
  })
  it('[S17] the owner deletes an item while the vault is frozen', async () => {
    const t = await team()
    const spare = await save(t, alice, { title: 'Spare' })
    await revoke(t, bobIdentity)
    await remove(t, spare)
    const [gone] = await Promise.all([alice.collection('items').get(spare.id), refresh(t)])
    expect(gone).toBeNull()
    expect(t.vault.rotationRequired).toBe(true)
  })
  it('[S21] no one restores an item while a revocation has frozen the vault', async () => {
    const t = await team()
    await remove(t, await save(t, alice, { title: 'Old router' }))
    const [deleted] = await Promise.all([alice.action<{ items: Deleted[] }>('listDeletedItems', { vault: t.vault.id }), revoke(t, bobIdentity)])
    const binned = deleted.items[0]!
    await expect(alice.action('restoreItem', { vault: t.vault.id, expectedVersion: t.vault.version, item: binned.id, keyId: binned.keyId, expectedItemVersion: binned.version, payload: envelope(t.key, { title: 'Old router' }, binned.keyId, binned.version + 2) })).rejects.toThrow(/Rotate/)
    expect(await alice.collection('items').get(binned.id)).toBeNull()
  })
  it('[S8] refuses rotation starts that do not match the remaining members', async () => {
    const t = await team()
    const item = await save(t, bob, { title: 'Email', password: testSecret })
    const [, before] = await Promise.all([revoke(t, bobIdentity), alice.collection('items').get(item.id)])
    const start = (api: Api, recipients: Identity[], keyVersion = 2) => api.action('startRotation', { vault: t.vault.id, expectedVersion: t.vault.version, keyVersion, grants: recipients.map((target) => ({ recipient: target.personId, wrappedKey: grant(target, t.next) })) })
    await Promise.all([
      expect(start(alice, [identity])).rejects.toThrow(/every/),
      expect(start(alice, [identity, viewerIdentity, bobIdentity])).rejects.toThrow(/every/),
      expect(start(alice, [identity, viewerIdentity], 3)).rejects.toThrow(),
      expect(start(viewer, [identity, viewerIdentity])).rejects.toThrow(),
      expect(alice.action('startRotation', { vault: t.vault.id, expectedVersion: t.vault.version, keyVersion: 2, grants: [identity, viewerIdentity].map((p) => ({ recipient: p.personId, wrappedKey: 'plaintext' })) })).rejects.toThrow(),
      expect(alice.action('finishRotation', { vault: t.vault.id, expectedVersion: t.vault.version, keyVersion: 2, encryptedName: envelope(t.next, 'Shared', 'name') })).rejects.toThrow(),
    ])
    const [after] = await Promise.all([alice.collection('items').get(item.id), refresh(t)])
    expect(after).toEqual(before)
    expect(t.vault.rotationRequired).toBe(true); expect(t.vault.pendingKeyVersion ?? null).toBeNull()
  })
  it('[S14] holds one grant per member and key version while a rotation is pending', async () => {
    const t = await team()
    await revoke(t, bobIdentity)
    const grants = [identity, viewerIdentity].map((target) => ({ recipient: target.personId, wrappedKey: grant(target, t.next) }))
    moved(t, await alice.action<Answer>('startRotation', { vault: t.vault.id, expectedVersion: t.vault.version, keyVersion: 2, grants }))
    const [held] = await Promise.all([
      viewer.action<ItemsPage>('listItems', { vault: t.vault.id, limit: 1 }),
      expect(alice.action('startRotation', { vault: t.vault.id, expectedVersion: t.vault.version, keyVersion: 2, grants })).rejects.toThrow(),
      refresh(t),
    ])
    expect(t.vault.pendingKeyVersion).toBe(2)
    expect(held.grants.map((g) => g.keyVersion).sort()).toEqual([1, 2])
    moved(t, await alice.action<Answer>('abortRotation', { vault: t.vault.id, expectedVersion: t.vault.version }))
    const [page] = await Promise.all([viewer.action<ItemsPage>('listItems', { vault: t.vault.id, limit: 1 }), refresh(t)])
    expect(t.vault.pendingKeyVersion ?? null).toBeNull()
    expect(page.grants.map((g) => g.keyVersion)).toEqual([1])
  })
  it('[S8] refuses unfinished, repeated and foreign rotation batches', async () => {
    const { t, items } = await rotating()
    const batch = rotated(t, items.slice(0, 2))
    await Promise.all([
      expect(viewer.action('rotateItems', { vault: t.vault.id, keyVersion: 2, items: batch })).rejects.toThrow(),
      expect(alice.action('rotateItems', { vault: t.vault.id, keyVersion: 2, items: [{ ...batch[0]!, expectedItemVersion: batch[0]!.expectedItemVersion + 1 }] })).rejects.toThrow(),
      expect(alice.action('rotateItems', { vault: t.vault.id, keyVersion: 2, items: [{ ...batch[0]!, payload: 'plaintext-password' }] })).rejects.toThrow(),
    ])
    const beforeBatch = t.vault.version
    await alice.action('rotateItems', { vault: t.vault.id, keyVersion: 2, items: batch })
    await Promise.all([
      expect(alice.action('abortRotation', { vault: t.vault.id, expectedVersion: beforeBatch })).rejects.toThrow(),
      refresh(t),
    ])
    expect(t.vault.version).toBeGreaterThan(beforeBatch)
    await Promise.all([
      expect(alice.action('rotateItems', { vault: t.vault.id, keyVersion: 2, items: rotated(t, [items[0]!]) })).rejects.toThrow(),
      expect(alice.action('finishRotation', { vault: t.vault.id, expectedVersion: t.vault.version, keyVersion: 2, encryptedName: envelope(t.next, 'Shared', 'name') })).rejects.toThrow(/every item/),
      expect(alice.action('finishRotation', { vault: t.vault.id, expectedVersion: t.vault.version, keyVersion: 2, encryptedName: 'plaintext' })).rejects.toThrow(),
      expect(alice.action('abortRotation', { vault: t.vault.id, expectedVersion: t.vault.version })).rejects.toThrow(/continue/),
    ])
    await refresh(t); expect(t.vault.rotationRequired).toBe(true); expect(t.vault.keyVersion).toBe(1)
  })
  it('[S12] a fresh client resumes an interrupted rotation', async () => {
    const { t, items } = await rotating()
    moved(t, await alice.action<Answer>('rotateItems', { vault: t.vault.id, keyVersion: 2, items: rotated(t, items.slice(0, 2)) }))
    const [profile, data, status] = await Promise.all([
      alice.action<LockedProfile>('getProfile'),
      allItems(alice, t.vault.id, 2),
      alice.action<{ total: number; remaining: number; pendingKeyVersion: number }>('rotationStatus', { vault: t.vault.id }),
      expect(alice.action('saveItem', { vault: t.vault.id, expectedVersion: t.vault.version, keyId: crypto.randomUUID(), keyVersion: 1, payload: items[0]!.payload })).rejects.toThrow(),
      expect(alice.action('importItems', { vault: t.vault.id, expectedVersion: t.vault.version, keyVersion: 1, items: imports(t, 1) })).rejects.toThrow(),
      expect(alice.action('revokeAccess', { vault: t.vault.id, expectedVersion: t.vault.version, recipient: viewerIdentity.personId })).rejects.toThrow(/rotation/),
    ])
    const secret = identity.exportSecret()
    const unlocked = Identity.fromSecret(identity.personId, secret, profile.publicKey); cleanup.push(unlocked)
    secret.fill(0)
    expect(data.grants.map((g) => g.keyVersion).sort()).toEqual([1, 2])
    const keys = new Map(data.grants.map((g) => [g.keyVersion, unlocked.accept(JSON.parse(g.wrappedKey), data.senderPublicKey, { vaultId: t.key.vaultId, keyVersion: g.keyVersion, recipientId: unlocked.personId })]))
    keys.forEach((k) => cleanup.push(k))
    for (const record of data.items) keys.get(record.keyVersion)!.decrypt(JSON.parse(record.payload), { vaultId: t.key.vaultId, itemId: record.keyId, keyVersion: record.keyVersion, revision: record.version }).fill(0)
    expect(status).toMatchObject({ total: 3, remaining: 1, pendingKeyVersion: 2 })
    const resumedKey = keys.get(2)!
    const left = data.items.filter((record) => record.keyVersion === 1)
    moved(t, await alice.action<Answer>('rotateItems', { vault: t.vault.id, keyVersion: 2, items: rotated(t, left, resumedKey) }))
    await alice.action('finishRotation', { vault: t.vault.id, expectedVersion: t.vault.version, keyVersion: 2, encryptedName: envelope(resumedKey, 'Shared', 'name') })
  })
  it('resolves a linked login after moving it to another vault', async () => {
    const source = await team(), destination = await team()
    const content = { title: 'Synthetic linked login', kind: 'login' }
    const original = await save(source, alice, content)
    const link = () => alice.action<{ vault: string; item: string }>('resolveItemLink', { item: original.id })
    expect(await link()).toEqual({ vault: source.vault.id, item: original.id })
    const keyId = crypto.randomUUID()
    const { results: [, target] } = moved(destination, await alice.action<{ results: [Vault, Item] }>('saveItem', {
      vault: destination.vault.id, expectedVersion: destination.vault.version, keyId, keyVersion: 1, payload: envelope(destination.key, content, keyId),
      movedFrom: original.id, movedFromVault: source.vault.id, movedFromVersion: original.version,
    }))
    expect(await link()).toEqual({ vault: source.vault.id, item: original.id })
    await remove(source, original)
    expect(await link()).toEqual({ vault: destination.vault.id, item: target.id })
  })
  it('[S7] batched rotation switches keys, drops old grants and re-enables writes', async () => {
    const { t, items } = await rotating(TEST_PAGE_SIZE + 1)
    await finishRotation(t, items)
    const item = items[0]!
    const [status, remaining] = await Promise.all([
      alice.action<{ remaining: number }>('rotationStatus', { vault: t.vault.id }),
      allItems(viewer, t.vault.id),
      refresh(t),
      expect(bob.action('listItems', { vault: t.vault.id })).rejects.toThrow(),
    ])
    expect(t.vault).toMatchObject({ keyVersion: 2, rotationRequired: false })
    expect(t.vault.pendingKeyVersion ?? null).toBeNull()
    expect(status.remaining).toBe(0)
    expect(remaining.grants.map((g) => g.keyVersion)).toEqual([2])
    expect(remaining.items.every((record) => record.keyVersion === 2)).toBe(true)
    for (const before of items) {
      expect(remaining.items.find((record) => record.id === before.id)?.contentModifiedAt).toBe(before.contentModifiedAt || before.updatedAt)
    }
    const received = viewerIdentity.accept(JSON.parse(remaining.grant.wrappedKey), identity.publicKey, { vaultId: t.key.vaultId, keyVersion: 2, recipientId: viewerIdentity.personId }); cleanup.push(received)
    const updated = remaining.items.find((record) => record.id === item.id)!
    received.decrypt(JSON.parse(updated.payload), { vaultId: t.key.vaultId, itemId: item.keyId, keyVersion: 2, revision: updated.version }).fill(0)
    expect(() => t.key.decrypt(JSON.parse(updated.payload), { vaultId: t.key.vaultId, itemId: item.keyId, keyVersion: 1, revision: updated.version })).toThrow()
    moved(t, await alice.action<Answer>('deleteItem', { vault: t.vault.id, expectedVersion: t.vault.version, item: item.id, expectedItemVersion: updated.version }))
    const freshId = crypto.randomUUID()
    await Promise.all([
      expect(alice.collection('items').get(item.id)).resolves.toBeNull(),
      alice.action('saveItem', { vault: t.vault.id, expectedVersion: t.vault.version, keyId: freshId, keyVersion: 2, payload: envelope(t.next, { title: 'After rotation' }, freshId) }),
    ])
  })
  it('[S21] items deleted before a key rotation are no longer offered or restored', async () => {
    const t = await team()
    const imported = moved(t, await alice.action<{ results: Saved[] }>('importItems', { vault: t.vault.id, expectedVersion: t.vault.version, keyVersion: 1, items: imports(t, 2) })).results
    const old = imported[1]!, spare = imported[2]!
    await remove(t, old)
    const [deleted] = await Promise.all([alice.action<{ items: Deleted[] }>('listDeletedItems', { vault: t.vault.id }), revoke(t, bobIdentity)])
    const binned = deleted.items[0]!
    await remove(t, spare)
    await startRotation(t)
    moved(t, await alice.action<Answer>('finishRotation', { vault: t.vault.id, expectedVersion: t.vault.version, keyVersion: 2, encryptedName: envelope(t.next, 'Shared', 'name') }))
    const [{ items: listed }] = await Promise.all([
      alice.action<{ items: Deleted[] }>('listDeletedItems', { vault: t.vault.id }),
      expect(alice.action('restoreItem', { vault: t.vault.id, expectedVersion: t.vault.version, item: binned.id, keyId: binned.keyId, expectedItemVersion: binned.version, payload: envelope(t.next, { title: 'Old router' }, binned.keyId, binned.version + 2) })).rejects.toThrow(/rotated/),
    ])
    expect(listed.map((i) => i.id)).not.toContain(binned.id)
    expect(listed.map((i) => i.id)).not.toContain(spare.id)
  })
  it('[S21] an item deleted after a key rotation is still offered, with its versions from before the rotation', async () => {
    const { t, items } = await rotating()
    const item = items[0]!
    const rotation = await finishRotation(t, items)
    const [, { versions }] = await Promise.all([
      remove(t, rotation.results.find((r) => r.id === item.id)!),
      viewer.action<{ versions: Version[] }>('itemHistory', { vault: t.vault.id, item: item.id }),
    ])
    const { items: listed } = await alice.action<{ items: Deleted[] }>('listDeletedItems', { vault: t.vault.id })
    expect(listed.map((i) => i.id)).toContain(item.id)
    expect(listed.every((i) => i.keyVersion === 2)).toBe(true)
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
  it('[S22][S25] only the person reads and changes their own sort and idle lock time', async () => {
    await Promise.all([
      alice.action('savePreferences', { sortBy: 'modified', ascending: false, idleMinutes: 60 }),
      expect(alice.action('savePreferences', { sortBy: 'title', ascending: true, idleMinutes: 7 })).rejects.toThrow(/lock times/),
      expect(bob.action('getPreferences')).resolves.toBeNull(),
    ])
    await Promise.all([
      alice.action('savePreferences', { sortBy: 'created', ascending: false, idleMinutes: 240 }),
      bob.action('savePreferences', { sortBy: 'title', ascending: true, idleMinutes: 1 }),
    ])
    const [saved] = await Promise.all([
      alice.collection('preferences').list(),
      expect(alice.action('getPreferences')).resolves.toEqual({ sortBy: 'created', ascending: false, idleMinutes: 240 }),
      expect(bob.action('getPreferences')).resolves.toEqual({ sortBy: 'title', ascending: true, idleMinutes: 1 }),
    ])
    expect(saved).toHaveLength(1)
    await Promise.all([
      expect(bob.collection('preferences').get(saved[0]!.id)).resolves.toBeNull(),
      expect(admin.collection('preferences').get(saved[0]!.id)).resolves.toBeNull(),
      expect(bob.collection('preferences').update(saved[0]!.id, { idleMinutes: 1 })).rejects.toThrow(),
    ])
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
    const t = await team()
    const latest = async () => (await alice.collection('vaults').get(t.vault.id))!
    const before = t.vault
    await Promise.all([
      expect(bob.action('changeRole', { vault: before.id, expectedVersion: before.version, recipient: viewerIdentity.personId, role: 'editor' })).rejects.toThrow(),
      expect(viewer.action('changeRole', { vault: before.id, expectedVersion: before.version, recipient: viewerIdentity.personId, role: 'editor' })).rejects.toThrow(),
      expect(alice.action('changeRole', { vault: before.id, expectedVersion: before.version, recipient: identity.personId, role: 'viewer' })).rejects.toThrow(/owner/),
      expect(alice.action('changeRole', { vault: before.id, expectedVersion: before.version, recipient: TEST_PEOPLE.admin.id, role: 'viewer' })).rejects.toThrow(/owner/),
      expect(alice.action('changeRole', { vault: privateVault.id, expectedVersion: privateVault.version, recipient: bobIdentity.personId, role: 'viewer' })).rejects.toThrow(/shared/),
      expect(alice.action('changeRole', { vault: before.id, expectedVersion: before.version - 1, recipient: bobIdentity.personId, role: 'viewer' })).rejects.toThrow(/changed/),
    ])
    expect(await latest()).toMatchObject({ version: before.version, editors: [bobIdentity.personId], viewers: [viewerIdentity.personId] })
    moved(t, await alice.action<Answer>('changeRole', { vault: before.id, expectedVersion: before.version, recipient: bobIdentity.personId, role: 'viewer' }))
    const keyId = crypto.randomUUID()
    const [changed, held] = await Promise.all([
      latest(),
      allItems(bob, before.id),
      expect(bob.action('saveItem', { vault: before.id, expectedVersion: t.vault.version, keyId, keyVersion: 1, payload: envelope(t.key, { title: 'Downgraded' }, keyId) })).rejects.toThrow(),
    ])
    expect(changed).toMatchObject({ editors: [], viewers: [viewerIdentity.personId, bobIdentity.personId], keyVersion: 1 })
    expect(held.grants.map((g) => g.keyVersion)).toEqual([1])
    moved(t, await alice.action<Answer>('changeRole', { vault: changed.id, expectedVersion: changed.version, recipient: bobIdentity.personId, role: 'editor' }))
    await revoke(t, viewerIdentity)
    const frozen = t.vault
    await expect(alice.action('changeRole', { vault: frozen.id, expectedVersion: frozen.version, recipient: bobIdentity.personId, role: 'viewer' })).rejects.toThrow(/Rotate/)
    expect(await latest()).toMatchObject({ version: frozen.version, editors: [bobIdentity.personId], viewers: [] })
  })
  it('[S19] after a revocation no one else is removed until the rotation finishes', async () => {
    const t = await team()
    await revoke(t, viewerIdentity)
    const latest = async () => (await alice.collection('vaults').get(t.vault.id))!
    const [frozen] = await Promise.all([
      latest(),
      expect(alice.action('revokeAccess', { vault: t.vault.id, expectedVersion: t.vault.version, recipient: bobIdentity.personId })).rejects.toThrow(/rotation/),
    ])
    expect(frozen).toMatchObject({ rotationRequired: true })
    moved(t, await alice.action<Answer>('startRotation', { vault: frozen.id, expectedVersion: frozen.version, keyVersion: 2, grants: [identity, bobIdentity].map((p) => ({ recipient: p.personId, wrappedKey: grant(p, t.next) })) }))
    const pending = t.vault
    await expect(alice.action('revokeAccess', { vault: pending.id, expectedVersion: pending.version, recipient: bobIdentity.personId })).rejects.toThrow(/rotation/)
    await alice.action('finishRotation', { vault: pending.id, expectedVersion: pending.version, keyVersion: 2, encryptedName: envelope(t.next, { name: 'Team', avatar: { color: 'teal', icon: 'code' } }, 'name') })
    const settled = await latest()
    expect(settled).toMatchObject({ keyVersion: 2, rotationRequired: false, editors: [bobIdentity.personId] })
    await alice.action('revokeAccess', { vault: settled.id, expectedVersion: settled.version, recipient: bobIdentity.personId })
    expect(await latest()).toMatchObject({ rotationRequired: true, editors: [] })
  })
  it('[S11] personal vaults cannot be shared', async () => {
    await expect(alice.action('grantAccess', { vault: privateVault.id, expectedVersion: privateVault.version, recipient: bobIdentity.personId, role: 'viewer', wrappedKey: grant(bobIdentity, privateKey), keyVersion: 1 })).rejects.toThrow(/shared/)
  })
  it('[S26] owners and editors share encrypted item snapshots, list without payload, revoke and purge on member removal', async () => {
    const t = await team()
    const item = await save(t, bob, { title: 'API token', password: testSecret })
    const expiresAt = new Date(Date.now() + 24 * 3_600_000).toISOString()
    const snapshot = buildShareSnapshot({ ...EMPTY, title: 'API token', password: testSecret })
    const makeShare = async (api: Api) => {
      const keyId = crypto.randomUUID()
      const { payload, fragment } = await sealShare(snapshot, keyId)
      const created = await api.action<{ url: string; share: { id: string; item: string; expiresAt: string }; link: { id: string; maxOpens: number | null; opened: number } }>('shareItem', {
        vault: t.vault.id, item: item.keyId, keyId, payload, expiresAt,
      })
      await refresh(t)
      return { ...created, keyId, fragment, payload }
    }
    const first = await makeShare(bob)
    const second = await makeShare(bob)
    const owned = await makeShare(alice)
    expect(first.url).toContain('/l/obl_')
    expect(openShare(first.payload, first.fragment, first.keyId).password).toBe(testSecret)

    const listed = await bob.action<{ items: Array<{ id: string; item: string; createdBy: string | null }> }>('listShares', { vault: t.vault.id, item: item.keyId })
    expect(listed.items.map((s) => s.id).sort()).toEqual([first.share.id, second.share.id, owned.share.id].sort())
    expect(JSON.stringify(listed)).not.toContain('payload')
    expect(JSON.stringify(listed)).not.toContain(testSecret)

    await bob.action('revokeShare', { id: first.share.id })
    expect(await alice.collection('shares').get(first.share.id)).toBeNull()

    await revoke(t, bobIdentity)
    const afterRevoke = await alice.action<{ items: Array<{ id: string }> }>('listShares', { vault: t.vault.id })
    expect(afterRevoke.items.map((s) => s.id)).toEqual([owned.share.id])
    expect(await alice.collection('shares').get(second.share.id)).toBeNull()
  })
  it('[S27] refuses unauthorized or invalid item shares and hides member-only fields', async () => {
    const t = await team()
    const other = await team()
    const item = await save(t, bob, { title: 'Secret', password: testSecret })
    const foreignItem = await save(other, alice, { title: 'Other', password: testSecret })
    const keyId = crypto.randomUUID()
    const { payload } = await sealShare(buildShareSnapshot({ ...EMPTY, title: 'Secret', password: testSecret }), keyId)
    const expiresAt = new Date(Date.now() + 24 * 3_600_000).toISOString()

    await Promise.all([
      expect(viewer.action('shareItem', { vault: t.vault.id, item: item.keyId, keyId, payload, expiresAt })).rejects.toThrow(),
      expect(viewer.action('listShares', { vault: t.vault.id })).rejects.toThrow(),
      expect(bob.action('shareItem', { vault: t.vault.id, item: foreignItem.keyId, keyId, payload, expiresAt })).rejects.toThrow(),
      expect(bob.action('shareItem', { vault: t.vault.id, item: item.keyId, keyId, payload, expiresAt: new Date(Date.now() - 60_000).toISOString() })).rejects.toThrow(),
      expect(bob.action('shareItem', { vault: t.vault.id, item: item.keyId, keyId, payload, expiresAt: new Date(Date.now() + 31 * 86_400_000).toISOString() })).rejects.toThrow(),
      expect(bob.action('shareItem', { vault: t.vault.id, item: item.keyId, keyId, payload, expiresAt, maxOpens: 2 })).rejects.toThrow(),
      expect(bob.action('shareItem', { vault: t.vault.id, item: item.keyId, keyId, payload: 'plaintext-secret', expiresAt })).rejects.toThrow(),
    ])
    const created = await alice.action<{ share: { id: string } }>('shareItem', { vault: t.vault.id, item: item.keyId, keyId, payload, expiresAt })
    await refresh(t)
    await expect(viewer.action('revokeShare', { id: created.share.id })).rejects.toThrow()
    await revoke(t, bobIdentity)
    await expect(alice.action('shareItem', { vault: t.vault.id, item: item.keyId, keyId: crypto.randomUUID(), payload, expiresAt })).rejects.toThrow(/Rotate/)
  })
  it('[S28] someone outside the workspace opens a view-once link on Show, decrypts it with the key from the link, and a second browser finds it ended', async () => {
    const t = await team()
    const item = await save(t, bob, { title: 'Agency API key', password: testSecret })
    const keyId = crypto.randomUUID()
    const { payload, fragment } = await sealShare(buildShareSnapshot({ ...EMPTY, title: 'Agency API key', password: testSecret }), keyId)
    const expiresAt = new Date(Date.now() + 3_600_000).toISOString()
    const created = await bob.action<{ url: string; share: { id: string } }>('shareItem', { vault: t.vault.id, item: item.keyId, keyId, payload, expiresAt, maxOpens: 1 })
    await refresh(t)

    const reader = createTestClient(app, { as: 'visitor', link: created.url })
    await expect(reader.collection('shares').get(created.share.id)).rejects.toMatchObject({ code: 'link_not_opened' })
    expect(await reader.openLink()).toBe('opened')
    const share = await reader.collection('shares').get(created.share.id)
    expect(share?.item).toBeUndefined()
    expect(openShare(share!.payload, fragment, share!.keyId).password).toBe(testSecret)
    await expect(reader.collection('vaults').get(t.vault.id)).rejects.toMatchObject({ status: 401 })
    expect(await reader.openLink()).toBe('opened')

    const second = createTestClient(app, { as: 'visitor', link: created.url })
    expect(await second.openLink()).toBe('ended')
    const listed = await bob.action<{ items: Array<{ id: string; opened: number; maxOpens: number | null }> }>('listShares', { vault: t.vault.id, item: item.keyId })
    expect(listed.items.find((s) => s.id === created.share.id)).toMatchObject({ opened: 1, maxOpens: 1 })
  })
  it('[S32] soft-deletes a populated shared vault and lets only the owner recover it without old access', async () => {
    const t = await team()
    const live = await save(t, alice, { title: 'Retained note' })
    const removed = await save(t, alice, { title: 'Already in the item trash' })
    await remove(t, removed)
    const snapshotKey = crypto.randomUUID()
    const { payload } = await sealShare(buildShareSnapshot({ ...EMPTY, kind: 'note', title: 'Shared fixture' }), snapshotKey)
    const expiresAt = new Date(Date.now() + 3_600_000).toISOString()
    const share = await bob.action<Responses['shareItem']>('shareItem', { vault: t.vault.id, item: live.keyId, keyId: snapshotKey, payload, expiresAt, maxOpens: 1 })
    for (let n = 0; n < TEST_PAGE_SIZE; n++) {
      const keyId = crypto.randomUUID()
      const other = await sealShare(buildShareSnapshot({ ...EMPTY, kind: 'note', title: 'Second fixture' }), keyId)
      await bob.action<Responses['shareItem']>('shareItem', { vault: t.vault.id, item: live.keyId, keyId, payload: other.payload, expiresAt })
    }
    await refresh(t)
    const visitor = createTestClient(app, { as: 'visitor', link: share.url })
    expect(await visitor.openLink()).toBe('opened')
    expect(await visitor.collection('shares').get(share.share.id)).not.toBeNull()

    const request = { vault: t.vault.id, expectedVersion: t.vault.version, confirmed: true }
    await Promise.all([
      expect(alice.action('deleteSharedVault', { ...request, confirmed: false })).rejects.toThrow(),
      expect(alice.action('deleteSharedVault', { ...request, expectedVersion: t.vault.version - 1 })).rejects.toThrow(),
      expect(alice.action('deleteSharedVault', { vault: privateVault.id, expectedVersion: privateVault.version, confirmed: true })).rejects.toThrow(/personal/i),
      expect(bob.action('deleteSharedVault', request)).rejects.toThrow(),
      expect(admin.action('deleteSharedVault', request)).rejects.toThrow(),
      expect(createTestClient(app, { as: 'employee', agent: 'agent' }).action('deleteSharedVault', request)).rejects.toThrow(),
    ])
    expect((await allItems(alice, t.vault.id)).items.map((item) => item.id)).toContain(live.id)
    const pending = await alice.action<Responses['deleteSharedVault']>('deleteSharedVault', request)
    expect(pending.state).toBe('preparing')
    expect((await alice.action<Responses['listVaultRecovery']>('listVaultRecovery')).vaults).toContainEqual(
      expect.objectContaining({ id: request.vault, version: pending.version, recoverUntil: null }),
    )
    await expect(alice.action('listItems', { vault: t.vault.id })).rejects.toThrow()
    await expect(bob.action('listItems', { vault: t.vault.id })).rejects.toThrow()
    const result = await alice.action<Responses['deleteSharedVault']>('deleteSharedVault', { ...request, expectedVersion: pending.version })
    expect(result.state).toBe('deleted')
    expect(await alice.collection('vaults').get(t.vault.id)).toBeNull()
    await expect(bob.action('listItems', { vault: t.vault.id })).rejects.toThrow()
    await expect(viewer.action('listItems', { vault: t.vault.id })).rejects.toThrow()
    const after = await visitor.collection('shares').get(share.share.id).catch(() => null)
    expect(after).toBeNull()
    const recovery = await alice.action<Responses['listVaultRecovery']>('listVaultRecovery')
    const row = recovery.vaults.find((v) => v.id === t.vault.id)!
    expect(row.version).toBe(result.version)
    expect(Date.parse(row.recoverUntil!) - Date.now()).toBeGreaterThan(29 * 86_400_000)
    expect((await bob.action<Responses['listVaultRecovery']>('listVaultRecovery')).vaults).toEqual([])
    await expect(bob.action('restoreSharedVault', { vault: row.id, expectedVersion: row.version })).rejects.toThrow()
    await expect(alice.action('restoreSharedVault', { vault: row.id, expectedVersion: row.version - 1 })).rejects.toThrow()
    await alice.action('restoreSharedVault', { vault: row.id, expectedVersion: row.version })
    const restored = await allItems(alice, t.vault.id)
    expect(restored.vault).toMatchObject({ editors: [], viewers: [], rotationRequired: true })
    expect(restored.items.map((item) => item.id)).toContain(live.id)
    expect((await alice.action<{ items: Deleted[] }>('listDeletedItems', { vault: row.id })).items.map((item) => item.id)).toContain(removed.id)
    await expect(bob.action('listItems', { vault: row.id })).rejects.toThrow()
    await expect(visitor.collection('shares').get(share.share.id).catch(() => null)).resolves.toBeNull()
  })
  it('[S33] an access key carries only the vaults it names, and opens them without the master password', async () => {
    const t = await team()
    const item = await save(t, alice, { title: 'Deploy key', password: testSecret })
    const access = await createAccessKey()
    const cliKeyId = crypto.randomUUID()
    const created = await alice.action<Responses['createCliKey']>('createCliKey', {
      keyId: cliKeyId, label: 'CI', expiresAt: cliKeyExpiry(90), vaults: sealCliKey(cliKeyId, access.bytes, [{ id: t.vault.id, key: t.key }]),
    })
    expect(created.key).toMatchObject({ keyId: cliKeyId, label: 'CI', vaults: [t.vault.id] })

    const listed = await alice.action<Responses['listCliKeys']>('listCliKeys')
    expect(listed.keys.map((key) => key.keyId)).toContain(cliKeyId)
    expect(JSON.stringify(listed)).not.toContain(access.token)
    expect(JSON.stringify(listed)).not.toContain('"key"')

    const fetched = await alice.action<Responses['getCliKey']>('getCliKey', { keyId: cliKeyId })
    const opened = openCliKey(cliKeyId, access.bytes, fetched.vaults)
    cleanup.push(...opened.map((vault) => vault.key))
    const page = await allItems(alice, t.vault.id)
    const record = page.items.find((row) => row.id === item.id)!
    const plain = opened[0]!.key.decrypt(JSON.parse(record.payload), { vaultId: t.key.vaultId, itemId: record.keyId, keyVersion: 1, revision: record.version })
    try { expect(JSON.parse(new TextDecoder().decode(plain)).password).toBe(testSecret) } finally { plain.fill(0) }

    await expect(bob.action('getCliKey', { keyId: cliKeyId })).rejects.toThrow()
    expect((await bob.action<Responses['listCliKeys']>('listCliKeys')).keys.map((key) => key.keyId)).not.toContain(cliKeyId)

    expect(await alice.action<Responses['revokeCliKey']>('revokeCliKey', { keyId: cliKeyId })).toEqual({ revoked: true })
    await expect(alice.action('getCliKey', { keyId: cliKeyId })).rejects.toThrow()
    expect((await alice.action<Responses['listCliKeys']>('listCliKeys')).keys.map((key) => key.keyId)).not.toContain(cliKeyId)
  })
  it('[S34] refuses access keys for a foreign vault, a stale key version, an unreal expiry and a vault in rotation', async () => {
    const access = await createAccessKey()
    const t = await team()
    const mint = (api: Api, vaults: Array<{ id: string; key: VaultKey }>, expiresAt = cliKeyExpiry(30)) => {
      const keyId = crypto.randomUUID()
      return api.action('createCliKey', { keyId, label: 'CI', expiresAt, vaults: sealCliKey(keyId, access.bytes, vaults) })
    }
    const own = [{ id: t.vault.id, key: t.key }]
    await expect(mint(bob, [{ id: privateVault.id, key: privateKey }])).rejects.toThrow()
    await expect(mint(alice, [{ id: t.vault.id, key: t.next }])).rejects.toThrow()
    await expect(mint(alice, own, new Date(Date.now() + (MAX_CLI_KEY_DAYS + 35) * 86_400_000).toISOString())).rejects.toThrow()
    await expect(mint(alice, own, new Date(Date.now() - 1000).toISOString())).rejects.toThrow()
    const { t: rotatingTeam } = await rotating(1)
    await expect(mint(alice, [{ id: rotatingTeam.vault.id, key: rotatingTeam.key }])).rejects.toThrow()
    expect((await alice.action<Responses['listCliKeys']>('listCliKeys')).keys.filter((key) => key.label === 'CI')).toEqual([])
  })

}
