import { z } from 'zod'
import { CLIENT_ID, OPENBASE_URL } from './config'
import { authorization, callback } from './pkce'
import { EMPTY_TRUST, type AppSession, type Store, type Tokens, type Workspace } from './store'

const REFRESH_BEFORE_MS = 5 * 60_000
const RENEW_SESSION_BEFORE_MS = 30_000

const tokenAnswer = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_in: z.number().positive(),
  app_slug: z.string().min(1).optional(),
  workspace_slug: z.string().min(1).optional(),
  workspace_name: z.string().optional(),
  locale: z.string().nullable().optional(),
})
type TokenAnswer = z.infer<typeof tokenAnswer>

const sessionAnswer = z.object({ token: z.string().min(1), expiresAt: z.number(), frameUrl: z.string().url() })
const actionAnswer = z.object({ result: z.unknown() })
const failure = z.object({ error: z.string().optional(), message: z.string().optional() }).passthrough()
const peopleAnswer = z.object({ items: z.array(z.object({ id: z.string(), name: z.string().default('') })) })

export class NeedsConnect extends Error {
  constructor(readonly workspace: string) {
    super('needs_connect')
  }
}
export class Cancelled extends Error {
  constructor() {
    super('cancelled')
  }
}
export class RequestFailed extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message || code)
  }
}

export type ConnectionDeps = {
  store: Store
  fetch: typeof fetch
  now: () => number
  launch: (url: string) => Promise<string | undefined>
  redirectUri: () => string
}

