import { sha256 } from '@noble/hashes/sha2.js'
import { utf8ToBytes } from '@noble/hashes/utils.js'

import { b64url, fromB64url } from './base64url'
import { checkRp } from './origin'
import { ES256, WebAuthnProblem, register, sign, spki, type Passkey } from './webauthn'

export type CreateOptions = {
  challenge: string
  rp: { id?: string; name?: string }
  user: { id: string; name: string; displayName: string }
  pubKeyCredParams: { type: string; alg: number }[]
  excludeCredentials?: { id: string; type: string }[]
  extensions?: { credProps?: boolean }
}

export type GetOptions = {
  challenge: string
  rpId?: string
  allowCredentials?: { id: string; type: string }[]
}

export type Frame = {
  origin: string
  topOrigin: string
  framePolicyAllows: boolean
}

export type RegistrationJSON = {
  id: string
  rawId: string
  type: 'public-key'
  authenticatorAttachment: 'platform'
  response: {
    clientDataJSON: string
    attestationObject: string
    authenticatorData: string
    publicKey: string
    publicKeyAlgorithm: number
    transports: string[]
  }
  clientExtensionResults: { credProps?: { rk: boolean } }
}

export type AuthenticationJSON = {
  id: string
  rawId: string
  type: 'public-key'
  authenticatorAttachment: 'platform'
  response: {
    clientDataJSON: string
    authenticatorData: string
    signature: string
    userHandle: string
  }
  clientExtensionResults: Record<string, never>
}

export type Outcome<T> =
  | { kind: 'credential'; credential: T }
  | { kind: 'error'; name: string; message: string }
  | { kind: 'passthrough'; reason: string }

export type Deps = {
  load: () => Promise<Passkey[]>
  save: (passkeys: Passkey[]) => Promise<void>
  confirm: (question: string) => Promise<boolean>
  now: () => number
}

function refuse(name: string, message: string): { kind: 'error'; name: string; message: string } {
  return { kind: 'error', name, message }
}

export function clientDataJSON(type: 'webauthn.create' | 'webauthn.get', challenge: string, frame: Frame): string {
  const crossOrigin = frame.origin !== frame.topOrigin
  const data: Record<string, string | boolean> = { type, challenge, origin: frame.origin, crossOrigin }
  if (crossOrigin) data.topOrigin = frame.topOrigin
  return JSON.stringify(data)
}

function problem(e: unknown): { kind: 'error'; name: string; message: string } {
  return e instanceof WebAuthnProblem && e.problem === 'Unsupported'
    ? refuse('NotSupportedError', 'No supported algorithm')
    : refuse('NotAllowedError', 'The request is not one Vault can answer')
}

export async function create(options: CreateOptions, frame: Frame, deps: Deps): Promise<Outcome<RegistrationJSON>> {
  const checked = checkRp(frame.origin, options.rp.id)
  if (!checked.ok) return refuse(checked.error, checked.reason)
  if (frame.origin !== frame.topOrigin && !frame.framePolicyAllows) {
    return refuse('NotAllowedError', 'publickey-credentials-create is not allowed in this frame')
  }
  const algorithms = options.pubKeyCredParams.filter((p) => p.type === 'public-key').map((p) => p.alg)
  if (algorithms.length > 0 && !algorithms.includes(ES256)) return refuse('NotSupportedError', 'No supported algorithm')
  const passkeys = await deps.load()
  const excluded = new Set((options.excludeCredentials ?? []).map((c) => c.id))
  if (passkeys.some((p) => p.rpId === checked.rpId && excluded.has(p.credentialId))) {
    return refuse('InvalidStateError', 'This authenticator already holds one of the excluded credentials')
  }
  if (!(await deps.confirm(`Vault probe: create passkey for ${checked.rpId}?`))) {
    return refuse('NotAllowedError', 'The operation either timed out or was not allowed.')
  }
  const clientData = clientDataJSON('webauthn.create', options.challenge, frame)
  try {
    const made = register(
      {
        rpId: checked.rpId,
        userName: options.user.name,
        userDisplayName: options.user.displayName,
        userHandle: fromB64url(options.user.id),
        clientDataHash: sha256(utf8ToBytes(clientData)),
        algorithms: algorithms.length > 0 ? algorithms : [ES256],
      },
      deps.now(),
    )
    await deps.save([
      ...passkeys.filter((p) => !(p.rpId === made.passkey.rpId && p.userHandle === made.passkey.userHandle)),
      made.passkey,
    ])
    const id = b64url(made.credentialId)
    return {
      kind: 'credential',
      credential: {
        id,
        rawId: id,
        type: 'public-key',
        authenticatorAttachment: 'platform',
        response: {
          clientDataJSON: b64url(utf8ToBytes(clientData)),
          attestationObject: b64url(made.attestationObject),
          authenticatorData: b64url(made.authenticatorData),
          publicKey: b64url(spki(made.publicKey)),
          publicKeyAlgorithm: ES256,
          transports: ['internal'],
        },
        clientExtensionResults: options.extensions?.credProps ? { credProps: { rk: true } } : {},
      },
    }
  } catch (e) {
    return problem(e)
  }
}

export async function get(options: GetOptions, frame: Frame, deps: Deps): Promise<Outcome<AuthenticationJSON>> {
  const checked = checkRp(frame.origin, options.rpId)
  if (!checked.ok) return refuse(checked.error, checked.reason)
  if (frame.origin !== frame.topOrigin && !frame.framePolicyAllows) {
    return refuse('NotAllowedError', 'publickey-credentials-get is not allowed in this frame')
  }
  const allowed = new Set((options.allowCredentials ?? []).map((c) => c.id))
  const candidates = (await deps.load()).filter((p) => p.rpId === checked.rpId && (allowed.size === 0 || allowed.has(p.credentialId)))
  const passkey = candidates[candidates.length - 1]
  if (!passkey) return { kind: 'passthrough', reason: 'no Vault passkey for this request' }
  if (!(await deps.confirm(`Vault probe: sign in to ${checked.rpId} as ${passkey.userName}?`))) {
    return refuse('NotAllowedError', 'The operation either timed out or was not allowed.')
  }
  const clientData = clientDataJSON('webauthn.get', options.challenge, frame)
  try {
    const signed = sign(passkey, checked.rpId, sha256(utf8ToBytes(clientData)))
    const id = b64url(signed.credentialId)
    return {
      kind: 'credential',
      credential: {
        id,
        rawId: id,
        type: 'public-key',
        authenticatorAttachment: 'platform',
        response: {
          clientDataJSON: b64url(utf8ToBytes(clientData)),
          authenticatorData: b64url(signed.authenticatorData),
          signature: b64url(signed.signature),
          userHandle: b64url(signed.userHandle),
        },
        clientExtensionResults: {},
      },
    }
  } catch (e) {
    return problem(e)
  }
}
