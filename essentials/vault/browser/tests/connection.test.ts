import { describe, expect, it } from 'vitest'
import { Cancelled, Connections, NeedsConnect, RequestFailed, apiBase } from '../src/connection'
import { authorization, callback, challengeOf } from '../src/pkce'
import { errorCode } from '../src/errors'
import { Locks } from '../src/locks'
import { OWNER, WORKSPACE } from '../fixtures/platform'
import { harness, inProcess, REDIRECT } from './harness'

describe('PKCE', () => {
  it('derives the S256 challenge of RFC 7636', async () => {
    expect(await challengeOf('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
  })

  it('asks /connect/app for a code with the client, redirect, challenge and state', async () => {
    const auth = await authorization(REDIRECT)
    const url = new URL(auth.url)
    expect(url.origin + url.pathname).toBe('https://app.openbase.one/connect/app')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code',
      client_id: 'app_vault_chrome',
      redirect_uri: REDIRECT,
      code_challenge: await challengeOf(auth.verifier),
      code_challenge_method: 'S256',
      state: auth.state,
    })
    expect(auth.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/)
  })

  it('takes a code only from its own redirect with its own state', () => {
    expect(callback(`${REDIRECT}?code=c&state=s`, REDIRECT, 's')).toEqual({ code: 'c' })
    expect(callback(`${REDIRECT}?code=c&state=other`, REDIRECT, 's')).toEqual({ error: 'invalid_state' })
    expect(callback(`https://evil.example/?code=c&state=s`, REDIRECT, 's')).toEqual({ error: 'invalid_state' })
    expect(callback(`${REDIRECT}?error=access_denied&state=s`, REDIRECT, 's')).toEqual({ error: 'access_denied' })
  })
})

describe('connecting a workspace', () => {
  it('stores the workspace under the slug, name and app slug the token answer names', async () => {
    const h = await harness({ locale: 'pl' })
    const workspace = await h.connections.connect()
    expect(workspace).toMatchObject({ slug: WORKSPACE.slug, name: WORKSPACE.name, appSlug: 'vault-2', locale: 'pl' })
    expect(workspace.tokens?.access).toMatch(/^oba_/)
    const token = h.platform.calls.find((c) => c.path === '/api/mcp/oauth/token')
    expect(token?.body).toMatchObject({ grant_type: 'authorization_code', client_id: 'app_vault_chrome', redirect_uri: REDIRECT })
  })

  it('clears only a reconnected workspace identity and cached session', async () => {
    const h = await harness()
    const first = await h.connections.connect()
    await h.keyring.unlock(OWNER.password, inProcess)
    const identity = (await h.store.unlocked())[first.slug]!
    await h.store.saveWorkspace({ ...first, slug: 'other', name: 'Other' })
    await h.store.saveUnlocked('other', identity)
    await h.keyring.list(null)
    expect(await h.keyring.unlockedWorkspaces()).toEqual([first.slug, 'other'])
    expect((await h.store.appSessions())[first.slug]).toBeDefined()
    const locks = new Locks(h.store, { create: () => undefined, clear: () => undefined }, () => undefined)
    const next = await h.connections.connect((slug, save) => locks.replaceWorkspace(slug, async () => {
      h.keyring.forget(slug)
      await save()
    }))
    expect(next.tokens?.access).not.toBe(first.tokens?.access)
    expect(await h.store.unlocked()).toEqual({ other: identity })
    expect((await h.store.appSessions())[first.slug]).toBeUndefined()
    expect(locks.revision).toBe(1)
  })

  it('does not turn a missing item or endpoint into missing Vault installation', () => {
    expect(errorCode(new RequestFailed(404, 'not_found', 'not_found'))).toBe('not_found')
    expect(errorCode(new RequestFailed(404, 'app_missing', 'app_missing'))).toBe('app_missing')
  })

  it('reports a closed or refused sign-in window as cancelled', async () => {
    const h = await harness()
    const refused = new Connections({
      store: h.store,
      fetch: () => Promise.reject(new Error('unused')),
      now: Date.now,
      launch: async () => `${REDIRECT}?error=access_denied`,
      redirectUri: () => REDIRECT,
    })
    await expect(refused.connect()).rejects.toBeInstanceOf(Cancelled)
    expect(await h.store.workspaces()).toEqual({})
  })
})

