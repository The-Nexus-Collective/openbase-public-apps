import { describe, expect, it } from 'vitest'
import { toManifest } from '@openbase/app-sdk'
import app from '../openbase.app'
import { entryPoints, savesInPlace, speak } from '../src/canvas/craft'

const INDEX = `<canvas id="cadcraft_canvas"></canvas>
<script type="module">
import init, * as bindings from './cadcraft-web-479fd1d14d164a34.js';
const wasm = await init({ module_or_path: './cadcraft-web-479fd1d14d164a34_bg.wasm' });
</script>`

describe('CADCraft', () => {
  it('[S2] loads the module and the wasm the web build names, from its own folder only, on its canvas', () => {
    expect(entryPoints(INDEX)).toEqual({ module: 'cadcraft-web-479fd1d14d164a34.js', wasm: 'cadcraft-web-479fd1d14d164a34_bg.wasm', canvas: 'cadcraft_canvas' })
    expect(entryPoints('<html></html>')).toBeNull()
    expect(entryPoints(INDEX.replace('./cadcraft-web', 'https://evil.example/cadcraft-web'))).toBeNull()
  })

  it('[S1] opens its files on /open/:file and new ones on /new/:folder, from the CADCraft release it names, and brings its own program', () => {
    const manifest = toManifest(app, [])
    expect(manifest.opens).toEqual({"formats":["cad"],"path":"/open/:file","create":"/new/:folder"})
    expect(manifest.upstream).toEqual({ repo: 'https://github.com/storytold/cadcraft', tag: 'v0.18.0', license: 'MIT OR Apache-2.0' })
    expect(manifest.desktop).toEqual({ name: 'OpenCAD', program: true })
  })

  it('[S3] stores a save of the open type as a new version, everything else as a file of its own', () => {
    expect(savesInPlace("Grundriss.dxf", { name: "Grundriss.dxf" })).toBe(true)
    expect(savesInPlace("Grundriss.dxf", { name: "Grundriss.dxf", saveAs: true })).toBe(false)
    expect(savesInPlace("Grundriss.dxf", { name: 'Export.zip' })).toBe(false)
    expect(savesInPlace(null, { name: "Grundriss.dxf" })).toBe(false)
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
