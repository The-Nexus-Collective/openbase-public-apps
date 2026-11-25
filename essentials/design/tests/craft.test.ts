import { describe, expect, it } from 'vitest'
import { toManifest } from '@openbase/app-sdk'
import app from '../openbase.app'
import { entryPoints, savesInPlace, speak } from '../src/canvas/craft'

const INDEX = `<canvas id="designcraft_canvas"></canvas>
<script type="module">
import init, * as bindings from './designcraft-web-479fd1d14d164a34.js';
const wasm = await init({ module_or_path: './designcraft-web-479fd1d14d164a34_bg.wasm' });
</script>`

describe('DesignCraft', () => {
  it('[S2] loads the module and the wasm the web build names, from its own folder only, on its canvas', () => {
    expect(entryPoints(INDEX)).toEqual({ module: 'designcraft-web-479fd1d14d164a34.js', wasm: 'designcraft-web-479fd1d14d164a34_bg.wasm', canvas: 'designcraft_canvas' })
    expect(entryPoints('<html></html>')).toBeNull()
    expect(entryPoints(INDEX.replace('./designcraft-web', 'https://evil.example/designcraft-web'))).toBeNull()
  })

  it('[S1] opens its files on /open/:file and new ones on /new/:folder, from the DesignCraft release it names, and brings its own program', () => {
    const manifest = toManifest(app, [])
    expect(manifest.opens).toEqual({"formats":["design"],"extensions":[".designcraft",".indd",".indt"],"path":"/open/:file","create":"/new/:folder"})
    expect(manifest.upstream).toEqual({ repo: 'https://github.com/storytold/designcraft', tag: 'v0.18.0', license: 'MIT OR Apache-2.0' })
    expect(manifest.desktop).toEqual({ name: 'OpenDesign', program: true })
  })

  it('[S3] stores a save of the open type as a new version, everything else as a file of its own', () => {
    expect(savesInPlace("Broschüre.idml", { name: "Broschüre.idml" })).toBe(true)
    expect(savesInPlace("Broschüre.idml", { name: "Broschüre.idml", saveAs: true })).toBe(false)
    expect(savesInPlace("Broschüre.idml", { name: 'Export.zip' })).toBe(false)
    expect(savesInPlace(null, { name: "Broschüre.idml" })).toBe(false)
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
