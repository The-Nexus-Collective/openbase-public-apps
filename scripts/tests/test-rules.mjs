#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import ts from 'typescript'

const ROOT = resolve(import.meta.dirname, '../..')
const LIST = join(import.meta.dirname, 'test-rules.json')
const RULES = 'docs/guide/11-codebase.md, "Tests"'

export const LIMITS = { lines: 30, awaits: 15, settles: 2, scenarios: 1 }
const WHAT = { lines: 'lines', awaits: 'awaited steps', settles: 'settles or fired triggers', scenarios: 'scenarios' }
const TEST_FILE = /\.(test|spec)\.(ts|tsx|mts|cts|js|mjs)$/
const WAIT = /\bsetTimeout\s*\(|\bsetInterval\s*\(|\bsleep\s*\(|\bdelay\s*\(\s*\d|['"](node:)?timers\/promises['"]/g
const FAKE_CLOCK = /useFakeTimers|mock\.timers|FakeTimers|installClock|fakeClock/
const YIELD = /,\s*0\s*\)/

const kindOf = (file) => (file.endsWith('.tsx') ? ts.ScriptKind.TSX : /\.(js|mjs)$/.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS)
const rootName = (expr) => {
  let e = expr
  while (ts.isPropertyAccessExpression(e) || ts.isCallExpression(e) || ts.isElementAccessExpression(e)) e = e.expression
  return ts.isIdentifier(e) ? e.text : null
}
const titleOf = (arg) => (arg && (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) ? arg.text : arg ? arg.getText() : '')
const SUITE = new Set(['describe', 'suite'])
const CASE = new Set(['it', 'test'])

export function testShapes(file, text = readFileSync(file, 'utf8')) {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kindOf(file))
  const out = []
  const visit = (node, suites) => {
    if (ts.isCallExpression(node)) {
      const root = rootName(node.expression)
      const body = node.arguments.find((a) => ts.isArrowFunction(a) || ts.isFunctionExpression(a))
      if (root && SUITE.has(root) && body) {
        ts.forEachChild(body, (c) => visit(c, [...suites, titleOf(node.arguments[0])]))
        return
      }
      if (root && CASE.has(root) && body) {
        const title = titleOf(node.arguments[0])
        let awaits = 0
        let settles = 0
        const count = (n) => {
          if (ts.isAwaitExpression(n)) awaits++
          if (ts.isCallExpression(n)) {
            const callee = n.expression
            const name = ts.isPropertyAccessExpression(callee) ? callee.name.text : ts.isIdentifier(callee) ? callee.text : ''
            if (name === 'settle' || (name === 'fire' && ts.isPropertyAccessExpression(callee) && /triggers/.test(callee.expression.getText(sf)))) settles++
          }
          ts.forEachChild(n, count)
        }
        count(body.body)
        const start = sf.getLineAndCharacterOfPosition(body.body.getStart(sf)).line
        const end = sf.getLineAndCharacterOfPosition(body.body.getEnd()).line
        out.push({
          name: [...suites, title].filter(Boolean).join(' '),
          line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
          lines: Math.max(0, end - start - 1),
          awaits,
          settles,
          scenarios: (title.match(/\[S\d+\]/g) ?? []).length,
        })
        return
      }
    }
    ts.forEachChild(node, (c) => visit(c, suites))
  }
  visit(sf, [])
  return out
}

export function realWaits(text) {
  if (FAKE_CLOCK.test(text)) return []
  const lines = text.split('\n')
  const found = []
  lines.forEach((line, i) => {
    for (const _ of line.matchAll(WAIT)) if (!YIELD.test(line)) found.push(i + 1)
  })
  return found
}

export function testFiles(paths = []) {
  const listed = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', ...paths], { cwd: ROOT, encoding: 'utf8' })
  return listed
    .split('\n')
    .filter((f) => TEST_FILE.test(f) && !f.includes('node_modules/') && !f.startsWith('archive/') && existsSync(join(ROOT, f)))
    .sort()
}

export function check(files, seed = false) {
  const listed = existsSync(LIST) ? JSON.parse(readFileSync(LIST, 'utf8')) : {}
  const next = { ...listed }
  const problems = []
  const lower = []
  for (const file of files) {
    const text = readFileSync(join(ROOT, file), 'utf8')
    const known = listed[file] ?? {}
    const kept = {}
    const waits = realWaits(text)
    const allowedWaits = seed ? waits.length : (known.waits ?? 0)
    if (waits.length > allowedWaits) problems.push({ file, line: waits[0], text: `${waits.length} real wait${waits.length === 1 ? '' : 's'} (lines ${waits.join(', ')})${allowedWaits ? `, listed at ${allowedWaits}` : ''}: fake the clock or settle the triggers instead, never wait on real time (${RULES})` })
    if (waits.length < allowedWaits) lower.push({ file, line: waits[0] ?? 1, text: `${waits.length} real waits now, listed at ${allowedWaits}` })
    if (waits.length) kept.waits = Math.min(waits.length, allowedWaits || waits.length)
    const shapes = testShapes(join(ROOT, file), text)
    const seen = new Set()
    const tests = {}
    for (const shape of shapes) {
      let n = 1
      while (seen.has(n === 1 ? shape.name : `${shape.name} (${n})`)) n++
      const t = { ...shape, name: n === 1 ? shape.name : `${shape.name} (${n})` }
      seen.add(t.name)
      const allowed = seed ? t : (known.tests?.[t.name] ?? {})
      const over = {}
      for (const metric of Object.keys(LIMITS)) {
        const limit = Math.max(LIMITS[metric], allowed[metric] ?? 0)
        if (t[metric] > limit) problems.push({ file, line: t.line, text: `test has ${t[metric]} ${WHAT[metric]}, ${allowed[metric] ? `listed at ${allowed[metric]}` : `the limit is ${LIMITS[metric]}`}: "${t.name}". One scenario per test, the smallest data that shows it, settle once; split a long test into targeted ones (${RULES})` })
        if (t[metric] > LIMITS[metric]) over[metric] = Math.min(t[metric], allowed[metric] ?? t[metric])
        if (allowed[metric] && t[metric] < allowed[metric]) lower.push({ file, line: t.line, text: `test has ${t[metric]} ${WHAT[metric]} now, listed at ${allowed[metric]}: "${t.name}"` })
      }
      if (Object.keys(over).length) tests[t.name] = over
    }
    for (const name of Object.keys(known.tests ?? {})) if (!seen.has(name)) lower.push({ file, line: 1, text: `listed test is gone or renamed: "${name}"` })
    if (Object.keys(tests).length) kept.tests = tests
    if (Object.keys(kept).length) next[file] = kept
    else delete next[file]
  }
  const sorted = Object.fromEntries(Object.keys(next).sort().map((k) => [k, next[k]]))
  return { problems, lower, out: sorted, changed: JSON.stringify(sorted) !== JSON.stringify(listed) }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2)
  const seed = args.includes('--seed')
  const write = seed || args.includes('--write')
  const paths = args.filter((a) => !a.startsWith('--'))
  const files = testFiles(paths)
  const whole = paths.length === 0
  const { problems, lower, out, changed } = check(files, seed)
  if (whole) {
    for (const file of Object.keys(out)) if (!files.includes(file)) delete out[file]
  }
  const say = (level, p) => console.log(process.env.GITHUB_ACTIONS ? `::${level} file=${p.file},line=${p.line}::${p.text}` : `  ${level}: ${p.file}:${p.line} ${p.text}`)
  const gone = whole ? Object.keys(JSON.parse(existsSync(LIST) ? readFileSync(LIST, 'utf8') : '{}')).filter((f) => !files.includes(f)).map((file) => ({ file, line: 1, text: 'listed test file is gone or renamed' })) : []
  for (const p of problems) say('error', p)
  if (write) {
    if (changed || gone.length) writeFileSync(LIST, `${JSON.stringify(out, null, 2)}\n`)
    for (const l of [...lower, ...gone]) say('notice', { ...l, text: `${l.text}: lowered in ${relative(ROOT, LIST)}` })
  } else {
    for (const l of [...lower, ...gone]) say('error', { ...l, text: `${l.text}: lower ${relative(ROOT, LIST)} with node scripts/tests/test-rules.mjs --write` })
  }
  const failed = problems.length + (write ? 0 : lower.length + gone.length)
  console.log(`test-rules: ${files.length} test files, ${failed} finding${failed === 1 ? '' : 's'}`)
  process.exit(failed ? 1 : 0)
}
