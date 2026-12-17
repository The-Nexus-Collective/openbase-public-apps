import { base64urlnopad } from '@scure/base'
import { describe, expect, it, vi } from 'vitest'
import { Identity } from '../../src/crypto/vault'
import { OWNER } from '../fixtures/platform'
import { Pairing, type Paired, type Port } from '../src/pairing'
import { harness } from './harness'

function fakePort(answer: (message: Record<string, unknown>) => unknown | undefined) {
  const listeners: Array<(m: unknown) => void> = []
  const gone: Array<() => void> = []
  const sent: unknown[] = []
  const port: Port & { push: (m: unknown) => void; drop: () => void; sent: unknown[] } = {
    sent,
    postMessage: (message) => {
      sent.push(message)
      const reply = answer(message as Record<string, unknown>)
      if (reply !== undefined) queueMicrotask(() => listeners.forEach((l) => l(reply)))
    },
    disconnect: () => undefined,
    onMessage: { addListener: (fn) => listeners.push(fn) },
    onDisconnect: { addListener: (fn) => gone.push(fn) },
    push: (m) => listeners.forEach((l) => l(m)),
    drop: () => gone.forEach((g) => g()),
  }
  return port
}

async function ownerSecret(): Promise<string> {
  const identity = await Identity.unlock(OWNER.profile, OWNER.personId, new TextEncoder().encode(OWNER.password))
  const secret = base64urlnopad.encode(identity.exportSecret())
  identity.lock()
  return secret
}

describe('pairing', () => {
  it('asks Vault for Mac for the people of the workspaces and tells events from answers', async () => {
    const events: string[] = []
    const port = fakePort(({ requestId, origin }) => ({ type: 'identities', requestId, origin, identities: [{ workspace: 'acme', personId: 'p', secret: 's' }], idleSeconds: 300 }))
    const pairing = new Pairing(() => port, (e) => events.push(e))
    const answer = pairing.unlock([{ workspace: 'acme', personId: 'p', publicKey: 'k' }])
    port.push({ type: 'locked' })
    expect(await answer).toEqual({ kind: 'unlocked', identities: [{ workspace: 'acme', personId: 'p', secret: 's' }] })
    expect(events).toEqual(['locked'])
    expect(port.sent).toEqual([{ type: 'unlock_scoped', requestId: expect.any(String), origin: expect.any(String), icon: false, people: [{ workspace: 'acme', personId: 'p', publicKey: 'k' }] }])
  })

  it('is unavailable when the app or its helper is not there, and asks for nothing without people', async () => {
    const quiet = fakePort(() => undefined)
    const pairing = new Pairing(() => quiet, () => undefined)
    const answer = pairing.unlock([{ workspace: 'acme', personId: 'p', publicKey: 'k' }])
    quiet.drop()
    expect(await answer).toEqual({ kind: 'unavailable' })
    const relay = new Pairing(() => fakePort(() => ({ type: 'not_running' })), () => undefined)
    expect(await relay.unlock([{ workspace: 'acme', personId: 'p', publicKey: 'k' }])).toEqual({ kind: 'unavailable' })
    expect(await new Pairing(() => null, () => undefined).unlock([])).toEqual({ kind: 'no_match' })
  })

  it('passes on that the app is locked, denies this browser or does not know it', async () => {
    for (const [type, kind] of [['needs_unlock', 'needs_unlock'], ['denied', 'denied'], ['unrecognized_browser', 'unrecognized']] as const) {
      const pairing = new Pairing(() => fakePort(() => ({ type })), () => undefined)
      expect(await pairing.unlock([{ workspace: 'acme', personId: 'p', publicKey: 'k' }])).toEqual({ kind })
    }
  })
})

