import { fileURLToPath } from 'node:url'
import { chromium, test as base, type BrowserContext, type Page, type Worker } from '@playwright/test'

import { start } from './server'

const extension = fileURLToPath(new URL('../dist', import.meta.url))

type Fixtures = {
  context: BrowserContext
  worker: Worker
  port: number
  confirmWindow: () => Promise<Page>
  seen: () => Promise<{ kind: string; origin: string; outcome: string }[]>
}

export const test = base.extend<Fixtures>({
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless: true,
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    })
    await use(context)
    await context.close()
  },
  worker: async ({ context }, use) => {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
    await use(worker)
  },
  port: async ({}, use) => {
    const { port, server } = await start()
    await use(port)
    server.close()
  },
  confirmWindow: async ({ context }, use) => {
    await use(() => context.waitForEvent('page', (page) => page.url().includes('/confirm.html')))
  },
  seen: async ({ worker }, use) => {
    await use(() => worker.evaluate(async () => ((await chrome.storage.session.get('seen')).seen ?? []) as never))
  },
})

export const expect = test.expect
