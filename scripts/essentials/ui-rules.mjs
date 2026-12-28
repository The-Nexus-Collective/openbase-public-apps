#!/usr/bin/env node
// The UI rules for the HR apps that a machine can tell without false positives (docs/designs/hr-bundle/ui-rules.md).
// The rest of the rules need a person clicking through the pages: the "UI review before ready" in that document.
// Run by hand before a pull request that touches an HR app's src/ is marked ready; it is not part of CI (Till,
// 2026-12-10). What it reports for an app is the to-do of that app's UI review.
//
//   node scripts/essentials/ui-rules.mjs              every HR app
//   node scripts/essentials/ui-rules.mjs time leave   only these
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '../..')
const APPS = ['hr-core', 'hr-analytics', 'payroll-data', 'approvals', 'leave', 'time', 'onboarding', 'offboarding', 'references', 'compensation']

// Fields that hold legal obligation codes (de.OD29.property, OP19) in the HR apps. `.code` is left out on purpose:
// it also holds codes people type themselves, such as a cost centre's.
const CODE_FIELDS = ['legal', 'obligation', 'legalCode', 'obligationCode']
const PLURAL = /_(zero|one|two|few|many|other)$/

const read = (file) => readFileSync(file, 'utf8')
const lineOf = (src, index) => src.slice(0, index).split('\n').length

/** Blanks out comments, keeping every offset, so a commented-out `<Section` or path is not read as code. */
function withoutComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:'"`\\])\/\/[^\n]*/g, (m, pre) => pre + ' '.repeat(m.length - pre.length))
}

/** The index just past the brace, bracket or parenthesis that closes the one at `open`, skipping strings. */
function closing(src, open) {
  const pairs = { '{': '}', '(': ')', '[': ']' }
  const stack = [pairs[src[open]]]
  for (let i = open + 1; i < src.length; i++) {
    const c = src[i]
    if (c === "'" || c === '"') {
      i = src.indexOf(c, i + 1)
      if (i < 0) return -1
    } else if (c === '`') {
      for (i++; i < src.length && src[i] !== '`'; i++) {
        if (src[i] === '\\') i++
        else if (src[i] === '$' && src[i + 1] === '{') i = closing(src, i + 1) - 1
      }
    } else if (pairs[c]) stack.push(pairs[c])
    else if (c === stack[stack.length - 1]) {
      stack.pop()
      if (!stack.length) return i + 1
    }
  }
  return -1
}

/** The opening tag of a JSX element starting at `start` (`<Name ...>`), or null when it cannot be read. */
function openingTag(src, start) {
  for (let i = start + 1; i < src.length; i++) {
    const c = src[i]
    if (c === '{') {
      const end = closing(src, i)
      if (end < 0) return null
      i = end - 1
    } else if (c === '"' || c === "'") {
      i = src.indexOf(c, i + 1)
      if (i < 0) return null
    } else if (c === '>') return src.slice(start, i + 1)
  }
  return null
}

/** The innermost object literal around `index`, or null. */
function enclosingObject(src, index) {
  let depth = 0
  for (let i = index; i >= 0; i--) {
    if (src[i] === '}') depth++
    else if (src[i] === '{') {
      if (depth === 0) {
        const end = closing(src, i)
        return end < 0 ? null : src.slice(i, end)
      }
      depth--
    }
  }
  return null
}

const sourceFiles = (dir) =>
  existsSync(dir)
    ? readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((d) => d.isFile() && /\.tsx?$/.test(d.name) && !d.name.endsWith('.d.ts'))
        .map((d) => join(d.parentPath, d.name))
        .sort()
    : []

const iconNames = new Set(
  [...read(join(ROOT, 'packages/app-sdk/src/ui/icons.ts')).match(/ICON_NAMES = \[([\s\S]*?)\] as const/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]),
)
const locales = [...read(join(ROOT, 'apps/workspace-portal/src/i18n/config.ts')).match(/LOCALES = \[([^\]]*)\]/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1])

/** @typedef {{ app: string, rule: string, file: string, line: number, message: string }} Finding */

