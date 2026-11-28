/// <reference types="node" />
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { beforeAll, describe, expect, it } from 'vitest'
import { initWasm } from '@betteroffice/pptx'
import { palette } from '../server/deck-design'
import { readSlides } from '../server/pptx'
import { slidesFromOutline, writePptx } from '../server/write-pptx'

const PIXEL = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))

const text = new TextDecoder()
/** The names of the package's entries: a stored ZIP keeps them readable in the bytes. */
const holds = (bytes: Uint8Array, part: string) => text.decode(bytes).includes(part)

beforeAll(async () => {
  const wasm = ['../node_modules/', '../../../node_modules/']
    .map((at) => new URL(`${at}@betteroffice/pptx/dist/generated/pptx_wasm_bg.wasm`, import.meta.url))
    .find((url) => existsSync(url))
  await initWasm(await readFile(wasm!))
})

describe('decks from an outline', () => {
  it('picks layouts from tags, and a divider for a heading without points', () => {
    const { slides } = slidesFromOutline(
      '# Warum jetzt [statement]\n- 40 % weniger Aufwand\n- seit Q2 gemessen\n# Kapitel 1\n# Vorher und nachher [columns]\n- Papier\n- E-Mail\n---\n- Eine App\n# Stimme [quote]\n- Endlich alles an einem Ort.\n- Leitung Vertrieb\n# Ziele\n- Wachstum',
    )
    expect(slides.map((s) => [s.title, s.layout ?? null])).toEqual([
      ['Warum jetzt', 'statement'],
      ['Kapitel 1', null],
      ['Vorher und nachher', 'columns'],
      ['Stimme', 'quote'],
      ['Ziele', null],
    ])
    expect(slides[2]!.columns!.map((c) => c.map((p) => p.text))).toEqual([['Papier', 'E-Mail'], ['Eine App']])
  })

  it('keeps an unknown tag in the title', () => {
    expect(slidesFromOutline('# Plan [v2]\n- a').slides[0]).toMatchObject({ title: 'Plan [v2]' })
  })

  it('writes every slide in its layout and reads its text back', async () => {
    const made = writePptx({
      title: 'Kickoff',
      subtitle: 'Projekt Nord',
      outline: '# Warum jetzt [statement]\n- 40 % weniger Aufwand\n- seit Q2\n# Kapitel 1\n# Vorher und nachher [columns]\n- Papier\n---\n- Eine App\n# Stimme [quote]\n- Endlich alles an einem Ort.\n- Leitung Vertrieb\n# Ziele\n- Wachstum\n  - im Norden',
    })
    expect(made.layouts).toEqual(['title', 'statement', 'section', 'columns', 'quote', 'content'])
    const read = await readSlides(made.bytes, { notes: false })
    expect(read.slides.map((s) => s.title)).toEqual(['Kickoff', 'Warum jetzt', 'Kapitel 1', 'Vorher und nachher', 'Stimme', 'Ziele'])
    expect(read.slides[3]!.texts.map((t) => t.text)).toEqual(['Vorher und nachher', 'Papier', 'Eine App'])
    expect(read.slides[5]!.texts.map((t) => t.text)).toEqual(['Ziele', 'Wachstum\nim Norden'])
    expect(holds(made.bytes, 'ppt/media/')).toBe(false)
  })

  it('puts the brand into the theme and the logo into the layouts', async () => {
    const made = writePptx({
      title: 'Angebot',
      outline: '# Leistungen\n- Beratung',
      brand: { colors: { primary: '#0F4C81', accent: '#F2A541' }, fonts: { heading: 'Georgia', body: 'Arial' }, logo: { bytes: PIXEL, mediaType: 'image/png', width: 400, height: 100 } },
    })
    const xml = text.decode(made.bytes)
    expect(xml).toContain('<a:accent1><a:srgbClr val="0F4C81"/></a:accent1>')
    expect(xml).toContain('<a:majorFont><a:latin typeface="Georgia"/>')
    expect(xml).toContain('ppt/media/logo.png')
    expect(xml).toContain('Target="../media/logo.png"')
    expect(xml).toContain('<Default Extension="png" ContentType="image/png"/>')
    const read = await readSlides(made.bytes, { notes: false })
    expect(read.slides.map((s) => s.title)).toEqual(['Angebot', 'Leistungen'])
  })

  it('falls back to readable colours when the brand ones would not read on white', () => {
    const p = palette({ colors: { primary: '#ffffff', secondary: '#fafafa', accent: '#ffee00', text: '#cccccc' } })
    expect(p.primary).toBe('1F3A5F')
    expect(p.text).toBe('1C2430')
  })
})
