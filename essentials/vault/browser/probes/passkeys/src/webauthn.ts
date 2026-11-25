import { p256 } from '@noble/curves/nist.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { concatBytes, hexToBytes, randomBytes, utf8ToBytes } from '@noble/hashes/utils.js'

import { b64url, fromB64url } from './base64url'

export const AAGUID = hexToBytes('0fc3929f27424959bc02f46f71183eb3')
export const ES256 = -7
export const CREATE_FLAGS = 0x5d
export const SIGN_FLAGS = 0x1d
const MAX_USER_HANDLE = 64

const PKCS8_PREFIX = hexToBytes('308187020100301306072a8648ce3d020106082a8648ce3d030107046d306b0201010420')
const PKCS8_PUBLIC = hexToBytes('a144034200')
const SPKI_PREFIX = hexToBytes('3059301306072a8648ce3d020106082a8648ce3d030107034200')

export type Passkey = {
  v: 1
  rpId: string
  credentialId: string
  userHandle: string
  userName: string
  userDisplayName: string
  algorithm: number
  privateKey: string
  created: number
}

export type Problem = 'Unsupported' | 'Malformed'

export class WebAuthnProblem extends Error {
  constructor(readonly problem: Problem) {
    super(problem)
  }
}

function decode(value: string): Uint8Array {
  try {
    return fromB64url(value)
  } catch {
    throw new WebAuthnProblem('Malformed')
  }
}

function u16(n: number): Uint8Array {
  return new Uint8Array([(n >> 8) & 0xff, n & 0xff])
}

export function authenticatorData(rpId: string, flags: number, attested: Uint8Array = new Uint8Array()): Uint8Array {
  return concatBytes(sha256(utf8ToBytes(rpId)), new Uint8Array([flags, 0, 0, 0, 0]), attested)
}

export function coseKey(point: Uint8Array): Uint8Array {
  return concatBytes(
    hexToBytes('a5010203262001215820'),
    point.slice(1, 33),
    hexToBytes('225820'),
    point.slice(33, 65),
  )
}

export function attestedCredentialData(credentialId: Uint8Array, publicKey: Uint8Array): Uint8Array {
  return concatBytes(AAGUID, u16(credentialId.length), credentialId, coseKey(publicKey))
}

function text(value: string): Uint8Array {
  return concatBytes(new Uint8Array([0x60 | value.length]), utf8ToBytes(value))
}

function bytes(value: Uint8Array): Uint8Array {
  const n = value.length
  const head = n < 24 ? new Uint8Array([0x40 | n]) : n < 256 ? new Uint8Array([0x58, n]) : concatBytes(new Uint8Array([0x59]), u16(n))
  return concatBytes(head, value)
}

export function attestationObject(authData: Uint8Array): Uint8Array {
  return concatBytes(
    new Uint8Array([0xa3]),
    text('fmt'),
    text('none'),
    text('attStmt'),
    new Uint8Array([0xa0]),
    text('authData'),
    bytes(authData),
  )
}

export function publicKeyOf(secret: Uint8Array): Uint8Array {
  return p256.getPublicKey(secret, false)
}

export function spki(publicKey: Uint8Array): Uint8Array {
  return concatBytes(SPKI_PREFIX, publicKey)
}

export function pkcs8(secret: Uint8Array): Uint8Array {
  return concatBytes(PKCS8_PREFIX, secret, PKCS8_PUBLIC, publicKeyOf(secret))
}

export function secretOf(der: Uint8Array): Uint8Array {
  const prefix = der.slice(0, PKCS8_PREFIX.length)
  if (der.length !== 138 || prefix.some((b, i) => b !== PKCS8_PREFIX[i])) throw new WebAuthnProblem('Malformed')
  return der.slice(PKCS8_PREFIX.length, PKCS8_PREFIX.length + 32)
}

export type RegisterRequest = {
  rpId: string
  userName: string
  userDisplayName: string
  userHandle: Uint8Array
  clientDataHash: Uint8Array
  algorithms: number[]
}

export type Registration = {
  passkey: Passkey
  credentialId: Uint8Array
  publicKey: Uint8Array
  authenticatorData: Uint8Array
  attestationObject: Uint8Array
}

export function register(request: RegisterRequest, now: number, secret = p256.utils.randomSecretKey(), credentialId = randomBytes(16)): Registration {
  if (!request.algorithms.includes(ES256)) throw new WebAuthnProblem('Unsupported')
  if (
    !request.rpId ||
    request.userHandle.length === 0 ||
    request.userHandle.length > MAX_USER_HANDLE ||
    request.clientDataHash.length !== 32
  ) {
    throw new WebAuthnProblem('Malformed')
  }
  const publicKey = publicKeyOf(secret)
  const data = authenticatorData(request.rpId, CREATE_FLAGS, attestedCredentialData(credentialId, publicKey))
  return {
    passkey: {
      v: 1,
      rpId: request.rpId,
      credentialId: b64url(credentialId),
      userHandle: b64url(request.userHandle),
      userName: request.userName,
      userDisplayName: request.userDisplayName || request.userName,
      algorithm: ES256,
      privateKey: b64url(pkcs8(secret)),
      created: now,
    },
    credentialId,
    publicKey,
    authenticatorData: data,
    attestationObject: attestationObject(data),
  }
}

export type Assertion = {
  credentialId: Uint8Array
  userHandle: Uint8Array
  authenticatorData: Uint8Array
  signature: Uint8Array
}

export function sign(passkey: Passkey, rpId: string, clientDataHash: Uint8Array): Assertion {
  if (passkey.algorithm !== ES256) throw new WebAuthnProblem('Unsupported')
  if (passkey.rpId !== rpId || clientDataHash.length !== 32) throw new WebAuthnProblem('Malformed')
  const secret = secretOf(decode(passkey.privateKey))
  const data = authenticatorData(rpId, SIGN_FLAGS)
  const signature = p256.sign(concatBytes(data, clientDataHash), secret, { prehash: true, lowS: false, format: 'der' })
  secret.fill(0)
  return {
    credentialId: decode(passkey.credentialId),
    userHandle: decode(passkey.userHandle),
    authenticatorData: data,
    signature,
  }
}
