import { p256 } from '@noble/curves/nist.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { base64urlnopad } from '@scure/base'
import { parse as parseDomain } from 'tldts'
import type { Passkey } from '../../src/item'

export const AAGUID = Uint8Array.from([0x0f, 0xc3, 0x92, 0x9f, 0x27, 0x42, 0x49, 0x59, 0xbc, 0x02, 0xf4, 0x6f, 0x71, 0x18, 0x3e, 0xb3])
export const ES256 = -7
export const CREATE_FLAGS = 0x5d
export const SIGN_FLAGS = 0x1d
const CLIENT_DATA_HASH = 32
const MAX_USER_HANDLE = 64

const PKCS8_HEAD = hex('308187020100301306072a8648ce3d020106082a8648ce3d030107046d306b0201010420')
const PKCS8_PUBLIC = hex('a144034200')
const SPKI_HEAD = hex('3059301306072a8648ce3d020106082a8648ce3d030107034200')
const EC_PUBLIC_KEY = hex('2a8648ce3d0201')
const PRIME256V1 = hex('2a8648ce3d030107')

export class WebAuthnError extends Error {
  constructor(readonly problem: 'unsupported' | 'malformed') {
    super(problem)
  }
}

function hex(text: string): Uint8Array {
  return Uint8Array.from(text.match(/../g)!.map((b) => parseInt(b, 16)))
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i])
const encode = (bytes: Uint8Array) => base64urlnopad.encode(bytes)

export function decode(value: string): Uint8Array | null {
  try {
    return base64urlnopad.decode(value)
  } catch {
    return null
  }
}

export function authenticatorData(rpId: string, flags: number, attested: Uint8Array = new Uint8Array()): Uint8Array {
  return concat(sha256(new TextEncoder().encode(rpId)), Uint8Array.of(flags, 0, 0, 0, 0), attested)
}

function uncompressed(scalar: Uint8Array): Uint8Array {
  return p256.getPublicKey(scalar, false)
}

export function coseKey(publicKey: Uint8Array): Uint8Array {
  return concat(hex('a5010203262001215820'), publicKey.subarray(1, 33), hex('225820'), publicKey.subarray(33, 65))
}

export function spki(publicKey: Uint8Array): Uint8Array {
  return concat(SPKI_HEAD, publicKey)
}

export function attestedCredentialData(credentialId: Uint8Array, publicKey: Uint8Array): Uint8Array {
  const length = Math.min(credentialId.length, 0xffff)
  return concat(AAGUID, Uint8Array.of(length >> 8, length & 0xff), credentialId, coseKey(publicKey))
}

function text(value: string): Uint8Array {
  const bytes = new TextEncoder().encode(value)
  return concat(Uint8Array.of(0x60 | bytes.length), bytes)
}

function bytes(value: Uint8Array): Uint8Array {
  const n = value.length
  const head = n < 24 ? Uint8Array.of(0x40 | n) : n < 256 ? Uint8Array.of(0x58, n) : Uint8Array.of(0x59, (n >> 8) & 0xff, n & 0xff)
  return concat(head, value)
}

export function attestationObject(authData: Uint8Array): Uint8Array {
  return concat(Uint8Array.of(0xa3), text('fmt'), text('none'), text('attStmt'), Uint8Array.of(0xa0), text('authData'), bytes(authData))
}

export function pkcs8(scalar: Uint8Array): Uint8Array {
  return concat(PKCS8_HEAD, scalar, PKCS8_PUBLIC, uncompressed(scalar))
}

type Der = { tag: number; body: Uint8Array; end: number }

function der(data: Uint8Array, at: number): Der {
  const tag = data[at]
  let length = data[at + 1]
  let start = at + 2
  if (tag === undefined || length === undefined) throw new WebAuthnError('malformed')
  if (length & 0x80) {
    const count = length & 0x7f
    if (count < 1 || count > 2 || start + count > data.length) throw new WebAuthnError('malformed')
    length = 0
    for (let i = 0; i < count; i++) length = (length << 8) | data[start + i]!
    start += count
  }
  if (start + length > data.length) throw new WebAuthnError('malformed')
  return { tag, body: data.subarray(start, start + length), end: start + length }
}

function children(data: Uint8Array): Der[] {
  const out: Der[] = []
  for (let at = 0; at < data.length; at = out.at(-1)!.end) out.push(der(data, at))
  return out
}

