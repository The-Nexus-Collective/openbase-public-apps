#!/usr/bin/env node
// Essentials that carry the same code as identical copies: an Essential publishes only its own folder, so they cannot
// share a package. This check fails when the copies of a group differ, or when an app of a group lacks a file.
// A change to shared code goes into every app of its group in one pull request.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '../..')

const GROUPS = [
  {
    // The step engine (decision O1, docs/designs/hr-bundle/onboarding/checklist.md).
    name: 'engine',
    apps: ['onboarding', 'offboarding'],
    dirs: ['engine'],
    files: ['tests/engine.test.ts'],
  },
  {
    // A table as a CSV file in the reader's language (packages/reference/guide/exports.md).
    name: 'table-csv',
    apps: ['hr-core', 'hr-analytics', 'leave', 'time', 'onboarding', 'offboarding', 'payroll-data', 'compensation'],
    dirs: [],
    files: ['shared/table-csv.ts', 'tests/table-csv.test.ts'],
  },
  {
    // Every collection field named in each language from the app's strings (OPEN-303).
    name: 'field-titles',
    apps: ['hr-core', 'hr-analytics', 'leave', 'time', 'onboarding', 'offboarding', 'payroll-data', 'compensation', 'references', 'approvals'],
    dirs: [],
    files: ['shared/field-titles.ts', 'tests/field-titles.test.ts'],
  },
]

/** The group's files in one app, relative to the app folder. */
const filesOf = (group, app) => {
  const base = join(ROOT, 'essentials', app)
  const inDirs = group.dirs.flatMap((d) =>
    existsSync(join(base, d))
      ? readdirSync(join(base, d), { recursive: true, withFileTypes: true })
          .filter((e) => e.isFile())
          .map((e) => relative(base, join(e.parentPath, e.name)))
      : [],
  )
  return [...inDirs, ...group.files.filter((f) => existsSync(join(base, f)))].sort()
}

const problems = []
for (const group of GROUPS) {
  const copies = group.apps.map((app) => ({ app, dir: join(ROOT, 'essentials', app), files: filesOf(group, app) }))
  const all = [...new Set([...group.files, ...copies.flatMap((c) => c.files)])].sort()
  const [a] = copies
  for (const f of all) {
    const lacking = copies.filter((c) => !c.files.includes(f)).map((c) => c.app)
    if (lacking.length) {
      problems.push(`${group.name}: ${f} is missing in ${lacking.join(', ')}`)
      continue
    }
    const text = readFileSync(join(a.dir, f), 'utf8')
    const differ = copies.filter((c) => readFileSync(join(c.dir, f), 'utf8') !== text).map((c) => c.app)
    if (differ.length) problems.push(`${group.name}: ${f} in ${differ.join(', ')} differs from ${a.app}`)
  }
  if (!problems.some((p) => p.startsWith(`${group.name}:`))) console.log(`${group.name}: the copies of ${group.apps.join(', ')} agree`)
}

if (problems.length) {
  for (const p of problems) console.error(`::error::${p}`)
  console.error('Shared code is kept as identical copies: change it in every app of its group in one pull request (scripts/essentials/shared-copies.mjs).')
  process.exit(1)
}
