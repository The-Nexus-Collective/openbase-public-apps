import { fileURLToPath } from 'node:url'
import { chromium, test as base, type BrowserContext, type Page, type Worker } from '@playwright/test'
import type { Platform } from '../fixtures/platform'
import { ORIGIN, start } from './server'

const extension = fileURLToPath(new URL('../dist-e2e', import.meta.url))

type Fixtures = {
  platform: Platform
  context: BrowserContext
  worker: Worker
  openPopup: () => Promise<Page>
}

export const test = base.extend<Fixtures & { workspaceLocale: string | null; extraItems: number; siteUrl: string }>({
  workspaceLocale: [null, { option: true }],
  extraItems: [0, { option: true }],
  siteUrl: [`${ORIGIN}/login`, { option: true }],
  platform: async ({ workspaceLocale, extraItems, siteUrl }, use) => {
    const { platform, server } = await start(workspaceLocale, extraItems, siteUrl)
    await use(platform)
    server.closeAllConnections()
    server.close()
  },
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