export const apiBase = (frameUrl: string): string => {
  const base = frameUrl.split(/[?#]/)[0] ?? ''
  return `${base.slice(0, base.lastIndexOf('/') + 1)}api/`
}

async function body(res: Response): Promise<unknown> {
  return res.json().catch(() => null)
}

async function refused(res: Response): Promise<RequestFailed> {
  const parsed = failure.safeParse(await body(res))
  const code = parsed.success ? parsed.data.error ?? '' : ''
  return new RequestFailed(res.status, code, parsed.success ? parsed.data.message ?? code : '')
}

export class Connections {
  #refreshing = new Map<string, Promise<Tokens>>()
  #renewing = new Map<string, Promise<AppSession>>()
  #replacing = new Set<string>()

  constructor(private readonly deps: ConnectionDeps) {}

  async #token(input: Record<string, string>): Promise<TokenAnswer> {
    const res = await this.deps.fetch(new URL('/api/mcp/oauth/token', OPENBASE_URL), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...input, client_id: CLIENT_ID }),
    })
    if (!res.ok) throw await refused(res)
    return tokenAnswer.parse(await body(res))
  }

  #tokens(answer: TokenAnswer): Tokens {
    return { access: answer.access_token, refresh: answer.refresh_token, expiresAt: this.deps.now() + answer.expires_in * 1000 }
  }

  async connect(replace = async (slug: string, save: () => Promise<void>) => {
    await this.deps.store.clearWorkspaceSession(slug)
    await save()
  }): Promise<Workspace> {
    const redirectUri = this.deps.redirectUri()
    const auth = await authorization(redirectUri)
    const redirected = await this.deps.launch(auth.url).catch(() => undefined)
    if (!redirected) throw new Cancelled()
    const answer = callback(redirected, redirectUri, auth.state)
    if ('error' in answer) throw new Cancelled()
    const tokens = await this.#token({ grant_type: 'authorization_code', code: answer.code, redirect_uri: redirectUri, code_verifier: auth.verifier })
    if (!tokens.app_slug || !tokens.workspace_slug) throw new RequestFailed(404, 'app_missing', 'app_missing')
    const known = await this.deps.store.workspace(tokens.workspace_slug)
    const workspace: Workspace = {
      slug: tokens.workspace_slug,
      name: tokens.workspace_name ?? tokens.workspace_slug,
      appSlug: tokens.app_slug,
      locale: tokens.locale ?? null,
      tokens: this.#tokens(tokens),
      trust: known?.trust ?? EMPTY_TRUST,
    }
    const slug = workspace.slug
    if (this.#replacing.has(slug)) throw new Cancelled()
    this.#replacing.add(slug)
    try {
      await Promise.allSettled([this.#refreshing.get(slug), this.#renewing.get(slug)])
      const save = () => this.deps.store.saveWorkspace(workspace)
      if (known) await replace(slug, save)
      else await save()
      return workspace
    } finally {
      this.#replacing.delete(slug)
    }
  }

  async #refresh(slug: string): Promise<Tokens> {
    const workspace = await this.deps.store.workspace(slug)
    if (!workspace?.tokens) throw new NeedsConnect(slug)
    let answer: TokenAnswer
    try {
      answer = await this.#token({ grant_type: 'refresh_token', refresh_token: workspace.tokens.refresh })
    } catch (error) {
      if (error instanceof RequestFailed && (error.status === 400 || error.status === 401)) {
        await this.#forget(slug)
        throw new NeedsConnect(slug)
      }
      throw error
    }
    const tokens = this.#tokens(answer)
    await this.deps.store.updateWorkspace(slug, (w) => ({
      ...w,
      tokens,
      name: answer.workspace_name ?? w.name,
      appSlug: answer.app_slug ?? w.appSlug,
      locale: answer.locale === undefined ? w.locale : answer.locale,
    }))
    return tokens
  }

  async revoke(slug: string): Promise<boolean> {
    const refresh = (await this.deps.store.workspace(slug))?.tokens?.refresh
    if (!refresh) return true
    try {
      const res = await this.deps.fetch(new URL('/api/mcp/oauth/revoke', OPENBASE_URL), {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: refresh, token_type_hint: 'refresh_token', client_id: CLIENT_ID }).toString(),
      })
      return res.ok
    } catch {
      return false
    }
  }

  async #forget(slug: string): Promise<void> {
    await this.deps.store.updateWorkspace(slug, (w) => ({ ...w, tokens: null }))
    await this.deps.store.saveAppSession(slug, null)
  }

  async accessToken(slug: string, force = false): Promise<string> {
    const workspace = await this.deps.store.workspace(slug)
    if (this.#replacing.has(slug)) throw new NeedsConnect(slug)
    if (!workspace?.tokens) throw new NeedsConnect(slug)
    if (!force && workspace.tokens.expiresAt - REFRESH_BEFORE_MS > this.deps.now()) return workspace.tokens.access
    let pending = this.#refreshing.get(slug)
    if (!pending) {
      pending = this.#refresh(slug).finally(() => this.#refreshing.delete(slug))
      this.#refreshing.set(slug, pending)
    }
    return (await pending).access
  }

  async #openSession(slug: string): Promise<AppSession> {
    for (const force of [false, true]) {
      const workspace = await this.deps.store.workspace(slug)
      if (!workspace) throw new NeedsConnect(slug)
      const access = await this.accessToken(slug, force)
      const res = await this.deps.fetch(new URL(`/api/apps/${encodeURIComponent(workspace.appSlug)}/session`, OPENBASE_URL), {
        method: 'POST',
        headers: { authorization: `Bearer ${access}`, 'content-type': 'application/json' },
        body: '{}',
      })
      if (res.status === 401) continue
      if (!res.ok) throw await refused(res)
      const session = sessionAnswer.parse(await body(res))
      await this.deps.store.saveAppSession(slug, session)
      return session
    }
    await this.#forget(slug)
    throw new NeedsConnect(slug)
  }

  async appSession(slug: string, renew = false): Promise<AppSession> {
    const held = (await this.deps.store.appSessions())[slug]
    if (this.#replacing.has(slug)) throw new NeedsConnect(slug)
    if (held && !renew && held.expiresAt - RENEW_SESSION_BEFORE_MS > this.deps.now()) return held
    let pending = this.#renewing.get(slug)
    if (!pending) {
      pending = this.#openSession(slug).finally(() => this.#renewing.delete(slug))
      this.#renewing.set(slug, pending)
    }
    return pending
  }

  async #send(slug: string, path: string, init: { method: string; body?: string }): Promise<unknown> {
    for (const renew of [false, true]) {
      const session = await this.appSession(slug, renew)
      const res = await this.deps.fetch(`${apiBase(session.frameUrl)}${path}`, {
        method: init.method,
        headers: { authorization: `Bearer ${session.token}`, accept: 'application/json', ...(init.body ? { 'content-type': 'application/json' } : {}) },
        ...(init.body ? { body: init.body } : {}),
      })
      if (res.status === 401 && !renew) continue
      if (!res.ok) throw await refused(res)
      return body(res)
    }
    throw new RequestFailed(401, 'unauthorized', 'unauthorized')
  }

  async action(slug: string, name: string, input: Record<string, unknown>): Promise<unknown> {
    return actionAnswer.parse(await this.#send(slug, `actions/${encodeURIComponent(name)}`, { method: 'POST', body: JSON.stringify(input) })).result
  }

  async people(slug: string, ids: string[]): Promise<Array<{ id: string; name: string }>> {
    if (!ids.length) return []
    const query = new URLSearchParams({ limit: String(ids.length), ids: ids.join(',') })
    return peopleAnswer.parse(await this.#send(slug, `_people?${query}`, { method: 'GET' })).items
  }
}
