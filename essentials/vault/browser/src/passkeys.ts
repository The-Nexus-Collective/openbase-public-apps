import { sha256 } from '@noble/hashes/sha2.js'
import { base64urlnopad } from '@scure/base'
import { z } from 'zod'
import { timeoutOf } from './channel'
import type { Frame, Target, ToContent, Viewer } from './inline'
import type { Destination, Keyring, PasskeyDestination, PasskeyLogin, PasskeyRow, PasskeyTarget } from './keyring'
import type { Area } from './store'
import { clientData, ES256, register, rpIdFor, sign, spki } from './webauthn'

const KEEP = 20

const b64 = z.string().max(4096).regex(/^[A-Za-z0-9_-]*$/)
export const passkeyRequest = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('create'),
    rpId: z.string().min(1).max(253).optional(),
    userId: b64.min(1),
    userName: z.string().max(256),
    challenge: b64,
    algorithms: z.array(z.number().int()).max(20),
    exclude: z.array(b64).max(64),
    attachment: z.string().max(40).optional(),
    credProps: z.boolean(),
    timeout: z.number().nonnegative().optional(),
  }),
  z.object({
    kind: z.literal('get'),
    rpId: z.string().min(1).max(253).optional(),
    challenge: b64,
    allow: z.array(b64).max(64),
    conditional: z.boolean(),
    timeout: z.number().nonnegative().optional(),
  }),
])
export type PasskeyRequest = z.infer<typeof passkeyRequest>

export type PasskeyResult =
  | { kind: 'fallback' }
  | { kind: 'error'; name: 'NotAllowedError' | 'InvalidStateError' }
  | { kind: 'created'; credentialId: string; clientDataJSON: string; attestationObject: string; authenticatorData: string; publicKey: string; credProps: boolean }
  | { kind: 'asserted'; credentialId: string; clientDataJSON: string; authenticatorData: string; signature: string; userHandle: string }

export type PasskeyStart = { kind: 'sheet' | 'held'; token: string } | Extract<PasskeyResult, { kind: 'fallback' }>

export type PasskeyView =
  | { state: 'gone' }
  | { state: 'locked'; kind: 'create' | 'get'; site: string }
  | { state: 'exists'; site: string }
  | { state: 'create'; site: string; userName: string; vaults: Destination[]; logins: PasskeyLogin[] }
  | { state: 'get'; site: string; passkeys: PasskeyRow[] }

const pendingSchema = z.object({
  tabId: z.number(),
  documentId: z.string(),
  origin: z.string(),
  rpId: z.string(),
  request: passkeyRequest,
  created: z.number(),
  expires: z.number().nullable(),
  loadIndex: z.boolean().optional(),
})
type Pending = z.infer<typeof pendingSchema>

export type PasskeyDeps = {
  keyring: Pick<Keyring, 'hasPasskeyListing' | 'passkeys' | 'passkey' | 'passkeyLogins' | 'savePasskey' | 'destinations'>
  session: Area
  unlocked: () => Promise<boolean>
  send: (target: Target, message: ToContent) => Promise<void>
  now: () => number
  token: () => string
}

const encode = (bytes: Uint8Array) => base64urlnopad.encode(bytes)

export class Passkeys {
  constructor(private readonly deps: PasskeyDeps) {}

