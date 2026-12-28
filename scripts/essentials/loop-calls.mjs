#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import ts from 'typescript'

const ROOT = resolve(import.meta.dirname, '../..')
const ESSENTIALS = join(ROOT, 'essentials')
const LIST = join(import.meta.dirname, 'loop-calls.json')
const GUIDE = 'read what the loop needs with one list ({ id: { in } }) before it and write with one atomic or patch after it: packages/reference/guide/performance.md'

const ITERATING = new Set(['map', 'flatMap', 'forEach', 'filter', 'some', 'every', 'reduce', 'find'])
const PAGING = /cursor|next|page|offset|after/i

const rootName = (expr) => {
  let e = expr
  while (ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e) || ts.isCallExpression(e) || ts.isNonNullExpression(e) || ts.isParenthesizedExpression(e)) e = e.expression
  return ts.isIdentifier(e) ? e.text : null
}

const pagedFor = (node) => {
  const inc = node.incrementor
  return Boolean(inc && ts.isBinaryExpression(inc) && inc.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken && !(ts.isNumericLiteral(inc.right) && inc.right.text === '1'))
}

const pagedWhile = (node) => {
  let paged = false
  const visit = (n) => {
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(n.left) && PAGING.test(n.left.text)) paged = true
    if (!paged) ts.forEachChild(n, visit)
  }
  visit(node.statement)
  return paged
}

const iterating = (node) => (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) && Boolean(node.parent) && ts.isCallExpression(node.parent) && node.parent.arguments.includes(node) && ts.isPropertyAccessExpression(node.parent.expression) && ITERATING.has(node.parent.expression.name.text)

export function loopCalls(file, text = readFileSync(file, 'utf8')) {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const found = []
  const visit = (node, inLoop) => {
    if (ts.isFunctionDeclaration(node) || ((ts.isArrowFunction(node) || ts.isFunctionExpression(node)) && !iterating(node))) {
      ts.forEachChild(node, (c) => visit(c, false))
      return
    }
    const chained = Boolean(node.parent) && ts.isPropertyAccessExpression(node.parent) && ts.isCallExpression(node.parent.parent) && node.parent.parent.expression === node.parent
    if (inLoop && !chained && ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && rootName(node.expression) === 'ctx') found.push(sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1)
    if (ts.isForStatement(node)) {
      for (const c of [node.initializer, node.condition, node.incrementor]) if (c) visit(c, inLoop)
      visit(node.statement, inLoop || !pagedFor(node))
      return
    }
    if (ts.isForOfStatement(node) || ts.isForInStatement(node)) {
      visit(node.expression, inLoop)
      visit(node.statement, true)
      return
    }
    if (ts.isWhileStatement(node) || ts.isDoStatement(node)) {
      visit(node.expression, inLoop)
      visit(node.statement, inLoop || !pagedWhile(node))
      return
    }
    ts.forEachChild(node, (c) => visit(c, inLoop || iterating(node)))
  }
  visit(sf, false)
  return found
}

function filesOf(app) {
  const dir = join(ESSENTIALS, app, 'server')
  if (!existsSync(dir)) return []
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile() && d.name.endsWith('.ts') && !d.name.endsWith('.d.ts') && !d.name.endsWith('.test.ts'))
    .map((d) => relative(join(ESSENTIALS, app), join(d.parentPath, d.name)).split('\\').join('/'))
    .sort()
}

export function essentialApps(given = []) {
  const all = readdirSync(ESSENTIALS, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(ESSENTIALS, d.name, 'openbase.app.ts')))
    .map((d) => d.name)
    .sort()
  const unknown = given.filter((a) => !all.includes(a))
  if (unknown.length) throw new Error(`not an essential app: ${unknown.join(', ')}`)
  return given.length ? given : all
}

export function check(apps, seed = false) {
  const listed = existsSync(LIST) ? JSON.parse(readFileSync(LIST, 'utf8')) : {}
  const next = { ...listed }
  const problems = []
  const lower = []
  for (const app of apps) {
    const known = listed[app] ?? {}
    const kept = {}
    const files = filesOf(app)
    for (const file of files) {
      const lines = loopCalls(join(ESSENTIALS, app, file))
      const allowed = seed ? lines.length : (known[file] ?? 0)
      const path = `essentials/${app}/${file}`
      if (lines.length > allowed) problems.push({ path, line: lines[0], text: `${lines.length} platform call${lines.length === 1 ? '' : 's'} inside loops (lines ${lines.join(', ')})${allowed ? `, listed at ${allowed}` : ''}: ${GUIDE}` })
      if (lines.length < allowed) lower.push({ path, line: lines[0] ?? 1, text: `${lines.length} platform calls inside loops now, listed at ${allowed}` })
      if (lines.length) kept[file] = Math.min(lines.length, allowed || lines.length)
    }
    for (const file of Object.keys(known)) if (!files.includes(file)) lower.push({ path: `essentials/${app}/${file}`, line: 1, text: 'listed file is gone or renamed' })
    if (Object.keys(kept).length) next[app] = kept
    else delete next[app]
  }
  const sorted = Object.fromEntries(Object.keys(next).sort().map((k) => [k, next[k]]))
  return { problems, lower, out: sorted, changed: JSON.stringify(sorted) !== JSON.stringify(listed) }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2)
  const seed = args.includes('--seed')
  const write = seed || args.includes('--write')
  const apps = essentialApps(args.filter((a) => !a.startsWith('--')))
  const { problems, lower, out, changed } = check(apps, seed)
  const say = (level, p) => console.log(process.env.GITHUB_ACTIONS ? `::${level} file=${p.path},line=${p.line}::${p.text}` : `  ${level}: ${p.path}:${p.line} ${p.text}`)
  for (const p of problems) say('error', p)
  if (write) {
    if (changed) writeFileSync(LIST, `${JSON.stringify(out, null, 2)}\n`)
    for (const l of lower) say('notice', { ...l, text: `${l.text}: lowered in ${relative(ROOT, LIST)}` })
  } else {
    for (const l of lower) say('error', { ...l, text: `${l.text}: lower ${relative(ROOT, LIST)} with node scripts/essentials/loop-calls.mjs --write` })
  }
  const failed = problems.length + (write ? 0 : lower.length)
  console.log(`loop-calls: ${apps.length} apps, ${failed} finding${failed === 1 ? '' : 's'}`)
  process.exit(failed ? 1 : 0)
}
