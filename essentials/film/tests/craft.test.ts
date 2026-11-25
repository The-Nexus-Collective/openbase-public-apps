import { describe, expect, it } from 'vitest'
import { toManifest } from '@openbase/app-sdk'
import app from '../openbase.app'
import { entryPoints, savesInPlace, speak } from '../src/canvas/craft'

const INDEX = `<canvas id="filmcraft_canvas"></canvas>
<script type="module">
import init, * as bindings from './filmcraft-web-479fd1d14d164a34.js';
const wasm = await init({ module_or_path: './filmcraft-web-479fd1d14d164a34_bg.wasm' });
</script>`

describe('FilmCraft', () => {
  it('[S2] loads the module and the wasm the web build names, from its own folder only, on its canvas', () => {
    expect(entryPoints(INDEX)).toEqual({ module: 'filmcraft-web-479fd1d14d164a34.js', wasm: 'filmcraft-web-479fd1d14d164a34_bg.wasm', canvas: 'filmcraft_canvas' })
    expect(entryPoints('<html></html>')).toBeNull()
    expect(entryPoints(INDEX.replace('./filmcraft-web', 'https://evil.example/filmcraft-web'))).toBeNull()
  })

  it('[S1] opens its files on /open/:file and new ones on /new/:folder, from the FilmCraft release it names, and brings its own program', () => {
    const manifest = toManifest(app, [])
    expect(manifest.opens).toEqual({"formats":["video"],"extensions":[".fcproj",".edl",".fcpxml",".otio",".aaf",".omf"],"path":"/open/:file","create":"/new/:folder"})
    expect(manifest.upstream).toEqual({ repo: 'https://github.com/storytold/filmcraft', tag: 'v0.18.0', license: 'MIT OR Apache-2.0' })
    expect(manifest.desktop).toEqual({ name: 'OpenFilm', program: true })
  })

  it('[S3] stores a save of the open type as a new version, everything else as a file of its own', () => {
    expect(savesInPlace("Interview.mp4", { name: "Interview.mp4" })).toBe(true)
    expect(savesInPlace("Interview.mp4", { name: "Interview.mp4", saveAs: true })).toBe(false)
    expect(savesInPlace("Interview.mp4", { name: 'Export.zip' })).toBe(false)
    expect(savesInPlace(null, { name: "Interview.mp4" })).toBe(false)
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
