import { OWNER } from '../fixtures/platform'
import { expect, test } from './fixtures'
import { ORIGIN } from './server'

test('starts with the current site and keeps the fixture draft until Vault locks', async ({ context, openPopup }) => {
  const site = await context.newPage()
  await site.goto(`${ORIGIN}/forms/login.html?fixture=not-in-the-origin`)
  let popup = await openPopup()
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  const unlock = async () => {
    await popup.getByLabel('Master password').fill(OWNER.password)
    await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
  }
  const openNew = async () => popup.getByRole('button', { name: 'New item', exact: true }).click()
  await unlock()
  await openNew()
  await expect(popup.getByLabel('Website')).toHaveValue(ORIGIN)
  await popup.getByLabel('Title').fill('Fixture draft title')
  await popup.getByRole('button', { name: 'Generate password' }).click()
  const password = () => popup.getByLabel('Password', { exact: true })
  await expect(password()).toHaveValue(/^.{20}$/)
  const generated = await password().inputValue()

  await popup.getByRole('button', { name: 'Back' }).click()
  await openNew()
  await expect(popup.getByLabel('Title')).toHaveValue('Fixture draft title')
  await expect(password()).toHaveValue(generated)
  await popup.close()
  popup = await openPopup()
  await openNew()
  await expect(popup.getByLabel('Title')).toHaveValue('Fixture draft title')
  await expect(password()).toHaveValue(generated)
  await expect(password()).toHaveAttribute('type', 'password')

  await popup.getByRole('button', { name: 'Back' }).click()
  await popup.getByRole('button', { name: 'Lock', exact: true }).click()
  await unlock()
  await openNew()
  await expect(popup.getByLabel('Title')).toHaveValue('')
  await expect(password()).toHaveValue('')
  await expect(popup.getByLabel('Website')).toHaveValue(ORIGIN)
  await popup.getByLabel('Title').fill('Saved fixture draft')
  await popup.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(popup.getByText('Item saved.')).toBeVisible()
  await openNew()
  await expect(popup.getByLabel('Title')).toHaveValue('')
})
