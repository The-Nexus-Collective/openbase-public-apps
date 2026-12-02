import { OWNER } from '../fixtures/platform'
import { expect, test } from './fixtures'
import { ORIGIN } from './server'

test('shows only one prompt while a login offer and passkey prompt are pending', async ({ context, openPopup }) => {
  const site = await context.newPage()
  const popup = await openPopup()
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  await popup.getByLabel('Master password').fill(OWNER.password)
  await popup.getByRole('button', { name: 'Unlock' }).click()
  await expect(popup.getByRole('searchbox', { name: 'Search all vaults' })).toBeVisible()
  await popup.close()
  await site.goto(`${ORIGIN}/passkeys.html`)
  await site.getByLabel('Email').fill('new@example.com')
  await site.getByLabel('Password').fill('fixture password')
  await site.getByRole('button', { name: 'Create account' }).click()
  await expect.poll(() => site.frames().some((f) => f.url().includes('/offer.html#'))).toBe(true)
  const offer = site.frames().find((f) => f.url().includes('/offer.html#'))!
  const offerHeading = offer.getByRole('heading', { name: 'Save login to Vault?' })
  await expect(offerHeading).toBeInViewport()
  await expect.poll(() => offer.locator('.actions').evaluate((actions) => innerHeight - actions.getBoundingClientRect().bottom)).toBeCloseTo(11, 0)
  await expect(offer.locator('.guard')).not.toHaveAttribute('inert')

  await site.getByRole('button', { name: 'Create passkey' }).click()
  await expect.poll(() => site.frames().some((f) => f.url().includes('/passkey.html#'))).toBe(true)
  const passkey = site.frames().find((f) => f.url().includes('/passkey.html#'))!
  await expect(passkey.getByRole('heading', { name: 'Save a passkey in Vault?' })).toBeVisible()
  await expect(offerHeading).not.toBeInViewport()
  await expect.poll(() => passkey.locator('.actions').evaluate((actions) => innerHeight - actions.getBoundingClientRect().bottom)).toBeCloseTo(11, 0)
  await expect(offer.locator('.guard')).toHaveAttribute('inert', '')

  await passkey.getByRole('button', { name: 'Cancel' }).click()
  await expect(offerHeading).toBeInViewport()
})
