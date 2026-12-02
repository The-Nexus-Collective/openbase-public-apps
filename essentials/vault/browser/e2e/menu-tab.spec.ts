import { expect, test } from './fixtures'
import { ORIGIN } from './server'

test('Tab and Shift+Tab dismiss the inline menu without trapping focus', async ({ context }) => {
  const page = await context.newPage()
  await page.goto(`${ORIGIN}/forms/login.html`)
  const user = page.locator('#user')
  const password = page.locator('#pass')
  const menuOpen = () => page.frames().some((frame) => frame.url().includes('/menu.html#'))

  await user.click()
  await expect.poll(menuOpen).toBe(true)
  await user.press('Tab')
  await expect(password).toBeFocused()
  await expect.poll(menuOpen).toBe(false)

  await password.click()
  await expect.poll(menuOpen).toBe(true)
  await password.press('Shift+Tab')
  await expect(user).toBeFocused()
  await expect.poll(menuOpen).toBe(false)
})
