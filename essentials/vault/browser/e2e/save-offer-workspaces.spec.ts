import type { Page } from '@playwright/test'
import { OWNER } from '../fixtures/platform'
import { capture, expect, offer, test } from './fixtures'
import { SECOND_WORKSPACE } from './server'

async function unlock(popup: Page) {
  await popup.getByLabel('Master password').fill(OWNER.password)
  await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
  await expect(popup.getByRole('searchbox')).toBeVisible()
}

async function openBothWorkspaces(popup: Page, selectSecondWorkspace: () => void) {
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  await unlock(popup)
  await popup.getByRole('button', { name: 'Settings' }).click()
  selectSecondWorkspace()
  await popup.getByRole('button', { name: 'Connect another workspace' }).click()
  await expect(popup.getByText(SECOND_WORKSPACE.name, { exact: true }).first()).toBeVisible()
  await popup.getByRole('button', { name: 'Back', exact: true }).click()
  await popup.getByRole('button', { name: 'Lock', exact: true }).click()
  await unlock(popup)
  await popup.close()
}

test.use({ twoWorkspaces: true, actionTimeout: 10_000 })

test('updates only the selected account in same-named vaults', async ({ context, openPopup, workspacePlatforms }) => {
  const { platform, secondPlatform: second, selectSecondWorkspace } = workspacePlatforms
  await openBothWorkspaces(await openPopup(), selectSecondWorkspace)

  const page = await context.newPage()
  await page.setViewportSize({ width: 360, height: 640 })
  const before = [platform.items[0]!.version, second!.items[0]!.version]
  await capture(page, platform.login.username)
  await expect.poll(() => !!offer(page)).toBe(true)
  const prompt = offer(page)!
  const acme = prompt.getByRole('group', { name: 'Acme · Personal' })
  const bridge = prompt.getByRole('group', { name: new RegExp(SECOND_WORKSPACE.name) })
  const acmeRow = acme.getByRole('radio', { name: 'Example login ana@example.com' })
  const bridgeRow = bridge.getByRole('radio', { name: 'Example login ana@example.com' })
  await acmeRow.check()
  await bridgeRow.check()
  await expect(acmeRow).not.toBeChecked()
  await expect(bridgeRow).toBeChecked()
  expect(await bridge.evaluate((group) => group.scrollWidth <= group.clientWidth + 1)).toBe(true)
  await prompt.getByRole('button', { name: 'Update', exact: true }).click()
  await expect.poll(() => second!.items[0]!.version).toBe(before[1]! + 1)
  expect(platform.items[0]!.version).toBe(before[0])
})

test('creates a separate login only in the selected workspace', async ({ context, openPopup, workspacePlatforms }) => {
  const { platform, secondPlatform: second, selectSecondWorkspace } = workspacePlatforms
  second!.items.shift() // No matching login in the second workspace.
  await openBothWorkspaces(await openPopup(), selectSecondWorkspace)

  const page = await context.newPage()
  await capture(page, platform.login.username, 'different synthetic password')
  await expect.poll(() => !!offer(page)).toBe(true)
  const create = offer(page)!
  await create.getByRole('radio', { name: 'New Item' }).check()
  const destination = create.getByRole('combobox', { name: 'Save in' })
  const save = create.getByRole('button', { name: 'Save', exact: true })
  await expect(save).toBeDisabled()
  await destination.selectOption({ label: 'Personal · ' + SECOND_WORKSPACE.name })
  const counts = [platform.items.length, second!.items.length]
  await save.click()
  await expect.poll(() => second!.items.length).toBe(counts[1]! + 1)
  expect(platform.items.length).toBe(counts[0])
})

async function editUsername(prompt: import('@playwright/test').Frame, username: string) {
  await prompt.getByRole('button', { name: 'Edit', exact: true }).click()
  await prompt.getByLabel('Username', { exact: true }).fill(username)
}

test('rechecks the edited username when the destination changes', async ({ context, openPopup, workspacePlatforms }) => {
  const { platform, secondPlatform: second, selectSecondWorkspace } = workspacePlatforms
  second!.items.shift()
  await openBothWorkspaces(await openPopup(), selectSecondWorkspace)
  const page = await context.newPage()
  await capture(page, 'captured@example.com', 'different synthetic password')
  await expect.poll(() => !!offer(page)).toBe(true)
  const prompt = offer(page)!
  const destination = prompt.getByRole('combobox', { name: 'Save in' })
  const save = prompt.getByRole('button', { name: 'Save', exact: true })
  const untouched = structuredClone(platform.items)
  const count = second!.items.length
  await editUsername(prompt, ' ANA@EXAMPLE.COM ')
  await destination.selectOption({ label: 'Personal · Acme' })
  await save.click()
  await expect(prompt.getByRole('alert')).toContainText('selected vault')
  await expect(save).toBeDisabled()
  await destination.selectOption({ label: 'Personal · ' + SECOND_WORKSPACE.name })
  await save.click()
  await expect.poll(() => second!.items.length).toBe(count + 1)
  expect(platform.items).toEqual(untouched)
})
