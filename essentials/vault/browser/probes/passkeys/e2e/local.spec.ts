import { expect, test } from './fixtures'

type Result = Record<string, unknown> & { verified?: boolean; error?: string; aaguid?: string }

type Probe = {
  register: () => Promise<Result>
  login: () => Promise<Result>
  raw: (kind: 'create' | 'get', publicKey: unknown, extra?: unknown) => Promise<Result>
  native: () => { create: string; get: string; name: string }
}

declare global {
  interface Window {
    probe: Probe
    pending?: Promise<string>
    controller?: AbortController
  }
}

const AAGUID = '0fc3929f-2742-4959-bc02-f46f71183eb3'

test('registers and signs in on a local @simplewebauthn page, through the confirm window', async ({ context, port, confirmWindow, seen }) => {
  const page = await context.newPage()
  await page.goto(`http://localhost:${port}/`)
  const native = await page.evaluate(() => window.probe.native())
  expect(native).toEqual({ create: 'function create() { [native code] }', get: 'function get() { [native code] }', name: 'create', toString: 'function toString() { [native code] }' })

  const asked = confirmWindow()
  const registering = page.evaluate(() => window.probe.register())
  const popup = await asked
  await expect(popup.locator('#question')).toHaveText('Vault probe: create passkey for localhost?')
  await popup.locator('#allow').click()
  const registered = await registering
  expect(registered).toMatchObject({ verified: true, aaguid: AAGUID })

  const askedAgain = confirmWindow()
  const signingIn = page.evaluate(() => window.probe.login())
  const second = await askedAgain
  await expect(second.locator('#question')).toHaveText('Vault probe: sign in to localhost as alice?')
  await second.locator('#allow').click()
  expect(await signingIn).toMatchObject({ verified: true })

  expect((await seen()).map((s) => `${s.kind}:${s.outcome}`)).toEqual(['create:credential', 'get:credential'])
})

test('cancel in the confirm window rejects with NotAllowedError', async ({ context, port, confirmWindow }) => {
  const page = await context.newPage()
  await page.goto(`http://localhost:${port}/`)
  const asked = confirmWindow()
  const registering = page.evaluate(() => window.probe.register())
  await (await asked).locator('#deny').click()
  expect(await registering).toMatchObject({ error: 'NotAllowedError' })
})

test('closing the confirm window rejects with NotAllowedError', async ({ context, port, confirmWindow }) => {
  const page = await context.newPage()
  await page.goto(`http://localhost:${port}/`)
  const asked = confirmWindow()
  const registering = page.evaluate(() => window.probe.register())
  await (await asked).close()
  expect(await registering).toMatchObject({ error: 'NotAllowedError' })
})

test('aborting the signal rejects with AbortError and closes the confirm window', async ({ context, port, confirmWindow }) => {
  const page = await context.newPage()
  await page.goto(`http://localhost:${port}/`)
  const asked = confirmWindow()
  await page.evaluate(() => {
    window.controller = new AbortController()
    window.pending = navigator.credentials
      .create({
        publicKey: {
          challenge: new Uint8Array(32),
          rp: { name: 'x' },
          user: { id: new Uint8Array([1]), name: 'a', displayName: 'a' },
          pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
        },
        signal: window.controller.signal,
      })
      .then(
        () => 'created',
        (e: DOMException) => e.name,
      )
  })
  const popup = await asked
  const closed = popup.waitForEvent('close')
  await page.evaluate(() => window.controller?.abort())
  expect(await page.evaluate(() => window.pending)).toBe('AbortError')
  await closed
  expect(
    await page.evaluate(() => {
      const controller = new AbortController()
      controller.abort()
      return navigator.credentials.get({ publicKey: { challenge: new Uint8Array(32) }, signal: controller.signal }).then(
        () => 'got',
        (e: DOMException) => e.name,
      )
    }),
  ).toBe('AbortError')
})

