import { OWNER } from '../fixtures/platform'
import { capture, expect, offer, test } from './fixtures'
import { ORIGIN } from './server'

test('a standard keyboard form submission offers to save the login', async ({ context }) => {
  const page = await context.newPage()
  await page.goto(`${ORIGIN}/forms/signup.html`)
  await page.locator('#user').fill('keyboard@example.com')
  await page.locator('#pass').fill('fixture keyboard password')
  await page.locator('#confirm').fill('fixture keyboard password')
  await page.locator('#confirm').press('Enter')
  await expect.poll(() => !!offer(page)).toBe(true)
  await expect(offer(page)!.getByRole('heading', { name: 'Save login to Vault?' })).toBeVisible()
})

test('a same-origin sign-in redirect to the account page offers to save the login', async ({ context }) => {
  const page = await context.newPage()
  await page.route(`${ORIGIN}/sign-in-success`, (route) => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><h1>Account overview</h1>',
  }))
  await page.goto(`${ORIGIN}/forms/login.html`)
  await page.locator('form').evaluate((form, next) => {
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      location.assign(next)
    })
  }, `${ORIGIN}/sign-in-success`)
  await page.locator('#user').fill('browser-test@example.com')
  await page.locator('#pass').fill('synthetic sign-in password')
  await page.locator('#pass').press('Enter')
  await expect(page.getByRole('heading', { name: 'Account overview' })).toBeVisible()
  await expect.poll(() => !!offer(page)).toBe(true)
})

test('a sign-in that routes inside the same document offers to save the login', async ({ context }) => {
  const page = await context.newPage()
  await page.goto(`${ORIGIN}/forms/login.html`)
  await page.locator('form').evaluate((form) => {
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      const heading = document.createElement('h1')
      heading.textContent = 'Signed in'
      form.replaceWith(heading)
      history.pushState(null, '', '/account')
    })
  })
  await page.locator('#user').fill('browser-test@example.com')
  await page.locator('#pass').fill('synthetic sign-in password')
  await page.locator('#pass').press('Enter')
  await expect(page.getByRole('heading', { name: 'Signed in' })).toBeVisible()
  await expect.poll(() => !!offer(page)).toBe(true)
})

test('a sign-up offers the password typed after revealing the field', async ({ context }) => {
  const page = await context.newPage()
  await page.goto(`${ORIGIN}/forms/signup.html`)
  await page.locator('#user').fill('visible@example.com')
  const field = page.locator('#pass')
  await field.evaluate((input: HTMLInputElement) => { input.type = 'text' })
  await field.fill('synthetic visible password')
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect.poll(() => !!offer(page)).toBe(true)
  await expect(offer(page)!.getByRole('heading', { name: 'Save login to Vault?' })).toBeVisible()
})

test('edit the title and username before saving a new login', async ({ context, openPopup, platform }) => {
  const page = await context.newPage()
  const popup = await openPopup()
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  await popup.getByLabel('Master password').fill(OWNER.password)
  await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
  await expect(popup.getByRole('searchbox')).toBeVisible()
  await popup.close()
  await capture(page, 'captured@example.com')
  await expect.poll(() => !!offer(page)).toBe(true)
  const prompt = offer(page)!
  await prompt.getByRole('button', { name: 'Edit', exact: true }).click()
  await prompt.getByLabel('Title').fill('My edited login')
  await prompt.getByLabel('Username').fill('edited@example.com')
  const count = platform.items.length
  await prompt.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(() => platform.items.length).toBe(count + 1)
  await expect.poll(() => !!offer(page)).toBe(false)
  const again = await openPopup()
  const newItem = again.getByRole('button', { name: /My edited login/ }).first()
  await expect(newItem).toContainText('edited@example.com')
})

test('a locked save prompt points to the toolbar if Chrome cannot open the popup', async ({ context, worker }) => {
  await worker.evaluate(() => {
    chrome.action.openPopup = async () => { throw new Error('test popup unavailable') }
  })
  const page = await context.newPage()
  await capture(page, 'toolbar@example.com')
  await expect.poll(() => !!offer(page)).toBe(true)
  const prompt = offer(page)!
  await prompt.getByRole('button', { name: 'Unlock Vault', exact: true }).click()
  const error = prompt.getByRole('alert')
  await expect(error).toHaveText('Open Vault from the Chrome toolbar to unlock it.')
  await expect(error).toBeFocused()
})

