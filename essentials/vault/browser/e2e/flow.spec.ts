import { createServer } from 'node:http'
import { digestOf } from '../src/clipboard'
import { LOGIN_PAGE, OWNER } from '../fixtures/platform'
import { expect, test } from './fixtures'
import { ORIGIN } from './server'

test('connect, unlock, search, fill a local page, copy and lock', async ({ context, worker, openPopup, platform }) => {
  expect(new URL(worker.url()).host).toBe('ckphgbcdlfdeknoepoemikedjbnffpfn')
  const site = await context.newPage()
  await site.goto(`${ORIGIN}/login`)

  const popup = await openPopup()
  await expect(popup.getByRole('heading', { name: 'Connect a workspace' })).toBeVisible()
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()

  await expect(popup.getByRole('heading', { name: 'Unlock Vault' })).toBeVisible()
  expect(platform.calls.find((c) => c.path.startsWith('/connect/app'))?.path).toContain('redirect_uri=https%3A%2F%2Fckphgbcdlfdeknoepoemikedjbnffpfn.chromiumapp.org%2F')
  await popup.getByLabel('Master password').fill('not my password')
  await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
  await expect(popup.getByText('That password is not right. Try again.')).toBeVisible()
  await popup.getByLabel('Master password').fill(OWNER.password)
  await popup.getByRole('button', { name: 'Unlock', exact: true }).click()

  const suggestions = popup.getByRole('heading', { name: 'For localhost' }).locator('..')
  const allItems = popup.getByRole('heading', { name: 'All items' }).locator('..')
  await expect(suggestions.getByRole('button', { name: /Example login/ })).toHaveCount(1)
  await expect(allItems.getByRole('button', { name: /Example login/ })).toHaveCount(0)
  await expect(allItems.getByRole('button', { name: /Bank/ })).toBeVisible()
  await expect(popup.getByRole('button', { name: /From Marta · check to open/ })).toBeVisible()
  await popup.getByRole('searchbox', { name: 'Search all vaults' }).fill('ana@example.com')
  await expect(suggestions).toHaveCount(0)
  await expect(popup.getByRole('button', { name: /Example login/ })).toHaveCount(1)
  await expect(popup.getByRole('button', { name: /Bank/ })).toHaveCount(0)
  await popup.getByRole('button', { name: /Example login/ }).click()

  await expect(popup.getByRole('heading', { name: 'Example login' })).toBeVisible()
  await expect(popup.getByText('ana@example.com')).toBeVisible()
  await expect(popup.getByText('correct horse battery')).toHaveCount(0)
  await popup.getByRole('button', { name: 'Show' }).click()
  await expect(popup.getByText('correct horse battery')).toBeVisible()
  const copy = popup.getByRole('button', { name: 'Copy password', exact: true })
  const passwordRow = popup.getByRole('group', { name: 'Password', exact: true })
  const rowTop = await passwordRow.evaluate((element) => (element as HTMLElement).offsetTop)
  await copy.click()
  const toast = popup.getByRole('status').filter({ hasText: 'Vault clears the clipboard' })
  await expect(toast).toHaveText('Copied. Vault clears the clipboard in 90 seconds.')
  await expect(toast).toBeVisible()
  await expect(toast).toHaveCSS('position', 'fixed')
  await expect(copy).toBeFocused()
  expect(await passwordRow.evaluate((element) => (element as HTMLElement).offsetTop)).toBe(rowTop)
  expect(await worker.evaluate(async () => !!(await chrome.alarms.get('clipboard-clear')))).toBe(true)
  const copied = await digestOf('correct horse battery')
  expect(await worker.evaluate(async () => (await chrome.storage.session.get('clipboard')).clipboard)).toBe(copied)
  const clear = (digest: string) => worker.evaluate((d) => chrome.runtime.sendMessage({ target: 'offscreen', type: 'clear', digest: d }), digest)
  expect(await clear(await digestOf('something I copied later'))).toEqual({ ok: true, value: { cleared: false } })
  expect(await clear(copied)).toEqual({ ok: true, value: { cleared: true } })
  expect(await clear(copied)).toEqual({ ok: true, value: { cleared: false } })

  await expect(toast).toHaveCount(0, { timeout: 6000 })
  expect(await passwordRow.evaluate((element) => (element as HTMLElement).offsetTop)).toBe(rowTop)

  const closed = popup.waitForEvent('close')
  await popup.getByRole('button', { name: 'Fill' }).click()
  await closed
  await expect(site.locator('#user')).toHaveValue('ana@example.com')
  await expect(site.locator('#pass')).toHaveValue('correct horse battery')

  const again = await openPopup()
  await again.getByRole('button', { name: 'Lock' }).click()
  await expect(again.getByRole('heading', { name: 'Unlock Vault' })).toBeVisible()
  expect(await worker.evaluate(async () => (await chrome.storage.session.get('unlocked')).unlocked)).toEqual({})
  expect(JSON.stringify(await worker.evaluate(() => chrome.storage.local.get(null)))).not.toContain('correct horse battery')

  const refresh = await worker.evaluate(async () => {
    const all = (await chrome.storage.local.get('workspaces')).workspaces as Record<string, { tokens: { refresh: string } }>
    return Object.values(all)[0]?.tokens.refresh
  })
  await again.getByRole('button', { name: 'Settings' }).click()
  await again.getByRole('button', { name: 'Disconnect' }).click()
  await again.getByRole('alertdialog').getByRole('button', { name: 'Disconnect' }).click()
  await expect(again.getByRole('heading', { name: 'Connect a workspace' })).toBeVisible()
  await expect(again.getByText(/may still be listed/)).toHaveCount(0)
  const revoke = platform.calls.find((c) => c.path === '/api/mcp/oauth/revoke')
  expect(Object.fromEntries(new URLSearchParams(String(revoke?.body)))).toEqual({ token: refresh, token_type_hint: 'refresh_token', client_id: 'app_vault_chrome' })
  expect(await worker.evaluate(async () => (await chrome.storage.local.get('workspaces')).workspaces)).toEqual({})
})

