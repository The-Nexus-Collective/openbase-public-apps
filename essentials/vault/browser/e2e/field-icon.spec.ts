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
