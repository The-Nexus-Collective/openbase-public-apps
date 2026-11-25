import { base64urlnopad } from '@scure/base'
import { z } from 'zod'
import { VaultSession } from '../../src/crypto/session'
import { parseTotp, totpCode } from '../../src/crypto/totp'
import { Identity, type Ciphertext, type LockedProfile } from '../../src/crypto/vault'
import { readContents, type Contents } from '../../src/item'
import { nameContext, readLabel } from '../../src/sealing'
import { NeedsConnect, type Connections } from './connection'
import { errorCode } from './errors'
import { fits, service, sites, type Site } from './matching'
import { profileSchema, type Store, type Trust, type Workspace } from './store'
import { acceptProfile, confirmOwner, openVault, type VaultAccess } from './trust'

const PAGE = 200
const IDLE_CAP_MS = 15 * 60_000

const vaultRecord = z.object({
  id: z.string(),
  version: z.number(),
  owner: z.string(),
  kind: z.enum(['personal', 'shared']),
  keyId: z.string(),
  keyVersion: z.number().int().min(1),
  pendingKeyVersion: z.number().int().min(1).nullable().optional(),
  encryptedName: z.string(),
})
type VaultRecord = z.infer<typeof vaultRecord>
const itemRecord = z.object({ id: z.string(), version: z.number().int().min(1), keyId: z.string(), keyVersion: z.number().int().min(1), payload: z.string() })
type ItemRecord = z.infer<typeof itemRecord>
const grantRecord = z.object({ keyVersion: z.number().int().min(1), sender: z.string(), wrappedKey: z.string() })
const itemsPage = z.object({ vault: vaultRecord, items: z.array(itemRecord), grants: z.array(grantRecord), senderPublicKey: z.string(), next: z.string().nullable() })
type ItemsPage = z.infer<typeof itemsPage>

export type Entry = {
  id: string
  workspace: string
  vault: string
  vaultName: string
  title: string
  subtitle: string
  kind: Contents['kind']
  type: string
  favorite: boolean
  suggested: boolean
}

export type Blocked = { workspace: string; vault: string; owner: string; ownerName: string } & (
  | { kind: 'verify'; fingerprint: string }
  | { kind: 'changed' }
  | { kind: 'error'; code: string }
)

export type WorkspaceProblem = { workspace: string; code: string }

export type Field = { key: string; label: string; value: string | null; concealed: boolean }
export type Detail = {
  id: string
  title: string
  kind: Contents['kind']
  type: string
  vaultName: string
  workspaceName: string
  username: string
  hasPassword: boolean
  totp: { code: string; remaining: number } | null
  websites: string[]
  notes: string
  fields: Field[]
}

type Held = { workspace: string; vault: VaultRecord; record: ItemRecord; name: string }

export type Derive = (profile: LockedProfile, personId: string, password: string) => Promise<string | null>

const frozen = {
  now: () => 0,
  setTimer: (fn: () => void, ms: number) => setTimeout(fn, ms),
  clearTimer: (handle: ReturnType<typeof setTimeout>) => clearTimeout(handle),
}

const itemContext = (vault: VaultRecord, record: ItemRecord) => ({ vaultId: vault.keyId, itemId: record.keyId, keyVersion: record.keyVersion, revision: record.version })

export class Keyring {
  #sessions = new Map<string, VaultSession>()
  #held = new Map<string, Held>()
  #pages = new Map<string, ItemsPage>()

  constructor(private readonly store: Store, private readonly connections: Connections, private readonly now: () => number = Date.now) {}

