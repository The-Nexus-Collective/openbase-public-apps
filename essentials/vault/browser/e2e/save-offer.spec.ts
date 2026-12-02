import type { Frame, Page } from '@playwright/test'
import { OWNER } from '../fixtures/platform'
import { expect, test } from './fixtures'
import { ORIGIN } from './server'

async function capture(page: Page, user: string) {
  await page.goto(`${ORIGIN}/forms/signup.html`)
  await page.locator('#user').fill(user)
  await page.locator('#pass').fill('fixture password')
  await page.locator('#confirm').fill('fixture password')
  await page.getByRole('button', { name: 'Create account' }).click()
}

function offer(page: Page): Frame | undefined {
  return page.frames().find((frame) => frame.url().includes('/offer.html#'))
}

test('edit the title and username before saving a new login', async ({ context, openPopup, platform }) => {
  const page = await context.newPage()
  const popup = await openPopup()
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  await popup.getByLabel('Master password').fill(OWNER.password)
  await popup.getByRole('button', { name: 'Unlock' }).click()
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