test('Never for this site can be undone from Vault settings', async ({ context, openPopup, worker }) => {
  const page = await context.newPage()
  await capture(page, 'first@example.com')
  await expect.poll(() => !!offer(page)).toBe(true)
  await offer(page)!.getByRole('button', { name: 'Never for this site' }).click()
  await expect.poll(() => !!offer(page)).toBe(false)
  const saved = () => worker.evaluate(async () => (await chrome.storage.local.get('suppressedSaveOrigins')).suppressedSaveOrigins)
  await expect.poll(saved).toEqual([ORIGIN])

  const popup = await openPopup()
  await popup.getByRole('button', { name: 'Settings' }).click()
  await expect(popup.getByRole('heading', { name: 'Sites without save prompts' })).toBeVisible()
  await popup.getByRole('button', { name: `Allow save prompts for ${ORIGIN}` }).click()
  await expect.poll(saved).toEqual([])
  await popup.close()
  await capture(page, 'restored@example.com')
  await expect.poll(() => !!offer(page)).toBe(true)
})

test('a password-only form lets the user choose an existing site login to update', async ({ context, openPopup, platform }) => {
  const page = await context.newPage()
  const popup = await openPopup()
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  await popup.getByLabel('Master password').fill(OWNER.password)
  await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
  await popup.getByRole('button', { name: 'New item', exact: true }).click()
  await popup.getByLabel('Title').fill('Second test account')
  await popup.getByLabel('Username').fill('second@example.com')
  await popup.getByLabel('Password', { exact: true }).fill('fixture previous password')
  await popup.getByLabel('Website').fill(ORIGIN)
  await popup.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(popup.getByText('Item saved.')).toBeVisible()
  await popup.close()

  const { id: accountId, version: accountVersion } = platform.items.at(-1)!
  const count = platform.items.length
  await page.goto(`${ORIGIN}/forms/change-password.html`)
  await page.locator('form').evaluate((form) => form.addEventListener('submit', (event) => event.preventDefault()))
  await page.locator('#current').fill('fixture previous password')
  await page.locator('#pass').fill('fixture replacement password')
  await page.locator('#confirm').fill('fixture replacement password')
  await page.getByRole('button', { name: 'Change', exact: true }).click()
  await expect.poll(() => !!offer(page)).toBe(true)
  const prompt = offer(page)!
  const update = prompt.getByRole('button', { name: 'Update', exact: true })
  await expect(update).toBeDisabled()
  await prompt.getByRole('radio', { name: 'Second test account second@example.com' }).check()
  await update.click()
  await expect.poll(() => platform.items.find((item) => item.id === accountId)?.version).toBe(accountVersion + 1)
  expect(platform.items.length).toBe(count)
})


test('a single match still needs explicit selection and dismissal writes nothing', async ({ context, openPopup, platform }) => {
  const page = await context.newPage()
  const popup = await openPopup()
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  await popup.getByLabel('Master password').fill(OWNER.password)
  await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
  await expect(popup.getByRole('searchbox')).toBeVisible()
  await popup.close()
  const versions = platform.items.map(({ version }) => version)
  await capture(page, platform.login.username)
  await expect.poll(() => !!offer(page)).toBe(true)
  const prompt = offer(page)!
  const update = prompt.getByRole('button', { name: 'Update', exact: true })
  await expect(update).toBeDisabled()
  await prompt.getByRole('radio', { name: 'Example login ana@example.com' }).check()
  await expect(update).toBeEnabled()
  await prompt.getByRole('button', { name: 'Not now' }).click()
  await expect.poll(() => !!offer(page)).toBe(false)
  expect(platform.items.map(({ version }) => version)).toEqual(versions)
})

test.describe('Polish workspace', () => {
  test.use({ workspaceLocale: 'pl' })

  test('labels the save prompt and its containing frame in Polish', async ({ context, openPopup }) => {
    const popup = await openPopup()
    await popup.getByRole('button', { name: 'Connect', exact: true }).click()
    await expect(popup.getByRole('heading', { name: 'Odblokuj Vault' })).toBeVisible()
    await popup.close()
    const page = await context.newPage()
    await capture(page, 'localized@example.com')
    await expect.poll(() => !!offer(page)).toBe(true)
    const prompt = offer(page)!
    await expect(prompt.getByRole('dialog', { name: 'Zapisywanie w Vault' })).toBeVisible()
    await expect(prompt.locator('html')).toHaveAttribute('lang', 'pl')
    expect(await prompt.title()).toBe('Zapisywanie w Vault')
    const element = await prompt.frameElement()
    await expect.poll(() => element.getAttribute('title')).toBe('Zapisywanie w Vault')
    expect(await element.getAttribute('lang')).toBe('pl')
  })
})
