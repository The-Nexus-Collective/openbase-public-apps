import type { Frame, Page } from '@playwright/test'
import { OWNER } from '../fixtures/platform'
import { translator } from '../src/strings'
import { expect, test } from './fixtures'
import { ORIGIN } from './server'

async function unlocked(openPopup: () => Promise<Page>, locale = 'en'): Promise<void> {
  const { t } = translator(locale)
  const popup = await openPopup()
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  await popup.getByLabel(t('masterPassword')).fill(OWNER.password)
  await popup.getByRole('button', { name: t('unlock'), exact: true }).click()
  await expect(popup.getByRole('searchbox', { name: t('searchAll') })).toBeVisible()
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
  await expect(signIn.locator('.actions').getByRole('button')).toHaveText(['Cancel', 'Use another device'])
  await signIn.getByRole('button', { name: /ana@example\.com/ }).click()
  await expect(site.locator('#status')).toHaveText('signed in as user-42 valid=true')
})

test('confirms the saved destination only while Vault is unlocked', async ({ context, openPopup }) => {
  const site = await context.newPage()
  await unlocked(openPopup)
  await site.goto(`${ORIGIN}/passkeys.html`)
  await site.getByRole('button', { name: 'Create passkey' }).click()
  const save = await sheet(site)
  await expect(save.getByRole('combobox', { name: 'Save to' })).toHaveValue(/vault:/)
  await save.getByRole('button', { name: 'Save passkey' }).click()
  await expect(site.locator('#status')).toContainText('registered true')
  const popup = await openPopup()
  await expect(popup.getByText('Passkey saved in Personal · Acme')).toBeVisible()
  await popup.getByRole('button', { name: 'Lock', exact: true }).click()
  await expect(popup.getByText('Passkey saved in Personal · Acme')).toHaveCount(0)
})

test('cancelling the sheet tells the site it was not allowed', async ({ context, openPopup }) => {
  const site = await context.newPage()
  await unlocked(openPopup)
  await site.goto(`${ORIGIN}/passkeys.html`)
  await site.getByRole('button', { name: 'Create passkey' }).click()
  await (await sheet(site)).getByRole('button', { name: 'Cancel' }).click()
  await expect(site.locator('#status')).toHaveText('failed NotAllowedError')
})

for (const locale of ['en', 'de', 'pl', 'nb']) {
  test.describe(locale, () => {
    test.use({ workspaceLocale: locale })

    test('keeps every passkey save action in view', async ({ context, openPopup }) => {
      const { t } = translator(locale)
      await unlocked(openPopup, locale)
      const site = await context.newPage()
      await site.goto(`${ORIGIN}/passkeys.html`)
      await site.getByRole('button', { name: 'Create passkey' }).click()
      const save = await sheet(site)
      await expect(save.getByRole('heading', { name: t('passkeySaveTitle') })).toBeVisible()
      const order = [t('cancel'), t('passkeyOtherDevice'), t('passkeySave')]
      await expect(save.locator('.actions').getByRole('button')).toHaveText(order)
      for (const name of order) {
        await expect(save.getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 })
      }
    })
  })
}
