import { OWNER } from '../fixtures/platform'
import { translator } from '../src/strings'
import { expect, test } from './fixtures'
import { ORIGIN } from './server'

test('a saved item uses a transient confirmation and the detail header uses its letter', async ({ openPopup }) => {
  const popup = await openPopup()
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  await popup.getByLabel('Master password').fill(OWNER.password)
  await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
  await popup.getByRole('button', { name: 'New item', exact: true }).click()
  await popup.getByRole('combobox', { name: 'What kind of item?' }).selectOption('note')
  await popup.getByLabel('Title').fill('Fixture checklist')
  await popup.getByLabel('Notes').fill('A synthetic note')
  await popup.getByRole('button', { name: 'Save', exact: true }).click()
  const confirmation = popup.locator('.copy-toast').getByText('Item saved.')
  await expect(confirmation).toBeVisible()
  await expect(confirmation).toBeHidden({ timeout: 6000 })
  await popup.getByRole('button', { name: /Fixture checklist/ }).click()
  const header = popup.getByRole('heading', { name: 'Fixture checklist' }).locator('..').locator('..')
  await expect(header.locator('.item-avatar')).toHaveText('F')
})

test.describe('German save prompt', () => {
  test.use({ workspaceLocale: 'de-DE' })

  test('keeps the save actions in one row and follows a light page', async ({ context, openPopup }) => {
    const { t } = translator('de')
    const popup = await openPopup()
    await popup.getByRole('button', { name: 'Connect', exact: true }).click()
    await popup.getByLabel(t('masterPassword')).fill(OWNER.password)
    await popup.getByRole('button', { name: t('unlock'), exact: true }).click()
    await expect(popup.getByRole('searchbox')).toBeVisible()
    await popup.close()
    const page = await context.newPage()
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.goto(`${ORIGIN}/forms/signup.html`)
    await page.addStyleTag({ content: ':root { color-scheme: light; }' })
    await page.locator('#user').fill('layout-fixture@example.com')
    await page.locator('#pass').fill('synthetic form input')
    await page.locator('#confirm').fill('synthetic form input')
    await page.getByRole('button', { name: 'Create account' }).click()
    await expect.poll(() => page.frames().some((frame) => frame.url().includes('/offer.html#'))).toBe(true)
    const offer = page.frames().find((frame) => frame.url().includes('/offer.html#'))!
    await expect(offer.getByRole('heading', { name: t('offerSaveTitle') })).toBeVisible()
    await expect(offer.getByText('layout-fixture@example.com auf localhost', { exact: true })).toBeVisible()
    await expect(offer.getByRole('button', { name: t('offerSave'), exact: true })).toBeVisible()
    const centers = await offer.locator('.actions button').evaluateAll((buttons) => buttons.map((button) => {
      const box = button.getBoundingClientRect()
      return box.y + box.height / 2
    }))
    expect(centers).toHaveLength(3)
    expect(Math.max(...centers) - Math.min(...centers)).toBeLessThan(2)
    await expect.poll(() => offer.locator('body').evaluate((body) => getComputedStyle(body).backgroundColor)).toBe('rgb(255, 255, 255)')
    await offer.getByRole('button', { name: t('notNow'), exact: true }).click()
    await page.emulateMedia({ colorScheme: 'light' })
    await page.route((url) => url.origin === ORIGIN && url.pathname === '/register', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html><style>:root{color-scheme:dark}</style><p>Fixture account created.</p>' }),
    )
    await page.goto(`${ORIGIN}/forms/signup.html`)
    await page.addStyleTag({ content: ':root { color-scheme: dark; }' })
    await page.locator('#user').fill('dark-layout-fixture@example.com')
    await page.locator('#pass').fill('synthetic form input')
    await page.locator('#confirm').fill('synthetic form input')
    await page.getByRole('button', { name: 'Create account' }).click()
    await expect.poll(() => page.frames().some((frame) => frame.url().includes('/offer.html#'))).toBe(true)
    const darkOffer = page.frames().find((frame) => frame.url().includes('/offer.html#'))!
    await expect(darkOffer.getByRole('heading', { name: t('offerSaveTitle') })).toBeVisible()
    await expect.poll(() => darkOffer.locator('body').evaluate((body) => getComputedStyle(body).backgroundColor)).toBe('rgb(33, 33, 33)')
  })
})