describe('interactive browser requests', () => {
  const people = [{ workspace: 'acme', personId: 'fixture', publicKey: 'fixture-profile' }]

  it('uses the interactive path and waits for its authorized reply, not a global event', async () => {
    const port = fakePort(() => undefined)
    const event = vi.fn()
    const pairing = new Pairing(() => port, event)
    const completed = vi.fn()
    const waiting = pairing.unlock(people, true).then(completed)
    port.push({ type: 'unlocked' })
    await Promise.resolve()
    expect(event).toHaveBeenCalledWith('unlocked')
    expect(completed).not.toHaveBeenCalled()
    expect(port.sent).toEqual([{ type: 'unlock_scoped_interactive', requestId: expect.any(String), origin: expect.any(String), icon: false, people }])
    port.push({ ...port.sent[0] as object, type: 'identities', identities: [{ workspace: 'acme', personId: 'fixture', secret: 'test-value' }], idleSeconds: 30 })
    await waiting
    expect(completed).toHaveBeenCalledWith({ kind: 'unlocked', identities: [{ workspace: 'acme', personId: 'fixture', secret: 'test-value' }] })
  })

  it('rejects a response for another request, origin, workspace or duplicate target without downgrading', async () => {
    const identity = { workspace: 'acme', personId: 'fixture', secret: 'test-value' }
    for (const change of [
      { requestId: 'obsolete' }, { origin: 'https://other.invalid' }, { identities: [{ ...identity, workspace: 'other' }] },
      { identities: [identity, identity] },
    ]) {
      const port = fakePort(({ origin, requestId }) => ({
        type: 'identities', origin, requestId, identities: [identity], idleSeconds: 30, ...change,
      }))
      expect(await new Pairing(() => port, () => undefined).unlock(people, true)).toEqual({ kind: 'no_match' })
      expect(port.sent).toHaveLength(1)
    }
    const legacy = fakePort(() => ({ type: 'identities', identities: [identity], idleSeconds: 30 }))
    expect(await new Pairing(() => legacy, () => undefined).unlock(people, true)).toEqual({ kind: 'unavailable' })
    expect(legacy.sent).toHaveLength(1)
  })

  it('requests a launch only for an explicit paired icon and checks the field again before sending profiles', async () => {
    const port = fakePort(({ type }) => ({ type: type === 'launch_paired' ? 'ready' : 'needs_unlock' }))
    const pairing = new Pairing(() => port, () => undefined)
    const field = { launch: true, current: async () => false }
    await pairing.unlock(people, false, field)
    await pairing.unlock(people, true)
    await pairing.unlock(people, true, { ...field, launch: false })
    expect(await pairing.unlock(people, true, field)).toEqual({ kind: 'cancelled' })
    expect(port.sent).toEqual([
      expect.objectContaining({ type: 'unlock_scoped' }),
      expect.objectContaining({ type: 'unlock_scoped_interactive', icon: false }),
      expect.objectContaining({ type: 'unlock_scoped_interactive', icon: true }),
      { type: 'launch_paired' },
    ])
  })

  it('only asks for open sessions if Chrome already offers a match', async () => {
    const port = fakePort(() => ({ type: 'needs_unlock' }))
    const pairing = new Pairing(() => port, () => undefined)
    await pairing.unlock(people, true, { launch: false, prompt: false, current: async () => true })
    expect(port.sent).toEqual([expect.objectContaining({ type: 'unlock_scoped', icon: true })])
  })

  it('limits the launch wait and ignores a late host response', async () => {
    vi.useFakeTimers()
    try {
      const port = fakePort(() => undefined)
      const pairing = new Pairing(() => port, () => undefined)
      const result = pairing.unlock(people, true, { launch: true, current: async () => true })
      await vi.advanceTimersByTimeAsync(10_000)
      port.push({ type: 'ready' })
      expect(await result).toEqual({ kind: 'unavailable' })
      expect(port.sent).toEqual([{ type: 'launch_paired' }])
    } finally { vi.useRealTimers() }
  })

  it('keeps cancelled, expired and unavailable requests distinguishable', async () => {
    for (const [type, kind] of [['cancelled', 'cancelled'], ['expired', 'expired'], ['not_running', 'unavailable'], ['no_match', 'no_match']] as const) {
      const pairing = new Pairing(() => fakePort(() => ({ type })), () => undefined)
      expect(await pairing.unlock(people, true)).toEqual({ kind })
    }
  })

  it('does not deliver a closed connection’s result to a later request', async () => {
    vi.useFakeTimers()
    try {
      const previous = fakePort(() => undefined)
      const current = fakePort(() => undefined)
      const ports = [previous, current]
      const pairing = new Pairing(() => ports.shift() ?? null, () => undefined)
      const expired = pairing.unlock(people, true)
      await vi.advanceTimersByTimeAsync(120_000)
      expect(await expired).toEqual({ kind: 'expired' })
      const later = vi.fn()
      const currentResult = pairing.unlock(people, true).then(later)
      previous.drop()
      previous.push({ type: 'cancelled' })
      await Promise.resolve()
      expect(later).not.toHaveBeenCalled()
      current.push({ type: 'cancelled' })
      await currentResult
      expect(later).toHaveBeenCalledWith({ kind: 'cancelled' })
    } finally { vi.useRealTimers() }
  })
})

