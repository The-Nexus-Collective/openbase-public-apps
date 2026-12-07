import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { BrowserContext, Frame, Page } from '@playwright/test'
import { OWNER } from '../fixtures/platform'
import { expect, test } from '../e2e/fixtures'

type Labels = { email: string; password: string; repeat: string; signIn: string; createAccount: string }
type Section = { heading: string; bullets: string[] }
type Shot = { title: string; text: string; image: Buffer; framed: boolean }

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))
const out = (path: string) => here(`assets/${path}`)
const labels = JSON.parse(readFileSync(here('shots.json'), 'utf8')) as Record<string, Labels>
const icon = readFileSync(here('../../brand/icon.svg'), 'utf8')
const iconUrl = `data:image/svg+xml;base64,${Buffer.from(icon).toString('base64')}`
const LOCALES = ['en', 'de', 'pl', 'nb'] as const
const SITE = 'https://app.example.com'

function listing(locale: string): { intro: string; sections: Section[] } {
  const blocks = readFileSync(here(`${locale}.txt`), 'utf8').trim().split(/\n\s*\n/)
  const sections = blocks.slice(1).map((block) => {
    const [heading, ...rest] = block.split('\n')
    return { heading: heading!, bullets: rest.filter((line) => line.startsWith('•')).map((line) => line.slice(1).trim()) }
  }).filter((section) => section.bullets.length)
  return { intro: blocks[0]!.trim(), sections }
}

function site(locale: string, kind: 'sign-in' | 'sign-up'): string {
  const l = labels[locale]!
  const fields = kind === 'sign-in'
    ? `<label>${l.email}<input id="user" name="email" type="email" autocomplete="username"></label>
       <label>${l.password}<input id="pass" name="password" type="password" autocomplete="current-password"></label>`
    : `<label>${l.email}<input id="user" name="email" type="email"></label>
       <label>${l.password}<input id="pass" name="password" type="password"></label>
       <label>${l.repeat}<input id="confirm" name="password2" type="password"></label>`
  const action = kind === 'sign-in' ? l.signIn : l.createAccount
  return `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><title>${action}</title><style>
    body { margin: 0; min-height: 100vh; display: grid; place-items: start center; padding-top: 72px; background: #f4f5f7; font: 15px/1.4 system-ui, sans-serif; color: #111827 }
    form { width: 340px; background: #fff; border-radius: 14px; padding: 28px; box-shadow: 0 1px 3px #0000001f; display: grid; gap: 14px }
    h1 { margin: 0 0 4px; font-size: 22px }
    label { display: grid; gap: 6px; font-size: 13px; color: #374151 }
    input { font: inherit; padding: 10px 12px; border: 1px solid #d1d5db; border-radius: 8px }
    button { font: inherit; font-weight: 600; padding: 11px; border: 0; border-radius: 8px; background: #111827; color: #fff }
  </style></head><body><form id="form" action="/register"><h1>${action}</h1>${fields}<button type="submit">${action}</button></form></body></html>`
}

async function frameOf(page: Page, name: 'menu.html' | 'offer.html'): Promise<Frame> {
  await expect.poll(() => page.frames().some((frame) => frame.url().includes(`/${name}#`))).toBe(true)
  return page.frames().find((frame) => frame.url().includes(`/${name}#`))!
}

async function demoPage(context: BrowserContext, locale: string): Promise<Page> {
  await context.route(`${SITE}/**`, (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/register') return route.fulfill({ status: 204 })
    return route.fulfill({ contentType: 'text/html', body: site(locale, path === '/sign-up' ? 'sign-up' : 'sign-in') })
  })
  const page = await context.newPage()
  await page.setViewportSize({ width: 820, height: 560 })
  return page
}

