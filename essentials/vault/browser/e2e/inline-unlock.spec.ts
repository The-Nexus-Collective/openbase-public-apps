import type { Page, Worker } from '@playwright/test'
import { OWNER } from '../fixtures/platform'
import { expect, test } from './fixtures'
import { ORIGIN } from './server'

async function recordActionPopup(worker: Worker, pageUrl: string) {
  await worker.evaluate(async (url) => {
    const tab = (await chrome.tabs.query({})).find((candidate) => candidate.url === url)
    if (tab?.id === undefined) throw new Error('test form tab is missing')
    const tabId = tab.id
    const query = chrome.tabs.query.bind(chrome.tabs)
    // A real toolbar popup is not a tab. Preserve the active form while
    // opening the popup route in a Playwright-controlled extension tab.
    chrome.tabs.query = ((filter: chrome.tabs.QueryInfo) => filter.active && filter.windowId === tab.windowId
      ? chrome.tabs.get(tabId).then((original) => [original])
      : query(filter)) as typeof chrome.tabs.query
    chrome.action.openPopup = (async () => {
      const popup = await chrome.action.getPopup({ tabId })
      await chrome.storage.session.set({ fixtureInlinePopup: popup })
    }) as typeof chrome.action.openPopup
  }, pageUrl)
}

async function begin(page: Page, worker: Worker, openPopup: () => Promise<Page>) {
  await page.goto(`${ORIGIN}/forms/login.html`)
  const setup = await openPopup()
  await setup.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect(setup.getByLabel('Master password')).toBeVisible()
  await setup.close()
  await recordActionPopup(worker, page.url())
  await page.locator('#user').click()
  const currentMenu = () => page.frames().find((frame) => frame.url().includes('/menu.html#'))
  await expect.poll(() => !!currentMenu()).toBe(true)
  const menu = currentMenu()!
  const originalMenuUrl = menu.url()
  await menu.getByRole('button', { name: 'Unlock Vault', exact: true }).click()
  await expect.poll(() => worker.evaluate(async () => (await chrome.storage.session.get('fixtureInlinePopup')).fixtureInlinePopup))
    .toMatch(/popup\.html#inline-unlock=/)
  const url = await worker.evaluate(async () => (await chrome.storage.session.get('fixtureInlinePopup')).fixtureInlinePopup as string)
  const popup = await page.context().newPage()
  await popup.goto(url)
  return { popup, originalMenuUrl }
}

test('field-initiated unlock returns to matching suggestions without filling even one match', async ({ context, openPopup, worker }) => {
  const page = await context.newPage()
  const { popup, originalMenuUrl } = await begin(page, worker, openPopup)
  await popup.getByLabel('Master password').fill(OWNER.password)
  await popup.getByRole('button', { name: 'Unlock', exact: true }).click()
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
