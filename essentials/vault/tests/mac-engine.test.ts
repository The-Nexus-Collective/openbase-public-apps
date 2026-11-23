import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { createTestClient, isOpenBaseTestRun, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { Identity, VaultKey } from '../src/crypto/vault'
import { EMPTY } from '../src/item'
import { batches } from '../src/batches'
import { defaultAvatar, encrypt, grantedLabel, nameContext, sealLabel } from '../src/sealing'
import { readContents } from '../src/item'
import type { Ciphertext, KeyGrant } from '../src/crypto/vault'

const engine = fileURLToPath(new URL('../desktop/engine', import.meta.url))
const missing = spawnSync('cargo', ['--version']).status !== 0
  ? 'cargo is not installed'
  : existsSync(join(engine, 'sdk', 'openbase-desktop', 'Cargo.toml')) ? null : 'the desktop SDK is not copied (run essentials/vault/desktop/sdk.sh)'
if (isOpenBaseTestRun() && missing) console.warn(`[vault] Vault for Mac engine against the actions skipped: ${missing}`)

type Persona = 'admin' | 'manager'
type Api = ReturnType<typeof createTestClient<typeof app.collections>>
type Login = { title: string; username: string; password: string }
type Made = { id: string; name: string; items: Record<string, [string, string]> }
type StoredItem = { id: string; version: number; keyId: string; keyVersion: number; payload: string; vault: string }
type Page = { vault: { id: string; keyId: string; keyVersion: number; owner: string; encryptedName: string; pendingKeyVersion?: number | null }; items: StoredItem[]; grants: Array<{ wrappedKey: string; keyVersion: number; sender: string }>; senderPublicKey: string; next: string | null }

describe.skipIf(!isOpenBaseTestRun() || !!missing)('Vault for Mac engine against the Vault actions', () => {
  const master = 'mac engine end-to-end master password'
  const locks: Array<{ lock(): void }> = []
  afterAll(() => locks.forEach((x) => x.lock()))

  const enroll = async (api: Api, persona: Persona) => {
    const { profile, identity } = await Identity.create(TEST_PEOPLE[persona].id, new TextEncoder().encode(master))
    locks.push(identity)
    await api.action('setupProfile', { format: profile.format, publicKey: profile.publicKey, salt: profile.salt, encryptedPrivateKey: JSON.stringify(profile.encryptedPrivateKey) })
    return identity
  }
  const create = async (api: Api, identity: Identity, kind: 'personal' | 'shared', name: string) => {
    const key = await VaultKey.create(crypto.randomUUID())
    locks.push(key)
    const label = sealLabel(key, { name, avatar: defaultAvatar(key.vaultId) }, nameContext({ keyId: key.vaultId, keyVersion: 1 }))
    const wrappedKey = JSON.stringify(identity.grant(key, identity.publicKey, { vaultId: key.vaultId, keyVersion: 1, recipientId: identity.personId }))
    const { results } = await api.action<{ results: [{ id: string }] }>('createVault', { kind, keyId: key.vaultId, encryptedName: label, wrappedKey })
    return { id: results[0].id, key }
  }
  const version = async (api: Api, id: string) => (await api.collection('vaults').get(id))!.version
  const fill = async (api: Api, vault: { id: string; key: VaultKey }, prefix: string, count: number) => {
    const logins = new Map<string, Login>()
    const rows = Array.from({ length: count }, (_, i) => {
      const keyId = crypto.randomUUID()
      const login = { title: `${prefix} ${i}`, username: `${prefix.toLowerCase()}${i}@example.com`, password: crypto.randomUUID() }
      logins.set(keyId, login)
      return { keyId, payload: encrypt(vault.key, { ...EMPTY, ...login }, { vaultId: vault.key.vaultId, itemId: keyId, keyVersion: 1, revision: 1 }) }
    })
    const items: Record<string, Login> = {}
    for (const chunk of batches(rows)) {
      const { results } = await api.action<{ results: Array<{ id: string; keyId?: string }> }>('importItems', { vault: vault.id, expectedVersion: await version(api, vault.id), keyVersion: 1, items: chunk })
      for (const r of results.slice(1)) items[r.id] = logins.get(r.keyId!)!
    }
    return items
  }

  const reused = (e: unknown) => (e as { cause?: { code?: string } })?.cause?.code === 'UND_ERR_SOCKET'
  const call = <T>(task: () => Promise<T>) => task().catch((e: unknown) => (reused(e) ? task() : Promise.reject(e)))
  const opened = async (api: Api, identity: Identity, made: Made, keyVersion: number, sender: string) => {
    let page = await call(() => api.action<Page>('listItems', { vault: made.id, limit: 50 }))
    const items = [...page.items]
    while (page.next) { const after = page.next; page = await call(() => api.action<Page>('listItems', { vault: made.id, limit: 50, after })); items.push(...page.items) }
    expect(page.vault.keyVersion).toBe(keyVersion)
    expect(page.senderPublicKey).toBe(sender)
    expect(grantedLabel(identity, { ...page.vault }, page.grants, page.senderPublicKey)).toEqual({ name: made.name, avatar: { color: 'violet', icon: 'ship' } })
    const grant = page.grants.find((g) => g.keyVersion === keyVersion)!
    const key = identity.accept(JSON.parse(grant.wrappedKey) as KeyGrant, page.senderPublicKey, { vaultId: page.vault.keyId, keyVersion, recipientId: identity.personId })
    locks.push(key)
    const read = Object.fromEntries(items.map((r) => {
      expect(r.keyVersion).toBe(keyVersion)
      const content = readContents(() => key.decrypt(JSON.parse(r.payload) as Ciphertext, { vaultId: page.vault.keyId, itemId: r.keyId, keyVersion: r.keyVersion, revision: r.version }))!
      return [r.id, [content.title, content.password]]
    }))
    expect(read).toEqual(made.items)
    return key
  }

  it('unlocks, opens, pages, reads, saves, edits, refuses a stale edit, deletes and loses a revoked vault; creates, shares and rotates vaults the web opens', async () => {
    const me = createTestClient(app, { as: 'admin' }), owner = createTestClient(app, { as: 'manager' })
    const mine = await enroll(me, 'admin'), theirs = await enroll(owner, 'manager')
    const personal = await create(me, mine, 'personal', 'Mac personal')
    const shared = await create(owner, theirs, 'shared', 'Team logins')
    const wrappedKey = JSON.stringify(theirs.grant(shared.key, mine.publicKey, { vaultId: shared.key.vaultId, keyVersion: 1, recipientId: mine.personId }))
    await owner.action('grantAccess', { vault: shared.id, expectedVersion: await version(owner, shared.id), recipient: mine.personId, role: 'editor', wrappedKey, keyVersion: 1 })
    const seed = {
      password: master,
      me: { persona: 'admin', id: mine.personId },
      owner: { persona: 'manager', id: theirs.personId },
      personal: { id: personal.id, name: 'Mac personal', items: await fill(me, personal, 'Personal', 3) },
      shared: { id: shared.id, name: 'Team logins', items: await fill(owner, shared, 'Team', 230) },
    }
    const dir = mkdtempSync(join(tmpdir(), 'vault-mac-e2e-'))
    const file = join(dir, 'seed.json'), out = join(dir, 'out.json')
    writeFileSync(file, JSON.stringify(seed))
    const run = spawnSync('cargo', ['test', '--locked', '--features', 'e2e', '-p', 'vault-engine', '--test', 'e2e', '--', '--test-threads=1'], {
      cwd: engine,
      env: { ...process.env, VAULT_E2E_SEED: file, VAULT_E2E_OUT: out },
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      timeout: 20 * 60_000,
    })
    const output = `${run.stdout ?? ''}${run.stderr ?? ''}${run.error ? String(run.error) : ''}`
    if (run.status !== 0) console.log(output)
    expect(run.status, output).toBe(0)

    const made = JSON.parse(readFileSync(out, 'utf8')) as { granted: Made; rotated: Made }
    expect(Object.keys(made.rotated.items)).toHaveLength(95)
    const grantedKey = await opened(owner, theirs, made.granted, 1, mine.publicKey)
    const granted = (await call(() => owner.collection('vaults').get(made.granted.id)))!
    expect({ editors: granted.editors, viewers: granted.viewers }).toEqual({ editors: [], viewers: [theirs.personId] })
    const keyId = crypto.randomUUID()
    const payload = encrypt(grantedKey, { ...EMPTY, title: 'Viewer write' }, { vaultId: grantedKey.vaultId, itemId: keyId, keyVersion: 1, revision: 1 })
    await expect(call(() => owner.action('saveItem', { vault: granted.id, expectedVersion: granted.version, keyId, keyVersion: 1, payload }))).rejects.toThrow(/permission/)
    await opened(owner, theirs, made.rotated, 2, mine.publicKey)
    const imported = JSON.parse(readFileSync(`${out}.import`, 'utf8')) as { id: string; name: string }
    const expected = (JSON.parse(readFileSync(fileURLToPath(new URL('../desktop/vectors/onepux.json', import.meta.url)), 'utf8')) as { cases: Array<{ includeArchived: boolean; vaults: Array<{ name: string; items: Array<{ content: unknown }> }> }> }).cases.find((c) => !c.includeArchived)!.vaults[0]!
    let page = await call(() => me.action<Page>('listItems', { vault: imported.id, limit: 50 }))
    const records = [...page.items]
    while (page.next) { const after = page.next; page = await call(() => me.action<Page>('listItems', { vault: imported.id, limit: 50, after })); records.push(...page.items) }
    expect(grantedLabel(mine, page.vault, page.grants, page.senderPublicKey)?.name).toBe(expected.name)
    const importKey = mine.accept(JSON.parse(page.grants[0]!.wrappedKey) as KeyGrant, mine.publicKey, { vaultId: page.vault.keyId, keyVersion: 1, recipientId: mine.personId })
    locks.push(importKey)
    const contents = records.map((r) => readContents(() => importKey.decrypt(JSON.parse(r.payload) as Ciphertext, { vaultId: page.vault.keyId, itemId: r.keyId, keyVersion: 1, revision: r.version })))
    const byTitle = (a: unknown, b: unknown) => (a as { title: string }).title.localeCompare((b as { title: string }).title)
    expect(contents.sort(byTitle)).toEqual(expected.items.map((i) => i.content).sort(byTitle))
    const vault = (await call(() => owner.collection('vaults').get(made.rotated.id)))!
    expect({ editors: vault.editors, viewers: vault.viewers, rotationRequired: vault.rotationRequired }).toEqual({ editors: [], viewers: [theirs.personId], rotationRequired: false })
  }, 25 * 60_000)
})
