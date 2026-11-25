import { createPrivateKey, createPublicKey } from 'node:crypto'
import { p256 } from '@noble/curves/nist.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'

import { b64url } from '../src/base64url'
import {
  CREATE_FLAGS,
  SIGN_FLAGS,
  attestationObject,
  attestedCredentialData,
  authenticatorData,
  coseKey,
  pkcs8,
  publicKeyOf,
  register,
  secretOf,
  sign,
  spki,
  type Passkey,
} from '../src/webauthn'

const RFC_KEY = 'c9afa9d845ba75166b5c215767b1d6934e50c3db36e89b127b8a622b120f6721'
const RFC_X = '60fed4ba255a9d31c961eb74c6356d68c049b8923b61fa6ce669622e60f29fb6'
const RFC_Y = '7903fe1008b8bc99a41ae9e95628bc64f2f1b20c2d7e9f5177a3c294d4462299'
const WEBAUTHN_IO = '74a6ea9213c99c2f74b22492b320cf40262a94c1a950a0397f29250b60841ef0'
const AAGUID = '0fc3929f27424959bc02f46f71183eb3'

const secret = hexToBytes(RFC_KEY)
const point = publicKeyOf(secret)

function rfcPasskey(): Passkey {
  return {
    v: 1,
    rpId: 'webauthn.io',
    credentialId: b64url(new Uint8Array(16).fill(0xab)),
    userHandle: b64url(utf8ToBytes('alice-handle')),
    userName: 'alice',
    userDisplayName: 'alice',
    algorithm: -7,
    privateKey: b64url(pkcs8(secret)),
    created: 1_764_000_000_000,
  }
}

describe('byte-exact with webauthn_tests.rs', () => {
  it('signs the RFC 6979 P-256/SHA-256 "sample" vector', () => {
    const signature = p256.sign(utf8ToBytes('sample'), secret, { prehash: true, lowS: false, format: 'compact' })
    expect(bytesToHex(signature)).toBe(
      'efd48b2aacb6a8fd1140dd9cd45e81d69d2c877b56aaf991c34d0ea84eaf3716' +
        'f7cb1c942d657c41d436c7a1b6e29f65f3e900dbb9aff4064dc4ab2f843acda8',
    )
  })

  it('writes the attestation object and COSE key as the engine does', () => {
    const cose = coseKey(point)
    expect(bytesToHex(cose)).toBe(`a5010203262001215820${RFC_X}225820${RFC_Y}`)
    const credentialId = new Uint8Array(16).fill(0xab)
    const data = authenticatorData('webauthn.io', CREATE_FLAGS, attestedCredentialData(credentialId, point))
    const expected = `${WEBAUTHN_IO}5d00000000${AAGUID}0010${'ab'.repeat(16)}${bytesToHex(cose)}`
    expect(bytesToHex(data)).toBe(expected)
    expect(data.length).toBe(148)
    expect(bytesToHex(attestationObject(data))).toBe(
      `a363666d74646e6f6e656761747453746d74a068617574684461746158${data.length.toString(16)}${expected}`,
    )
    expect(bytesToHex(authenticatorData('webauthn.io', SIGN_FLAGS))).toBe(`${WEBAUTHN_IO}1d00000000`)
  })

  it('signs deterministically and verifies against the public key', () => {
    const hash = new Uint8Array(32).fill(0x11)
    const first = sign(rfcPasskey(), 'webauthn.io', hash)
    expect(first).toEqual(sign(rfcPasskey(), 'webauthn.io', hash))
    expect(bytesToHex(first.authenticatorData)).toBe(`${WEBAUTHN_IO}1d00000000`)
    const message = new Uint8Array([...first.authenticatorData, ...hash])
    expect(p256.verify(first.signature, message, point, { format: 'der', lowS: false })).toBe(true)
  })

  it('refuses what the engine refuses', () => {
    const hash = new Uint8Array(32)
    const request = (handle: Uint8Array, clientDataHash: Uint8Array, algorithms: number[]) => ({
      rpId: 'webauthn.io',
      userName: 'alice',
      userDisplayName: 'alice',
      userHandle: handle,
      clientDataHash,
      algorithms,
    })
    expect(() => register(request(utf8ToBytes('h'), hash, [-8]), 0)).toThrow('Unsupported')
    expect(() => register(request(new Uint8Array(), hash, [-7]), 0)).toThrow('Malformed')
    expect(() => register(request(new Uint8Array(65).fill(1), hash, [-7]), 0)).toThrow('Malformed')
    expect(() => register(request(utf8ToBytes('h'), hash.slice(0, 31), [-7]), 0)).toThrow('Malformed')
    const passkey = rfcPasskey()
    expect(() => sign(passkey, 'evil.example', hash)).toThrow('Malformed')
    expect(() => sign(passkey, 'webauthn.io', hash.slice(0, 16))).toThrow('Malformed')
    expect(() => sign({ ...passkey, algorithm: -8 }, 'webauthn.io', hash)).toThrow('Unsupported')
    expect(() => sign({ ...passkey, privateKey: 'AAAA' }, 'webauthn.io', hash)).toThrow('Malformed')
  })
})

describe('key encodings', () => {
  const jwk = {
    kty: 'EC',
    crv: 'P-256',
    d: b64url(secret),
    x: b64url(point.slice(1, 33)),
    y: b64url(point.slice(33)),
  }

  it('PKCS#8 matches what WebCrypto and OpenSSL write', () => {
    const der = createPrivateKey({ key: jwk, format: 'jwk' }).export({ format: 'der', type: 'pkcs8' })
    expect(bytesToHex(pkcs8(secret))).toBe(der.toString('hex'))
    expect(bytesToHex(secretOf(new Uint8Array(der)))).toBe(RFC_KEY)
  })

  it('SPKI matches what OpenSSL writes', () => {
    const der = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, format: 'jwk' }).export({ format: 'der', type: 'spki' })
    expect(bytesToHex(spki(point))).toBe(der.toString('hex'))
  })

  it('a registration hashes the rpId and stores the item shape', () => {
    const made = register(
      {
        rpId: 'example.com',
        userName: 'alice',
        userDisplayName: 'Alice',
        userHandle: utf8ToBytes('u1'),
        clientDataHash: sha256(utf8ToBytes('{}')),
        algorithms: [-8, -7, -257],
      },
      1_764_000_000_000,
    )
    expect(Object.keys(made.passkey).sort()).toEqual(
      ['algorithm', 'created', 'credentialId', 'privateKey', 'rpId', 'userDisplayName', 'userHandle', 'userName', 'v'].sort(),
    )
    expect(made.credentialId.length).toBe(16)
    expect(made.authenticatorData[32]).toBe(0x5d)
    expect(bytesToHex(made.authenticatorData.slice(33, 37))).toBe('00000000')
  })
})
