import { expect, test } from './fixtures'
import { ORIGIN } from './server'

test('the Vault field icon disappears when the field loses focus', async ({ context }) => {
  const page = await context.newPage()
  await page.goto(`${ORIGIN}/forms/login.html`)
  const field = page.locator('#user')
  const iconHost = page.locator('vault-for-chrome')
  await field.focus()
  await expect(iconHost).toHaveCount(1)
  await page.getByRole('button', { name: 'Sign in' }).focus()
  await expect(iconHost).toHaveCount(0)
  await field.focus()
  await expect(iconHost).toHaveCount(1)
})

test('the Vault field icon disappears when the focused form is removed', async ({ context }) => {
  const page = await context.newPage()
  await page.goto(`${ORIGIN}/forms/login.html`)
  const field = page.locator('#user')
  const iconHost = page.locator('vault-for-chrome')
  await field.focus()
  await expect(field).toBeFocused()
  await expect(iconHost).toHaveCount(1)
  await page.locator('#form').evaluate((form) => form.remove())
  await expect(iconHost).toHaveCount(0)
})

test('a focused username can open the menu after its password field appears', async ({ context }) => {
  const page = await context.newPage()
  await page.route(`${ORIGIN}/dynamic-login`, (route) => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><form><label>Username <input type="text"></label></form>',
  }))
  await page.goto(`${ORIGIN}/dynamic-login`)
  const user = page.getByLabel('Username')
  await user.focus()
  await expect(page.locator('vault-for-chrome')).toHaveCount(0)
  await page.locator('form').evaluate((form) => {
    const password = document.createElement('input')
    password.type = 'password'
    password.autocomplete = 'current-password'
    form.append(password)
  })
  await expect(user).toBeFocused()
  await expect(page.locator('vault-for-chrome')).toHaveCount(1)
  await user.press('ArrowDown')
  await expect.poll(() => page.frames().some((frame) => frame.url().includes('/menu.html#'))).toBe(true)
})

test('newsletter, meeting and payment controls do not show Vault sign-in affordances', async ({ context }) => {
  const page = await context.newPage()
  await page.goto(`${ORIGIN}/forms/non-auth.html`)
  for (const id of ['newsletter', 'meeting', 'card-code', 'card-pin']) {
    await page.locator(`#${id}`).click()
    await page.locator(`#${id}`).press('ArrowDown')
    await expect(page.locator('vault-for-chrome')).toHaveCount(0)
  }
})
