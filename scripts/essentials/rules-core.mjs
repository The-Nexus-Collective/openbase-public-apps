#!/usr/bin/env node
// Leave, Time, Payroll data, Onboarding and Offboarding each carry the shared part of their country rule packs in rules/core/: an Essential
// publishes only its own folder, so they cannot share a package (docs/designs/hr-bundle/country-rule-packs.md, 6.1).
// This check fails when the copies differ, or when a value key two apps read has different rows in their values.json.
// A change to the core goes into every app in one pull request. Apps without rules/core yet are left out.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '../..')
const APPS = ['leave', 'time', 'payroll-data', 'onboarding', 'offboarding', 'compensation']

const files = (dir) =>
  existsSync(dir)
    ? readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((d) => d.isFile())
        .map((d) => relative(dir, join(d.parentPath, d.name)))
        .sort()
    : null

const problems = []
const cores = APPS.map((app) => ({ app, dir: join(ROOT, 'essentials', app, 'rules', 'core') })).map((c) => ({ ...c, files: files(c.dir) }))
const present = cores.filter((c) => c.files)

const rowsOf = (app) => {
  const root = join(ROOT, 'essentials', app, 'rules')
  const out = new Map()
  for (const country of readdirSync(root)) {
    const file = join(root, country, 'values.json')
    if (country === 'core' || !existsSync(file)) continue
    const { values = [] } = JSON.parse(readFileSync(file, 'utf8'))
    for (const row of values) out.set(row.key, [...(out.get(row.key) ?? []), row])
  }
  return out
}
const canon = (rows) => JSON.stringify([...rows].sort((x, y) => x.validFrom.localeCompare(y.validFrom)))

if (present.length >= 2) {
  const [a, ...others] = present
  for (const b of others) {
    for (const f of new Set([...a.files, ...b.files])) {
      if (!a.files.includes(f) || !b.files.includes(f)) {
        problems.push(`rules/core/${f} is only in ${a.files.includes(f) ? a.app : b.app}, not in ${a.files.includes(f) ? b.app : a.app}`)
        continue
      }
      if (readFileSync(join(a.dir, f), 'utf8') !== readFileSync(join(b.dir, f), 'utf8')) problems.push(`rules/core/${f} differs between ${a.app} and ${b.app}`)
    }
  }
  const tables = present.map((c) => ({ app: c.app, rows: rowsOf(c.app) }))
  for (let i = 0; i < tables.length; i++) {
    for (let j = i + 1; j < tables.length; j++) {
      const [left, right] = [tables[i], tables[j]]
      for (const [key, rows] of left.rows) {
        if (right.rows.has(key) && canon(rows) !== canon(right.rows.get(key))) problems.push(`value ${key} has different rows in ${left.app} and ${right.app}`)
      }
    }
  }
} else {
  console.log(`rules/core: only in ${present.map((c) => c.app).join(', ') || 'no app'} so far; nothing to compare`)
}

if (problems.length) {
  for (const p of problems) console.error(`::error::${p}`)
  console.error('Leave, Time, Payroll data, Onboarding and Offboarding share rules/core and the rows of keys two of them read: change them in every app in one pull request.')
  process.exit(1)
}
console.log(`rules/core: the shared rules of ${present.map((c) => c.app).join(', ')} agree`)
