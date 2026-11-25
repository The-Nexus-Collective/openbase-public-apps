import { verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server'
import { describe, expect, it } from 'vitest'

import { create, get, type CreateOptions, type Deps, type Frame } from '../src/authenticator'
import { b64url, fromB64url } from '../src/base64url'
import type { Passkey } from '../src/webauthn'

function deps(confirmed = true): Deps & { passkeys: Passkey[]; asked: string[] } {
  const state = { passkeys: [] as Passkey[], asked: [] as string[] }
  return Object.assign(state, {
    load: async () => state.passkeys,
    save: async (next: Passkey[]) => {
      state.passkeys = next
    },
    confirm: async (question: string) => {
      state.asked.push(question)
      return confirmed
    },
    now: () => 1_764_000_000_000,
  })
}

function challenge(): string {
  return b64url(crypto.getRandomValues(new Uint8Array(32)))
}

function options(rpId: string | undefined, c: string, extra: Partial<CreateOptions> = {}): CreateOptions {
  return {
    challenge: c,
    rp: { id: rpId, name: 'Example' },
    user: { id: b64url(new TextEncoder().encode('user-1')), name: 'alice@example.com', displayName: 'Alice' },
    pubKeyCredParams: [
      { type: 'public-key', alg: -8 },
      { type: 'public-key', alg: -7 },
      { type: 'public-key', alg: -257 },
    ],
    extensions: { credProps: true },
    ...extra,
  }
}

const top: Frame = { origin: 'https://login.example.com', topOrigin: 'https://login.example.com', framePolicyAllows: true }

describe('registration and sign-in pass @simplewebauthn/server', () => {
  it('creates, verifies, then signs in', async () => {
    const d = deps()
    const c1 = challenge()
    const made = await create(options('example.com', c1), top, d)
    if (made.kind !== 'credential') throw new Error(JSON.stringify(made))
    expect(d.asked).toEqual(['Vault probe: create passkey for example.com?'])
    expect(made.credential.clientExtensionResults).toEqual({ credProps: { rk: true } })
    const registered = await verifyRegistrationResponse({
      response: made.credential,
      expectedChallenge: c1,
      expectedOrigin: 'https://login.example.com',
      expectedRPID: 'example.com',
      requireUserVerification: true,
    })
    expect(registered.verified).toBe(true)
    const info = registered.registrationInfo
    if (!info) throw new Error('no registration info')
    expect(info.aaguid).toBe('0fc3929f-2742-4959-bc02-f46f71183eb3')
    expect(info.fmt).toBe('none')
    expect(info.credentialDeviceType).toBe('multiDevice')
    expect(info.credentialBackedUp).toBe(true)
    expect(info.credential.counter).toBe(0)
    expect(JSON.parse(new TextDecoder().decode(fromB64url(made.credential.response.clientDataJSON)))).toEqual({
      type: 'webauthn.create',
      challenge: c1,
      origin: 'https://login.example.com',
      crossOrigin: false,
    })
    expect(d.passkeys).toHaveLength(1)
    expect(d.passkeys[0]?.rpId).toBe('example.com')

    const c2 = challenge()
    const signed = await get({ challenge: c2, rpId: 'example.com', allowCredentials: [{ id: made.credential.id, type: 'public-key' }] }, top, d)
    if (signed.kind !== 'credential') throw new Error(JSON.stringify(signed))
    const authenticated = await verifyAuthenticationResponse({
      response: signed.credential,
      expectedChallenge: c2,
      expectedOrigin: 'https://login.example.com',
      expectedRPID: 'example.com',
      credential: info.credential,
      requireUserVerification: true,
    })
    expect(authenticated.verified).toBe(true)
    expect(new TextDecoder().decode(fromB64url(signed.credential.response.userHandle))).toBe('user-1')

    const discoverable = await get({ challenge: challenge(), rpId: 'example.com' }, top, d)
    expect(discoverable.kind).toBe('credential')
  })

  it('a cross-origin frame gets crossOrigin and topOrigin and still verifies', async () => {
    const d = deps()
    const frame: Frame = { origin: 'https://pay.example.com', topOrigin: 'https://shop.test', framePolicyAllows: true }
    const c = challenge()
    const made = await create(options(undefined, c), frame, d)
    if (made.kind !== 'credential') throw new Error(JSON.stringify(made))
    const data = new TextDecoder().decode(fromB64url(made.credential.response.clientDataJSON))
    expect(data).toBe(`{"type":"webauthn.create","challenge":"${c}","origin":"https://pay.example.com","crossOrigin":true,"topOrigin":"https://shop.test"}`)
    const verified = await verifyRegistrationResponse({
      response: made.credential,
      expectedChallenge: c,
      expectedOrigin: 'https://pay.example.com',
      expectedRPID: 'pay.example.com',
    })
    expect(verified.verified).toBe(true)
    const blocked = await create(options(undefined, challenge()), { ...frame, framePolicyAllows: false }, deps())
    expect(blocked).toMatchObject({ kind: 'error', name: 'NotAllowedError' })
  })

  it('refuses before asking when the origin may not use the rpId', async () => {
    const d = deps()
    expect(await create(options('co.uk', challenge()), { ...top, origin: 'https://a.co.uk', topOrigin: 'https://a.co.uk' }, d)).toMatchObject({
      kind: 'error',
      name: 'SecurityError',
    })
    expect(await create(options('other.com', challenge()), top, d)).toMatchObject({ kind: 'error', name: 'SecurityError' })
    expect(await get({ challenge: challenge(), rpId: 'other.com' }, top, d)).toMatchObject({ kind: 'error', name: 'SecurityError' })
    expect(d.asked).toEqual([])
  })

  it('declined, excluded, unsupported and unknown requests', async () => {
    expect(await create(options('example.com', challenge()), top, deps(false))).toMatchObject({ kind: 'error', name: 'NotAllowedError' })
    const d = deps()
    const made = await create(options('example.com', challenge()), top, d)
    if (made.kind !== 'credential') throw new Error('not created')
    expect(
      await create(options('example.com', challenge(), { excludeCredentials: [{ id: made.credential.id, type: 'public-key' }] }), top, d),
    ).toMatchObject({ kind: 'error', name: 'InvalidStateError' })
    expect(
      await create(options('example.com', challenge(), { pubKeyCredParams: [{ type: 'public-key', alg: -257 }] }), top, d),
    ).toMatchObject({ kind: 'error', name: 'NotSupportedError' })
    expect(await get({ challenge: challenge(), rpId: 'example.com', allowCredentials: [{ id: 'AAAA', type: 'public-key' }] }, top, d)).toMatchObject({
      kind: 'passthrough',
    })
  })
})
