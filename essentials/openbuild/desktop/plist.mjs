// node plist.mjs <App.app/Contents>
//
// What macOS shows about the program and asks in its name: OpenCode's build script writes OpenCode's name there,
// in English only. macOS takes the text of the system's language from <language>.lproj/InfoPlist.strings.

import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const contents = process.argv[2]
if (!contents) throw new Error('usage: plist.mjs <App.app/Contents>')
const read = (file) => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'))

const FILES = ['Desktop', 'Documents', 'Downloads'].map((folder) => `NS${folder}FolderUsageDescription`)
const VOLUMES = ['Network', 'Removable'].map((kind) => `NS${kind}VolumesUsageDescription`)
const texts = Object.entries(read('permissions.json')).map(([language, { files, network }]) => {
  // OpenCode calls Norwegian `no`, macOS `nb`.
  const microphone = read(`plugin/locales/${language === 'nb' ? 'no' : language}.json`)['voice.usage']
  if (!microphone || !files || !network) throw new Error(`a permission text is missing in ${language}`)
  if (/[<&]/.test(microphone + files + network)) throw new Error(`a permission text in ${language} needs escaping`)
  const values = { NSMicrophoneUsageDescription: microphone, NSLocalNetworkUsageDescription: network }
  for (const key of [...FILES, ...VOLUMES]) values[key] = files
  return { language, values }
})

const set = (key, value) => execFileSync('plutil', ['-replace', key, '-string', value, join(contents, 'Info.plist')])
for (const { language, values } of texts) {
  const dir = join(contents, 'Resources', `${language}.lproj`)
  mkdirSync(dir, { recursive: true })
  const rows = Object.entries(values).map(([key, text]) => `<key>${key}</key><string>${text}</string>`)
  writeFileSync(join(dir, 'InfoPlist.strings'), `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>\n${rows.join('\n')}\n</dict></plist>\n`)
  if (language === 'en') for (const [key, text] of Object.entries(values)) set(key, text)
}
set('LSApplicationCategoryType', 'public.app-category.productivity')
set('NSHumanReadableCopyright', 'OpenBuild is a program of OpenBase.one, made with OpenCode.')
