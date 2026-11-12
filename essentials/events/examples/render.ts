/**
 * Renders an example page with the app's renderer and takes screenshots:
 * `npx tsx examples/render.ts <out-dir>`. Needs Chrome (CHROME_PATH).
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import puppeteer from 'puppeteer-core'
import { cleanDoc } from '../shared/doc'
import { renderPage } from '../shared/render'
import type { LandingModel } from '../shared/render'
import { cursorWorkshop } from './cursor-workshop'

const out = resolve(process.argv[2] ?? 'examples/out')
mkdirSync(out, { recursive: true })

const { doc, issues } = cleanDoc(JSON.parse(JSON.stringify(cursorWorkshop)))
if (issues.length) console.log('cleanDoc:', issues)

const model: LandingModel = {
  event: {
    id: 'example',
    title: 'Software bauen mit Cursor',
    slug: 'cursor-workshop',
    tagline: 'Praxis-Workshop für den Mittelstand',
    summary: 'Ein Tag, an dem Sie mit Cursor ein eigenes Werkzeug für Ihren Betrieb bauen.',
    startsAt: '2027-02-18T08:00:00.000Z',
    endsAt: '2027-02-18T16:00:00.000Z',
    timeZone: 'Europe/Berlin',
    venue: 'Werkhalle 4, Stuttgart',
    address: 'Nordbahnhofstraße 12, 70191 Stuttgart',
    online: false,
    maxSeats: 3,
    language: 'de',
    organizer: 'Werkbank KI',
    contactEmail: 'workshop@example.com',
    privacyUrl: 'https://example.com/datenschutz',
  },
  tickets: [
    { id: 't1', name: 'Frühbucher', description: 'Bis 15. Januar, inkl. Mittagessen und Unterlagen', price: '690 € zzgl. MwSt.', available: 5, state: 'open', salesEnd: null },
    { id: 't2', name: 'Regulär', description: 'Inkl. Mittagessen und Unterlagen', price: '890 € zzgl. MwSt.', available: 11, state: 'open', salesEnd: null },
  ],
  state: 'open',
  seatsLeft: 16,
  doc,
  assets: {},
}

const fonts = ['inter', 'manrope', 'space-grotesk', 'dm-sans', 'bricolage-grotesque', 'fraunces', 'playfair-display']
  .map((f) => `<link rel="stylesheet" href="${pathToFileURL(resolve('node_modules/@fontsource-variable', f, 'index.css')).href}">`)
  .join('')
const { html, css } = renderPage(model, { mode: 'live', fileUrl: (id) => id, now: new Date('2027-01-20T09:00:00Z') })
const file = join(out, 'cursor-workshop.html')
writeFileSync(file, `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${model.event.title}</title>${fonts}<style>${css}</style></head><body>${html}</body></html>`)

const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/local/bin/google-chrome', args: ['--no-sandbox', '--allow-file-access-from-files'] })
try {
  const page = await browser.newPage()
  for (const [name, width, height, scale] of [['desktop', 1440, 900, 1], ['mobile', 390, 844, 2]] as const) {
    await page.setViewport({ width, height, deviceScaleFactor: scale, isMobile: name === 'mobile' })
    await page.goto(pathToFileURL(file).href, { waitUntil: 'networkidle0' })
    await page.evaluate(() => document.fonts.ready)
    await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important}.pill-dot,.float{animation:none!important}' })
    await page.screenshot({ path: join(out, `${name}-hero.png`) })
    await page.addStyleTag({ content: '.top{position:absolute!important}.mobile-cta{display:none!important}' })
    await page.screenshot({ path: join(out, `${name}-full.png`), fullPage: true })
    mkdirSync(join(out, 'sections'), { recursive: true })
    const sections = await page.$$('.ev-page > section')
    for (const [i, s] of sections.entries()) await s.screenshot({ path: join(out, 'sections', `${name}-${String(i + 1).padStart(2, '0')}.png`) })
  }
} finally {
  await browser.close()
}
console.log(`written to ${out}`)
