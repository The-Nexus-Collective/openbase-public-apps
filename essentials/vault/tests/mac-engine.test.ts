import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { createTestClient, isOpenBaseTestRun, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { Identity, VaultKey } from '../src/crypto/vault'
import { EMPTY } from '../src/item'
import { batches } from '../src/batches'
import { defaultAvatar, encrypt, nameContext, sealLabel } from '../src/sealing'

const engine = fileURLToPath(new URL('../desktop/engine', import.meta.url))
const missing = spawnSync('cargo', ['--version']).status !== 0
  ? 'cargo is not installed'
  : existsSync(join(engine, 'sdk', 'openbase-desktop', 'Cargo.toml')) ? null : 'the desktop SDK is not copied (run essentials/vault/desktop/sdk.sh)'
if (isOpenBaseTestRun() && missing) console.warn(`[vault] Vault for Mac engine against the actions skipped: ${missing}`)

type Persona = 'admin' | 'manager'
type Api = ReturnType<typeof createTestClient<typeof app.collections>>
type Login = { title: string; username: string; password: string }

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

  it('unlocks, opens, pages, reads, saves, edits, refuses a stale edit, deletes and loses a revoked vault', async () => {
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
    const file = join(mkdtempSync(join(tmpdir(), 'vault-mac-e2e-')), 'seed.json')
    writeFileSync(file, JSON.stringify(seed))
    const run = spawnSync('cargo', ['test', '--locked', '--features', 'e2e', '-p', 'vault-engine', '--test', 'e2e'], {
      cwd: engine,
      env: { ...process.env, VAULT_E2E_SEED: file },
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      timeout: 20 * 60_000,
    })
    const output = `${run.stdout ?? ''}${run.stderr ?? ''}${run.error ? String(run.error) : ''}`
    if (run.status !== 0) console.log(output)
    expect(run.status, output).toBe(0)
  }, 25 * 60_000)
})
