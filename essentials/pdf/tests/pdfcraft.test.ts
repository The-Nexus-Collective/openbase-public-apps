import { describe, expect, it } from 'vitest'
import { toManifest } from '@openbase/app-sdk'
import app from '../openbase.app'
import { entryPoints, speak } from '../src/canvas/pdfcraft'

const INDEX = `<script type="module">
import init, * as bindings from './pdfcraft-web-479fd1d14d164a34.js';
const wasm = await init({ module_or_path: './pdfcraft-web-479fd1d14d164a34_bg.wasm' });
</script>`

describe('PdfCraft', () => {
  it('[S2] loads the module and the wasm the web build names, from its own folder only', () => {
    expect(entryPoints(INDEX)).toEqual({ module: 'pdfcraft-web-479fd1d14d164a34.js', wasm: 'pdfcraft-web-479fd1d14d164a34_bg.wasm' })
    expect(entryPoints('<html></html>')).toBeNull()
    expect(entryPoints(INDEX.replace('./pdfcraft-web', 'https://evil.example/pdfcraft-web'))).toBeNull()
  })

  it('[S1] opens the PDFs of the workspace on /open/:file, from the PdfCraft release it names, built by OpenBase.one, and is a program on the computer', () => {
    const manifest = toManifest(app, [])
    expect(manifest.opens).toEqual({ formats: ['pdf'], path: '/open/:file' })
    expect(manifest.upstream).toEqual({ repo: 'https://github.com/storytold/pdfcraft', tag: 'v0.19.0', license: 'MIT OR Apache-2.0' })
    expect(manifest.desktop).toEqual({ name: 'OpenPDF', program: true })
  })

  it('[S4] starts in the language the person speaks in OpenBase.one, English after it, not the browser\'s', () => {
    const polish = { languages: ['en-US'], language: 'en-US' }
    speak(polish, 'pl')
    expect(polish.languages).toEqual(['pl', 'en'])
    expect(polish.language).toBe('pl')

    const english = { languages: ['de-DE'], language: 'de-DE' }
    speak(english, 'en')
    expect(english.languages).toEqual(['en'])

    const unknown = { languages: ['nb-NO'], language: 'nb-NO' }
    speak(unknown, undefined)
    expect(unknown.languages).toEqual(['nb-NO'])
  })
})