test('disconnecting while OpenBase.one is out of reach still forgets the workspace and says so', async ({ context, openPopup, platform }) => {
  await context.newPage()
  const popup = await openPopup()
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect(popup.getByRole('heading', { name: 'Unlock Vault' })).toBeVisible()
  await context.route('**/api/mcp/oauth/revoke', (route) => route.abort('internetdisconnected'))
  await popup.getByRole('button', { name: 'Settings' }).click()
  await popup.getByRole('button', { name: 'Disconnect' }).click()
  await popup.getByRole('alertdialog').getByRole('button', { name: 'Disconnect' }).click()
  await expect(popup.getByRole('heading', { name: 'Connect a workspace' })).toBeVisible()
  await expect(popup.getByText('Acme is disconnected in this browser. OpenBase.one could not be reached, so the connection may still be listed under Connected agents on the web. Disconnect it there too.')).toBeVisible()
  expect(platform.calls.some((c) => c.path === '/api/mcp/oauth/revoke')).toBe(false)
})

test('Open and fill waits for a form on an allowed redirect without filling the current tab', async ({ context, openPopup, platform }) => {
  const elsewhere = createServer((_, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(LOGIN_PAGE))
  await new Promise<void>((resolve) => elsewhere.listen(4792, resolve))
  const other = await context.newPage()
  await other.goto('http://localhost:4792/login')
  platform.setLoginPage((url) => {
    if (url.pathname === '/login') return new Response(null, { status: 302, headers: { location: '/late-login' } })
    if (url.pathname !== '/late-login') return null
    return new Response(`<!doctype html><body><script>setTimeout(() => {
      document.body.insertAdjacentHTML('beforeend', ${JSON.stringify(LOGIN_PAGE.match(/<form[\s\S]*?<\/form>/)?.[0] ?? '')})
    }, 350)</script></body>`, { headers: { 'content-type': 'text/html' } })
  })
  const popup = await openPopup()
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  await popup.getByLabel('Master password').fill(OWNER.password)
  await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
  await expect(popup.getByRole('heading', { name: 'All items' })).toBeVisible()
  await expect(popup.getByRole('heading', { name: /^For / })).toHaveCount(0)
  await popup.getByRole('button', { name: /Example login/ }).click()
  await expect(popup.getByRole('button', { name: 'Fill', exact: true })).toHaveCount(0)
  const website = popup.getByRole('link', { name: `${ORIGIN}/login` })
  await expect(website).toHaveAttribute('href', `${ORIGIN}/login`)
  await expect(website).toHaveAttribute('rel', 'noopener noreferrer')
  const opened = context.waitForEvent('page')
  await popup.getByRole('button', { name: 'Open and fill', exact: true }).click()
  const target = await opened
  await expect(target).toHaveURL(`${ORIGIN}/late-login`)
  await expect(target.locator('#user')).toHaveValue('ana@example.com')
  await expect(target.locator('#pass')).toHaveValue('correct horse battery')
  await expect(other.locator('#pass')).toHaveValue('')
  elsewhere.closeAllConnections()
  elsewhere.close()
})

test('Open and fill keeps the popup open when no sign-in form appears', async ({ context, openPopup, platform }) => {
  const page = await context.newPage()
  await page.goto('about:blank')
  platform.setLoginPage((url) => url.pathname === '/login'
    ? new Response('<!doctype html><h1>Account information</h1>', { headers: { 'content-type': 'text/html' } })
    : null)
  const popup = await openPopup()
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  await popup.getByLabel('Master password').fill(OWNER.password)
  await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
  await popup.getByRole('button', { name: /Example login/ }).first().click()
  await popup.getByRole('button', { name: 'Open and fill', exact: true }).click()
  await expect(popup.getByText('Vault couldn’t fill this sign-in. Switch to the site tab to sign in manually.')).toBeVisible({ timeout: 12_000 })
})

test('saved website links open without filling the page', async ({ context, openPopup }) => {
  const page = await context.newPage()
  await page.goto(`${ORIGIN}/forms/login.html`)
  const popup = await openPopup()
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  await popup.getByLabel('Master password').fill(OWNER.password)
  await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
  await popup.getByRole('button', { name: /Example login/ }).first().click()
  const opened = context.waitForEvent('page')
  await popup.getByRole('link', { name: `${ORIGIN}/login` }).click()
  const website = await opened
  await expect(website).toHaveURL(`${ORIGIN}/login`)
  await expect(website.locator('#user')).toHaveValue('')
  await expect(website.locator('#pass')).toHaveValue('')
})
