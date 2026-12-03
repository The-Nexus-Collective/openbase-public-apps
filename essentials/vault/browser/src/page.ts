import { CHANNEL, timeoutOf, type ToBridge, type ToPage } from './channel'
import type { PasskeyRequest, PasskeyResult } from './passkeys'

// Chromium supports mediation for creation even when the DOM types omit it.
type CreationOptions = CredentialCreationOptions & Pick<CredentialRequestOptions, 'mediation'>

function needsNativeExtensions(extensions?: AuthenticationExtensionsClientInputs): boolean {
  return extensions?.prf !== undefined || extensions?.largeBlob !== undefined
}

function install(): void {
  const credentials = navigator.credentials
  if (window.top !== window || !credentials || typeof PublicKeyCredential === 'undefined') return
  const native = { create: credentials.create.bind(credentials), get: credentials.get.bind(credentials) }
  const waiting = new Map<string, (result: PasskeyResult) => void>()
  let counter = 0

  const bytes = (source: BufferSource): Uint8Array =>
    source instanceof ArrayBuffer ? new Uint8Array(source) : new Uint8Array(source.buffer, source.byteOffset, source.byteLength)
  const encode = (source: BufferSource): string => {
    let text = ''
    for (const b of bytes(source)) text += String.fromCharCode(b)
    return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  }
  const buffer = (value: string): ArrayBuffer => {
    const text = atob(value.replace(/-/g, '+').replace(/_/g, '/'))
    const out = new Uint8Array(text.length)
    for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i)
    return out.buffer
  }

  addEventListener('message', (event: MessageEvent) => {
    const data = event.data as Partial<ToPage> | null
    if (event.source !== window || data?.channel !== CHANNEL || data.to !== 'page' || !data.id || !data.result) return
    const done = waiting.get(data.id)
    waiting.delete(data.id)
    done?.(data.result)
  })

  function ask(request: PasskeyRequest, signal: AbortSignal | undefined): Promise<PasskeyResult> {
    const id = `${Date.now()}-${++counter}`
    return new Promise((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      const stop = (reason: unknown) => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
        removeEventListener('pagehide', pageClosed)
        waiting.delete(id)
        window.postMessage({ channel: CHANNEL, to: 'bridge', id, kind: 'abort' } satisfies ToBridge, location.origin)
        reject(reason)
      }
      const abort = () => stop(signal?.reason instanceof Error ? signal.reason : new DOMException('The operation was aborted.', 'AbortError'))
      const pageClosed = () => stop(new DOMException('The operation was aborted when the page closed.', 'AbortError'))
      if (signal?.aborted) return abort()
      signal?.addEventListener('abort', abort, { once: true })
      addEventListener('pagehide', pageClosed, { once: true })
      const timeout = timeoutOf(request)
      if (timeout !== null) timer = setTimeout(() => stop(new DOMException('The operation either timed out or was not allowed.', 'NotAllowedError')), timeout)
      waiting.set(id, (result) => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
        removeEventListener('pagehide', pageClosed)
        resolve(result)
      })
      window.postMessage({ channel: CHANNEL, to: 'bridge', id, kind: 'request', request } satisfies ToBridge, location.origin)
    })
  }

  function define(target: object, values: Record<string, unknown>): void {
    for (const [key, value] of Object.entries(values)) Object.defineProperty(target, key, { value, enumerable: true, configurable: true })
  }

  function credential(result: Extract<PasskeyResult, { kind: 'created' | 'asserted' }>): PublicKeyCredential {
    const response: object = Object.create(
      result.kind === 'created' ? AuthenticatorAttestationResponse.prototype : AuthenticatorAssertionResponse.prototype,
    ) as object
    const extensions = result.kind === 'created' && result.credProps ? { credProps: { rk: true } } : {}
    let json: Record<string, unknown>
    if (result.kind === 'created') {
      define(response, {
        clientDataJSON: buffer(result.clientDataJSON),
        attestationObject: buffer(result.attestationObject),
        getTransports: () => ['hybrid', 'internal'],
        getAuthenticatorData: () => buffer(result.authenticatorData),
        getPublicKey: () => buffer(result.publicKey),
        getPublicKeyAlgorithm: () => -7,
      })
      json = {
        clientDataJSON: result.clientDataJSON,
        attestationObject: result.attestationObject,
        authenticatorData: result.authenticatorData,
        transports: ['hybrid', 'internal'],
        publicKey: result.publicKey,
        publicKeyAlgorithm: -7,
      }
    } else {
      define(response, {
        clientDataJSON: buffer(result.clientDataJSON),
        authenticatorData: buffer(result.authenticatorData),
        signature: buffer(result.signature),
        userHandle: buffer(result.userHandle),
      })
      json = { clientDataJSON: result.clientDataJSON, authenticatorData: result.authenticatorData, signature: result.signature, userHandle: result.userHandle }
    }
    define(response, { toJSON: () => json })
    const out: object = Object.create(PublicKeyCredential.prototype) as object
    define(out, {
      id: result.credentialId,
      rawId: buffer(result.credentialId),
      type: 'public-key',
      authenticatorAttachment: 'platform',
      response,
      getClientExtensionResults: () => extensions,
      toJSON: () => ({ id: result.credentialId, rawId: result.credentialId, type: 'public-key', authenticatorAttachment: 'platform', clientExtensionResults: extensions, response: json }),
    })
    return out as PublicKeyCredential
  }

  function settle(result: PasskeyResult, fallback: () => Promise<Credential | null>): Promise<Credential | null> {
    if (result.kind === 'fallback') return fallback()
    if (result.kind === 'error') return Promise.reject(new DOMException('The operation either timed out or was not allowed.', result.name))
    return Promise.resolve(credential(result))
  }

  credentials.create = async function create(options?: CreationOptions): Promise<Credential | null> {
    const key = options?.publicKey
    // A background upgrade must not open the interactive Vault save sheet.
    if (!key || options.mediation === 'conditional' || options.mediation === 'silent' || needsNativeExtensions(key.extensions)) {
      return native.create(options)
    }
    const request: PasskeyRequest = {
      kind: 'create',
      ...(key.rp.id ? { rpId: key.rp.id } : {}),
      userId: encode(key.user.id),
      userName: key.user.name,
      challenge: encode(key.challenge),
      algorithms: key.pubKeyCredParams.map((p) => p.alg),
      exclude: (key.excludeCredentials ?? []).map((c) => encode(c.id)),
      ...(key.authenticatorSelection?.authenticatorAttachment ? { attachment: key.authenticatorSelection.authenticatorAttachment } : {}),
      credProps: !!key.extensions?.credProps,
      ...(key.timeout ? { timeout: key.timeout } : {}),
    }
    return settle(await ask(request, options.signal), () => native.create(options))
  }

  credentials.get = async function get(options?: CredentialRequestOptions): Promise<Credential | null> {
    const key = options?.publicKey
    if (!key || options.mediation === 'silent' || needsNativeExtensions(key.extensions)) return native.get(options)
    const request: PasskeyRequest = {
      kind: 'get',
      ...(key.rpId ? { rpId: key.rpId } : {}),
      challenge: encode(key.challenge),
      allow: (key.allowCredentials ?? []).map((c) => encode(c.id)),
      conditional: options.mediation === 'conditional',
      ...(key.timeout ? { timeout: key.timeout } : {}),
    }
    return settle(await ask(request, options.signal), () => native.get(options))
  }
}

install()
