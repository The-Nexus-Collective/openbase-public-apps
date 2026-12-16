import { EMPTY, MAX_ITEM_TEXT } from '../../src/item'
import { OWNER } from '../fixtures/platform'
import { digestOf } from '../src/clipboard'
import { expect, test } from './fixtures'

test('create a login with a generated password, then create and copy a secure note', async ({ openPopup, platform, worker }) => {
  const popup = await openPopup()
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  await popup.getByLabel('Master password').fill(OWNER.password)
  await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
  const newItem = popup.getByRole('button', { name: 'New item', exact: true })
  await newItem.click()
  await popup.getByLabel('Title').fill('My generated login')
  await popup.getByLabel('Username').fill('created@example.com')
  const password = popup.getByLabel('Password', { exact: true })
  await expect(password).toHaveAttribute('type', 'password')
  await popup.getByRole('button', { name: 'Generate password' }).click()
  await expect(password).toHaveValue(/^.{20}$/)
  const generated = await password.inputValue()
  await popup.getByLabel('Website').fill('example.com/login')
  const before = platform.items.length
  await popup.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(popup.getByText('Item saved.')).toBeVisible()
  expect(platform.items.length).toBe(before + 1)
  await popup.getByRole('button', { name: /My generated login/ }).click()
  await expect(popup.getByRole('link', { name: 'https://example.com/login' })).toBeVisible()
  await popup.getByRole('button', { name: 'Show', exact: true }).click()
  await expect(popup.getByText(generated, { exact: true })).toBeVisible()
  await popup.getByRole('button', { name: 'Back' }).click()

  await newItem.click()
  await popup.getByRole('combobox', { name: 'What kind of item?' }).selectOption('note')
  await popup.getByLabel('Title').fill('Sample checklist')
  const note = 'One line\nTwo lines'
  await popup.getByLabel('Notes').fill(note)
  await popup.getByRole('button', { name: 'Save', exact: true }).click()
  await popup.getByRole('button', { name: /Sample checklist/ }).click()
  await expect(popup.getByText('One line Two lines')).toBeVisible()
  await popup.getByRole('button', { name: 'Copy notes', exact: true }).click()
  await expect(popup.getByRole('status').filter({ hasText: 'Vault clears the clipboard' })).toBeVisible()
  const expected = await digestOf(note)
  expect(await worker.evaluate(async () => (await chrome.storage.session.get('clipboard')).clipboard)).toBe(expected)
})

test('warns before saving a multilingual note that exceeds the sealed item limit', async ({ openPopup, platform }) => {
  const popup = await openPopup()
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  await popup.getByLabel('Master password').fill(OWNER.password)
  await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
  await popup.getByRole('button', { name: 'New item', exact: true }).click()
  await popup.getByRole('combobox', { name: 'What kind of item?' }).selectOption('note')

  const title = 'Poznań 日本語'
  const text = '日🍎"\n'.repeat(500)
  const bytes = new TextEncoder().encode(JSON.stringify({ ...EMPTY, kind: 'note', title, notes: text })).length
  const fits = text + 'a'.repeat(MAX_ITEM_TEXT - bytes)
  const titleInput = popup.getByLabel('Title', { exact: true })
  const note = popup.getByLabel('Notes', { exact: true })
  const save = popup.getByRole('button', { name: 'Save', exact: true })
  const warning = popup.getByText('This secure note is too large to save. Shorten the title or the note.')
  const before = platform.items.length

  await titleInput.fill(title)
  await note.fill(fits + 'ą')
  await expect(warning).toBeVisible()
  await expect(note).toHaveAttribute('aria-invalid', 'true')
  await expect(save).toBeDisabled()
  await expect(note).toHaveValue(fits + 'ą')
  expect(platform.items.length).toBe(before)

  await note.fill(fits)
  await expect(warning).toBeHidden()
  await expect(save).toBeEnabled()
  await titleInput.fill(title + '!')
  await expect(save).toBeDisabled()
  await titleInput.fill(' ' + title + ' ')
  await expect(save).toBeEnabled()
  await save.click()
  await expect(popup.getByText('Item saved.')).toBeVisible()
  expect(platform.items.length).toBe(before + 1)
})