function check(app) {
  /** @type {Finding[]} */
  const out = []
  const dir = join(ROOT, 'essentials', app)
  const rel = (file) => relative(dir, file)
  const add = (rule, file, line, message) => out.push({ app, rule, file: relative(ROOT, file), line, message })
  const files = sourceFiles(join(dir, 'src')).map((file) => ({ file, src: withoutComments(read(file)) }))

  // nav-icon: every page in the navigation and every navigation entry names an icon the shell draws.
  const main = files.find((f) => rel(f.file) === 'src/main.tsx')
  const pages = []
  if (main) {
    for (const m of main.src.matchAll(/'(\/[^']*)':\s*\{/g)) {
      const end = closing(main.src, m.index + m[0].length - 1)
      const page = main.src.slice(m.index + m[0].length - 1, end)
      pages.push(m[1])
      const nav = /\bnav:\s*(true|false)\b/.exec(page)?.[1]
      if (nav === 'false' || (!nav && m[1].includes(':'))) continue
      const icon = /\bicon:\s*'([^']*)'/.exec(page)?.[1]
      if (!icon || !iconNames.has(icon)) add('nav-icon', main.file, lineOf(main.src, m.index), `the page ${m[1]} is in the navigation ${icon ? `with the icon '${icon}', which the shell does not draw` : 'without an icon'}`)
    }
  }
  // The entries of `navigation` are kept in src/main.tsx or src/nav.ts; elsewhere `{ title, path }` is a link, not one.
  for (const { file, src } of files.filter((f) => ['src/main.tsx', 'src/nav.ts'].includes(rel(f.file)))) {
    for (const m of src.matchAll(/\bpath:\s*'(\/[^']*)'/g)) {
      const entry = enclosingObject(src, m.index)
      if (!entry || !/\btitle:/.test(entry)) continue
      const icon = /\bicon:\s*'([^']*)'/.exec(entry)?.[1]
      if (!icon || !iconNames.has(icon)) add('nav-icon', file, lineOf(src, m.index), `the navigation entry ${m[1]} ${icon ? `names the icon '${icon}', which the shell does not draw` : 'has no icon'}`)
    }
  }

  // section-description: every SDK Section opens with a sentence on what it is for.
  for (const { file, src } of files) {
    if (!/import\s*\{[^}]*\bSection\b[^}]*\}\s*from\s*'@openbase\/app-sdk\/ui'/.test(src)) continue
    for (const m of src.matchAll(/<Section(?=[\s/>])/g)) {
      const tag = openingTag(src, m.index)
      if (tag === null) {
        add('section-description', file, lineOf(src, m.index), 'a <Section> this check cannot read; write its attributes plainly')
        continue
      }
      if (/\sdescription=/.test(tag) || /\{\s*\.\.\./.test(tag)) continue
      const at = /\stitle=/.exec(tag)
      const value = at && tag.slice(at.index + at[0].length)
      const title = !value ? null : value[0] === '{' ? value.slice(0, closing(value, 0)) : value.slice(0, value.indexOf(value[0], 1) + 1)
      add('section-description', file, lineOf(src, m.index), `the Section ${title ? `title=${title} ` : ''}has no description`)
    }
  }

  // internal-code: a legal obligation code is put into text a person reads.
  const field = `[\\w$]+(?:\\??\\.[\\w$]+)*\\??\\.(?:${CODE_FIELDS.join('|')})`
  for (const { file, src } of files) {
    const found = (index, what) => {
      const line = lineOf(src, index)
      add('internal-code', file, line, `shows the internal code ${what} to people; show its name (a string) instead`)
    }
    for (const m of src.matchAll(new RegExp(`\\s(?:value|title|subtitle|description|label|children|text)=\\{\\s*(${field})\\s*\\}`, 'g'))) found(m.index, m[1])
    for (const m of src.matchAll(new RegExp(`>\\s*\\{\\s*(${field})\\s*\\}`, 'g'))) found(m.index, m[1])
    // In a template literal: text a person reads has spaces or punctuation next to the code; a key or a path does not.
    for (const m of src.matchAll(new RegExp(`\\$\\{\\s*(${field})\\s*\\}`, 'g'))) {
      const before = src.slice(0, m.index)
      const left = before.slice(Math.max(before.lastIndexOf('`'), before.lastIndexOf('}')) + 1)
      const after = src.slice(m.index + m[0].length)
      const right = after.slice(0, Math.min(...['`', '${'].map((s) => after.indexOf(s)).filter((i) => i >= 0)))
      if (/[^\w./:-]/.test(left + right)) found(m.index, m[1])
    }
  }

  // strings: every key of the English source is filled in in every platform language (ADR 0051), with the plural
  // forms that language needs. Apps whose strings are typed `Record<Key, string>` in src/i18n.ts get this from tsc.
  const stringsDir = join(dir, 'strings')
  if (existsSync(join(stringsDir, 'en.json'))) {
    const en = JSON.parse(read(join(stringsDir, 'en.json')))
    const bases = new Set(Object.keys(en).filter((k) => PLURAL.test(k)).map((k) => k.replace(PLURAL, '')))
    for (const locale of locales.filter((l) => l !== 'en')) {
      const file = join(stringsDir, `${locale}.json`)
      if (!existsSync(file)) {
        add('strings', file, 1, `the app ships no ${locale}.json; every platform language is required`)
        continue
      }
      const table = JSON.parse(read(file))
      const filled = (k) => typeof table[k] === 'string' && table[k].trim() !== ''
      const missing = Object.keys(en).filter((k) => !PLURAL.test(k) && !filled(k))
      for (const base of bases) {
        for (const category of new Intl.PluralRules(locale).resolvedOptions().pluralCategories) {
          if (!filled(`${base}_${category}`)) missing.push(`${base}_${category}`)
        }
      }
      for (const k of missing) add('strings', file, 1, `the key ${k} is missing or empty in ${locale}.json`)
    }
  }

  // setup-checklist: an HR app with settings shows a SetupChecklist (HR Time's src/pages/setup-checklist.tsx).
  if (pages.some((p) => p === '/settings' || p === '/setup') && !files.some((f) => /<SetupChecklist[\s/>]/.test(f.src))) {
    add('setup-checklist', main.file, 1, 'the app has a settings page but renders no <SetupChecklist>')
  }

  return out
}

const asked = process.argv.slice(2)
const unknown = asked.filter((app) => !APPS.includes(app))
if (unknown.length) {
  console.error(`ui-rules: not an HR app of this check: ${unknown.join(', ')}. The HR apps are ${APPS.join(', ')}.`)
  process.exit(2)
}
const apps = asked.length ? asked : APPS
const findings = apps.flatMap(check)

for (const app of apps) {
  const own = findings.filter((f) => f.app === app)
  console.log(`\n${app}: ${own.length ? `${own.length} finding${own.length === 1 ? '' : 's'}` : 'no findings'}`)
  for (const f of own) console.log(`  ${f.rule.padEnd(19)} ${f.file}:${f.line}  ${f.message}`)
}
console.log(`\nui-rules: ${findings.length} findings in ${apps.length} HR app${apps.length === 1 ? '' : 's'}. The rules: docs/designs/hr-bundle/ui-rules.md`)
process.exit(findings.length ? 1 : 0)
