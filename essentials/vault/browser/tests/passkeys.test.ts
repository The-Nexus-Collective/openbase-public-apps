import { readFileSync } from 'node:fs'
import { p256 } from '@noble/curves/nist.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { base64urlnopad } from '@scure/base'
import { describe, expect, it } from 'vitest'
import type { Passkey } from '../../src/item'
import type { Target, ToContent } from '../src/inline'
import { Passkeys, type PasskeyRequest, type PasskeyResult } from '../src/passkeys'
import { OWNER } from '../fixtures/platform'
import { harness, inProcess } from './harness'

const TAB = 4
const SITE = 'https://example.com/login'
const b = (text: string) => base64urlnopad.decode(text)
const e = (bytes: Uint8Array) => base64urlnopad.encode(bytes)
const CHALLENGE = e(new Uint8Array(32).fill(5))
const ES256_ALG = -7

const create = (extra: Partial<Extract<PasskeyRequest, { kind: 'create' }>> = {}): PasskeyRequest => ({
  kind: 'create',
  userId: e(Uint8Array.of(1, 2, 3)),
  userName: 'ana@example.com',
  challenge: CHALLENGE,
  algorithms: [ES256_ALG],
  exclude: [],
  credProps: true,
  ...extra,
})
const get = (extra: Partial<Extract<PasskeyRequest, { kind: 'get' }>> = {}): PasskeyRequest => ({ kind: 'get', challenge: CHALLENGE, allow: [], conditional: false, ...extra })

async function setup(options: { unlock?: boolean; warm?: boolean; syncedPasskey?: Passkey } = {}) {
  const h = await harness({ syncedPasskey: options.syncedPasskey })
  await h.connections.connect()
  if (options.unlock !== false) {
    await h.keyring.unlock(OWNER.password, inProcess)
    if (options.warm !== false) await h.keyring.list(null)
  }
  const sent: Array<{ target: Target; message: ToContent }> = []
  let counter = 0
  const passkeys = new Passkeys({
    keyring: h.keyring,
    session: h.session,
    unlocked: async () => Object.keys(await h.store.unlocked()).length > 0,
    send: async (target, message) => {
      sent.push({ target, message })
    },
    now: () => h.clock.now,
    token: () => `token-${String(++counter).padStart(16, '0')}`,
  })
  const frame = (url = SITE, frameId = 0) => ({ tabId: TAB, frameId, documentId: 'doc-1', url })
  const done = (): PasskeyResult => {
    const last = sent.at(-1)?.message
    if (last?.type !== 'passkeyDone') throw new Error('no answer')
    return last.result
  }
  return { ...h, passkeys, sent, frame, done }
}

async function started(passkeys: Passkeys, frame: Parameters<Passkeys['start']>[0], request: PasskeyRequest): Promise<string> {
  const start = await passkeys.start(frame, request)
  if (start.kind === 'fallback') throw new Error('fell back')
  return start.token
}

