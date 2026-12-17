import type { Page, Worker } from '@playwright/test'
import { OWNER } from '../fixtures/platform'
import { fakeMac } from './fake-mac'
import { expect, test } from './fixtures'
import { ORIGIN } from './server'

async function begin(page: Page, worker: Worker, openPopup: () => Promise<Page>) {
  await page.goto(`${ORIGIN}/forms/login.html`)
  const setup = await openPopup()
  await setup.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect(setup.getByLabel('Master password')).toBeVisible()
  await setup.close()
  await page.bringToFront()
  await page.locator('#user').click()
  const currentMenu = () => page.frames().find((frame) => frame.url().includes('/menu.html#'))
  await expect.poll(() => !!currentMenu()).toBe(true)
  const menu = currentMenu()!
  const originalMenuUrl = menu.url()
  const opening = page.context().waitForEvent('page', (p) => p.url().includes('/popup.html#inline-unlock='))
  await menu.getByRole('button', { name: 'Unlock Vault', exact: true }).click()
  const popup = await opening
  return { popup, originalMenuUrl }
}

for (const outcome of ['cancelled', 'expired'] as const) {
  test(`a ${outcome} Mac request cannot resume or fill the original field`, async ({ context, openPopup, worker }) => {
    await fakeMac(worker, outcome)
    const page = await context.newPage()
    const { popup, originalMenuUrl } = await begin(page, worker, openPopup)
    await popup.getByRole('button', { name: 'Unlock with Vault for Mac' }).click()
    await expect(popup.getByText(outcome === 'cancelled' ? /Mac unlock request was cancelled/ : /Mac unlock request expired/)).toBeVisible()
    await expect(popup.getByLabel('Master password')).toBeEnabled()
    expect(await worker.evaluate(async () => Object.keys((await chrome.storage.session.get('unlocked')).unlocked ?? {}))).toEqual([])
    expect(page.frames().filter((frame) => frame.url().includes('/menu.html#') && frame.url() !== originalMenuUrl)).toHaveLength(0)
    await expect(page.locator('#user')).toHaveValue('')
    await expect(page.locator('#pass')).toHaveValue('')
  })
}

for (const method of ['password', 'Mac'] as const) {
  test(`field-initiated ${method} unlock returns to suggestions without filling even one match`, async ({ context, openPopup, worker }) => {
    if (method === 'Mac') await fakeMac(worker, 'approved')
    const page = await context.newPage()
    const { popup, originalMenuUrl } = await begin(page, worker, openPopup)
    if (method === 'Mac') {
      await popup.getByRole('button', { name: 'Unlock with Vault for Mac' }).click()
    } else {
      await popup.getByLabel('Master password').fill(OWNER.password)
      await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
    }
    const reopened = () => page.frames().find((frame) => frame.url().includes('/menu.html#') && frame.url() !== originalMenuUrl)
    await expect.poll(() => !!reopened()).toBe(true)
    const suggestion = reopened()!.getByRole('button', { name: /Example login/ }).first()
    await expect(suggestion).toBeVisible()
    await expect(page.locator('#user')).toBeFocused()
    await expect(page.locator('#user')).toHaveValue('')
    await expect(page.locator('#pass')).toHaveValue('')
    await suggestion.click()
    await expect(page.locator('#user')).toHaveValue('ana@example.com')
    const regular = await openPopup()
    await expect(regular.getByRole('searchbox')).toBeVisible()
  })
}

test('replacing the originating input while unlocking does not resume against its replacement', async ({ context, openPopup, worker }) => {
  const page = await context.newPage()
  const { popup, originalMenuUrl } = await begin(page, worker, openPopup)
  await page.locator('#user').evaluate((field) => {
    field.replaceWith(field.cloneNode(true))
  })
  await popup.getByLabel('Master password').fill(OWNER.password)
  await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
  await expect.poll(() => worker.evaluate(async () => Object.keys((await chrome.storage.session.get('unlocked')).unlocked ?? {}))).toContain('acme')
  expect(page.frames().filter((frame) => frame.url().includes('/menu.html#') && frame.url() !== originalMenuUrl)).toHaveLength(0)
  await expect(page.locator('input[type=password]').first()).toHaveValue('')
})

test('a failed password attempt never turns the field menu into a suggestion list', async ({ context, openPopup, worker }) => {
  const page = await context.newPage()
  const { popup, originalMenuUrl } = await begin(page, worker, openPopup)
  await popup.getByLabel('Master password').fill('incorrect fixture password')
  await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
  await expect(popup.getByText('That password is not right. Try again.', { exact: true })).toBeVisible()
  expect(page.frames().filter((frame) => frame.url().includes('/menu.html#') && frame.url() !== originalMenuUrl)).toHaveLength(0)
  await expect(page.locator('#user')).toHaveValue('')
  await expect(page.locator('#pass')).toHaveValue('')
})

test.describe('form without a matching credential', () => {
  test.use({ siteUrl: 'https://other.example/sign-in' })
  test('returns to a clear inline empty state', async ({ context, openPopup, worker }) => {
    const page = await context.newPage()
    const { popup, originalMenuUrl } = await begin(page, worker, openPopup)
    await popup.getByLabel('Master password').fill(OWNER.password)
    await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
    const reopened = () => page.frames().find((frame) => frame.url().includes('/menu.html#') && frame.url() !== originalMenuUrl)
    await expect.poll(() => !!reopened()).toBe(true)
    await expect(reopened()!.getByText(/No.*localhost/i)).toBeVisible()
    await expect(page.locator('#user')).toHaveValue('')
  })
})
