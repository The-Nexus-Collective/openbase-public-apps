import type { Page } from '@playwright/test'
import { OWNER } from '../fixtures/platform'
import { expect, test } from './fixtures'
import { ORIGIN } from './server'

async function unlock(openPopup: () => Promise<Page>): Promise<void> {
  const popup = await openPopup()
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  await popup.getByLabel('Master password').fill(OWNER.password)
  await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
  await expect(popup.getByRole('searchbox')).toBeVisible()
  await popup.close()
}

test('the Vault field icon and fill menu work in a native modal', async ({ context, openPopup }) => {
  const page = await context.newPage()
  await unlock(openPopup)
  await page.goto(`${ORIGIN}/forms/login.html`)
  await page.locator('form').evaluate((form) => {
    const dialog = document.createElement('dialog')
    form.before(dialog)
    dialog.append(form)
    dialog.showModal()
  })
  const field = page.locator('#user')
  await field.focus()
  await expect(page.locator('dialog vault-for-chrome')).toHaveCount(1)
  const box = (await field.boundingBox())!
  await page.mouse.click(box.x + box.width - 15, box.y + box.height / 2)
  await expect.poll(() => page.frames().some((frame) => frame.url().includes('/menu.html#'))).toBe(true)
  const menu = page.frames().find((frame) => frame.url().includes('/menu.html#'))!
  await menu.getByRole('button', { name: /Example login/ }).click()
  await expect(field).toHaveValue('ana@example.com')
})

test('a save offer inside a native modal remains clickable after the modal closes', async ({ context }) => {
  const page = await context.newPage()
  await page.goto(`${ORIGIN}/forms/signup.html`)
  await page.locator('form').evaluate((form) => {
    const dialog = document.createElement('dialog')
    form.before(dialog)
    dialog.append(form)
    form.addEventListener('submit', (event) => event.preventDefault())
    dialog.showModal()
  })
  await page.locator('#user').fill('modal@example.com')
  await page.locator('#pass').fill('synthetic modal password')
  await page.locator('#confirm').fill('synthetic modal password')
  await page.getByRole('button', { name: 'Create account' }).click()
  const offer = () => page.frames().find((frame) => frame.url().includes('/offer.html#'))
  await expect.poll(() => !!offer()).toBe(true)
  await expect(page.locator('dialog vault-for-chrome')).toHaveCount(1)
  await expect(offer()!.locator('.guard')).not.toHaveAttribute('inert')
  await page.locator('dialog').evaluate((dialog: HTMLDialogElement) => dialog.close())
  await expect(page.locator('dialog vault-for-chrome')).toHaveCount(0)
  await expect.poll(() => !!offer()).toBe(true)
  await offer()!.getByRole('button', { name: 'Not now' }).click()
  await expect.poll(() => !!offer()).toBe(false)
})

test('the passkey sheet can be canceled inside a native modal', async ({ context, openPopup }) => {
  const page = await context.newPage()
  await unlock(openPopup)
  await page.goto(`${ORIGIN}/passkeys.html`)
  const trigger = page.getByRole('button', { name: 'Create passkey' })
  await trigger.evaluate((button) => {
    const dialog = document.createElement('dialog')
    button.before(dialog)
    dialog.append(button)
    dialog.showModal()
  })
  await trigger.click()
  const sheet = () => page.frames().find((frame) => frame.url().includes('/passkey.html#'))
  await expect.poll(() => !!sheet()).toBe(true)
  await expect(page.locator('dialog vault-for-chrome')).toHaveCount(1)
  await sheet()!.getByRole('button', { name: 'Cancel' }).click()
  await expect.poll(() => !!sheet()).toBe(false)
})
