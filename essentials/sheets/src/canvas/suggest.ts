import { FUNCTIONS, functionNamed, type SheetFunction } from './functions'

export type Cell = { row: number; col: number }

export type Hint =
  | { kind: 'names'; names: readonly SheetFunction[] }
  | { kind: 'args'; fn: SheetFunction; argument: number }

/** The list stays short enough to read at a glance, as Excel's does. */
const MOST = 8

const WORD = /([A-Za-z][A-Za-z0-9.]*)$/
/** A name can only begin where a value can; after `:`, `!`, `$` or `_` the word is part of a reference. */
const NAME_STARTS_AFTER = /[=(,;+\-*/^&<>= %]/
/** The caret stands inside a name or before an open call, so the word is not one being typed. */
const NAME_CONTINUES = /[A-Za-z0-9._(]/

type Call = { name: string; argument: number }

/** The calls still open at the end of `head`, innermost last, and whether it ends inside a text. */
function openCalls(head: string): { calls: Call[]; quoted: boolean } {
  const calls: Call[] = []
  let quoted: string | false = false
  for (let i = 0; i < head.length; i++) {
    const ch = head[i]
    if (quoted) {
      if (ch !== quoted) continue
      if (head[i + 1] === quoted) i += 1
      else quoted = false
      continue
    }
    if (ch === '"' || ch === "'") quoted = ch
    else if (ch === '(') calls.push({ name: WORD.exec(head.slice(0, i))?.[1]?.toUpperCase() ?? '', argument: 0 })
    else if (ch === ')') calls.pop()
    else if (ch === ',') {
      const inner = calls[calls.length - 1]
      if (inner) inner.argument += 1
    }
  }
  return { calls, quoted: quoted !== false }
}

/** Shortest first, so `=S` offers SUM before SUBSTITUTE and the first entry is the likely one. */
function matching(prefix: string): readonly SheetFunction[] {
  const start = prefix.toUpperCase()
  return FUNCTIONS.filter((f) => f.name.startsWith(start))
    .sort((a, b) => a.name.length - b.name.length || (a.name < b.name ? -1 : 1))
    .slice(0, MOST)
}

/** The name being typed at the caret, or null where the letters belong to a reference or a written call. */
export function typedName(text: string, caret: number): string | null {
  const head = text.slice(0, caret)
  const word = WORD.exec(head)?.[1]
  if (!word) return null
  const before = head[head.length - word.length - 1]
  const after = text[caret]
  if (before !== undefined && !NAME_STARTS_AFTER.test(before)) return null
  return after !== undefined && NAME_CONTINUES.test(after) ? null : word
}

/**
 * What to offer for a cell holding `text` with the caret at `caret`: the
 * functions a half-typed name could become, else the arguments of the call
 * being filled in. Nothing outside a formula, and nothing inside a text.
 */
export function hintFor(text: string, caret: number): Hint | null {
  if (!text.startsWith('=') || caret < 1 || caret > text.length) return null
  const head = text.slice(0, caret)
  const { calls, quoted } = openCalls(head)
  if (quoted) return null
  const typed = typedName(text, caret)
  if (typed) {
    const names = matching(typed)
    if (names.length) return { kind: 'names', names }
  }
  const inner = calls[calls.length - 1]
  const fn = inner ? functionNamed(inner.name) : null
  return fn && inner ? { kind: 'args', fn, argument: inner.argument } : null
}

/** Which argument the hint marks, counting a repeating last one for every further argument. */
export function argumentAt(f: SheetFunction, index: number): number | null {
  const last = f.args.length - 1
  if (last < 0) return null
  if (index <= last) return index
  return f.args[last]?.repeat ? last : null
}

/** The chosen function in place of the half-typed name, with the caret inside its brackets. */
export function complete(text: string, caret: number, f: SheetFunction): { text: string; caret: number } {
  const typed = WORD.exec(text.slice(0, caret))?.[1] ?? ''
  const at = caret - typed.length
  const call = f.args.length ? `${f.name}(` : `${f.name}()`
  return { text: `${text.slice(0, at)}${call}${text.slice(caret)}`, caret: at + call.length }
}

/** A cell reference may be written where a value may: after `=`, a bracket, a separator or an operator. */
const REFERENCE_STARTS_AFTER = /[=(,;:+\-*/^&<>]/
/** What a reference written in front of it would run into, leaving one word or two values side by side. */
const REFERENCE_RUNS_INTO = /[\p{L}\p{N}$_.'"([{!#]/u

/** Whether the stretch from `start` to `end` may be replaced by a reference; spaces around it do not count. */
export function canReference(text: string, start: number, end: number = start): boolean {
  if (!text.startsWith('=') || start < 1 || end > text.length) return false
  if (openCalls(text.slice(0, start)).quoted || openCalls(text.slice(0, end)).quoted) return false
  const before = text.slice(0, start).trimEnd().at(-1)
  const after = text.slice(end).trimStart().charAt(0)
  return before !== undefined && REFERENCE_STARTS_AFTER.test(before) && !REFERENCE_RUNS_INTO.test(after)
}

export function a1(cell: Cell): string {
  let n = cell.col + 1
  let name = ''
  while (n > 0) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name
    n = Math.floor((n - 1) / 26)
  }
  return `${name}${cell.row + 1}`
}

/** `A1` for one cell, `A1:B3` for a rectangle, whichever corner it was dragged from. */
export function a1Range(from: Cell, to: Cell): string {
  const top = { row: Math.min(from.row, to.row), col: Math.min(from.col, to.col) }
  const bottom = { row: Math.max(from.row, to.row), col: Math.max(from.col, to.col) }
  return top.row === bottom.row && top.col === bottom.col ? a1(top) : `${a1(top)}:${a1(bottom)}`
}

/**
 * The brackets a formula still has open, closed. Excel closes them when the person
 * commits; BetterOffice stores `=SUM(A1:A3` as text instead, and the cell shows an error.
 */
export function closeBrackets(text: string): string {
  if (!text.startsWith('=')) return text
  const { calls, quoted } = openCalls(text)
  return quoted || !calls.length ? text : `${text}${')'.repeat(calls.length)}`
}
