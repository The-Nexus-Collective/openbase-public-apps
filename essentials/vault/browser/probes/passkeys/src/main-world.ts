import type { AuthenticationJSON, CreateOptions, GetOptions, Outcome, RegistrationJSON } from './authenticator'
import { b64url, fromB64url } from './base64url'

const channel = b64url(crypto.getRandomValues(new Uint8Array(24)))
const pending = new Map<string, (reply: Outcome<unknown>) => void>()
let linked = false

const post = window.postMessage.bind(window)
const disguised = new WeakMap<object, string>()

function disguise<T extends object>(fn: T, name: string): T {
  disguised.set(fn, `function ${name}() { [native code] }`)
  return fn
}

const toString = Function.prototype.toString
Function.prototype.toString = disguise(
  new Proxy(toString, {
    apply: (target, self: object, args: []) => disguised.get(self) ?? Reflect.apply(target, self, args),
  }),
  'toString',
)

function hello(): void {
  post({ vaultProbe: 'hello', channel }, '*')
}

window.addEventListener('message', (event) => {
  if (event.source !== window) return
  const data: unknown = event.data
  if (typeof data !== 'object' || data === null) return
  const value = data as Record<string, unknown>
  if (value.vaultProbe === 'ready') hello()
  else if (value.vaultProbe === 'linked' && value.channel === channel) linked = true
  else if (value.channel === channel && value.direction === 'reply' && typeof value.id === 'string') {
    const resolve = pending.get(value.id)
    pending.delete(value.id)
    resolve?.(value.reply as Outcome<unknown>)
  }
})
hello()

function bytes(source: BufferSource): Uint8Array {
  if (source instanceof ArrayBuffer) return new Uint8Array(source)
  return new Uint8Array(source.buffer, source.byteOffset, source.byteLength)
}

function encode(source: BufferSource): string {
  return b64url(bytes(source))
}

function buffer(value: string): ArrayBuffer {
  const decoded = fromB64url(value)
  return decoded.buffer.slice(decoded.byteOffset, decoded.byteOffset + decoded.byteLength) as ArrayBuffer
}

function createOptions(o: PublicKeyCredentialCreationOptions): CreateOptions {
  return {
    challenge: encode(o.challenge),
    rp: { id: o.rp.id, name: o.rp.name },
    user: { id: encode(o.user.id), name: o.user.name, displayName: o.user.displayName },
    pubKeyCredParams: o.pubKeyCredParams.map((p) => ({ type: p.type, alg: p.alg })),
    excludeCredentials: o.excludeCredentials?.map((c) => ({ id: encode(c.id), type: c.type })),
    extensions: { credProps: Boolean((o.extensions as { credProps?: boolean } | undefined)?.credProps) },
  }
}

function getOptions(o: PublicKeyCredentialRequestOptions): GetOptions {
  return {
    challenge: encode(o.challenge),
    rpId: o.rpId,
    allowCredentials: o.allowCredentials?.map((c) => ({ id: encode(c.id), type: c.type })),
  }
}

function define(target: object, values: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(values)) {
    if (typeof value === 'function') {
      Object.defineProperty(value, 'name', { value: key })
      disguise(value, key)
    }
    Object.defineProperty(target, key, { value, enumerable: false, configurable: true, writable: false })
  }
}

function credential(json: RegistrationJSON | AuthenticationJSON): PublicKeyCredential {
  const response =
    'attestationObject' in json.response
      ? Object.create(AuthenticatorAttestationResponse.prototype)
      : Object.create(AuthenticatorAssertionResponse.prototype)
  define(response, { clientDataJSON: buffer(json.response.clientDataJSON) })
  if ('attestationObject' in json.response) {
    const r = json.response
    const authData = buffer(r.authenticatorData)
    const publicKey = buffer(r.publicKey)
    define(response, {
      attestationObject: buffer(r.attestationObject),
      getTransports: () => [...r.transports],
      getAuthenticatorData: () => authData,
      getPublicKey: () => publicKey,
      getPublicKeyAlgorithm: () => r.publicKeyAlgorithm,
    })
  } else {
    const r = json.response
    define(response, {
      authenticatorData: buffer(r.authenticatorData),
      signature: buffer(r.signature),
      userHandle: buffer(r.userHandle),
    })
  }
  const made = Object.create(PublicKeyCredential.prototype)
  define(made, {
    id: json.id,
    rawId: buffer(json.rawId),
    type: json.type,
    authenticatorAttachment: json.authenticatorAttachment,
    response,
    getClientExtensionResults: () => structuredClone(json.clientExtensionResults),
    toJSON: () => structuredClone(json),
  })
  return made as PublicKeyCredential
}

function ask(type: 'create' | 'get', options: CreateOptions | GetOptions, signal: AbortSignal | undefined): Promise<Outcome<unknown>> {
  const id = b64url(crypto.getRandomValues(new Uint8Array(16)))
  const feature = type === 'create' ? 'publickey-credentials-create' : 'publickey-credentials-get'
  const policy = (document as Document & { featurePolicy?: { allowsFeature: (f: string) => boolean } }).featurePolicy
  const framePolicyAllows = policy ? policy.allowsFeature(feature) : true
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason)
      return
    }
    const abort = () => {
      pending.delete(id)
      post({ channel, direction: 'request', message: { type: 'cancel', id } }, '*')
      reject(signal?.reason)
    }
    signal?.addEventListener('abort', abort, { once: true })
    pending.set(id, (reply) => {
      signal?.removeEventListener('abort', abort)
      resolve(reply)
    })
    post({ channel, direction: 'request', message: { type, id, options, framePolicyAllows } }, '*')
  })
}

type Original = (this: CredentialsContainer, options?: CredentialCreationOptions | CredentialRequestOptions) => Promise<Credential | null>

function replace(name: 'create' | 'get'): void {
  const original = CredentialsContainer.prototype[name] as Original
  CredentialsContainer.prototype[name] = disguise(new Proxy(original, {
    apply(target: Original, self: CredentialsContainer, args: [CredentialCreationOptions & CredentialRequestOptions]) {
      const options = args[0]
      const passthrough = () => Reflect.apply(target, self, args) as Promise<Credential | null>
      if (!linked || !options?.publicKey) return passthrough()
      if (name === 'get' && options.mediation === 'conditional') {
        post({ channel, direction: 'request', message: { type: 'seen', id: 'seen', kind: 'conditional' } }, '*')
        return passthrough()
      }
      let request: CreateOptions | GetOptions
      try {
        request =
          name === 'create'
            ? createOptions(options.publicKey as PublicKeyCredentialCreationOptions)
            : getOptions(options.publicKey as PublicKeyCredentialRequestOptions)
      } catch {
        return Promise.reject(new TypeError(`Failed to execute '${name}' on 'CredentialsContainer'`))
      }
      return ask(name, request, options.signal ?? undefined).then((reply) => {
        if (reply.kind === 'passthrough') return passthrough()
        if (reply.kind === 'error') throw new DOMException(reply.message, reply.name)
        return credential(reply.credential as RegistrationJSON | AuthenticationJSON)
      })
    },
  }), name) as typeof original
}

replace('create')
replace('get')
