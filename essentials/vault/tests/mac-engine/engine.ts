import { execFile, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect } from 'vitest'
import { createTestClient, isOpenBaseTestRun, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import app from '../../openbase.app'
import { Identity, VaultKey } from '../../src/crypto/vault'
import { EMPTY, readContents } from '../../src/item'
import { batches } from '../../src/batches'
import { defaultAvatar, encrypt, grantedLabel, nameContext, sealLabel } from '../../src/sealing'
import type { Ciphertext, KeyGrant } from '../../src/crypto/vault'

// The Rust half of each test is in desktop/engine/tests/e2e.rs: it signs in as `me` with the
// tokens of this file's test environment, works on the vaults the TypeScript half seeded, and
// writes what it made for the TypeScript half to open as the web does.

const engine = fileURLToPath(new URL('../../desktop/engine', import.meta.url))
const missing = spawnSync('cargo', ['--version']).status !== 0
  ? 'cargo is not installed'
  : existsSync(join(engine, 'sdk', 'openbase-desktop', 'Cargo.toml')) ? null : 'the desktop SDK is not copied (run essentials/vault/desktop/sdk.sh)'
if (isOpenBaseTestRun() && missing) console.warn(`[vault] Vault for Mac engine against the actions skipped: ${missing}`)

export const describeEngine = describe.skipIf(!isOpenBaseTestRun() || !!missing)

type Persona = 'admin' | 'manager'
type Api = ReturnType<typeof createTestClient<typeof app.collections>>
type Person = { persona: Persona; api: Api; identity: Identity }
type Login = { title: string; username: string; password: string }
type Seeded = { id: string; name: string; items: Record<string, Login> }
type StoredItem = { id: string; version: number; keyId: string; keyVersion: number; payload: string }
type Page = { vault: { id: string; keyId: string; keyVersion: number; owner: string; encryptedName: string }; items: StoredItem[]; grants: Array<{ wrappedKey: string; keyVersion: number; sender: string }>; senderPublicKey: string; next: string | null }
export type Made = { id: string; name: string; items: Record<string, [string, string]> }

const master = 'mac engine end-to-end master password'

function build(): string {
  const run = spawnSync('cargo', ['test', '--locked', '--features', 'e2e', '-p', 'vault-engine', '--test', 'e2e', '--no-run', '--message-format=json'], {
    cwd: engine, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 20 * 60_000,
  })
  if (run.status !== 0) throw new Error(`cargo could not build the engine's end-to-end tests:\n${run.stderr}`)
  const built = run.stdout.split('\n').filter(Boolean).map((line) => JSON.parse(line) as { reason?: string; target?: { name: string }; executable?: string | null })
  return built.find((m) => m.reason === 'compiler-artifact' && m.target?.name === 'e2e' && m.executable)!.executable!
}

/** Builds the engine's end-to-end tests and enrolls `me` (admin) and `owner` (manager) once per file. */
export function macEngine() {
  const locks: Array<{ lock(): void }> = []
  const keep = <T extends { lock(): void }>(x: T) => (locks.push(x), x)
  const people = {} as { me: Person; owner: Person }
  let binary = ''
  const enroll = async (persona: Persona): Promise<Person> => {
    const api = createTestClient(app, { as: persona })
    const { profile, identity } = await Identity.create(TEST_PEOPLE[persona].id, new TextEncoder().encode(master))
    await api.action('setupProfile', { format: profile.format, publicKey: profile.publicKey, salt: profile.salt, encryptedPrivateKey: JSON.stringify(profile.encryptedPrivateKey) })
    return { persona, api, identity: keep(identity) }
  }
  beforeAll(async () => {
    binary = build()
    ;[people.me, people.owner] = await Promise.all([enroll('admin'), enroll('manager')])
  }, 20 * 60_000)
  afterAll(() => locks.forEach((x) => x.lock()))

  const vault = async ({ api, identity }: Person, kind: 'personal' | 'shared', name: string) => {
    const key = keep(await VaultKey.create(crypto.randomUUID()))
    const encryptedName = sealLabel(key, { name, avatar: defaultAvatar(key.vaultId) }, nameContext({ keyId: key.vaultId, keyVersion: 1 }))
    const wrappedKey = JSON.stringify(identity.grant(key, identity.publicKey, { vaultId: key.vaultId, keyVersion: 1, recipientId: identity.personId }))
    const { results } = await api.action<{ results: [{ id: string }] }>('createVault', { kind, keyId: key.vaultId, encryptedName, wrappedKey })
    return { id: results[0].id, key }
  }
  const fill = async ({ api }: Person, made: { id: string; key: VaultKey }, name: string, count: number): Promise<Seeded> => {
    const logins = new Map<string, Login>()
    const rows = Array.from({ length: count }, (_, i) => {
      const keyId = crypto.randomUUID()
      const login = { title: `${name} ${i}`, username: `item${i}@example.com`, password: crypto.randomUUID() }
      logins.set(keyId, login)
      return { keyId, payload: encrypt(made.key, { ...EMPTY, ...login }, { vaultId: made.key.vaultId, itemId: keyId, keyVersion: 1, revision: 1 }) }
    })
    const items: Record<string, Login> = {}
    for (const chunk of batches(rows)) {
      const expectedVersion = (await api.collection('vaults').get(made.id))!.version
      const { results } = await api.action<{ results: Array<{ id: string; keyId?: string }> }>('importItems', { vault: made.id, expectedVersion, keyVersion: 1, items: chunk })
      for (const r of results.slice(1)) items[r.id] = logins.get(r.keyId!)!
    }
    return { id: made.id, name, items }
  }
  /** A personal vault of `me` with `count` logins. */
  const personal = async (count: number) => fill(people.me, await vault(people.me, 'personal', 'Mac personal'), 'Mac personal', count)
  /** A vault `owner` shares with `me` as an editor, with `count` logins `owner` saved. */
  const shared = async (count: number) => {
    const { me, owner } = people
    const made = await vault(owner, 'shared', 'Team logins')
    const wrappedKey = JSON.stringify(owner.identity.grant(made.key, me.identity.publicKey, { vaultId: made.key.vaultId, keyVersion: 1, recipientId: me.identity.personId }))
    const expectedVersion = (await owner.api.collection('vaults').get(made.id))!.version
    await owner.api.action('grantAccess', { vault: made.id, expectedVersion, recipient: me.identity.personId, role: 'editor', wrappedKey, keyVersion: 1 })
    return fill(owner, made, 'Team logins', count)
  }

  /** Runs one test of e2e.rs on the seeded vaults and answers what it wrote. */
  const run = async <T = null>(test: string, vaults: { personal?: Seeded; shared?: Seeded } = {}): Promise<T> => {
    const dir = mkdtempSync(join(tmpdir(), 'vault-mac-e2e-'))
    const seed = join(dir, 'seed.json'), out = join(dir, 'out.json')
    const who = (p: Person) => ({ persona: p.persona, id: p.identity.personId })
    writeFileSync(seed, JSON.stringify({ password: master, me: who(people.me), owner: who(people.owner), ...vaults }))
    const env = { ...process.env, VAULT_E2E_SEED: seed, VAULT_E2E_OUT: out }
    const result = await new Promise<{ ok: boolean; output: string }>((done) => {
      execFile(binary, [test, '--exact', '--test-threads=1'], { env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => done({ ok: !error, output: `${stdout}${stderr}` }))
    })
    expect(result.ok, result.output).toBe(true)
    expect(result.output).toContain('1 passed')
    return (existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : null) as T
  }

  /** Reads a vault as the web does: its items, decrypted with the grant `person` holds. */
  const read = async (person: Person, vault: string, keyVersion = 1) => {
    const page = await person.api.action<Page>('listItems', { vault, limit: 500 })
    expect(page.next).toBeNull()
    const grant = page.grants.find((g) => g.keyVersion === keyVersion)!
    const key = keep(person.identity.accept(JSON.parse(grant.wrappedKey) as KeyGrant, page.senderPublicKey, { vaultId: page.vault.keyId, keyVersion, recipientId: person.identity.personId }))
    const contents = page.items.map((r) => readContents(() => key.decrypt(JSON.parse(r.payload) as Ciphertext, { vaultId: page.vault.keyId, itemId: r.keyId, keyVersion: r.keyVersion, revision: r.version }))!)
    return { page, key, contents, label: grantedLabel(person.identity, page.vault, page.grants, page.senderPublicKey) }
  }
  /** Opens a vault the Mac made as the web does, and checks its name and every item. */
  const opened = async (person: Person, made: Made, keyVersion: number) => {
    const { page, key, contents, label } = await read(person, made.id, keyVersion)
    expect({ keyVersion: page.vault.keyVersion, sender: page.senderPublicKey, label }).toEqual({ keyVersion, sender: people.me.identity.publicKey, label: { name: made.name, avatar: { color: 'violet', icon: 'ship' } } })
    expect(page.items.every((r) => r.keyVersion === keyVersion)).toBe(true)
    expect(Object.fromEntries(page.items.map((r, i) => [r.id, [contents[i]!.title, contents[i]!.password]]))).toEqual(made.items)
    return key
  }

  return { people, personal, shared, run, read, opened }
}
