import type { Frame, Page } from '@playwright/test'
import { OWNER } from '../fixtures/platform'
import { expect, test } from './fixtures'
import { ORIGIN } from './server'

async function expectVaultIcon(surface: Page | Frame): Promise<void> {
  const icon = surface.locator('img.vault-brand-icon')
  await expect(icon).toBeVisible()
  await expect.poll(() => icon.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(48)
}

test('shows only one prompt while a login offer and passkey prompt are pending', async ({ context, openPopup }) => {
  const site = await context.newPage()
  const popup = await openPopup()
  await expectVaultIcon(popup)
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect(popup.getByLabel('Master password')).toBeVisible()
  await expectVaultIcon(popup)
  await popup.getByLabel('Master password').fill(OWNER.password)
  await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
  await expect(popup.getByRole('searchbox', { name: 'Search all vaults' })).toBeVisible()
  await expectVaultIcon(popup)
  await popup.close()
  await site.goto(`${ORIGIN}/passkeys.html`)
  await site.getByLabel('Email').fill('new@example.com')
  await site.getByLabel('Password').fill('fixture password')
  await site.getByRole('button', { name: 'Create account' }).click()
  await expect.poll(() => site.frames().some((f) => f.url().includes('/offer.html#'))).toBe(true)
  const offer = site.frames().find((f) => f.url().includes('/offer.html#'))!
  await expectVaultIcon(offer)
  await expect(offer.locator('.actions').getByRole('button')).toHaveText(['Never for this site', 'Not now', 'Save'])
  const offerHeading = offer.getByRole('heading', { name: 'Save login to Vault?' })
  await expect(offerHeading).toBeInViewport()
  await expect.poll(() => offer.locator('.actions').evaluate((actions) => Math.abs(innerHeight - actions.getBoundingClientRect().bottom - 11))).toBeLessThan(1.01)
  await expect(offer.locator('.guard')).not.toHaveAttribute('inert')

  await site.getByRole('button', { name: 'Create passkey' }).click()
  await expect.poll(() => site.frames().some((f) => f.url().includes('/passkey.html#'))).toBe(true)
  const passkey = site.frames().find((f) => f.url().includes('/passkey.html#'))!
  await expect(passkey.getByRole('heading', { name: 'Save a passkey in Vault?' })).toBeVisible()
  await expectVaultIcon(passkey)
  await expect(offerHeading).not.toBeInViewport()
  await expect.poll(() => passkey.locator('.actions').evaluate((actions) => innerHeight - actions.getBoundingClientRect().bottom)).toBeCloseTo(11, 0)
  await expect(offer.locator('.guard')).toHaveAttribute('inert', '')

  await passkey.getByRole('button', { name: 'Cancel' }).click()
  await expect(offerHeading).toBeInViewport()
})

test('shows the packaged Vault icon in the inline menu', async ({ context }) => {
  const site = await context.newPage()
  await site.goto(`${ORIGIN}/forms/login.html`)
  await site.locator('#user').press('ArrowDown')
  await expect.poll(() => site.frames().some((frame) => frame.url().includes('/menu.html#'))).toBe(true)
  const menu = site.frames().find((frame) => frame.url().includes('/menu.html#'))!
  await expectVaultIcon(menu)
})
