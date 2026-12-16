import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { Identity, VaultKey, type LockedProfile } from '../../src/crypto/vault'
import { EMPTY, type Contents, type Passkey } from '../../src/item'
import { encrypt, nameContext, sealLabel } from '../../src/sealing'

type IdentityVector = { personId: string; password: string; publicKey: string; profile: LockedProfile }
const vectors = JSON.parse(readFileSync(new URL('../../desktop/vectors/ts.json', import.meta.url), 'utf8')) as { identities: IdentityVector[] }
export const OWNER = vectors.identities.find((i) => i.personId === 'person-owner')!
export const MEMBER = vectors.identities.find((i) => i.personId === 'person-member')!

export const WORKSPACE = { slug: 'acme', name: 'Acme', appSlug: 'vault-2' }
export const CLIENT = 'app_vault_chrome'

type Vault = { id: string; version: number; owner: string; kind: 'personal' | 'shared'; keyId: string; keyVersion: number; pendingKeyVersion: number | null; encryptedName: string; rotationRequired: boolean; editors: string[]; viewers: string[] }
type Item = { id: string; version: number; vault: string; keyId: string; keyVersion: number; payload: string }
type Grant = { id: string; vault: string; recipient: string; sender: string; keyVersion: number; wrappedKey: string }

export type Call = { method: string; path: string; authorization: string | null; body: unknown }

export type PlatformOptions = { origin: string; workspace?: typeof WORKSPACE; accessTtlSeconds?: number; locale?: string | null; siteUrl?: string; archiveExampleLogin?: boolean; sharedExampleLoginFirst?: boolean; extraItems?: number; syncedPasskey?: Passkey }

export type Platform = {
  handle(request: Request): Promise<Response>
  calls: Call[]
  revoke(): void
  expireSessions(): void
  setLoginPage(response: (url: URL) => Response | null): void
  vaults: Vault[]
  items: Item[]
  grants: Grant[]
  login: Contents
}

const sha = (text: string) => createHash('sha256').update(text).digest('base64url')
const token = (prefix: string) => `${prefix}_${randomBytes(16).toString('base64url')}`
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })

export const LOGIN_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Sign in</title></head><body>
<form id="login"><label>Email <input id="user" name="email" type="email" autocomplete="username"></label>
<label>Password <input id="pass" name="password" type="password" autocomplete="current-password"></label>
<button type="submit">Sign in</button></form></body></html>`

async function sealedVault(owner: Identity, kind: Vault['kind'], name: string, recipients: Array<{ person: string; publicKey: string }>, contents: Contents[]) {
  const keyId = crypto.randomUUID()
  const key = await VaultKey.create(keyId, 1)
  const vault: Vault = {
    id: `vault-${keyId.slice(0, 8)}`,
    version: 1,
    owner: owner.personId,
    kind,
    keyId,
    keyVersion: 1,
    pendingKeyVersion: null,
    encryptedName: '',
    rotationRequired: false,
    editors: [],
    viewers: recipients.filter((r) => r.person !== owner.personId).map((r) => r.person),
  }
  vault.encryptedName = sealLabel(key, { name, avatar: { color: 'blue', icon: 'lock' } }, nameContext(vault))
  const grants = recipients.map((r, i) => ({
    id: `${vault.id}-grant-${i}`,
    vault: vault.id,
    recipient: r.person,
    sender: owner.personId,
    keyVersion: 1,
    wrappedKey: JSON.stringify(owner.grant(key, r.publicKey, { vaultId: keyId, keyVersion: 1, recipientId: r.person })),
  }))
  const items = contents.map((c, i) => {
    const itemKey = crypto.randomUUID()
    const item: Item = { id: `${vault.id}-item-${i}`, version: 1, vault: vault.id, keyId: itemKey, keyVersion: 1, payload: '' }
    item.payload = encrypt(key, c, { vaultId: keyId, itemId: itemKey, keyVersion: 1, revision: 1 })
    return item
  })
  key.lock()
  return { vault, grants, items }
}

type Data = { vaults: Vault[]; items: Item[]; grants: Grant[]; login: Contents }
const built = new Map<string, Promise<Data>>()

async function build(site: string, archiveExampleLogin: boolean, sharedExampleLoginFirst: boolean, extraItems: number, syncedPasskey?: Passkey): Promise<Data> {
  const owner = await Identity.unlock(OWNER.profile, OWNER.personId, new TextEncoder().encode(OWNER.password))
  const member = await Identity.unlock(MEMBER.profile, MEMBER.personId, new TextEncoder().encode(MEMBER.password))
  const login: Contents = { ...EMPTY, title: 'Example login', username: 'ana@example.com', password: 'correct horse battery', url: site, totp: 'JBSWY3DPEHPK3PXP', ...(archiveExampleLogin ? { archived: true as const } : {}) }
  const note: Contents = {
    ...EMPTY, kind: 'note', title: 'Door code', notes: '1234',
    sections: [{ title: 'Test fields', fields: [{ label: 'Access code', value: 'sample custom value', concealed: true }] }],
  }
  const other: Contents = { ...EMPTY, title: 'Bank', username: 'ana', password: 'bank-password', url: 'https://bank.example.org', urls: [{ label: 'Backup', url: 'https://backup.example.net' }], tags: ['family-finance'], notes: 'Quarterly statement' }
  const card: Contents = { ...EMPTY, kind: 'note', type: 'Credit Card', title: 'Travel card', favorite: true }
  const extras: Contents[] = Array.from({ length: extraItems }, (_, index) => ({
    ...EMPTY, kind: 'note', title: `Synthetic entry ${String(index + 1).padStart(4, '0')}`,
    notes: index === extraItems - 1 ? 'benchmark needle' : 'synthetic performance fixture',
  }))
  const personal = await sealedVault(owner, 'personal', 'Personal', [{ person: OWNER.personId, publicKey: OWNER.publicKey }], [{ ...login, ...(syncedPasskey ? { passkey: syncedPasskey } : {}) }, note, other, card, ...extras])
  const viewOnlyLogin: Contents = { ...EMPTY, title: 'Shared example login', username: login.username, password: 'synthetic shared password', url: site }
  const shared = await sealedVault(member, 'shared', 'Team', [{ person: MEMBER.personId, publicKey: MEMBER.publicKey }, { person: OWNER.personId, publicKey: OWNER.publicKey }], [{ ...EMPTY, title: 'Team wifi', username: 'team', password: 'team-password' }, ...(sharedExampleLoginFirst ? [viewOnlyLogin] : [])])
  owner.lock()
  member.lock()
  return { vaults: sharedExampleLoginFirst ? [shared.vault, personal.vault] : [personal.vault, shared.vault], items: [...personal.items, ...shared.items], grants: [...personal.grants, ...shared.grants], login }
}

export async function fakePlatform(options: PlatformOptions): Promise<Platform> {
  const origin = options.origin
  const workspace = options.workspace ?? WORKSPACE
  const site = options.siteUrl ?? 'https://example.com/login'
  const archiveExampleLogin = options.archiveExampleLogin ?? false
  const sharedExampleLoginFirst = options.sharedExampleLoginFirst ?? false
  const extraItems = options.extraItems ?? 0
  const fixture = JSON.stringify([site, archiveExampleLogin, sharedExampleLoginFirst, extraItems, options.syncedPasskey])
  if (!built.has(fixture)) built.set(fixture, build(site, archiveExampleLogin, sharedExampleLoginFirst, extraItems, options.syncedPasskey))
  const data = structuredClone(await built.get(fixture)!)
  const { vaults, items, grants, login } = data

  const codes = new Map<string, { challenge: string; redirect: string }>()
  let access = new Map<string, number>()
  let refresh = new Set<string>()
  let sessions = new Map<string, number>()
  const calls: Call[] = []
  let loginPage: (url: URL) => Response | null = () => null
  const ttl = options.accessTtlSeconds ?? 3600
  const frame = `${origin}/_app/${workspace.appSlug}--${workspace.slug}--live/`

  const issue = () => {
    const a = token('oba')
    const r = token('obr')
    access.set(a, Date.now() + ttl * 1000)
    refresh.add(r)
    return json({ access_token: a, token_type: 'Bearer', expires_in: ttl, refresh_token: r, app_slug: workspace.appSlug, workspace_slug: workspace.slug, workspace_name: workspace.name, locale: options.locale ?? null })
  }
  const bearer = (request: Request) => /^Bearer (\S+)$/.exec(request.headers.get('authorization') ?? '')?.[1] ?? ''

  const actions: Record<string, (input: Record<string, unknown>) => unknown> = {
    getProfile: () => OWNER.profile,
    listVaults: () => vaults.filter((v) => v.owner === OWNER.personId || v.viewers.includes(OWNER.personId)),
    listItems: (input) => {
      const vault = vaults.find((v) => v.id === input.vault)
      if (!vault) return null
      const mine = grants.filter((g) => g.vault === vault.id && g.recipient === OWNER.personId)
      const sender = vault.owner === OWNER.personId ? OWNER.publicKey : MEMBER.publicKey
      const scoped = items.filter((i) => i.vault === vault.id)
      const offset = Number(input.after ?? 0)
      const limit = Number(input.limit ?? scoped.length)
      return { vault, items: scoped.slice(offset, offset + limit), grant: mine[0], grants: mine, senderPublicKey: sender,
        next: offset + limit < scoped.length ? String(offset + limit) : null }
    },
    saveItem: (input) => {
      const vault = vaults.find((v) => v.id === input.vault)
      if (!vault || vault.version !== input.expectedVersion || vault.keyVersion !== input.keyVersion) return { error: 'conflict' }
      if (vault.owner !== OWNER.personId && !vault.editors.includes(OWNER.personId)) return { error: 'forbidden' }
      vault.version++
      if (input.item) {
        const item = items.find((i) => i.id === input.item)
        if (!item || item.version !== input.expectedItemVersion || item.keyId !== input.keyId) return { error: 'conflict' }
        item.version++
        item.payload = String(input.payload)
        return { results: [vault, item] }
      }
      const item: Item = { id: `${vault.id}-item-${items.length}`, version: 1, vault: vault.id, keyId: String(input.keyId), keyVersion: vault.keyVersion, payload: String(input.payload) }
      items.push(item)
      return { results: [vault, item] }
    },
  }

  async function handle(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const text = request.method === 'GET' ? '' : await request.text()
    const body: unknown = text && !(request.headers.get('content-type') ?? '').includes('form-urlencoded') ? JSON.parse(text) : text || null
    calls.push({ method: request.method, path: url.pathname + url.search, authorization: request.headers.get('authorization'), body })
    if (url.pathname === '/connect/app') {
      const p = url.searchParams
      if (p.get('client_id') !== CLIENT || p.get('code_challenge_method') !== 'S256' || p.get('response_type') !== 'code') return new Response('bad request', { status: 400 })
      const code = token('obc')
      codes.set(code, { challenge: p.get('code_challenge') ?? '', redirect: p.get('redirect_uri') ?? '' })
      const back = new URL(p.get('redirect_uri') ?? '')
      back.searchParams.set('code', code)
      back.searchParams.set('state', p.get('state') ?? '')
      return new Response(null, { status: 302, headers: { location: back.toString() } })
    }
    if (url.pathname === '/api/mcp/oauth/token' && request.method === 'POST') {
      const b = body as Record<string, string>
      if (b.client_id !== CLIENT) return json({ error: 'invalid_client' }, 400)
      if (b.grant_type === 'authorization_code') {
        const held = codes.get(b.code ?? '')
        codes.delete(b.code ?? '')
        if (!held || held.redirect !== b.redirect_uri || sha(b.code_verifier ?? '') !== held.challenge) return json({ error: 'invalid_grant' }, 400)
        return issue()
      }
      if (b.grant_type === 'refresh_token' && refresh.delete(b.refresh_token ?? '')) return issue()
      return json({ error: 'invalid_grant' }, 400)
    }
    if (url.pathname === '/api/mcp/oauth/revoke' && request.method === 'POST') {
      const form = new URLSearchParams(text)
      if (form.get('client_id') === CLIENT && refresh.delete(form.get('token') ?? '')) {
        access = new Map()
        sessions = new Map()
      }
      return new Response(null, { status: 200 })
    }
    const sessionPath =/^\/api\/apps\/([^/]+)\/session$/.exec(url.pathname)
    if (sessionPath && request.method === 'POST') {
      const expires = access.get(bearer(request))
      if (!expires || expires < Date.now()) return json({ error: 'Unauthorized' }, 401)
      if (sessionPath[1] !== workspace.appSlug) return json({ error: 'forbidden' }, 403)
      const t = token('app')
      const expiresAt = Date.now() + 15 * 60_000
      sessions.set(t, expiresAt)
      return json({ token: t, expiresAt, frameUrl: frame, headless: true })
    }
    if (url.pathname.startsWith(new URL(frame).pathname + 'api/')) {
      const expires = sessions.get(bearer(request))
      if (!expires || expires < Date.now()) return json({ error: 'unauthorized' }, 401)
      const rest = url.pathname.slice(new URL(frame).pathname.length + 'api/'.length)
      if (rest === '_people') {
        const ids = (url.searchParams.get('ids') ?? '').split(',')
        return json({ items: [{ id: MEMBER.personId, name: 'Marta' }, { id: OWNER.personId, name: 'Ana' }].filter((p) => ids.includes(p.id)) })
      }
      const action = /^actions\/(\w+)$/.exec(rest)?.[1]
      const run = action ? actions[action] : undefined
      if (!run) return json({ error: 'not_found' }, 404)
      const result = run((body ?? {}) as Record<string, unknown>) as { error?: string } | null
      if (result && typeof result === 'object' && 'error' in result) return json({ error: result.error }, 409)
      return json({ result })
    }
    const samplePage = loginPage(url)
    if (samplePage) return samplePage
    if (url.pathname === '/login') return new Response(LOGIN_PAGE, { headers: { 'content-type': 'text/html' } })
    if (url.pathname === '/passkeys.html') return new Response(readFileSync(new URL('./passkeys.html', import.meta.url), 'utf8'), { headers: { 'content-type': 'text/html' } })
    const form = /^\/forms\/([a-z-]+\.html)$/.exec(url.pathname)?.[1]
    if (form) return new Response(readFileSync(new URL(`./forms/${form}`, import.meta.url), 'utf8'), { headers: { 'content-type': 'text/html' } })
    return new Response('not found', { status: 404 })
  }

  return {
    setLoginPage: (response: (url: URL) => Response | null) => { loginPage = response }, handle,
    calls,
    vaults,
    items,
    grants,
    login,
    revoke: () => {
      access = new Map()
      refresh = new Set()
      sessions = new Map()
    },
    expireSessions: () => {
      sessions = new Map()
    },
  }
}