export function scalarOf(privateKey: Uint8Array): Uint8Array {
  const info = der(privateKey, 0)
  const [version, algorithm, key] = children(info.body)
  if (info.tag !== 0x30 || version?.tag !== 0x02 || algorithm?.tag !== 0x30 || key?.tag !== 0x04) throw new WebAuthnError('malformed')
  const [oid, curve] = children(algorithm.body)
  if (!oid || !curve || !same(oid.body, EC_PUBLIC_KEY) || !same(curve.body, PRIME256V1)) throw new WebAuthnError('malformed')
  const ec = der(key.body, 0)
  const [ecVersion, secret] = children(ec.body)
  if (ec.tag !== 0x30 || ecVersion?.tag !== 0x02 || secret?.tag !== 0x04 || secret.body.length !== 32) throw new WebAuthnError('malformed')
  if (!p256.utils.isValidSecretKey(secret.body)) throw new WebAuthnError('malformed')
  return secret.body.slice()
}

export type Registration = { passkey: Passkey; credentialId: Uint8Array; attestationObject: Uint8Array; authenticatorData: Uint8Array; publicKey: Uint8Array }

export type RegisterRequest = { rpId: string; userName: string; userHandle: Uint8Array; clientDataHash: Uint8Array; algorithms: number[] }

export function register(request: RegisterRequest, now: number, random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): Registration {
  if (!request.algorithms.includes(ES256)) throw new WebAuthnError('unsupported')
  if (!request.rpId || !request.userHandle.length || request.userHandle.length > MAX_USER_HANDLE || request.clientDataHash.length !== CLIENT_DATA_HASH) {
    throw new WebAuthnError('malformed')
  }
  let scalar = random(32)
  for (let i = 0; !p256.utils.isValidSecretKey(scalar); i++) {
    if (i >= 8) throw new WebAuthnError('malformed')
    scalar = random(32)
  }
  const credentialId = random(16)
  const publicKey = uncompressed(scalar)
  const data = authenticatorData(request.rpId, CREATE_FLAGS, attestedCredentialData(credentialId, publicKey))
  const privateKey = pkcs8(scalar)
  scalar.fill(0)
  const passkey: Passkey = {
    v: 1,
    rpId: request.rpId,
    credentialId: encode(credentialId),
    userHandle: encode(request.userHandle),
    userName: request.userName,
    userDisplayName: request.userName,
    algorithm: ES256,
    privateKey: encode(privateKey),
    created: now,
  }
  privateKey.fill(0)
  return { passkey, credentialId, attestationObject: attestationObject(data), authenticatorData: data, publicKey }
}

export type Assertion = { credentialId: Uint8Array; userHandle: Uint8Array; authenticatorData: Uint8Array; signature: Uint8Array }

export function sign(passkey: Passkey, rpId: string, clientDataHash: Uint8Array): Assertion {
  if (passkey.algorithm !== ES256) throw new WebAuthnError('unsupported')
  if (passkey.rpId !== rpId || clientDataHash.length !== CLIENT_DATA_HASH) throw new WebAuthnError('malformed')
  const credentialId = decode(passkey.credentialId)
  const userHandle = decode(passkey.userHandle)
  const der = decode(passkey.privateKey)
  if (!credentialId || !userHandle || !der) throw new WebAuthnError('malformed')
  const scalar = scalarOf(der)
  der.fill(0)
  const data = authenticatorData(rpId, SIGN_FLAGS)
  const signature = p256.sign(concat(data, clientDataHash), scalar, { format: 'der', lowS: false })
  scalar.fill(0)
  return { credentialId, userHandle, authenticatorData: data, signature }
}

export function clientData(type: 'webauthn.create' | 'webauthn.get', challenge: Uint8Array, origin: string): Uint8Array {
  return new TextEncoder().encode(JSON.stringify({ type, challenge: encode(challenge), origin, crossOrigin: false }))
}

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/

export function rpIdFor(origin: string, rpId: string | undefined): string | null {
  let url: URL
  try {
    url = new URL(origin)
  } catch {
    return null
  }
  const host = url.hostname.toLowerCase()
  if (!host || host.startsWith('[') || IPV4.test(host)) return null
  const local = host === 'localhost' || host.endsWith('.localhost')
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return null
  const wanted = (rpId ?? host).toLowerCase()
  if (wanted !== host && !host.endsWith(`.${wanted}`)) return null
  if (local) return wanted
  const found = parseDomain(wanted, { allowPrivateDomains: true, extractHostname: false })
  if (!found.domain || found.isIp || !(found.isIcann || found.isPrivate)) return null
  return wanted
}
