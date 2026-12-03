import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CHANNEL, type ToBridge } from '../src/channel'

const native = {
  create: vi.fn(async (_options?: CredentialCreationOptions): Promise<Credential | null> => null),
  get: vi.fn(async (_options?: CredentialRequestOptions): Promise<Credential | null> => null),
}

const credentials: CredentialsContainer = {
  create: native.create,
  get: native.get,
  preventSilentAccess: async () => {},
  store: async () => {},
}

const challenge = new Uint8Array(32).fill(1)
const creation: PublicKeyCredentialCreationOptions = {
  rp: { name: 'Example' },
  user: { id: Uint8Array.of(1), name: 'example', displayName: 'Example' },
  challenge,
  pubKeyCredParams: [{ alg: -7, type: 'public-key' }],
}
const assertion: PublicKeyCredentialRequestOptions = { challenge }
const origin = 'https://example.test'

let onMessage: (event: MessageEvent) => void
let onPageHide: (() => void) | null
const windowStub = {
  get top() { return this },
  postMessage: vi.fn((data: ToBridge) => {
    if (data.kind !== 'request') return
    queueMicrotask(() => onMessage({
      source: windowStub,
      data: { channel: CHANNEL, to: 'page', id: data.id, result: { kind: 'fallback' } },
    } as unknown as MessageEvent))
  }),
}

beforeEach(async () => {
  onPageHide = null
  vi.clearAllMocks()
  vi.resetModules()
  Object.assign(credentials, native)
  vi.stubGlobal('navigator', { credentials })
  vi.stubGlobal('window', windowStub)
  vi.stubGlobal('location', { origin })
  vi.stubGlobal('PublicKeyCredential', class {})
  vi.stubGlobal('addEventListener', (name: string, handler: typeof onMessage | (() => void)) => {
    if (name === 'message') onMessage = handler
    if (name === 'pagehide') onPageHide = handler as () => void
  })
  vi.stubGlobal('removeEventListener', (name: string, handler: () => void) => {
    if (name === 'pagehide' && onPageHide === handler) onPageHide = null
  })
  await import('../src/page')
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('Chrome passkey request routing', () => {
  it.each(['conditional', 'silent'] as const)('leaves %s creation to Chrome', async (mediation) => {
    const options = { publicKey: creation, mediation, signal: new AbortController().signal }
    await expect(credentials.create(options)).resolves.toBeNull()
    expect(native.create).toHaveBeenCalledExactlyOnceWith(options)
    expect(native.create.mock.calls[0]?.[0]).toBe(options)
    expect(windowStub.postMessage).not.toHaveBeenCalled()
  })

  it('leaves silent sign-in to Chrome', async () => {
    const options: CredentialRequestOptions = { publicKey: assertion, mediation: 'silent' }
    await credentials.get(options)
    expect(native.get.mock.calls[0]?.[0]).toBe(options)
    expect(windowStub.postMessage).not.toHaveBeenCalled()
  })

  const unsupported: [string, AuthenticationExtensionsClientInputs, AuthenticationExtensionsClientInputs][] = [
    ['PRF', { prf: {} }, { prf: { eval: { first: new Uint8Array(32) } } }],
    ['large blob', { largeBlob: { support: 'required' } }, { largeBlob: { read: true } }],
  ]
  it.each(unsupported)('passes %s create and get options to Chrome untouched', async (_name, createExtensions, getExtensions) => {
    const createOptions = { publicKey: { ...creation, extensions: { credProps: true, ...createExtensions } } }
    const getOptions = { publicKey: { ...assertion, extensions: getExtensions }, mediation: 'conditional' as const }
    await credentials.create(createOptions)
    await credentials.get(getOptions)
    expect(native.create.mock.calls[0]?.[0]).toBe(createOptions)
    expect(native.get.mock.calls[0]?.[0]).toBe(getOptions)
    expect(windowStub.postMessage).not.toHaveBeenCalled()
  })

  it('keeps conditional sign-in available until the site aborts', async () => {
    vi.useFakeTimers()
    windowStub.postMessage.mockImplementationOnce(() => undefined)
    const controller = new AbortController()
    const result = expect(credentials.get({ publicKey: assertion, mediation: 'conditional', signal: controller.signal }))
      .rejects.toMatchObject({ name: 'AbortError' })
    await vi.advanceTimersByTimeAsync(6 * 60_000)
    expect(windowStub.postMessage).toHaveBeenCalledTimes(1)
    controller.abort()
    await result
    expect(windowStub.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'abort' }), origin)
  })

  it('cancels the waiting sign-in when the page leaves', async () => {
    windowStub.postMessage.mockImplementationOnce(() => undefined)
    const result = expect(credentials.get({ publicKey: assertion, mediation: 'conditional' }))
      .rejects.toMatchObject({ name: 'AbortError' })
    expect(onPageHide).not.toBeNull()
    onPageHide?.()
    await result
    expect(onPageHide).toBeNull()
    expect(windowStub.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'abort' }), origin)
  })

  it('still offers interactive saves and conditional sign-in to Vault', async () => {
    await credentials.create({ publicKey: { ...creation, extensions: { credProps: true } } })
    await credentials.get({ publicKey: assertion, mediation: 'conditional' })
    expect(windowStub.postMessage).toHaveBeenNthCalledWith(1, expect.objectContaining({
      kind: 'request', request: expect.objectContaining({ kind: 'create', credProps: true }),
    }), origin)
    expect(windowStub.postMessage).toHaveBeenNthCalledWith(2, expect.objectContaining({
      kind: 'request', request: expect.objectContaining({ kind: 'get', conditional: true }),
    }), origin)
  })
})
