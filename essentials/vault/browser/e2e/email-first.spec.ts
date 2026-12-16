import { OWNER } from '../fixtures/platform'
import { expect, test } from './fixtures'
import { ORIGIN } from './server'

test('offers inline fill on an email-first sign-in without a password field', async ({ context, openPopup }) => {
  const page = await context.newPage()
  const popup = await openPopup()
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  await popup.getByLabel('Master password').fill(OWNER.password)
  await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
  await expect(popup.getByRole('searchbox', { name: 'Search all vaults' })).toBeVisible()
  await popup.close()

  await page.goto(`${ORIGIN}/forms/email-first.html`)
  await page.locator('#contact-email').focus()
  await expect(page.locator('vault-for-chrome')).toHaveCount(0)

  const email = page.locator('#user')
  await email.focus()
  await expect(page.locator('vault-for-chrome')).toHaveCount(1)
  await email.click()
  const menuOpen = () => page.frames().some((f) => f.url().includes('/menu.html#'))
  await expect.poll(menuOpen).toBe(true)
  const menu = page.frames().find((f) => f.url().includes('/menu.html#'))!
  await menu.getByRole('button', { name: /Example login/ }).click()
  await expect(email).toHaveValue('ana@example.com')
  await expect(page.locator('#contact-email')).toHaveValue('')
  await expect.poll(menuOpen).toBe(false)
})
