import { expect, test } from './fixtures'
import { ORIGIN } from './server'

test('offers toolbar unlock when Chrome has no openPopup API', async ({ context, worker }) => {
  await worker.evaluate(() => {
    Object.defineProperty(chrome.action, 'openPopup', { value: undefined })
  })
  const page = await context.newPage()
  await page.goto(`${ORIGIN}/forms/signup.html`)
  await page.locator('#user').fill('toolbar@example.com')
  await page.locator('#pass').fill('synthetic toolbar password')
  await page.locator('#confirm').fill('synthetic toolbar password')
  await page.getByRole('button', { name: 'Create account' }).click()
  const prompt = () => page.frames().find((frame) => frame.url().includes('/offer.html#'))
  await expect.poll(() => !!prompt()).toBe(true)
  await prompt()!.getByRole('button', { name: 'Unlock Vault', exact: true }).click()
  await expect(prompt()!.getByText('Open Vault from the Chrome toolbar to unlock it.')).toBeVisible()
})
