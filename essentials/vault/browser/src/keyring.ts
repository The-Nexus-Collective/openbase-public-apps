import { base64urlnopad } from '@scure/base'
import { z } from 'zod'
import { VaultSession } from '../../src/crypto/session'
import { parseTotp, totpCode } from '../../src/crypto/totp'
import { Identity, publicKeyFingerprint, type Ciphertext, type LockedProfile } from '../../src/crypto/vault'
import { EMPTY, readContents, type Contents, type Passkey } from '../../src/item'
import { itemSearchFields } from '../../src/search'
import { categoryOf, typeName } from '../../src/item-types'
import { languageOf, textFor } from '../../src/strings'
import { encrypt, nameContext, readLabel } from '../../src/sealing'
import { NeedsConnect, type Connections } from './connection'
import { errorCode, VaultOffline } from './errors'
import { savedFillDestination, fits, matches, service, sites, type Site } from './matching'
import { profileSchema, type Store, type Trust, type Workspace } from './store'
import type { Paired, Person } from './pairing'
import { acceptProfile, confirmOwner, openVault, type VaultAccess } from './trust'

export type PairingResult = { paired: Paired['kind'] | 'profile_unavailable' | 'verification_failed' | 'interrupted'; unlocked: string[] }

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
  editors: z.array(z.string()).nullable().optional(),
  rotationRequired: z.boolean().nullable().optional(),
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
  copyable: boolean
  canFill: boolean
  canOpenAndFill: boolean
}

export type Blocked = { workspace: string; vault: string; owner: string; ownerName: string } & (
  | { kind: 'verify'; fingerprint: string }
  | { kind: 'changed' }
  | { kind: 'error'; code: string }
)

export type WorkspaceProblem = { workspace: string; code: string }

export type CopyField = { key: string; label: string }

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
  totp: { code: string; validUntil: number } | null
  websites: string[]
  fillAction: 'fill' | 'openAndFill' | null
  notes: string
  fields: Field[]
}

type Held = {
  workspace: string; vault: VaultRecord; record: ItemRecord; name: string
  searchFields: string[]
  searchCategory: string
  passkey: { rpId: string; row: PasskeyRow } | null
}

function heldEntry(workspace: string, vault: VaultRecord, record: ItemRecord, name: string, contents: Contents): Held {
  const credential = contents.kind === 'login' ? contents.passkey : undefined
  return {
    workspace, vault, record, name,
    // Preserve existing search semantics without indexing passwords, TOTP
    // seeds, custom concealed values, or any passkey private key.
    searchFields: [name, ...itemSearchFields(contents)],
    searchCategory: categoryOf(contents),
    passkey: credential ? { rpId: credential.rpId, row: {
      id: `${workspace}/${vault.id}/${record.id}`, credentialId: credential.credentialId, title: contents.title, userName: credential.userName, vaultName: name,
    } } : null,
  }
}
type Opened = { workspace: string; vault: VaultRecord; name: string; editable: boolean }

type ListedEntry = Omit<Entry, 'suggested'> & { matchingSites: Site[] }
type Listing = { entries: ListedEntry[]; blocked: Blocked[]; problems: WorkspaceProblem[] }
type ListingScan = Listing & { held: Map<string, Held>; vaults: Map<string, Opened> }

function canEditVault(vault: VaultRecord, personId: string): boolean {
  return (vault.owner === personId || !!vault.editors?.includes(personId)) && !vault.rotationRequired && !vault.pendingKeyVersion
}

export type Suggestion = { id: string; title: string; username: string; hasCode: boolean }
export type Destination = { id: string; name: string; workspaceName: string }
export type PasswordUpdateTarget = {
  id: string; title: string; username: string; site: string;
  vaultId: string; vaultName: string; workspaceName: string
}
export type NewItem = ({ kind: 'login' } & NewLogin) | { kind: 'note'; title: string; notes: string }
export type NewLogin = { title: string; url: string; username: string; password: string }
export type PasskeyRow = { id: string; credentialId: string; title: string; userName: string; vaultName: string }
export type PasskeyLogin = { id: string; title: string; username: string; vaultName: string; workspaceName: string; hasPasskey: boolean }
export type PasskeyTarget = { vault: string } | { login: string }
export type PasskeyDestination = { workspace: string; vaultName: string }

