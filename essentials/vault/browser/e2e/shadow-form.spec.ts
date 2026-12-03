import type { Page } from '@playwright/test'
import { OWNER } from '../fixtures/platform'
import { expect, test } from './fixtures'
import { ORIGIN } from './server'

async function openForm(page: Page, name: string) {
  await page.goto(`${ORIGIN}/forms/${name}.html`)
  await page.locator('form').evaluate((form) => {
    const host = document.createElement('section')
    host.id = 'component'
    form.before(host)
    const outer = host.attachShadow({ mode: 'open' })
    const child = document.createElement('section')
    outer.append(child)
    child.attachShadow({ mode: 'open' }).append(form)
    form.addEventListener('submit', (event) => event.preventDefault())
  })
}

async function unlock(popup: Page) {
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  await popup.getByLabel('Master password').fill(OWNER.password)
  await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
  await expect(popup.getByRole('searchbox')).toBeVisible()
}

test('the icon and inline menu fill the focused open-component form', async ({ context, openPopup }) => {
  const page = await context.newPage()
  const popup = await openPopup()
  await unlock(popup)
  await popup.close()
  await openForm(page, 'login')
  const field = page.locator('#component #user')
  await field.focus()
  await expect(page.locator('vault-for-chrome')).toHaveCount(1)
  await field.press('ArrowDown')
  await expect.poll(() => page.frames().some((frame) => frame.url().includes('/menu.html#'))).toBe(true)
  const menu = page.frames().find((frame) => frame.url().includes('/menu.html#'))!
  await menu.getByRole('button', { name: /Example login/ }).click()
  await expect(field).toHaveValue('ana@example.com')
  await expect(page.locator('#component #pass')).toHaveValue('correct horse battery')
})

test('the popup Fill action fills the login in an open component', async ({ context, openPopup }) => {
  const page = await context.newPage()
  await openForm(page, 'login')
  const popup = await openPopup()
  await unlock(popup)
  const row = popup.getByRole('listitem').filter({ has: popup.getByRole('button', { name: /Example login/ }) }).first()
  const closed = popup.waitForEvent('close')
  await row.getByRole('button', { name: 'Fill', exact: true }).click()
  await closed
  await expect(page.locator('#component #user')).toHaveValue('ana@example.com')
  await expect(page.locator('#component #pass')).toHaveValue('correct horse battery')
})

test('native form submission from an open component can offer to save', async ({ context }) => {
  const page = await context.newPage()
  await openForm(page, 'signup')
  await page.locator('#component #user').fill('component@example.com')
  await page.locator('#component #pass').fill('synthetic component password')
  await page.locator('#component #confirm').fill('synthetic component password')
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect.poll(() => page.frames().some((frame) => frame.url().includes('/offer.html#'))).toBe(true)
  const offer = page.frames().find((frame) => frame.url().includes('/offer.html#'))!
  await expect(offer.getByRole('heading', { name: 'Save login to Vault?' })).toBeVisible()
})
