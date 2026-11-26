import { base64urlnopad } from '@scure/base'
import { describe, expect, it } from 'vitest'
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
    const port = fakePort(() => ({ type: 'identities', identities: [{ personId: 'p', secret: 's' }], idleSeconds: 300 }))
    const pairing = new Pairing(() => port, (e) => events.push(e))
    const answer = pairing.unlock([{ personId: 'p', publicKey: 'k' }])
    port.push({ type: 'locked' })
    expect(await answer).toEqual({ kind: 'unlocked', identities: [{ personId: 'p', secret: 's' }] })
    expect(events).toEqual(['locked'])
    expect(port.sent).toEqual([{ type: 'unlock', people: [{ personId: 'p', publicKey: 'k' }] }])
  })

  it('is unavailable when the app or its helper is not there, and asks for nothing without people', async () => {
    const quiet = fakePort(() => undefined)
    const pairing = new Pairing(() => quiet, () => undefined)
    const answer = pairing.unlock([{ personId: 'p', publicKey: 'k' }])
    quiet.drop()
    expect(await answer).toEqual({ kind: 'unavailable' })
    const relay = new Pairing(() => fakePort(() => ({ type: 'not_running' })), () => undefined)
    expect(await relay.unlock([{ personId: 'p', publicKey: 'k' }])).toEqual({ kind: 'unavailable' })
    expect(await new Pairing(() => null, () => undefined).unlock([])).toEqual({ kind: 'unavailable' })
  })

  it('passes on that the app is locked, denies this browser or does not know it', async () => {
    for (const [type, kind] of [['needs_unlock', 'needs_unlock'], ['denied', 'denied'], ['unrecognized_browser', 'unrecognized']] as const) {
      const pairing = new Pairing(() => fakePort(() => ({ type })), () => undefined)
      expect(await pairing.unlock([{ personId: 'p', publicKey: 'k' }])).toEqual({ kind })
    }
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
      return { kind: 'unlocked', identities: [{ personId: OWNER.personId, secret }] }
    })
    expect(asked).toEqual([[{ personId: OWNER.personId, publicKey: OWNER.publicKey }]])
    expect(result).toEqual({ paired: 'unlocked', unlocked: ['acme'] })
    expect((await keyring.list(null)).entries.map((e) => e.title)).toContain('Example login')
    expect(Object.keys(await store.unlocked())).toEqual(['acme'])
  })

  it('refuses a secret that does not open the workspace’s own public key', async () => {
    const { connections, keyring, store } = await harness()
    await connections.connect()
    const stranger = base64urlnopad.encode(crypto.getRandomValues(new Uint8Array(32)))
    const answer: Paired = { kind: 'unlocked', identities: [{ personId: OWNER.personId, secret: stranger }] }
    expect(await keyring.unlockPaired(async () => answer)).toEqual({ paired: 'unlocked', unlocked: [] })
    expect(await store.unlocked()).toEqual({})
  })
})