describe('tokens and app sessions', () => {
  it('opens the app session of the slug from the token answer and calls actions under the frame', async () => {
    const h = await harness()
    await h.connections.connect()
    const profile = await h.connections.action(WORKSPACE.slug, 'getProfile', {})
    expect(profile).toMatchObject({ personId: 'person-owner' })
    const session = h.platform.calls.find((c) => c.path.endsWith('/session'))
    expect(session).toMatchObject({ method: 'POST', path: '/api/apps/vault-2/session', body: {} })
    expect(session?.authorization).toMatch(/^Bearer oba_/)
    const action = h.platform.calls.find((c) => c.path.endsWith('/actions/getProfile'))
    expect(action?.path).toBe('/_app/vault-2--acme--live/api/actions/getProfile')
    expect(action?.authorization).toMatch(/^Bearer app_/)
  })

  it('resolves the api base next to the frame, as the desktop SDK does', () => {
    expect(apiBase('https://acme.apps.example/sheets/index.html?x=1#y')).toBe('https://acme.apps.example/sheets/api/')
    expect(apiBase('https://acme.apps.example/chat/')).toBe('https://acme.apps.example/chat/api/')
  })

  it('refreshes the access token before it expires, once for concurrent callers', async () => {
    const h = await harness()
    const first = (await h.connections.connect()).tokens!
    h.clock.now = first.expiresAt - 60_000
    const [a, b] = await Promise.all([h.connections.accessToken(WORKSPACE.slug), h.connections.accessToken(WORKSPACE.slug)])
    expect(a).toBe(b)
    expect(a).not.toBe(first.access)
    expect(h.platform.calls.filter((c) => (c.body as { grant_type?: string } | null)?.grant_type === 'refresh_token')).toHaveLength(1)
    expect((await h.store.workspace(WORKSPACE.slug))?.tokens?.refresh).not.toBe(first.refresh)
  })

  it('renews an app session the runtime no longer takes', async () => {
    const h = await harness()
    await h.connections.connect()
    await h.connections.action(WORKSPACE.slug, 'getProfile', {})
    h.platform.expireSessions()
    await h.connections.action(WORKSPACE.slug, 'getProfile', {})
    expect(h.platform.calls.filter((c) => c.path.endsWith('/session'))).toHaveLength(2)
  })

  it('asks to connect again when the refresh token is refused', async () => {
    const h = await harness()
    const tokens = (await h.connections.connect()).tokens!
    h.platform.revoke()
    h.clock.now = tokens.expiresAt
    await expect(h.connections.action(WORKSPACE.slug, 'getProfile', {})).rejects.toBeInstanceOf(NeedsConnect)
    expect((await h.store.workspace(WORKSPACE.slug))?.tokens).toBeNull()
  })

  it('asks to connect again when the grant was revoked before the token expired', async () => {
    const h = await harness()
    await h.connections.connect()
    h.platform.revoke()
    await expect(h.connections.action(WORKSPACE.slug, 'getProfile', {})).rejects.toBeInstanceOf(NeedsConnect)
    expect((await h.store.workspace(WORKSPACE.slug))?.tokens).toBeNull()
  })
})

describe('disconnecting', () => {
  it('revokes the grant with the refresh token, form-encoded, as RFC 7009 asks', async () => {
    const h = await harness()
    const tokens = (await h.connections.connect()).tokens!
    expect(await h.connections.revoke(WORKSPACE.slug)).toBe(true)
    const call = h.platform.calls.find((c) => c.path === '/api/mcp/oauth/revoke')
    expect(Object.fromEntries(new URLSearchParams(call?.body as string))).toEqual({ token: tokens.refresh, token_type_hint: 'refresh_token', client_id: 'app_vault_chrome' })
    h.clock.now = tokens.expiresAt
    await expect(h.connections.accessToken(WORKSPACE.slug)).rejects.toBeInstanceOf(NeedsConnect)
  })

  it('reports a revocation that could not reach OpenBase.one', async () => {
    const h = await harness()
    await h.connections.connect()
    const offline = new Connections({ store: h.store, fetch: () => Promise.reject(new TypeError('Failed to fetch')), now: Date.now, launch: async () => undefined, redirectUri: () => REDIRECT })
    expect(await offline.revoke(WORKSPACE.slug)).toBe(false)
  })

  it('has nothing to revoke for a workspace that already needs connecting', async () => {
    const h = await harness()
    await h.connections.connect()
    await h.store.updateWorkspace(WORKSPACE.slug, (w) => ({ ...w, tokens: null }))
    expect(await h.connections.revoke(WORKSPACE.slug)).toBe(true)
    expect(h.platform.calls.some((c) => c.path === '/api/mcp/oauth/revoke')).toBe(false)
  })
})
