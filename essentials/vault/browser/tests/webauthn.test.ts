import { readFileSync } from 'node:fs'
import { p256 } from '@noble/curves/nist.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { base64urlnopad } from '@scure/base'
import { describe, expect, it } from 'vitest'
import {
  AAGUID,
  CREATE_FLAGS,
  ES256,
  SIGN_FLAGS,
  attestationObject,
  attestedCredentialData,
  authenticatorData,
  clientData,
  coseKey,
  pkcs8,
  register,
  rpIdFor,
  scalarOf,
  sign,
  WebAuthnError,
} from '../src/webauthn'

type Case = {
  name: string
  rpId: string
  scalar: string
  privateKey: string
  credentialId: string
  userHandle: string
  clientDataHash: string
  publicKey: string
  registrationData: string
  attestationObject: string
  assertionData: string
  signature: string
}
const vectors = JSON.parse(readFileSync(new URL('../../desktop/vectors/webauthn.json', import.meta.url), 'utf8')) as {
  format: string
  aaguid: string
  createFlags: number
  signFlags: number
  cases: Case[]
}
const b = (text: string) => base64urlnopad.decode(text)
const e = (bytes: Uint8Array) => base64urlnopad.encode(bytes)

describe('WebAuthn vectors written by Vault for Mac', () => {
  it('uses the same authenticator and flags', () => {
    expect(vectors.format).toBe('vault-webauthn-v1')
    expect(vectors.aaguid).toBe(e(AAGUID))
    expect([vectors.createFlags, vectors.signFlags]).toEqual([CREATE_FLAGS, SIGN_FLAGS])
    expect(vectors.cases.length).toBeGreaterThan(3)
  })

  for (const c of vectors.cases) {
    it(`reproduces ${c.name} byte for byte`, () => {
      const scalar = b(c.scalar)
      const publicKey = p256.getPublicKey(scalar, false)
      expect(e(pkcs8(scalar))).toBe(c.privateKey)
      expect(e(scalarOf(b(c.privateKey)))).toBe(c.scalar)
      expect(e(coseKey(publicKey))).toBe(c.publicKey)
      const registration = authenticatorData(c.rpId, CREATE_FLAGS, attestedCredentialData(b(c.credentialId), publicKey))
      expect(e(registration)).toBe(c.registrationData)
      expect(e(attestationObject(registration))).toBe(c.attestationObject)
      const passkey = { v: 1, rpId: c.rpId, credentialId: c.credentialId, userHandle: c.userHandle, userName: 'ana@example.com', userDisplayName: 'ana@example.com', algorithm: ES256, privateKey: c.privateKey, created: 0 }
      const assertion = sign(passkey, c.rpId, b(c.clientDataHash))
      expect(e(assertion.authenticatorData)).toBe(c.assertionData)
      expect(e(assertion.signature)).toBe(c.signature)
      expect(e(assertion.credentialId)).toBe(c.credentialId)
      expect(e(assertion.userHandle)).toBe(c.userHandle)
    })
  }
})

describe('register and sign', () => {
  it('creates a passkey that signs for its own site only, verifiable with the registered key', () => {
    const hash = sha256(new TextEncoder().encode('{}'))
    const created = register({ rpId: 'example.com', userName: 'ana', userHandle: Uint8Array.of(1, 2), clientDataHash: hash, algorithms: [-8, ES256] }, 1234)
    expect(created.passkey).toMatchObject({ v: 1, rpId: 'example.com', userName: 'ana', userDisplayName: 'ana', algorithm: ES256, created: 1234, userHandle: 'AQI' })
    expect(created.passkey.credentialId).toBe(e(created.credentialId))
    expect(created.credentialId).toHaveLength(16)
    const assertion = sign(created.passkey, 'example.com', hash)
    const message = new Uint8Array([...assertion.authenticatorData, ...hash])
    expect(p256.verify(assertion.signature, message, created.publicKey, { format: 'der', lowS: false })).toBe(true)
    expect(() => sign(created.passkey, 'evil.example', hash)).toThrow(WebAuthnError)
  })

  it('refuses requests it cannot serve', () => {
    const base = { rpId: 'example.com', userName: 'ana', userHandle: Uint8Array.of(1), clientDataHash: new Uint8Array(32), algorithms: [ES256] }
    expect(() => register({ ...base, algorithms: [-257] }, 0)).toThrow('unsupported')
    expect(() => register({ ...base, userHandle: new Uint8Array() }, 0)).toThrow('malformed')
    expect(() => register({ ...base, userHandle: new Uint8Array(65) }, 0)).toThrow('malformed')
    expect(() => register({ ...base, clientDataHash: new Uint8Array(31) }, 0)).toThrow('malformed')
    expect(() => scalarOf(new Uint8Array([0x30, 0x03, 0x02, 0x01, 0x00]))).toThrow('malformed')
  })

  it('builds client data in the order and shape browsers use', () => {
    const json = new TextDecoder().decode(clientData('webauthn.get', Uint8Array.of(1, 2, 3), 'https://example.com'))
    expect(json).toBe('{"type":"webauthn.get","challenge":"AQID","origin":"https://example.com","crossOrigin":false}')
  })
})

const RP_TABLE: Array<[string, string | undefined, string | null]> = [
  ['https://example.com', undefined, 'example.com'],
  ['https://example.com', 'example.com', 'example.com'],
  ['https://login.example.com', 'example.com', 'example.com'],
  ['https://login.example.com:8443', 'login.example.com', 'login.example.com'],
  ['https://Login.Example.com', 'EXAMPLE.com', 'example.com'],
  ['https://example.com', 'login.example.com', null],
  ['https://example.com', 'other.com', null],
  ['https://notexample.com', 'example.com', null],
  ['https://example.com.evil.net', 'example.com', null],
  ['https://shop.example.co.uk', 'example.co.uk', 'example.co.uk'],
  ['https://shop.example.co.uk', 'co.uk', null],
  ['https://example.com', 'com', null],
  ['https://alice.github.io', 'alice.github.io', 'alice.github.io'],
  ['https://alice.github.io', 'github.io', null],
  ['http://example.com', undefined, null],
  ['http://localhost:4791', undefined, 'localhost'],
  ['http://app.localhost', 'localhost', 'localhost'],
  ['https://192.168.1.1', '192.168.1.1', null],
  ['https://[::1]', undefined, null],
  ['chrome-extension://abc', undefined, null],
  ['file:///tmp/x.html', undefined, null],
  ['not a url', undefined, null],
]

describe('which sites may use which passkeys', () => {
  for (const [origin, rpId, expected] of RP_TABLE) {
    it(`${origin} asking for ${rpId ?? 'its own host'} gets ${expected ?? 'nothing'}`, () => {
      expect(rpIdFor(origin, rpId)).toBe(expected)
    })
  }
})
