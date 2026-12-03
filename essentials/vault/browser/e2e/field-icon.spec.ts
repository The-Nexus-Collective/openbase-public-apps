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

test('newsletter, meeting and payment controls do not show Vault sign-in affordances', async ({ context }) => {
  const page = await context.newPage()
  await page.goto(`${ORIGIN}/forms/non-auth.html`)
  for (const id of ['newsletter', 'meeting', 'card-code', 'card-pin']) {
    await page.locator(`#${id}`).click()
    await page.locator(`#${id}`).press('ArrowDown')
    await expect(page.locator('vault-for-chrome')).toHaveCount(0)
  }
})
