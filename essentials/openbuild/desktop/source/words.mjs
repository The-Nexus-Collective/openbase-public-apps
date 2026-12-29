// Puts words.json into OpenCode's catalogs: what a person who builds without being a developer reads all
// day is called as in the rest of OpenBase.one. node words.mjs <opencode-i18n/locales>
// Every word has to replace one that is there, or the run fails: OpenCode has renamed its key.

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const words = JSON.parse(readFileSync(new URL('./words.json', import.meta.url), 'utf8'))
for (const [language, own] of Object.entries(words)) {
  const left = new Set(Object.keys(own))
  for (const catalog of ['official', 'rune', 'fill']) {
    const file = join(process.argv[2], catalog, `${language}.json`)
    let texts
    try {
      texts = JSON.parse(readFileSync(file, 'utf8'))
    } catch (error) {
      if (error.code === 'ENOENT') continue
      throw error
    }
    for (const key of Object.keys(texts)) {
      if (!Object.hasOwn(own, key)) continue
      texts[key] = own[key]
      left.delete(key)
    }
    writeFileSync(file, `${JSON.stringify(texts, null, 2)}\n`)
  }
  if (left.size) throw new Error(`${language}: OpenCode no longer has ${[...left].join(', ')}`)
}