  async #session(slug: string): Promise<VaultSession | null> {
    const held = this.#sessions.get(slug)
    if (held && !held.locked) return held
    const unlocked = (await this.store.unlocked())[slug]
    if (!unlocked) return null
    const identity = Identity.fromSecret(unlocked.personId, base64urlnopad.decode(unlocked.secret), unlocked.publicKey)
    const session = new VaultSession(identity, IDLE_CAP_MS, frozen)
    this.#sessions.set(slug, session)
    return session
  }

  lock(): void {
    this.#sessions.forEach((session) => session.lock())
    this.#sessions.clear()
    this.#held.clear()
    this.#pages.clear()
  }

  forget(slug: string): void {
    this.#sessions.get(slug)?.lock()
    this.#sessions.delete(slug)
    for (const [id, held] of this.#held) if (held.workspace === slug) this.#held.delete(id)
  }

  async unlockedWorkspaces(): Promise<string[]> {
    return Object.keys(await this.store.unlocked())
  }

  async unlock(password: string, derive: Derive): Promise<{ unlocked: string[]; wrong: string[]; problems: WorkspaceProblem[] }> {
    const already = await this.store.unlocked()
    const unlocked: string[] = []
    const wrong: string[] = []
    const problems: WorkspaceProblem[] = []
    for (const workspace of Object.values(await this.store.workspaces())) {
      if (already[workspace.slug]) continue
      try {
        const trust = await this.#profileTrust(workspace)
        const profile = trust.profile
        const secret = await derive(profile, profile.personId, password)
        if (!secret) {
          wrong.push(workspace.slug)
          continue
        }
        await this.store.updateWorkspace(workspace.slug, (w) => ({ ...w, trust }))
        await this.store.saveUnlocked(workspace.slug, { personId: profile.personId, publicKey: profile.publicKey, secret })
        unlocked.push(workspace.slug)
      } catch (error) {
        problems.push(problemOf(workspace.slug, error))
      }
    }
    return { unlocked, wrong, problems }
  }

  async #profileTrust(workspace: Workspace): Promise<Trust & { profile: LockedProfile }> {
    let served: LockedProfile | null | undefined
    try {
      served = profileSchema.nullable().parse(await this.connections.action(workspace.slug, 'getProfile', {}))
    } catch (error) {
      if (!workspace.trust.profile) throw error
    }
    return acceptProfile(workspace.trust, served)
  }

  async #page(slug: string, vault: string, after?: string): Promise<ItemsPage> {
    return itemsPage.parse(await this.connections.action(slug, 'listItems', { vault, limit: PAGE, ...(after ? { after } : {}) }))
  }

  async #owners(slug: string, owners: string[]): Promise<Map<string, string>> {
    const people = await this.connections.people(slug, [...new Set(owners)]).catch(() => [])
    return new Map(people.map((p) => [p.id, p.name]))
  }

  async list(pageUrl: string | null): Promise<{ entries: Entry[]; blocked: Blocked[]; problems: WorkspaceProblem[] }> {
    const page = pageUrl ? service('url', pageUrl) : null
    const entries: Entry[] = []
    const blocked: Blocked[] = []
    const problems: WorkspaceProblem[] = []
    for (const slug of await this.unlockedWorkspaces()) {
      try {
        await this.#listWorkspace(slug, page, entries, blocked)
      } catch (error) {
        problems.push(problemOf(slug, error))
      }
    }
    return { entries, blocked, problems }
  }

  async #listWorkspace(slug: string, site: Site | null, entries: Entry[], blocked: Blocked[]): Promise<void> {
    const session = await this.#session(slug)
    const workspace = await this.store.workspace(slug)
    if (!session || !workspace) return
    const vaults = z.array(vaultRecord).parse(await this.connections.action(slug, 'listVaults', {}))
    const names = await this.#owners(slug, vaults.filter((v) => v.owner !== session.identity().personId).map((v) => v.owner))
    for (const id of [...this.#held.keys()]) if (this.#held.get(id)?.workspace === slug) this.#held.delete(id)
    let trust = workspace.trust
    for (const listed of vaults) {
      const ownerName = names.get(listed.owner) ?? ''
      try {
        let page = await this.#page(slug, listed.id)
        const items = [...page.items]
        while (page.next) {
          page = await this.#page(slug, listed.id, page.next)
          items.push(...page.items)
        }
        const pageData: ItemsPage = { ...page, items }
        this.#pages.set(`${slug}/${listed.id}`, pageData)
        const opened = await openVault(trust, session, accessOf(pageData))
        trust = opened.trust
        if (opened.access.kind === 'verify') {
          blocked.push({ workspace: slug, vault: listed.id, owner: listed.owner, ownerName, kind: 'verify', fingerprint: opened.access.fingerprint })
          continue
        }
        if (opened.access.kind === 'changed') {
          blocked.push({ workspace: slug, vault: listed.id, owner: listed.owner, ownerName, kind: 'changed' })
          continue
        }
        const vault = pageData.vault
        const name = readLabel(session.vault(vault.keyId, vault.keyVersion).decrypt(JSON.parse(vault.encryptedName) as Ciphertext, nameContext(vault)), vault.keyId).name
        for (const record of items) {
          const contents = this.#open(session, vault, record)
          if (!contents) continue
          const id = `${slug}/${vault.id}/${record.id}`
          this.#held.set(id, { workspace: slug, vault, record, name })
          entries.push({
            id,
            workspace: slug,
            vault: vault.id,
            vaultName: name,
            title: contents.title,
            subtitle: contents.username,
            kind: contents.kind,
            type: contents.type,
            favorite: contents.favorite,
            suggested: !!site && fits(contents, [site]),
          })
        }
      } catch (error) {
        if (error instanceof NeedsConnect) throw error
        blocked.push({ workspace: slug, vault: listed.id, owner: listed.owner, ownerName, kind: 'error', code: errorCode(error) })
      }
    }
    if (trust !== workspace.trust) await this.store.updateWorkspace(slug, (w) => ({ ...w, trust }))
  }

  #open(session: VaultSession, vault: VaultRecord, record: ItemRecord): Contents | null {
    try {
      const key = session.vault(vault.keyId, record.keyVersion)
      return readContents(() => key.decrypt(JSON.parse(record.payload) as Ciphertext, itemContext(vault, record)))
    } catch {
      return null
    }
  }

  async contents(id: string): Promise<{ contents: Contents; held: Held } | null> {
    const held = this.#held.get(id)
    if (!held) return null
    const session = await this.#session(held.workspace)
    if (!session) return null
    const contents = this.#open(session, held.vault, held.record)
    return contents ? { contents, held } : null
  }

  async detail(id: string, reveal: string[]): Promise<Detail | null> {
    const found = await this.contents(id)
    if (!found) return null
    const { contents, held } = found
    const workspace = await this.store.workspace(held.workspace)
    const totp = parseTotp(contents.totp)
    return {
      id,
      title: contents.title,
      kind: contents.kind,
      type: contents.type,
      vaultName: held.name,
      workspaceName: workspace?.name ?? held.workspace,
      username: contents.username,
      hasPassword: !!contents.password,
      totp: totp ? totpCode(totp, this.now()) : null,
      websites: [contents.url, ...contents.urls.map((u) => u.url)].filter(Boolean),
      notes: contents.notes,
      fields: [
        ...(contents.password ? [{ key: 'password', label: '', value: reveal.includes('password') ? contents.password : null, concealed: true }] : []),
        ...contents.sections.flatMap((section, i) =>
          section.fields
            .map((field, j) => ({ field, key: `section:${i}:${j}` }))
            .filter(({ field }) => field.value)
            .map(({ field, key }) => ({ key, label: field.label, value: !field.concealed || reveal.includes(key) ? field.value : null, concealed: field.concealed })),
        ),
      ],
    }
  }

  async secret(id: string, field: string): Promise<string | null> {
    const found = await this.contents(id)
    if (!found) return null
    const { contents } = found
    if (field === 'username') return contents.username || null
    if (field === 'password') return contents.password || null
    if (field === 'totp') {
      const totp = parseTotp(contents.totp)
      return totp ? totpCode(totp, this.now()).code : null
    }
    const match = /^section:(\d+):(\d+)$/.exec(field)
    if (!match) return null
    return contents.sections[Number(match[1])]?.fields[Number(match[2])]?.value || null
  }

  async fillable(id: string): Promise<{ sites: Site[]; username: string; password: string } | null> {
    const found = await this.contents(id)
    if (!found || found.contents.kind !== 'login') return null
    return { sites: sites(found.contents), username: found.contents.username, password: found.contents.password }
  }

  async trustOwner(slug: string, vault: string): Promise<void> {
    const page = this.#pages.get(`${slug}/${vault}`)
    const workspace = await this.store.workspace(slug)
    if (!page || !workspace) return
    const trust = confirmOwner(workspace.trust, page.vault.owner, page.senderPublicKey)
    await this.store.updateWorkspace(slug, (w) => ({ ...w, trust }))
  }
}

function accessOf(page: ItemsPage): VaultAccess {
  return {
    keyId: page.vault.keyId,
    owner: page.vault.owner,
    keyVersion: page.vault.keyVersion,
    pendingKeyVersion: page.vault.pendingKeyVersion ?? null,
    senderPublicKey: page.senderPublicKey,
    grants: page.grants,
  }
}

function problemOf(workspace: string, error: unknown): WorkspaceProblem {
  return { workspace, code: errorCode(error) }
}