describe('unlocking with Vault for Mac', () => {
  it('unlocks a workspace with the identity that belongs to its trusted profile', async () => {
    const { connections, keyring, store } = await harness()
    await connections.connect()
    const secret = await ownerSecret()
    const asked: unknown[] = []
    const result = await keyring.unlockPaired(async (people) => {
      asked.push(people)
      return { kind: 'unlocked', identities: [{ workspace: 'acme', personId: OWNER.personId, secret }] }
    })
    expect(asked).toEqual([[{ workspace: 'acme', personId: OWNER.personId, publicKey: OWNER.publicKey }]])
    expect(result).toEqual({ paired: 'unlocked', unlocked: ['acme'] })
    expect((await keyring.list(null)).entries.map((e) => e.title)).toContain('Example login')
    expect(Object.keys(await store.unlocked())).toEqual(['acme'])
  })

  it('does not reuse a matching identity across workspaces with the same person and key', async () => {
    const { connections, keyring, store } = await harness()
    await connections.connect()
    const secret = await ownerSecret()
    await keyring.unlockPaired(async () => ({ kind: 'unlocked', identities: [{ workspace: 'acme', personId: OWNER.personId, secret }] }))
    const original = (await store.workspace('acme'))!
    await store.clearWorkspaceSession('acme')
    await store.saveWorkspace({ ...original, slug: 'other' })
    const result = await keyring.unlockPaired(async (people) => {
      expect(people.map((p) => p.workspace)).toEqual(['acme', 'other'])
      return { kind: 'unlocked', identities: [{ workspace: 'other', personId: OWNER.personId, secret }] }
    })
    expect(result).toEqual({ paired: 'unlocked', unlocked: ['other'] })
    expect(Object.keys(await store.unlocked())).toEqual(['other'])
  })

  it('distinguishes a discarded approval from a Mac workspace mismatch', async () => {
    const { connections, keyring, store } = await harness()
    await connections.connect()
    const secret = await ownerSecret()
    const answer: Paired = { kind: 'unlocked', identities: [{ workspace: 'acme', personId: OWNER.personId, secret }] }
    expect(await keyring.unlockPaired(async () => answer, async () => null)).toEqual({ paired: 'interrupted', unlocked: [] })
    expect(await keyring.unlockPaired(async () => ({ kind: 'no_match' }))).toEqual({ paired: 'no_match', unlocked: [] })
    expect(await store.unlocked()).toEqual({})
  })

  it('does not report a native mismatch when no trusted profile can be requested', async () => {
    const { keyring } = await harness()
    const ask = vi.fn(async (): Promise<Paired> => ({ kind: 'no_match' }))
    expect(await keyring.unlockPaired(ask)).toEqual({ paired: 'profile_unavailable', unlocked: [] })
    expect(ask).not.toHaveBeenCalled()
  })

  it('refuses a secret that does not open the workspace’s own public key', async () => {
    const { connections, keyring, store } = await harness()
    await connections.connect()
    const stranger = base64urlnopad.encode(crypto.getRandomValues(new Uint8Array(32)))
    const answer: Paired = { kind: 'unlocked', identities: [{ workspace: 'acme', personId: OWNER.personId, secret: stranger }] }
    expect(await keyring.unlockPaired(async () => answer)).toEqual({ paired: 'verification_failed', unlocked: [] })
    expect(await store.unlocked()).toEqual({})
  })
})
