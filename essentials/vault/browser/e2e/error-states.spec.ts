import { MEMBER, OWNER } from '../fixtures/platform'
import { expect, test } from './fixtures'
import { ORIGIN } from './server'

test('copy refusal shows an error without a success toast or clipboard timer', async ({ context, openPopup, worker }) => {
  const page = await context.newPage()
  await page.goto(`${ORIGIN}/forms/login.html`)
  const popup = await openPopup()
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  await popup.getByLabel('Master password').fill(OWNER.password)
  await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
  await expect(popup.getByRole('searchbox')).toBeVisible()
  await worker.evaluate(() => {
    const send = chrome.runtime.sendMessage.bind(chrome.runtime)
    chrome.runtime.sendMessage = ((message: { target?: string; type?: string }) => {
      if (message.target === 'offscreen' && message.type === 'clipboard') return Promise.resolve({ ok: false, error: 'clipboard_failed' })
      return send(message)
    }) as typeof chrome.runtime.sendMessage
  })
  const row = popup.getByRole('listitem').filter({ has: popup.getByRole('button', { name: /Example login/ }) }).first()
  await row.getByRole('button', { name: 'Copy', exact: true }).click()
  await row.getByRole('button', { name: 'Copy username', exact: true }).click()
  await expect(popup.getByRole('alert')).toHaveText('Couldn’t copy to the clipboard. Try again.')
  await expect(popup.getByText(/^Copied/)).toHaveCount(0)
  expect(await worker.evaluate(async () => !!(await chrome.alarms.get('clipboard-clear')))).toBe(false)
})


test('keeps Vault open while unlocking another connected workspace with a different password', async ({ context, openPopup, worker }) => {
  const page = await context.newPage()
  await page.goto(`${ORIGIN}/forms/login.html`)
  const start = await openPopup()
  await start.getByRole('button', { name: 'Connect', exact: true }).click()
  await start.getByLabel('Master password').waitFor()
  await start.close()
  await worker.evaluate(async ({ origin, profile }) => {
    const workspaces = (await chrome.storage.local.get('workspaces')).workspaces as Record<string, Record<string, unknown>>
    if (!workspaces.acme) throw new Error('test workspace is missing')
    await chrome.storage.local.set({ workspaces: { ...workspaces, other: { ...workspaces.acme, slug: 'other', name: 'Other' } } })
    await chrome.storage.session.set({ appSessions: { other: {
      token: 'fixture-other-session', expiresAt: Date.now() + 10 * 60_000,
      frameUrl: `${origin}/other-vault/index.html`,
    } } })
    const fetchSite = globalThis.fetch.bind(globalThis)
    globalThis.fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input)
      if (url.origin === origin && url.pathname === '/other-vault/api/actions/getProfile') {
        return Promise.resolve(Response.json({ result: profile }))
      }
      if (url.origin === origin && url.pathname === '/other-vault/api/actions/listVaults') {
        return Promise.resolve(Response.json({ result: [] }))
      }
      return fetchSite(input, init)
    }
  }, { origin: ORIGIN, profile: MEMBER.profile })
  const popup = await openPopup()
  await popup.getByLabel('Master password').fill(OWNER.password)
  await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
  await expect(popup.getByText('This master password did not unlock Other. You can unlock them separately.')).toBeVisible()
  await popup.getByRole('button', { name: 'Unlock Other', exact: true }).click()
  await expect(popup.getByRole('heading', { name: 'Unlock Other' })).toBeVisible()
  await popup.getByLabel('Master password').fill(MEMBER.password)
  await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
  await expect(popup.getByRole('searchbox')).toBeVisible()
  await expect(popup.getByRole('button', { name: 'Unlock Other', exact: true })).toHaveCount(0)
  expect(await worker.evaluate(async () => Object.keys((await chrome.storage.session.get('unlocked')).unlocked as object).sort())).toEqual(['acme', 'other'])
})
