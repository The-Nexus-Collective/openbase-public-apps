import type { BrowserContext, Locator, Page, Worker } from '@playwright/test'
import { OWNER } from '../fixtures/platform'
import { expect, test } from './fixtures'
import { ORIGIN } from './server'

async function connect(openPopup: () => Promise<Page>) {
  const setup = await openPopup()
  await setup.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect(setup.getByLabel('Master password')).toBeVisible()
  await setup.close()
}

async function menuOn(page: Page) {
  await page.bringToFront()
  await page.locator('#user').click()
  const current = () => page.frames().find((frame) => frame.url().includes('/menu.html#'))
  await expect.poll(() => !!current()).toBe(true)
  return current()!
}

const opened = (page: Page) => page.context().waitForEvent('page', (p) => p.url().includes('/popup.html#inline-unlock='))
const pending = (worker: Worker) => worker.evaluate(async () => !!(await chrome.storage.session.get('inlineUnlock')).inlineUnlock)

const formURL = ORIGIN + '/forms/login.html'

async function loginPage(context: BrowserContext, worker: Worker, popup: boolean) {
  if (popup) {
    const loaded = context.waitForEvent('page', (p) => p.url() === formURL)
    await worker.evaluate(url => chrome.windows.create({ url, type: 'popup' }), formURL)
    return loaded
  }
  const page = await context.newPage()
  await page.goto(formURL)
  return page
}

async function openPanel(page: Page, button: Locator) {
  const opening = opened(page)
  await button.click()
  const panel = await opening
  expect(panel.url()).toMatch(/^chrome-extension:\/\/[a-p]{32}\/popup\.html#inline-unlock=/)
  await expect(panel.getByLabel('Master password')).toBeVisible()
  return panel
}

async function switchTab(worker: Worker, unlock: Page) {
  await worker.evaluate(async (url) => {
    const [source] = await chrome.tabs.query({ url })
    await chrome.tabs.create({ windowId: source!.windowId, active: true, url: 'about:blank' })
  }, formURL)
  await unlock.bringToFront()
}

async function submitPassword(panel: Page) {
  await panel.getByLabel('Master password').fill(OWNER.password)
  const closed = panel.waitForEvent('close')
  await panel.getByRole('button', { name: 'Unlock', exact: true }).click()
  await closed
}

async function escapePanel(panel: Page) {
  await panel.bringToFront()
  const closed = panel.waitForEvent('close')
  await panel.keyboard.down('Escape').catch((error: unknown) => { if (!panel.isClosed()) throw error })
  await closed
}

for (const kind of ['popup', 'changed-url', 'changed-tab'] as const) {
  test(`one click in a ${kind} sign-in context opens an extension window and validates the return`, async ({ context, openPopup, worker }) => {
    await connect(openPopup)
    const page = await loginPage(context, worker, kind === 'popup')
    const menu = await menuOn(page)
    const original = menu.url()
    if (kind === 'changed-url') await page.evaluate(() => history.replaceState(null, '', '/forms/login.html?step=email'))
    const unlock = await openPanel(page, menu.getByRole('button', { name: 'Unlock Vault', exact: true }))
    if (kind === 'changed-tab') await switchTab(worker, unlock)
    await submitPassword(unlock)
    const returned = () => page.frames().find((f) => f.url().includes('/menu.html#') && f.url() !== original)
    if (kind === 'popup') {
      await expect.poll(() => !!returned()).toBe(true)
      await expect(returned()!.getByRole('button', { name: /Example login/ }).first()).toBeVisible()
      await expect(page.locator('#user')).toBeFocused()
    } else {
      expect(returned()).toBeUndefined()
    }
    await expect(page.locator('#user')).toHaveValue('')
    await expect(page.locator('#pass')).toHaveValue('')
    expect(await pending(worker)).toBe(false)
  })
}

test('escape cancels the real window and retry opens once', async ({ context, openPopup, worker }) => {
  await connect(openPopup)
  const page = await loginPage(context, worker, false)
  const menu = await menuOn(page)
  const button = menu.getByRole('button', { name: 'Unlock Vault', exact: true })
  const panel = await openPanel(page, button)
  await button.click()
  await escapePanel(panel)
  await expect.poll(() => pending(worker)).toBe(false)
  expect(context.pages().filter((p) => p.url().includes('#inline-unlock='))).toHaveLength(0)
  await expect(page.locator('#user')).toHaveValue('')
  const next = await openPanel(page, button)
  await next.close()
  await expect.poll(() => pending(worker)).toBe(false)
})

test('toolbar unlock has no inline return target', async ({ context, openPopup, worker }) => {
  await connect(openPopup)
  const page = await loginPage(context, worker, false)
  const menu = await menuOn(page)
  const panel = await openPanel(page, menu.getByRole('button', { name: 'Unlock Vault', exact: true }))
  await panel.close()
  await expect.poll(() => pending(worker)).toBe(false)
  const toolbar = await openPopup()
  await toolbar.getByLabel('Master password').fill(OWNER.password)
  await toolbar.getByRole('button', { name: 'Unlock', exact: true }).click()
  await expect(toolbar.getByRole('searchbox')).toBeVisible()
  await expect(page.locator('#user')).toHaveValue('')
})

test('when both window APIs refuse, keep the actionable toolbar hint and allow a real retry', async ({ context, openPopup, worker }) => {
  await connect(openPopup)
  const page = await context.newPage()
  await page.goto(ORIGIN + '/forms/login.html')
  const menu = await menuOn(page)
  const button = menu.getByRole('button', { name: 'Unlock Vault', exact: true })
  await worker.evaluate(() => {
    const create = chrome.windows.create
    const open = chrome.action.openPopup
    chrome.windows.create = (() => { chrome.windows.create = create; throw new Error('injected') }) as typeof create
    chrome.action.openPopup = (() => { chrome.action.openPopup = open; throw new Error('injected') }) as typeof open
  })
  await button.click()
  await expect(menu.getByText('Open Vault from the Chrome toolbar to unlock it.')).toBeVisible()
  expect(await pending(worker)).toBe(false)
  const retry = opened(page)
  await button.click()
  const panel = await retry
  await expect(panel.getByLabel('Master password')).toBeVisible()
  await expect(menu.getByText('Open Vault from the Chrome toolbar to unlock it.')).toHaveCount(0)
})
