import { fileURLToPath } from 'node:url'
import { chromium, test as base, type BrowserContext, type Frame, type Page, type Worker } from '@playwright/test'
import type { Platform } from '../fixtures/platform'
import { ORIGIN, start } from './server'

const extension = fileURLToPath(new URL('../dist-e2e', import.meta.url))

type Fixtures = {
  workspacePlatforms: Awaited<ReturnType<typeof start>>
  platform: Platform
  context: BrowserContext
  worker: Worker
  openPopup: () => Promise<Page>
}

export const test = base.extend<Fixtures & { workspaceLocale: string | null; extraItems: number; siteUrl: string; secondSiteUrl: string; twoWorkspaces: boolean }>({
  workspaceLocale: [null, { option: true }],
  extraItems: [0, { option: true }],
  siteUrl: [`${ORIGIN}/login`, { option: true }],
  secondSiteUrl: ['', { option: true }],
  twoWorkspaces: [false, { option: true }],
  workspacePlatforms: async ({ workspaceLocale, extraItems, siteUrl, twoWorkspaces, secondSiteUrl }, use) => {
    const fixtures = await start(workspaceLocale, extraItems, siteUrl, twoWorkspaces, secondSiteUrl)
    await use(fixtures)
    fixtures.server.closeAllConnections()
    fixtures.server.close()
  },
  platform: async ({ workspacePlatforms }, use) => { await use(workspacePlatforms.platform) },
  context: async ({ platform: _ }, use) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless: true,
      locale: 'en-US',
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    })
    await use(context)
    await context.close()
  },
  worker: async ({ context }, use) => {
    await use(context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker')))
  },
  openPopup: async ({ context, worker }, use) => {
    await use(async () => {
      const opened = context.waitForEvent('page', (page) => page.url().endsWith('/popup.html'))
      await worker.evaluate(() => chrome.windows.create({ url: chrome.runtime.getURL('popup.html'), type: 'popup', width: 380, height: 600 }))
      const popup = await opened
      await popup.waitForLoadState()
      return popup
    })
  },
})

export const expect = test.expect

export async function capture(page: Page, user: string, password = 'fixture password') {
  await page.goto(`${ORIGIN}/forms/signup.html`)
  await page.locator('#user').fill(user)
  await page.locator('#pass').fill(password)
  await page.locator('#confirm').fill(password)
  await page.getByRole('button', { name: 'Create account' }).click()
}

export function offer(page: Page): Frame | undefined {
  return page.frames().find((frame) => frame.url().includes('/offer.html#'))
}