test('returns objects that look like PublicKeyCredential', async ({ context, port, worker }) => {
  await worker.evaluate(() => chrome.storage.local.set({ autoApprove: true }))
  const page = await context.newPage()
  await page.goto(`http://localhost:${port}/`)
  const made = await page.evaluate(() =>
    window.probe.raw('create', {
      challenge: new Uint8Array(32).fill(7),
      rp: { name: 'x' },
      user: { id: new Uint8Array([1, 2, 3]), name: 'bob', displayName: 'Bob' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
      extensions: { credProps: true },
    }),
  )
  expect(made).toMatchObject({ instance: true, responseInstance: true, keys: [], attachment: 'platform', rawIdIsBuffer: true })
  const json = made.json as { type: string; response: { publicKeyAlgorithm: number; transports: string[] }; clientExtensionResults: unknown }
  expect(json.type).toBe('public-key')
  expect(json.response.publicKeyAlgorithm).toBe(-7)
  expect(json.clientExtensionResults).toEqual({ credProps: { rk: true } })
  const got = await page.evaluate(() => window.probe.raw('get', { challenge: new Uint8Array(32).fill(8) }))
  expect(got).toMatchObject({ instance: true, responseInstance: true, keys: [], attachment: 'platform' })
})

test('refuses an rpId the origin may not use with SecurityError', async ({ context, port, worker }) => {
  await worker.evaluate(() => chrome.storage.local.set({ autoApprove: true }))
  const page = await context.newPage()
  await page.goto(`http://localhost:${port}/`)
  const refused = await page.evaluate(() =>
    window.probe.raw('create', {
      challenge: new Uint8Array(32),
      rp: { id: 'example.com', name: 'x' },
      user: { id: new Uint8Array([1]), name: 'a', displayName: 'a' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
    }),
  )
  expect(refused).toMatchObject({ error: 'SecurityError' })
})

test('conditional mediation passes through to Chrome and is recorded', async ({ context, port, seen }) => {
  const page = await context.newPage()
  await page.goto(`http://localhost:${port}/`)
  await page.evaluate(() => {
    void navigator.credentials.get({ publicKey: { challenge: new Uint8Array(32) }, mediation: 'conditional' }).catch(() => undefined)
  })
  await expect.poll(async () => (await seen()).map((s) => s.kind)).toEqual(['conditional'])
})

test('a cross-origin iframe with the permission gets crossOrigin and topOrigin', async ({ context, port, worker }) => {
  await worker.evaluate(() => chrome.storage.local.set({ autoApprove: true }))
  const page = await context.newPage()
  await page.goto(`http://localhost:${port}/`)
  const frameUrl = `http://pay.localhost:${port}/frame`
  await page.evaluate((src) => {
    for (const allow of ['publickey-credentials-create; publickey-credentials-get', '']) {
      const frame = document.createElement('iframe')
      frame.src = `${src}?allow=${allow ? 'yes' : 'no'}`
      frame.allow = allow
      document.body.append(frame)
    }
  }, frameUrl)
  const frame = async (suffix: string) => {
    await expect.poll(() => page.frames().some((f) => f.url().endsWith(suffix))).toBe(true)
    const found = page.frames().find((f) => f.url().endsWith(suffix))
    if (!found) throw new Error(`no frame ${suffix}`)
    return found
  }
  const allowed = await frame('allow=yes')
  const denied = await frame('allow=no')
  await allowed.waitForFunction(() => 'probe' in window)
  await denied.waitForFunction(() => 'probe' in window)
  const registered = await allowed.evaluate(() => window.probe.register())
  expect(registered).toMatchObject({ verified: true })
  const response = registered.response as { response: { clientDataJSON: string } }
  const clientData = JSON.parse(Buffer.from(response.response.clientDataJSON, 'base64url').toString('utf8'))
  expect(clientData).toMatchObject({ crossOrigin: true, topOrigin: `http://localhost:${port}`, origin: `http://pay.localhost:${port}` })
  const loggedIn = await allowed.evaluate(() => window.probe.login())
  expect(loggedIn, JSON.stringify(loggedIn)).toMatchObject({ verified: true })
  expect(await denied.evaluate(() => window.probe.register())).toMatchObject({ error: 'NotAllowedError' })
})
