import fs from 'node:fs'
import path from 'node:path'

const here = path.dirname(new URL(import.meta.url).pathname)
const root = path.resolve(here, '../../..')
// The languages come from the platform: OPENBASE_SCRIPTS names its scripts/ folder, and in the
// OpenBase.one repository the platform is this app's own root.
const platform = process.env.OPENBASE_SCRIPTS ? path.resolve(process.env.OPENBASE_SCRIPTS, '..') : root
const strings = path.join(here, 'macos/Localization')
const config = fs.readFileSync(path.join(platform, 'apps/workspace-portal/src/i18n/config.ts'), 'utf8')
const locales = JSON.parse(config.match(/LOCALES = (\[[^\]]*\])/)[1].replace(/'/g, '"'))
const forms = { pl: ['one', 'few', 'many'] }
const sameAsEnglish = JSON.parse(fs.readFileSync(path.join(strings, 'same-as-english.json'), 'utf8'))
const problems = []

function parse(file) {
  const table = new Map()
  fs.readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
    if (!line) return
    const m = line.match(/^"((?:[^"\\]|\\.)*)" = "((?:[^"\\]|\\.)*)";$/)
    if (!m) return problems.push(`${file}:${i + 1} is not a "key" = "value"; line`)
    if (table.has(m[1])) problems.push(`${file}: ${m[1]} twice`)
    table.set(m[1], m[2])
  })
  return table
}

const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',')
const counted = (text) => placeholders(text).split(',').filter((p) => p && p !== 'n').join(',')
const base = (key) => key.replace(/\.(one|few|many|other)$/, '')
const plural = (table, key) => table.has(`${key}.other`) || table.has(`${key}.one`)

const tables = {}
for (const locale of locales) {
  for (const name of ['Localizable', 'InfoPlist']) {
    const file = path.join(strings, `${locale}.lproj/${name}.strings`)
    if (!fs.existsSync(file)) problems.push(`${locale} has no ${name}.strings`)
    else tables[`${locale}/${name}`] = parse(file)
  }
}
for (const dir of fs.readdirSync(strings).filter((d) => d.endsWith('.lproj'))) {
  if (!locales.includes(dir.replace('.lproj', ''))) problems.push(`${dir} is not in LOCALES`)
}

for (const name of ['Localizable', 'InfoPlist']) {
  const en = tables[`en/${name}`]
  if (!en) continue
  const plurals = new Set([...en.keys()].filter((k) => /\.(one|other)$/.test(k)).map(base))
  for (const locale of locales.filter((l) => l !== 'en')) {
    const other = tables[`${locale}/${name}`]
    if (!other) continue
    for (const [key, value] of en) {
      if (plurals.has(base(key))) continue
      if (!other.has(key)) problems.push(`${locale}/${name}: ${key} is missing`)
      else if (placeholders(other.get(key)) !== placeholders(value)) problems.push(`${locale}/${name}: ${key} has other placeholders than English`)
      else if (other.get(key) === value && /[a-z]{2}/i.test(value) && !(sameAsEnglish[locale] ?? []).includes(key)) problems.push(`${locale}/${name}: ${key} is still English`)
    }
    for (const key of plurals) {
      for (const form of [...(forms[locale] ?? ['one']), 'other']) {
        const value = other.get(`${key}.${form}`)
        if (value === undefined) problems.push(`${locale}/${name}: ${key}.${form} is missing`)
        else if (counted(value) !== counted(en.get(`${key}.other`))) problems.push(`${locale}/${name}: ${key}.${form} has other placeholders than English`)
      }
    }
    for (const key of other.keys()) {
      if (!en.has(key) && !plurals.has(base(key))) problems.push(`${locale}/${name}: ${key} is not in English`)
    }
  }
}

function files(dir, ext) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) return e.name === 'Engine' || e.name === 'sdk' || e.name === 'target' ? [] : files(p, ext)
    return p.endsWith(ext) ? [p] : []
  })
}

const en = tables['en/Localizable'] ?? new Map()
const used = new Set()
const { types } = JSON.parse(fs.readFileSync(path.join(here, '../src/item-types.json'), 'utf8'))
const capital = (value) => value.split('_').map((part) => part.slice(0, 1).toUpperCase() + part.slice(1)).join('')
const templateKeys = new Set()
for (const type of types) {
  templateKeys.add(`type${type.name.replace(/[^A-Za-z]/g, '')}`)
  for (const section of type.sections ?? []) {
    if (section.name) templateKeys.add(`section${capital(section.name)}`)
    for (const field of section.fields) templateKeys.add(`field${capital(field.key ?? field.id)}`)
  }
}
for (const key of templateKeys) {
  used.add(key)
  if (!en.has(key)) problems.push(`src/item-types.json: ${key} is not in English`)
}
const swift = files(path.join(here, 'macos/Sources'), '.swift').filter((f) => !f.endsWith('Walkthrough.swift'))
for (const file of swift) {
  for (const m of fs.readFileSync(file, 'utf8').matchAll(/\btr\("([^"\\]+)"(,\s*count:)?/g)) {
    used.add(m[1])
    if (m[2] ? !plural(en, m[1]) : !en.has(m[1])) problems.push(`${path.relative(root, file)}: ${m[1]} is not in English`)
  }
}
const rust = files(path.join(here, 'engine/src'), '.rs').filter((f) => !/tests?\.rs$|walkthrough\.rs$/.test(f))
for (const file of rust) {
  for (const m of fs.readFileSync(file, 'utf8').matchAll(/\b(?:msg|msg_with|render|refused)\("([^"\\]+)"/g)) {
    used.add(m[1])
    if (!en.has(m[1])) problems.push(`${path.relative(root, file)}: ${m[1]} is not in English`)
  }
}
for (const key of en.keys()) {
  if (!used.has(base(key)) && !used.has(key) && !/^(type|field|section)[A-Z]/.test(key)) problems.push(`en/Localizable: ${key} is not used`)
}

if (problems.length) {
  console.error(problems.join('\n'))
  process.exitCode = 1
} else {
  console.log(`Vault for Mac strings: ${en.size} keys in ${locales.join(', ')}`)
}
