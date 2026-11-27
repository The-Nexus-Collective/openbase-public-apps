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

async function sheet(page: Page): Promise<Frame> {
  await expect.poll(() => page.frames().some((f) => f.url().includes('/passkey.html#'))).toBe(true)
  return page.frames().find((f) => f.url().includes('/passkey.html#'))!
}

test('a site creates a passkey in Vault and signs in with it', async ({ context, openPopup, platform }) => {
  const site = await context.newPage()
  await unlocked(openPopup)
  await site.goto(`${ORIGIN}/passkeys.html`)
  await site.getByRole('button', { name: 'Create passkey' }).click()
  const save = await sheet(site)
  await expect(save.getByRole('heading', { name: 'Save a passkey in Vault?' })).toBeVisible()
  await expect(save.getByText('ana@example.com on localhost')).toBeVisible()
  const before = platform.items.length
  await save.getByRole('button', { name: 'Save passkey' }).click()
  await expect(site.locator('#status')).toHaveText(`registered true webauthn.create ${ORIGIN} rk=true`)
  expect(platform.items.length).toBe(before + 1)
  await expect.poll(() => site.frames().some((f) => f.url().includes('/passkey.html#'))).toBe(false)

  await site.getByRole('button', { name: 'Sign in with passkey' }).click()
  const signIn = await sheet(site)
  await expect(signIn.getByRole('heading', { name: 'Sign in to localhost' })).toBeVisible()
  await signIn.getByRole('button', { name: /ana@example\.com/ }).click()
  await expect(site.locator('#status')).toHaveText('signed in as user-42 valid=true')
})

test('cancelling the sheet tells the site it was not allowed', async ({ context, openPopup }) => {
  const site = await context.newPage()
  await unlocked(openPopup)
  await site.goto(`${ORIGIN}/passkeys.html`)
  await site.getByRole('button', { name: 'Create passkey' }).click()
  await (await sheet(site)).getByRole('button', { name: 'Cancel' }).click()
  await expect(site.locator('#status')).toHaveText('failed NotAllowedError')
})
