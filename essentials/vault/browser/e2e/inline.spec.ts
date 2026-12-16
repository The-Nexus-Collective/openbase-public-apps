import type { Frame, Page } from '@playwright/test'
import { OWNER } from '../fixtures/platform'
import { expect, test } from './fixtures'
import { ORIGIN } from './server'

async function unlocked(openPopup: () => Promise<Page>): Promise<void> {
  const popup = await openPopup()
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  await popup.getByLabel('Master password').fill(OWNER.password)
  await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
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
  const login = menu.getByRole('button', { name: /Example login/ })
  await expect(login.locator('.item-avatar')).toHaveText('E')
  await expect(login.locator('.row-subtitle.muted')).toHaveText('ana@example.com')
  await login.click()
  await expect(site.locator('#user')).toHaveValue('ana@example.com')
  await expect(site.locator('#pass')).toHaveValue('correct horse battery')
  await expect.poll(() => site.frames().some((f) => f.url().includes('/menu.html#'))).toBe(false)
})

test('a code from the inline menu fills the labeled digit boxes separately', async ({ context, openPopup }) => {
  const page = await context.newPage()
  await unlocked(openPopup)
  await page.goto(`${ORIGIN}/forms/split-otp.html`)
  const field = page.getByRole('textbox', { name: 'Digit 4' })
  await field.focus()
  await expect(page.locator('vault-for-chrome')).toHaveCount(1)
  await field.press('ArrowDown')
  const menu = await frameOf(page, 'menu.html')
  await menu.getByRole('button', { name: /Example login/ }).click()
  const digits = await page.locator('fieldset input').evaluateAll((fields) => fields.map((field) => (field as HTMLInputElement).value))
  expect(digits).toHaveLength(6)
  expect(digits.every((digit) => /^[0-9]$/.test(digit))).toBe(true)
  await expect(page.getByRole('textbox', { name: 'Reference' })).toHaveValue('')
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
  await expect(offer.getByText('new@example.com on localhost')).toBeVisible()
  await offer.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(() => platform.items.length).toBe(before + 1)
  expect(JSON.stringify(platform.items)).not.toContain(generated)
  await expect.poll(() => site.frames().some((f) => f.url().includes('/offer.html#'))).toBe(false)
})

test('search inline suggestions and find toolbar guidance if the item is not suggested', async ({ context, openPopup }) => {
  const page = await context.newPage()
  await unlocked(openPopup)
  await page.goto(`${ORIGIN}/forms/login.html`)
  await page.locator('#user').press('ArrowDown')
  const menu = await frameOf(page, 'menu.html')
  const search = menu.getByRole('searchbox', { name: 'Search suggestions' })
  await search.fill('BANK')
  await expect(menu.getByText('Nothing matches “BANK”. Try fewer letters.')).toBeVisible()
  await expect(menu.getByRole('button', { name: /Bank/ })).toHaveCount(0)
  await search.fill('ANA@EXAMPLE.COM')
  await expect(menu.getByRole('button', { name: /Example login/ })).toBeVisible()
  await search.fill('Bank')
  const help = menu.getByRole('button', { name: 'How to open Vault' })
  await help.click()
  await expect(help).toHaveAttribute('aria-expanded', 'true')
  await expect(menu.getByRole('status')).toContainText('click Vault in Chrome’s toolbar')
  await expect(menu.getByRole('status')).toContainText('choose a login and click Fill')
  await expect(search).toHaveValue('Bank')
  await expect(page.locator('#pass')).toHaveValue('')
})

test('the guarded inline menu stays usable in a small sign-in frame', async ({ context, openPopup }) => {
  const page = await context.newPage()
  await unlocked(openPopup)
  await page.goto(`${ORIGIN}/forms/login.html`)
  await page.setContent('<iframe title="Local sign-in" src="/forms/login.html" style="border: 0; width: 360px; height: 60px"></iframe>')
  const login = page.frameLocator('iframe[title="Local sign-in"]')
  await login.locator('#user').click()

  const menu = await frameOf(page, 'menu.html')
  expect(menu.parentFrame()?.url()).toBe(`${ORIGIN}/forms/login.html`)
  await expect.poll(() => menu.evaluate(() => window.innerHeight)).toBeGreaterThanOrEqual(50)
  await expect(menu.locator('.guard')).toHaveJSProperty('inert', false)
  await menu.getByRole('button', { name: /Example login/ }).click()
  await expect(login.locator('#user')).toHaveValue('ana@example.com')
})