const populatedFields = (contents: Contents) => contents.sections.flatMap((section, i) =>
  section.fields.map((field, j) => ({ field, key: `section:${i}:${j}` })).filter(({ field }) => field.value),
)

function copyFieldsOf(contents: Contents): CopyField[] {
  return [
    ...(contents.username ? [{ key: 'username', label: '' }] : []),
    ...(contents.password ? [{ key: 'password', label: '' }] : []),
    ...(contents.notes ? [{ key: 'notes', label: '' }] : []),
    ...(parseTotp(contents.totp) ? [{ key: 'totp', label: '' }] : []),
    ...populatedFields(contents).map(({ field, key }) => ({ key, label: field.label })),
  ]
}

const LISTING_FRESH_MS = 30_000

const hasLoginFields = (contents: Contents) => contents.kind === 'login' && !!(contents.username || contents.password)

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
  #vaults = new Map<string, Opened>()
  #passkeyIndex = new Map<string, PasskeyRow[]>()
  #listedAt: number | null = null
  #listingOffline = false
  #listingRevision = 0
  #listingInFlight: Promise<Listing> | null = null

  constructor(private readonly store: Store, private readonly connections: Connections, private readonly now: () => number = Date.now) {}

  async #session(slug: string): Promise<VaultSession | null> {
    const held = this.#sessions.get(slug)
    if (held && !held.locked) return held
    const revision = this.#listingRevision
    const unlocked = (await this.store.unlocked())[slug]
    if (!unlocked || revision !== this.#listingRevision) return null
    const identity = Identity.fromSecret(unlocked.personId, base64urlnopad.decode(unlocked.secret), unlocked.publicKey)
    const session = new VaultSession(identity, IDLE_CAP_MS, frozen)
    this.#sessions.set(slug, session)
    return session
  }

  #invalidateListing(): void {
    this.#listingRevision++
    this.#listedAt = null
    this.#listingOffline = false
    this.#listingInFlight = null
  }

  #indexPasskeys(): void {
    this.#passkeyIndex.clear()
    for (const { passkey } of this.#held.values()) {
      if (!passkey) continue
      const rows = this.#passkeyIndex.get(passkey.rpId) ?? []
      rows.push(passkey.row)
      this.#passkeyIndex.set(passkey.rpId, rows)
    }
  }

  lock(): void {
    this.#sessions.forEach((session) => session.lock())
    this.#sessions.clear()
    this.#held.clear()
    this.#passkeyIndex.clear()
    this.#vaults.clear()
    this.#invalidateListing()
  }

  forget(slug: string): void {
    this.#sessions.get(slug)?.lock()
    this.#sessions.delete(slug)
    for (const [id, held] of this.#held) if (held.workspace === slug) this.#held.delete(id)
    for (const [id, opened] of this.#vaults) if (opened.workspace === slug) this.#vaults.delete(id)
    this.#indexPasskeys()
    this.#invalidateListing()
  }

  async unlockedWorkspaces(): Promise<string[]> {
    return Object.keys(await this.store.unlocked())
  }

  async unlock(
    password: string,
    derive: Derive,
    commit: (write: () => Promise<string[]>) => Promise<string[]> = (write) => write(),
    target?: string,
  ): Promise<{ unlocked: string[]; wrong: string[]; problems: WorkspaceProblem[] }> {
    const already = await this.store.unlocked()
    const candidates: Array<{ slug: string; trust: Trust & { profile: LockedProfile }; secret: string }> = []
    const wrong: string[] = []
    const problems: WorkspaceProblem[] = []
    for (const workspace of Object.values(await this.store.workspaces())) {
      if (already[workspace.slug] || (target && workspace.slug !== target)) continue
      try {
        const trust = await this.#profileTrust(workspace)
        const profile = trust.profile
        const secret = await derive(profile, profile.personId, password)
        if (!secret) {
          wrong.push(workspace.slug)
          continue
        }
        candidates.push({ slug: workspace.slug, trust, secret })
      } catch (error) {
        problems.push(problemOf(workspace.slug, error))
      }
    }
    const unlocked = await commit(async () => {
      const completed: string[] = []
      for (const { slug, trust, secret } of candidates) {
        try {
          const { personId, publicKey } = trust.profile
          await this.store.updateWorkspace(slug, (w) => ({ ...w, trust }))
          await this.store.saveUnlocked(slug, { personId, publicKey, secret })
          completed.push(slug)
        } catch (error) {
          problems.push(problemOf(slug, error))
        }
      }
      if (completed.length) this.#invalidateListing()
      return completed
    })
    return { unlocked, wrong, problems }
  }

  async unlockPaired(
    ask: (people: Person[]) => Promise<Paired>,
    commit: (write: () => Promise<string[]>) => Promise<string[] | null> = (write) => write(),
  ): Promise<PairingResult> {
    const already = await this.store.unlocked()
    const waiting: Array<{ workspace: Workspace; trust: Trust & { profile: LockedProfile } }> = []
    for (const workspace of Object.values(await this.store.workspaces())) {
      if (already[workspace.slug] || !workspace.tokens) continue
      try {
        waiting.push({ workspace, trust: await this.#profileTrust(workspace) })
      } catch {
        continue
      }
    }
    if (!waiting.length) return { paired: 'profile_unavailable', unlocked: [] }
    const paired = await ask(waiting.map(({ workspace, trust }) => ({ workspace: workspace.slug, personId: trust.profile.personId, publicKey: trust.profile.publicKey })))
    if (paired.kind !== 'unlocked') return { paired: paired.kind, unlocked: [] }
    let rejected = false
    const unlocked = await commit(async () => {
      const unlocked: string[] = []
      for (const { workspace, trust } of waiting) {
        const { personId, publicKey } = trust.profile
        const found = paired.identities.find((i) => i.workspace === workspace.slug && i.personId === personId)
        if (!found) continue
        try {
          Identity.fromSecret(personId, base64urlnopad.decode(found.secret), publicKey).lock()
        } catch {
          rejected = true
          continue
        }
        await this.store.updateWorkspace(workspace.slug, (w) => ({ ...w, trust }))
        await this.store.saveUnlocked(workspace.slug, { personId, publicKey, secret: found.secret })
        unlocked.push(workspace.slug)
      }
      if (unlocked.length) this.#invalidateListing()
      return unlocked
    })
    if (unlocked === null) return { paired: 'interrupted', unlocked: [] }
    return { paired: unlocked.length ? paired.kind : rejected ? 'verification_failed' : 'no_match', unlocked }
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
    const { entries, blocked, problems } = await this.#refreshListing()
    return {
      entries: entries.map(({ matchingSites, ...entry }) => ({ ...entry, suggested: !!page && matchingSites.some((site) => matches(site, page)) })),
      blocked,
      problems,
    }
  }

  #refreshListing(): Promise<Listing> {
    if (this.#listingInFlight) return this.#listingInFlight
    const revision = this.#listingRevision
    const pending = this.#scanListing(revision).finally(() => {
      if (this.#listingInFlight === pending) this.#listingInFlight = null
    })
    this.#listingInFlight = pending
    return pending
  }

  async #scanListing(revision: number): Promise<Listing> {
    const scan: ListingScan = {
      entries: [], blocked: [], problems: [], held: new Map(this.#held), vaults: new Map(this.#vaults),
    }
    for (const slug of await this.unlockedWorkspaces()) {
      if (revision !== this.#listingRevision) break
      try {
        await this.#listWorkspace(slug, revision, scan)
      } catch (error) {
        scan.problems.push(problemOf(slug, error))
      }
    }
    if (revision !== this.#listingRevision) return { entries: [], blocked: [], problems: [] }
    // Readers see the previous complete maps or the new complete maps, never a partial scan.
    this.#held = scan.held
    this.#vaults = scan.vaults
    this.#indexPasskeys()
    this.#listedAt = this.now()
    const { entries, blocked, problems } = scan
    this.#listingOffline = problems.some(({ code }) => code === 'offline')
      || blocked.some((vault) => vault.kind === 'error' && vault.code === 'offline')
    return { entries, blocked, problems }
  }

  async #listWorkspace(slug: string, revision: number, scan: ListingScan): Promise<void> {
    const { entries, blocked, held, vaults: openedVaults } = scan
    const session = await this.#session(slug)
    const workspace = await this.store.workspace(slug)
    if (!session || !workspace) return
    const vaults = z.array(vaultRecord).parse(await this.connections.action(slug, 'listVaults', {}))
    const names = await this.#owners(slug, vaults.filter((v) => v.owner !== session.identity().personId).map((v) => v.owner))
    for (const id of [...held.keys()]) if (held.get(id)?.workspace === slug) held.delete(id)
    for (const id of [...openedVaults.keys()]) if (openedVaults.get(id)?.workspace === slug) openedVaults.delete(id)
    const me = session.identity().personId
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
        const editable = canEditVault(vault, me)
        openedVaults.set(`${slug}/${vault.id}`, { workspace: slug, vault, name, editable })
        for (const record of items) {
          const contents = this.#open(session, vault, record)
          if (!contents) continue
          const id = `${slug}/${vault.id}/${record.id}`
          held.set(id, heldEntry(slug, vault, record, name, contents))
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
            matchingSites: contents.kind === 'login' ? sites(contents) : [],
            copyable: copyFieldsOf(contents).length > 0,
            canFill: hasLoginFields(contents),
            canOpenAndFill: !!savedFillDestination(contents),
          })
        }
      } catch (error) {
        if (error instanceof NeedsConnect) throw error
        blocked.push({ workspace: slug, vault: listed.id, owner: listed.owner, ownerName, kind: 'error', code: errorCode(error) })
      }
    }
    if (revision === this.#listingRevision && trust !== workspace.trust) await this.store.updateWorkspace(slug, (w) => ({ ...w, trust }))
  }

  #open(session: VaultSession, vault: VaultRecord, record: ItemRecord): Contents | null {
    try {
      const key = session.vault(vault.keyId, record.keyVersion)
      const contents = readContents(() => key.decrypt(JSON.parse(record.payload) as Ciphertext, itemContext(vault, record)))
      return contents?.archived ? null : contents
    } catch {
      return null
    }
  }

  async contents(id: string): Promise<{ contents: Contents; held: Held } | null> {
    await this.#restoreListing()
    const held = this.#held.get(id)
    if (!held) return null
    const session = await this.#session(held.workspace)
    if (!session) return null
    const contents = this.#open(session, held.vault, held.record)
    return contents ? { contents, held } : null
  }

  async search(query: string, language: string): Promise<string[]> {
    const term = query.trim().toLocaleLowerCase(language)
    if (!term) return []
    await this.#restoreListing()
    const matches: string[] = []
    const t = textFor(languageOf(language))
    for (const [id, { searchFields, searchCategory }] of this.#held) {
      if ([searchCategory, typeName(searchCategory, t), ...searchFields].some((text) => text.toLocaleLowerCase(language).includes(term))) matches.push(id)
    }
    return matches
  }

  async copyFields(id: string): Promise<CopyField[]> {
    const found = await this.contents(id)
    return found ? copyFieldsOf(found.contents) : []
  }

  async detail(id: string, reveal: string[], pageUrl: string | null = null): Promise<Detail | null> {
    const found = await this.contents(id)
    if (!found) return null
    const { contents, held } = found
    const workspace = await this.store.workspace(held.workspace)
    const totp = parseTotp(contents.totp)
    const now = this.now()
    const sample = totp ? totpCode(totp, now) : null
    const page = pageUrl ? service('url', pageUrl) : null
    const fillAction = page && hasLoginFields(contents) && fits(contents, [page]) ? 'fill' : savedFillDestination(contents) ? 'openAndFill' : null
    return {
      id,
      title: contents.title,
      kind: contents.kind,
      type: contents.type,
      vaultName: held.name,
      workspaceName: workspace?.name ?? held.workspace,
      username: contents.username,
      hasPassword: !!contents.password,
      totp: sample ? { code: sample.code, validUntil: (Math.floor(now / 1000) + sample.remaining) * 1000 } : null,
      websites: [contents.url, ...contents.urls.map((u) => u.url)].filter(Boolean),
      fillAction,
      notes: contents.notes,
      fields: [
        ...(contents.password ? [{ key: 'password', label: '', value: reveal.includes('password') ? contents.password : null, concealed: true }] : []),
        ...populatedFields(contents).map(({ field, key }) => ({
          key, label: field.label, value: !field.concealed || reveal.includes(key) ? field.value : null, concealed: field.concealed,
        })),
      ],
    }
  }

  async secret(id: string, field: string): Promise<string | null> {
    const found = await this.contents(id)
    if (!found) return null
    const { contents } = found
    if (field === 'username') return contents.username || null
    if (field === 'password') return contents.password || null
    if (field === 'notes') return contents.notes || null
    if (field === 'totp') {
      const totp = parseTotp(contents.totp)
      return totp ? totpCode(totp, this.now()).code : null
    }
    const match = /^section:(\d+):(\d+)$/.exec(field)
    if (!match) return null
    return contents.sections[Number(match[1])]?.fields[Number(match[2])]?.value || null
  }

  async fillDestination(id: string): Promise<URL | null> {
    const found = await this.contents(id)
    return found ? savedFillDestination(found.contents) : null
  }

  async fillForDestination(id: string, target: URL, observed: URL = target): Promise<{ username: string; password: string } | null> {
    const found = await this.contents(id)
    if (!found || savedFillDestination(found.contents)?.href !== target.href) return null
    const site = service('url', observed.href)
    if (!site || !fits(found.contents, [site])) return null
    return { username: found.contents.username, password: found.contents.password }
  }

  async fillable(id: string): Promise<{ sites: Site[]; username: string; password: string } | null> {
    const found = await this.contents(id)
    if (!found || !hasLoginFields(found.contents)) return null
    return { sites: sites(found.contents), username: found.contents.username, password: found.contents.password }
  }

  async #restoreListing(): Promise<void> {
    if (this.#listedAt === null || this.#listingInFlight) await this.#refreshListing()
  }

  async #fresh(requireOnline = false): Promise<void> {
    if (this.#listedAt === null || this.#listingInFlight || this.#listingOffline || this.now() - this.#listedAt > LISTING_FRESH_MS) await this.#refreshListing()
    if (requireOnline && this.#listingOffline) throw new VaultOffline()
  }

  async suggestions(pageUrl: string, withCode = false): Promise<Suggestion[]> {
    const page = service('url', pageUrl)
    if (!page) return []
    await this.#fresh(true)
    const found: Suggestion[] = []
    for (const id of this.#held.keys()) {
      const opened = await this.contents(id)
      if (!opened || !fits(opened.contents, [page])) continue
      const hasCode = !!parseTotp(opened.contents.totp)
      if (withCode && !hasCode) continue
      found.push({ id, title: opened.contents.title, username: opened.contents.username, hasCode })
    }
    return found
  }

  async same(pageUrl: string, username: string): Promise<Array<{ id: string; title: string; password: string }>> {
    const wanted = username.trim().toLowerCase()
    const found: Array<{ id: string; title: string; password: string }> = []
    for (const s of await this.suggestions(pageUrl)) {
      if (s.username.trim().toLowerCase() !== wanted) continue
      const opened = await this.contents(s.id)
      if (opened) found.push({ id: s.id, title: s.title, password: opened.contents.password })
    }
    return found
  }

  async passwordUpdates(pageUrl: string, username: string): Promise<PasswordUpdateTarget[]> {
    const wanted = username.trim().toLowerCase()
    const matches: PasswordUpdateTarget[] = []
    const suggestions = await this.suggestions(pageUrl)
    if (!suggestions.length) return matches
    const names = new Map(Object.values(await this.store.workspaces()).map((w) => [w.slug, w.name]))
    const site = new URL(pageUrl).hostname
    for (const candidate of suggestions) {
      if (wanted && candidate.username.trim().toLowerCase() !== wanted) continue
      const found = this.#held.get(candidate.id)
      if (!found) continue
      const vaultId = `${found.workspace}/${found.vault.id}`
      if (!this.#vaults.get(vaultId)?.editable) continue
      matches.push({
        id: candidate.id, title: candidate.title, username: candidate.username,
        site, vaultId, vaultName: found.name, workspaceName: names.get(found.workspace) ?? found.workspace,
      })
    }
    return matches
  }

  async destinations(): Promise<Destination[]> {
    await this.#fresh(true)
    const names = new Map(Object.values(await this.store.workspaces()).map((w) => [w.slug, w.name]))
    const editable = [...this.#vaults.entries()].filter(([, v]) => v.editable)
    editable.sort(([, a], [, b]) => Number(b.vault.kind === 'personal') - Number(a.vault.kind === 'personal'))
    return editable.map(([id, v]) => ({ id, name: v.name, workspaceName: names.get(v.workspace) ?? v.workspace }))
  }

  async #current(slug: string, vaultId: string): Promise<{ session: VaultSession; vault: VaultRecord }> {
    const session = await this.#session(slug)
    if (!session) throw new Error('locked')
    const vaults = z.array(vaultRecord).parse(await this.connections.action(slug, 'listVaults', {}))
    const vault = vaults.find((v) => v.id === vaultId)
    if (!vault) throw new Error('not_found')
    return { session, vault }
  }

  async #save(slug: string, vault: VaultRecord, session: VaultSession, contents: Contents, old: ItemRecord | null): Promise<void> {
    const keyId = old?.keyId ?? crypto.randomUUID()
    const payload = encrypt(session.vault(vault.keyId, vault.keyVersion), contents, { vaultId: vault.keyId, itemId: keyId, keyVersion: vault.keyVersion, revision: old ? old.version + 1 : 1 })
    const revision = this.#listingRevision
    const response = await this.connections.action(slug, 'saveItem', {
      vault: vault.id,
      expectedVersion: vault.version,
      keyId,
      keyVersion: vault.keyVersion,
      payload,
      ...(old ? { item: old.id, expectedItemVersion: old.version } : {}),
    })
    if (revision !== this.#listingRevision || session.locked) return
    // A just-created passkey is available without waiting for a full rescan.
    const opened = this.#vaults.get(`${slug}/${vault.id}`)
    if (opened && contents.passkey) {
      const result = z.object({ results: z.tuple([vaultRecord, itemRecord]) }).safeParse(response)
      if (result.success) {
        const [savedVault, saved] = result.data.results
        if (savedVault.id === vault.id && saved.keyId === keyId && saved.keyVersion === vault.keyVersion) {
          this.#held.set(`${slug}/${savedVault.id}/${saved.id}`, heldEntry(slug, savedVault, saved, opened.name, contents))
          this.#indexPasskeys()
        }
      }
    }
    this.#invalidateListing()
  }

  async #saveNewItem(destination: string, item: NewItem): Promise<void> {
    await this.#restoreListing()
    const opened = this.#vaults.get(destination)
    if (!opened?.editable) throw new Error('forbidden')
    const { session, vault } = await this.#current(opened.workspace, opened.vault.id)
    await this.#save(opened.workspace, vault, session, { ...EMPTY, ...item }, null)
  }

  saveLogin(destination: string, login: NewLogin): Promise<void> {
    return this.#saveNewItem(destination, { kind: 'login', ...login })
  }

  async createItem(destination: string, item: NewItem): Promise<void> {
    await this.#fresh()
    await this.#saveNewItem(destination, item)
  }

  async updatePassword(id: string, password: string): Promise<void> {
    const found = await this.contents(id)
    const opened = found && this.#vaults.get(`${found.held.workspace}/${found.held.vault.id}`)
    if (!found || !opened?.editable) throw new Error('forbidden')
    const current = await this.#current(found.held.workspace, found.held.vault.id).catch((error: unknown) => {
      if (!(error instanceof Error) || error.message !== 'not_found') throw error
      return null
    })
    if (!current || !canEditVault(current.vault, current.session.identity().personId)) {
      this.#invalidateListing()
      throw new Error('offer_destination_changed')
    }
    await this.#save(found.held.workspace, current.vault, current.session, { ...found.contents, password }, found.held.record)
  }

  hasPasskeyListing(): boolean {
    return this.#listedAt !== null || this.#held.size > 0
  }

  async passkeys(rpId: string, refresh = true): Promise<PasskeyRow[]> {
    if (refresh) await this.#fresh()
    else if (!this.hasPasskeyListing() && !this.#listingInFlight) void this.#refreshListing().catch(() => undefined)
    return [...this.#passkeyIndex.get(rpId) ?? []]
      .sort((a, b) => a.userName.localeCompare(b.userName) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id))
  }

  async passkey(id: string): Promise<Passkey | null> {
    const found = await this.contents(id)
    return found?.contents.kind === 'login' ? (found.contents.passkey ?? null) : null
  }

  async passkeyLogins(rpId: string): Promise<PasskeyLogin[]> {
    const page = service('domain', rpId)
    if (!page) return []
    await this.#fresh()
    const names = new Map(Object.values(await this.store.workspaces()).map((w) => [w.slug, w.name]))
    const found: PasskeyLogin[] = []
    for (const id of this.#held.keys()) {
      const opened = await this.contents(id)
      if (!opened || !fits(opened.contents, [page])) continue
      if (!this.#vaults.get(`${opened.held.workspace}/${opened.held.vault.id}`)?.editable) continue
      found.push({
        id, title: opened.contents.title, username: opened.contents.username, vaultName: opened.held.name,
        workspaceName: names.get(opened.held.workspace) ?? opened.held.workspace,
        hasPasskey: !!opened.contents.passkey,
      })
    }
    return found.sort((a, b) => a.title.localeCompare(b.title) || a.username.localeCompare(b.username) || a.id.localeCompare(b.id))
  }

  async savePasskey(target: PasskeyTarget, passkey: Passkey): Promise<PasskeyDestination> {
    if ('login' in target) {
      const found = await this.contents(target.login)
      const opened = found && this.#vaults.get(`${found.held.workspace}/${found.held.vault.id}`)
      if (!found || found.contents.kind !== 'login' || !opened?.editable) throw new Error('forbidden')
      const { session, vault } = await this.#currentPasskeyDestination(found.held.workspace, found.held.vault.id)
      await this.#save(found.held.workspace, vault, session, { ...found.contents, passkey }, found.held.record)
      return { workspace: found.held.workspace, vaultName: opened.name }
    }
    await this.#restoreListing()
    const opened = this.#vaults.get(target.vault)
    if (!opened?.editable) throw new Error('forbidden')
    const { session, vault } = await this.#currentPasskeyDestination(opened.workspace, opened.vault.id)
    const login: Contents = { ...EMPTY, kind: 'login', title: passkey.rpId, username: passkey.userName, url: `https://${passkey.rpId}`, passkey }
    await this.#save(opened.workspace, vault, session, login, null)
    return { workspace: opened.workspace, vaultName: opened.name }
  }

  async #currentPasskeyDestination(workspace: string, vaultId: string): Promise<{ session: VaultSession; vault: VaultRecord }> {
    const current = await this.#current(workspace, vaultId).catch((error: unknown) => {
      if (!(error instanceof Error) || error.message !== 'not_found') throw error
      return null
    })
    if (!current || !canEditVault(current.vault, current.session.identity().personId)) {
      this.#invalidateListing()
      throw new Error('offer_destination_changed')
    }
    return current
  }

  async trustOwner(slug: string, vault: string, owner: string, fingerprint: string): Promise<void> {
    if (!await this.#session(slug)) throw new Error('locked')
    const page = await this.#page(slug, vault)
    if (page.vault.id !== vault || page.vault.owner !== owner || await publicKeyFingerprint(page.senderPublicKey) !== fingerprint) {
      throw new Error('failed')
    }
    const saved = await this.store.updateWorkspace(slug, (w) => ({
      ...w, trust: confirmOwner(w.trust, owner, page.senderPublicKey),
    }))
    if (!saved) throw new Error('not_found')
    this.#invalidateListing()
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
