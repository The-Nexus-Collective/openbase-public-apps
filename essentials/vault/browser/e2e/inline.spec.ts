import type { Frame, Page } from '@playwright/test'
import { OWNER } from '../fixtures/platform'
import { expect, test } from './fixtures'
import { ORIGIN } from './server'

async function unlocked(openPopup: () => Promise<Page>): Promise<void> {
  const popup = await openPopup()
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  await popup.getByLabel('Master password').fill(OWNER.password)
  await popup.getByRole('button', { name: 'Unlock' }).click()
  await expect(popup.getByRole('searchbox', { name: 'Search all vaults' })).toBeVisible()
  await popup.close()
}

async function frameOf(page: Page, name: 'menu.html' | 'offer.html'): Promise<Frame> {
  await expect.poll(() => page.frames().some((f) => f.url().includes(`/${name}#`))).toBe(true)
  return page.frames().find((f) => f.url().includes(`/${name}#`))!
}

test('the inline menu fills the login for this site into the form', async ({ context, openPopup }) => {
  const site = await context.newPage()
  await unlocked(openPopup)
  await site.goto(`${ORIGIN}/forms/login.html`)
  await site.locator('#user').click()
  const menu = await frameOf(site, 'menu.html')
  await expect(menu.getByText('For localhost', { exact: true })).toBeVisible()
  await expect(menu.getByRole('button', { name: /Bank/ })).toHaveCount(0)
  await menu.getByRole('button', { name: /Example login/ }).click()
  await expect(site.locator('#user')).toHaveValue('ana@example.com')
  await expect(site.locator('#pass')).toHaveValue('correct horse battery')
  await expect.poll(() => site.frames().some((f) => f.url().includes('/menu.html#'))).toBe(false)
})

test('a sign-up gets a generated password, and Vault offers to save the new login', async ({ context, openPopup, platform }) => {
  const site = await context.newPage()
  await unlocked(openPopup)
  await site.goto(`${ORIGIN}/forms/signup.html`)
  await site.locator('#user').fill('new@example.com')
  await site.locator('#pass').click()
  const menu = await frameOf(site, 'menu.html')
  await menu.getByRole('button', { name: /Use a generated password/ }).click()
  await expect(site.locator('#pass')).not.toHaveValue('')
  const generated = await site.locator('#pass').inputValue()
  await expect(site.locator('#confirm')).toHaveValue(generated)
  expect(generated).toHaveLength(20)

  const before = platform.items.length
  await site.getByRole('button', { name: 'Create account' }).click()
  const offer = await frameOf(site, 'offer.html')
  await expect(offer.getByRole('heading', { name: 'Save login to Vault?' })).toBeVisible()
  await expect(offer.getByText('new@example.com on localhost:4791')).toBeVisible()
  await offer.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(() => platform.items.length).toBe(before + 1)
  expect(JSON.stringify(platform.items)).not.toContain(generated)
  await expect.poll(() => site.frames().some((f) => f.url().includes('/offer.html#'))).toBe(false)
})
