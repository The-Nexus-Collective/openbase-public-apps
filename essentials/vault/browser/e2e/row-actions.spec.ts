import { OWNER } from '../fixtures/platform'
import { expect, test } from './fixtures'
import { ORIGIN } from './server'

test('Vault list actions fill a matching login and copy chosen fields without opening their items', async ({ context, openPopup, worker }) => {
  const page = await context.newPage()
  await page.goto(`${ORIGIN}/forms/login.html`)
  const popup = await openPopup()
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  await popup.getByLabel('Master password').fill(OWNER.password)
  await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
  await expect(popup.getByRole('heading', { name: 'For localhost' })).toBeVisible()

  const row = (title: string) => popup.getByRole('listitem').filter({ has: popup.getByRole('button', { name: new RegExp(title) }) })
  const login = row('Example login').first()
  const copy = login.getByRole('button', { name: 'Copy', exact: true })
  await copy.press('Enter')
  await expect(copy).toHaveAttribute('aria-expanded', 'true')
  await expect(login.getByRole('button', { name: 'Copy code' })).toBeVisible()
  await expect(popup.getByText('correct horse battery', { exact: true })).toHaveCount(0)
  await login.getByRole('button', { name: 'Copy password' }).press('Escape')
  await expect(copy).toBeFocused()
  await expect(copy).toHaveAttribute('aria-expanded', 'false')

  const note = row('Door code')
  await expect(note.getByRole('button', { name: 'Fill', exact: true })).toHaveCount(0)
  await note.getByRole('button', { name: 'Copy', exact: true }).click()
  await expect(note.getByText('sample custom value', { exact: true })).toHaveCount(0)
  await note.getByRole('button', { name: 'Access code' }).click()
  await expect(popup.getByRole('status').filter({ hasText: 'Vault clears the clipboard' })).toBeVisible()
  expect(await worker.evaluate(async () => !!(await chrome.alarms.get('clipboard-clear')))).toBe(true)
  await expect(popup.getByRole('searchbox', { name: 'Search all vaults' })).toBeVisible()
  await expect(row('Travel card').getByRole('button', { name: 'Copy', exact: true })).toHaveCount(0)
  await expect(row('Bank').getByRole('button', { name: 'Fill', exact: true })).toHaveCount(0)

  const closed = popup.waitForEvent('close')
  await login.getByRole('button', { name: 'Fill', exact: true }).click()
  await closed
  await expect(page.locator('#user')).toHaveValue('ana@example.com')
  await expect(page.locator('#pass')).toHaveValue('correct horse battery')
})