  async #all(): Promise<Record<string, Pending>> {
    const parsed = z.record(z.string(), pendingSchema).safeParse((await this.deps.session.get('passkeys')).passkeys)
    const now = this.deps.now()
    return Object.fromEntries(Object.entries(parsed.success ? parsed.data : {}).filter(([, p]) => p.expires === null ? p.request.kind === 'get' && p.request.conditional : p.expires > now))
  }

  async #write(all: Record<string, Pending>): Promise<void> {
    const kept = Object.entries(all).sort(([, a], [, b]) => b.created - a.created).slice(0, KEEP)
    await this.deps.session.set({ passkeys: Object.fromEntries(kept) })
  }

  async #take(token: string): Promise<void> {
    const all = await this.#all()
    delete all[token]
    await this.#write(all)
  }

  async #pending(token: string, viewer: Viewer): Promise<Pending | null> {
    const pending = (await this.#all())[token]
    return pending && pending.tabId === viewer.tabId ? pending : null
  }

  async #matching(pending: Pending, refresh = true): Promise<PasskeyRow[]> {
    const rows = await this.deps.keyring.passkeys(pending.rpId, refresh)
    const allow = pending.request.kind === 'get' ? pending.request.allow : []
    return allow.length ? rows.filter((r) => allow.includes(r.credentialId)) : rows
  }

  async start(frame: Frame, request: PasskeyRequest): Promise<PasskeyStart> {
    if (frame.frameId !== 0) return { kind: 'fallback' }
    let origin: string
    try {
      origin = new URL(frame.url).origin
    } catch {
      return { kind: 'fallback' }
    }
    const rpId = rpIdFor(origin, request.rpId)
    if (!rpId) return { kind: 'fallback' }
    if (request.kind === 'create' && (!request.algorithms.includes(ES256) || request.attachment === 'cross-platform')) return { kind: 'fallback' }
    const now = this.deps.now()
    const timeout = timeoutOf(request)
    const pending: Pending = { tabId: frame.tabId, documentId: frame.documentId, origin, rpId, request, created: now, expires: timeout === null ? null : now + timeout }
    if (request.kind === 'get') {
      const unlocked = await this.deps.unlocked()
      if (request.conditional && !unlocked) return { kind: 'fallback' }
      if (unlocked) {
        const ready = this.deps.keyring.hasPasskeyListing()
        const rows = await this.#matching(pending, false)
        if (!rows.length && (ready || request.conditional)) return { kind: 'fallback' }
        // Render an explicit request immediately on a cold worker instead of
        // blocking it behind the inventory fetch or skipping existing passkeys.
        if (!ready) pending.loadIndex = true
      }
    }
    const token = this.deps.token()
    const others = Object.entries(await this.#all()).filter(([, p]) => !(p.tabId === frame.tabId && p.documentId === frame.documentId))
    await this.#write({ ...Object.fromEntries(others), [token]: pending })
    return { kind: request.kind === 'get' && request.conditional ? 'held' : 'sheet', token }
  }

  async view(token: string, viewer: Viewer): Promise<PasskeyView> {
    const pending = await this.#pending(token, viewer)
    if (!pending || (pending.request.kind === 'get' && pending.request.conditional)) return { state: 'gone' }
    const site = pending.rpId
    if (!(await this.deps.unlocked())) return { state: 'locked', kind: pending.request.kind, site }
    if (pending.request.kind === 'get') {
      const passkeys = await this.#matching(pending, pending.loadIndex ?? false)
      if (!await this.#pending(token, viewer)) return { state: 'gone' }
      if (pending.loadIndex && !passkeys.length) {
        await this.fallback(token, viewer)
        return { state: 'gone' }
      }
      return { state: 'get', site, passkeys }
    }
    if (await this.#excluded(pending)) return { state: 'exists', site }
    const [vaults, logins] = await Promise.all([this.deps.keyring.destinations(), this.deps.keyring.passkeyLogins(site)])
    return { state: 'create', site, userName: pending.request.userName, vaults, logins }
  }

  async #excluded(pending: Pending): Promise<boolean> {
    if (pending.request.kind !== 'create' || !pending.request.exclude.length) return false
    const exclude = pending.request.exclude
    return (await this.deps.keyring.passkeys(pending.rpId)).some((r) => exclude.includes(r.credentialId))
  }

  async cancel(token: string, viewer: Viewer): Promise<void> {
    const pending = await this.#pending(token, viewer)
    if (!pending) return
    const exists = (await this.deps.unlocked()) && (await this.#excluded(pending))
    await this.#finish(token, pending, { kind: 'error', name: exists ? 'InvalidStateError' : 'NotAllowedError' })
  }

  async #finish(token: string, pending: Pending, result: PasskeyResult): Promise<void> {
    await this.#take(token)
    await this.deps.send({ tabId: pending.tabId, documentId: pending.documentId }, { type: 'passkeyDone', token, result })
  }

  async create(token: string, viewer: Viewer, target: PasskeyTarget): Promise<PasskeyDestination> {
    const pending = await this.#pending(token, viewer)
    if (!pending || pending.request.kind !== 'create') throw new Error('not_found')
    if (!(await this.deps.unlocked())) throw new Error('locked')
    if (await this.#excluded(pending)) throw new Error('exists')
    const request = pending.request
    const data = clientData('webauthn.create', base64urlnopad.decode(request.challenge), pending.origin)
    const created = register(
      { rpId: pending.rpId, userName: request.userName, userHandle: base64urlnopad.decode(request.userId), clientDataHash: sha256(data), algorithms: request.algorithms },
      this.deps.now(),
    )
    const saved = await this.deps.keyring.savePasskey(target, created.passkey)
    await this.#finish(token, pending, {
      kind: 'created',
      credentialId: encode(created.credentialId),
      clientDataJSON: encode(data),
      attestationObject: encode(created.attestationObject),
      authenticatorData: encode(created.authenticatorData),
      publicKey: encode(spki(created.publicKey)),
      credProps: request.credProps,
    })
    return saved
  }

  async #assert(pending: Pending, id: string): Promise<PasskeyResult> {
    if (pending.request.kind !== 'get') throw new Error('not_found')
    if (!(await this.deps.unlocked())) throw new Error('locked')
    const row = (await this.#matching(pending)).find((r) => r.id === id)
    const passkey = row && (await this.deps.keyring.passkey(id))
    if (!passkey) throw new Error('not_found')
    const data = clientData('webauthn.get', base64urlnopad.decode(pending.request.challenge), pending.origin)
    const assertion = sign(passkey, pending.rpId, sha256(data))
    passkey.privateKey = ''
    return {
      kind: 'asserted',
      credentialId: encode(assertion.credentialId),
      clientDataJSON: encode(data),
      authenticatorData: encode(assertion.authenticatorData),
      signature: encode(assertion.signature),
      userHandle: encode(assertion.userHandle),
    }
  }

  async signIn(token: string, viewer: Viewer, id: string): Promise<void> {
    const pending = await this.#pending(token, viewer)
    if (!pending) throw new Error('not_found')
    await this.#finish(token, pending, await this.#assert(pending, id))
  }

  async fallback(token: string, viewer: Viewer): Promise<void> {
    const pending = await this.#pending(token, viewer)
    if (pending) await this.#finish(token, pending, { kind: 'fallback' })
  }

  async abort(token: string, frame: Pick<Frame, 'tabId' | 'documentId'>): Promise<void> {
    const pending = (await this.#all())[token]
    if (pending && pending.tabId === frame.tabId && pending.documentId === frame.documentId) await this.#take(token)
  }

  async #held(frame: Pick<Frame, 'tabId' | 'documentId'>): Promise<[string, Pending] | null> {
    const found = Object.entries(await this.#all()).find(
      ([, p]) => p.tabId === frame.tabId && p.documentId === frame.documentId && p.request.kind === 'get' && p.request.conditional,
    )
    return found ?? null
  }

  async offered(frame: Pick<Frame, 'tabId' | 'documentId'>): Promise<PasskeyRow[]> {
    const held = await this.#held(frame)
    return held && (await this.deps.unlocked()) ? this.#matching(held[1]) : []
  }

  async signHeld(frame: Pick<Frame, 'tabId' | 'documentId'>, id: string): Promise<void> {
    const held = await this.#held(frame)
    if (!held) throw new Error('not_found')
    await this.#finish(held[0], held[1], await this.#assert(held[1], id))
  }
}