async function compose(context: BrowserContext, locale: string, shot: Shot, path: string): Promise<void> {
  const page = await context.newPage()
  await page.setViewportSize({ width: 1280, height: 800 })
  const image = `data:image/png;base64,${shot.image.toString('base64')}`
  await page.setContent(`<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><style>
    body { margin: 0; width: 1280px; height: 800px; overflow: hidden; display: grid; grid-template-columns: 400px 1fr; align-items: center; gap: 40px; padding: 0 56px; box-sizing: border-box;
      background: linear-gradient(135deg, #1e1b4b, #2563eb); color: #fff; font: 20px/1.45 system-ui, -apple-system, sans-serif }
    img.brand { width: 64px; height: 64px; border-radius: 15px; margin-bottom: 28px }
    h1 { font-size: 40px; line-height: 1.15; margin: 0 0 18px; font-weight: 700 }
    p { margin: 0; color: #dbeafe }
    .shot { justify-self: center; border-radius: 14px; overflow: hidden; box-shadow: 0 24px 60px #0000005c }
    .shot img { display: block; max-width: 720px; max-height: 680px }
    .framed { border: 1px solid #ffffff33 }
  </style></head><body><div><img class="brand" src="${iconUrl}" alt=""><h1>${shot.title}</h1><p>${shot.text}</p></div>
    <div class="shot${shot.framed ? ' framed' : ''}"><img src="${image}" alt=""></div></body></html>`)
  await page.waitForLoadState('load')
  writeFileSync(path, await page.screenshot({ type: 'jpeg', quality: 92 }))
  await page.close()
}

test('store icon and promo tile', async ({ context }) => {
  mkdirSync(out(''), { recursive: true })
  const page = await context.newPage()
  await page.setViewportSize({ width: 128, height: 128 })
  await page.setContent(`<body style="margin:0;background:transparent"><img src="${iconUrl}" style="margin:16px;width:96px;height:96px;border-radius:22px;display:block"></body>`)
  writeFileSync(out('icon-128.png'), await page.screenshot({ omitBackground: true }))
  const { intro } = listing('en')
  await page.setViewportSize({ width: 440, height: 280 })
  await page.setContent(`<body style="margin:0;width:440px;height:280px;display:flex;flex-direction:column;justify-content:center;gap:16px;padding:0 36px;box-sizing:border-box;
    background:linear-gradient(135deg,#1e1b4b,#2563eb);color:#fff;font:15px/1.4 system-ui,sans-serif">
    <div style="display:flex;align-items:center;gap:14px"><img src="${iconUrl}" style="width:56px;height:56px;border-radius:13px">
    <strong style="font-size:28px">Vault for Chrome</strong></div><div style="color:#dbeafe">${intro}</div></body>`)
  writeFileSync(out('promo-small-440x280.jpg'), await page.screenshot({ type: 'jpeg', quality: 92 }))
})

for (const locale of LOCALES) {
  test.describe(locale, () => {
    test.use({ workspaceLocale: locale === 'en' ? null : locale, siteUrl: `${SITE}/sign-in` })

    test(`${locale} screenshots`, async ({ context, openPopup }) => {
      mkdirSync(out(locale), { recursive: true })
      const { intro, sections } = listing(locale)
      const [fill, save, , privacy] = sections
      const page = await demoPage(context, locale)
      await page.goto(`${SITE}/sign-in`)

      const popup = await openPopup()
      await popup.getByRole('button', { name: 'Connect', exact: true }).click()
      const password = popup.locator('input[name="master-password"]')
      await expect(password).toBeVisible()
      const locked = await popup.locator('main.popup').screenshot()
      await password.fill(OWNER.password)
      await popup.locator('button[type="submit"]').click()
      await expect(popup.locator('.item-row').first()).toBeVisible()
      await popup.locator('.search').blur()
      const unlocked = await popup.locator('main.popup').screenshot()
      await popup.close()

      await page.bringToFront()
      await page.locator('#user').click()
      const menu = await frameOf(page, 'menu.html')
      await expect(menu.locator('.item-avatar').first()).toBeVisible()
      const filling = await page.screenshot()

      await page.goto(`${SITE}/sign-up`)
      await page.locator('#user').fill('ana.berg@example.com')
      await page.locator('#pass').fill('fixture store password')
      await page.locator('#confirm').fill('fixture store password')
      await page.locator('#confirm').press('Enter')
      const offer = await frameOf(page, 'offer.html')
      await expect(offer.getByRole('dialog')).toBeVisible()
      const saving = await page.screenshot()

      const shots: Shot[] = [
        { title: fill!.heading, text: fill!.bullets[0]!, image: filling, framed: true },
        { title: save!.heading, text: save!.bullets[0]!, image: saving, framed: true },
        { title: 'Vault', text: intro, image: unlocked, framed: false },
        { title: privacy!.heading, text: privacy!.bullets[1]!, image: locked, framed: false },
      ]
      for (const [index, shot] of shots.entries()) {
        await compose(context, locale, shot, out(`${locale}/screenshot-${index + 1}.jpg`))
      }
    })
  })
}