describe('passkeys in Chrome', () => {
  it('opens an explicit request on a cold worker and falls back if the scan finds no passkey', async () => {
    const { passkeys, frame, done } = await setup({ warm: false })
    const start = await passkeys.start(frame(), get())
    if (start.kind !== 'sheet') throw new Error(start.kind)
    expect(await passkeys.view(start.token, { tabId: TAB })).toEqual({ state: 'gone' })
    expect(done()).toEqual({ kind: 'fallback' })
  })

  it('saves a new passkey as a login and signs in with it, verifiable with the registered key', async () => {
    const { passkeys, keyring, platform, frame, done, sent } = await setup()
    const token = await started(passkeys, frame(), create())
    const view = await passkeys.view(token, { tabId: TAB })
    if (view.state !== 'create') throw new Error(view.state)
    expect(view).toMatchObject({ site: 'example.com', userName: 'ana@example.com', logins: [{ title: 'Example login', hasPasskey: false }] })
    expect(view.vaults.map((v) => v.name)).toEqual(['Personal'])
    const before = platform.items.length
    await passkeys.create(token, { tabId: TAB }, { vault: view.vaults[0]!.id })
    expect(platform.items.length).toBe(before + 1)
    const created = done()
    if (created.kind !== 'created') throw new Error(created.kind)
    expect(sent.at(-1)?.target).toEqual({ tabId: TAB, documentId: 'doc-1' })
    expect(JSON.parse(new TextDecoder().decode(b(created.clientDataJSON)))).toEqual({ type: 'webauthn.create', challenge: CHALLENGE, origin: 'https://example.com', crossOrigin: false })
    expect(created.credProps).toBe(true)
    const [row] = await keyring.passkeys('example.com')
    expect(row).toMatchObject({ credentialId: created.credentialId, title: 'example.com', userName: 'ana@example.com', vaultName: 'Personal' })
    expect(JSON.stringify(platform.items.at(-1))).not.toContain(created.credentialId)

    const signIn = await started(passkeys, frame(), get({ allow: [created.credentialId] }))
    expect(await passkeys.view(signIn, { tabId: TAB })).toMatchObject({ state: 'get', site: 'example.com', passkeys: [{ id: row!.id }] })
    await passkeys.signIn(signIn, { tabId: TAB }, row!.id)
    const asserted = done()
    if (asserted.kind !== 'asserted') throw new Error(asserted.kind)
    expect(asserted.userHandle).toBe(e(Uint8Array.of(1, 2, 3)))
    const publicKey = b(created.publicKey).slice(-65)
    const message = new Uint8Array([...b(asserted.authenticatorData), ...sha256(b(asserted.clientDataJSON))])
    expect(p256.verify(b(asserted.signature), message, publicKey, { format: 'der', lowS: false })).toBe(true)
  })

  it('uses a synced Mac passkey from an encrypted item in a fresh Chrome session', async () => {
    const { cases } = JSON.parse(readFileSync(new URL('../../desktop/vectors/webauthn.json', import.meta.url), 'utf8')) as {
      cases: Array<Pick<Passkey, 'rpId' | 'credentialId' | 'userHandle' | 'privateKey'> & { scalar: string }>
    }
    const vector = cases.find((candidate) => candidate.rpId === 'example.com')!
    const { scalar, ...saved } = vector
    const syncedPasskey: Passkey = { ...saved, v: 1, algorithm: ES256_ALG, userName: 'ana@example.com', userDisplayName: 'Ana', created: 0 }
    const { passkeys, frame, done } = await setup({ syncedPasskey, warm: false })
    const token = await started(passkeys, frame(), get({ allow: [saved.credentialId] }))
    const view = await passkeys.view(token, { tabId: TAB })
    if (view.state !== 'get') throw new Error(view.state)
    expect(view.passkeys).toMatchObject([{ credentialId: saved.credentialId, vaultName: 'Personal', userName: 'ana@example.com' }])
    await passkeys.signIn(token, { tabId: TAB }, view.passkeys[0]!.id)
    const result = done()
    if (result.kind !== 'asserted') throw new Error(result.kind)
    const message = new Uint8Array([...b(result.authenticatorData), ...sha256(b(result.clientDataJSON))])
    expect(p256.verify(b(result.signature), message, p256.getPublicKey(b(scalar)), { format: 'der', lowS: false })).toBe(true)
  })

  it('adds the passkey to a login the person already has for the site', async () => {
    const { passkeys, keyring, platform, frame } = await setup()
    const token = await started(passkeys, frame(), create())
    const view = await passkeys.view(token, { tabId: TAB })
    if (view.state !== 'create') throw new Error(view.state)
    const login = view.logins[0]!
    expect(login).toMatchObject({ vaultName: 'Personal', workspaceName: 'Acme' })
    const saved = await passkeys.create(token, { tabId: TAB }, { login: login.id })
    expect(saved).toEqual({ workspace: 'acme', vaultName: 'Personal' })
    expect(platform.items.find((i) => i.id === login.id.split('/')[2])?.version).toBe(2)
    expect(await keyring.passkeys('example.com')).toMatchObject([{ title: 'Example login' }])
  })

  it('leaves to Chrome what it must not or cannot answer', async () => {
    const { passkeys, frame } = await setup()
    expect(await passkeys.start(frame(), create({ rpId: 'other.com' }))).toEqual({ kind: 'fallback' })
    expect(await passkeys.start(frame(SITE, 3), create())).toEqual({ kind: 'fallback' })
    expect(await passkeys.start(frame('http://example.com/'), create())).toEqual({ kind: 'fallback' })
    expect(await passkeys.start(frame(), create({ algorithms: [-257] }))).toEqual({ kind: 'fallback' })
    expect(await passkeys.start(frame(), create({ attachment: 'cross-platform' }))).toEqual({ kind: 'fallback' })
    expect(await passkeys.start(frame(), get())).toEqual({ kind: 'fallback' })
  })

  it('asks to unlock first, and lets a locked autofill request go to Chrome', async () => {
    const { passkeys, keyring, frame } = await setup({ unlock: false })
    expect(await passkeys.start(frame(), get({ conditional: true }))).toEqual({ kind: 'fallback' })
    const token = await started(passkeys, frame(), get())
    expect(await passkeys.view(token, { tabId: TAB })).toEqual({ state: 'locked', kind: 'get', site: 'example.com' })
    await keyring.unlock(OWNER.password, inProcess)
    expect(await passkeys.view(token, { tabId: TAB })).toEqual({ state: 'get', site: 'example.com', passkeys: [] })
  })

  it('tells the site the passkey exists when it lists one Vault holds', async () => {
    const { passkeys, frame, done } = await setup()
    const first = await started(passkeys, frame(), create())
    const view = await passkeys.view(first, { tabId: TAB })
    if (view.state !== 'create') throw new Error(view.state)
    await passkeys.create(first, { tabId: TAB }, { vault: view.vaults[0]!.id })
    const created = done()
    if (created.kind !== 'created') throw new Error(created.kind)
    const again = await started(passkeys, frame(), create({ exclude: [created.credentialId] }))
    expect(await passkeys.view(again, { tabId: TAB })).toEqual({ state: 'exists', site: 'example.com' })
    await expect(passkeys.create(again, { tabId: TAB }, { vault: view.vaults[0]!.id })).rejects.toThrow('exists')
    await passkeys.cancel(again, { tabId: TAB })
    expect(done()).toEqual({ kind: 'error', name: 'InvalidStateError' })
  })

  it('offers held autofill requests in the inline menu of the same page only', async () => {
    const { passkeys, clock, frame, done } = await setup()
    const token = await started(passkeys, frame(), create())
    const view = await passkeys.view(token, { tabId: TAB })
    if (view.state !== 'create') throw new Error(view.state)
    await passkeys.create(token, { tabId: TAB }, { vault: view.vaults[0]!.id })
    const held = await passkeys.start(frame(), get({ conditional: true }))
    expect(held.kind).toBe('held')
    clock.now += 6 * 60_000
    expect(await passkeys.view((held as { token: string }).token, { tabId: TAB })).toEqual({ state: 'gone' })
    expect(await passkeys.offered({ tabId: TAB, documentId: 'doc-2' })).toEqual([])
    const [row] = await passkeys.offered({ tabId: TAB, documentId: 'doc-1' })
    await passkeys.signHeld({ tabId: TAB, documentId: 'doc-1' }, row!.id)
    expect(done().kind).toBe('asserted')
    expect(await passkeys.offered({ tabId: TAB, documentId: 'doc-1' })).toEqual([])
    await started(passkeys, frame(), get({ conditional: true, timeout: 60_000 }))
    clock.now += 60_000
    expect(await passkeys.offered({ tabId: TAB, documentId: 'doc-1' })).toEqual([])
    const cancelled = await started(passkeys, frame(), get({ conditional: true }))
    await passkeys.abort(cancelled, frame())
    expect(await passkeys.offered(frame())).toEqual([])
  })

  it('answers a sheet only in its own tab, and forgets aborted and expired requests', async () => {
    const { passkeys, clock, frame, sent } = await setup()
    const token = await started(passkeys, frame(), create())
    expect(await passkeys.view(token, { tabId: TAB + 1 })).toEqual({ state: 'gone' })
    await expect(passkeys.create(token, { tabId: TAB + 1 }, { vault: 'x' })).rejects.toThrow('not_found')
    await passkeys.abort(token, { tabId: TAB, documentId: 'other' })
    expect((await passkeys.view(token, { tabId: TAB })).state).toBe('create')
    await passkeys.abort(token, { tabId: TAB, documentId: 'doc-1' })
    expect(await passkeys.view(token, { tabId: TAB })).toEqual({ state: 'gone' })
    const later = await started(passkeys, frame(), create({ timeout: 60_000 }))
    clock.now += 60_000
    expect(await passkeys.view(later, { tabId: TAB })).toEqual({ state: 'gone' })
    await passkeys.fallback(later, { tabId: TAB })
    expect(sent).toEqual([])
  })
})
