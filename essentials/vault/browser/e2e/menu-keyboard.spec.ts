import { OWNER } from '../fixtures/platform'
import { expect, test } from './fixtures'
import { ORIGIN } from './server'

test('keyboard navigation moves through Vault options, escapes and fills with Enter', async ({ context, openPopup, platform }) => {
  const page = await context.newPage()
  const popup = await openPopup()
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  await popup.getByLabel('Master password').fill(OWNER.password)
  await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
  await expect(popup.getByRole('searchbox', { name: 'Search all vaults' })).toBeVisible()
  await popup.close()

  await page.goto(`${ORIGIN}/forms/signup.html`)
  await page.locator('#user').fill('new@example.com')
  await page.locator('#pass').fill('fixture password')
  await page.locator('#confirm').fill('fixture password')
  const before = platform.items.length
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect.poll(() => page.frames().some((f) => f.url().includes('/offer.html#'))).toBe(true)
  const offer = page.frames().find((f) => f.url().includes('/offer.html#'))!
  await offer.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(() => platform.items.length).toBe(before + 1)

  await page.goto(`${ORIGIN}/forms/login.html`)
  const user = page.locator('#user')
  const getMenu = () => page.frames().find((f) => f.url().includes('/menu.html#'))
  await user.press('ArrowDown')
  await expect.poll(() => !!getMenu()).toBe(true)
  const options = getMenu()!.locator('button[data-choice]')
  await expect(options).toHaveCount(2)
  await expect(options.first()).toBeFocused()
  const footer = getMenu()!.getByRole('button', { name: 'Open Vault' })
  await expect.poll(() => footer.evaluate((last) => Math.abs(innerHeight - last.getBoundingClientRect().bottom - 11))).toBeLessThan(1.01)
  await page.keyboard.press('ArrowDown')
  await expect(options.nth(1)).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(options.first()).toBeFocused()
  await page.keyboard.press('Escape')
  await expect.poll(() => !!getMenu()).toBe(false)
  await expect(user).toBeFocused()

  await user.press('ArrowDown')
  await expect.poll(() => !!getMenu()).toBe(true)
  const reopened = getMenu()!.locator('button[data-choice]')
  await expect(reopened.first()).toBeFocused()
  if (!(await reopened.first().innerText()).includes('Example login')) {
    await page.keyboard.press('ArrowDown')
  }
  await expect(getMenu()!.getByRole('button', { name: /Example login/ })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(user).toHaveValue('ana@example.com')
  await expect(page.locator('#pass')).toHaveValue('correct horse battery')
  await expect.poll(() => !!getMenu()).toBe(false)
})
