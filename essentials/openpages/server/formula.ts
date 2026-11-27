import { expand, pattern, PATTERN_STEPS, PatternError, search, searchAll, type Found } from './formula-regex'

export const FORMULA_MAX = 1_000
export const FORMULA_TOKENS = 400
export const FORMULA_DEPTH = 30
export const FORMULA_STEPS = 5_000
export const FORMULA_TEXT = 2_000
export const FORMULA_LIST = 500
export const FORMULA_VARS = 10

export type DateValue = { date: number; time: boolean }
export type Value = number | string | boolean | null | DateValue | Value[]
export type Node =
  | { k: 'lit'; v: Value }
  | { k: 'prop'; name: string }
  | { k: 'var'; name: string }
  | { k: 'list'; items: Node[] }
  | { k: 'let'; names: string[]; values: Node[]; body: Node }
  | { k: 'not'; a: Node }
  | { k: 'neg'; a: Node }
  | { k: 'bin'; op: string; a: Node; b: Node }
  | { k: 'call'; fn: string; args: Node[] }

export class FormulaError extends Error {}

type Token = { t: 'num'; v: number } | { t: 'str'; v: string } | { t: 'id'; v: string } | { t: 'op'; v: string }

const OPS = ['==', '!=', '<=', '>=', '&&', '||', '+', '-', '*', '/', '%', '<', '>', '(', ')', '[', ']', '.', ',', '!', '=']
const ENDS_VALUE = (t: Token | undefined) => !!t && (t.t !== 'op' || t.v === ')' || t.v === ']')

function tokenize(src: string): Token[] {
  const out: Token[] = []
  let i = 0
  while (i < src.length) {
    if (out.length > FORMULA_TOKENS) throw new FormulaError(`A formula has at most ${FORMULA_TOKENS} parts`)
    const c = src[i]!
    if (/\s/.test(c)) {
      i++
      continue
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? '') && !ENDS_VALUE(out[out.length - 1]))) {
      const m = /^(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(i))
      if (!m) throw new FormulaError(`Unexpected "${c}"`)
      const n = Number(m[0])
      if (!Number.isFinite(n)) throw new FormulaError(`${m[0]} is too large a number`)
      out.push({ t: 'num', v: n })
      i += m[0].length
      continue
    }
    if (c === '"') {
      let s = ''
      i++
      for (;;) {
        if (i >= src.length) throw new FormulaError('A text is not closed with "')
        const d = src[i]!
        if (d === '"') break
        if (d === '\\') {
          const e = src[i + 1]
          if (e === undefined) throw new FormulaError('A text is not closed with "')
          s += e === 'n' ? '\n' : e
          i += 2
          continue
        }
        s += d
        i++
      }
      i++
      out.push({ t: 'str', v: s })
      continue
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))!
      out.push({ t: 'id', v: m[0] })
      i += m[0].length
      continue
    }
    const op = OPS.find((o) => src.startsWith(o, i))
    if (!op) throw new FormulaError(`Unexpected "${c}"`)
    out.push({ t: 'op', v: op === '=' ? '==' : op })
    i += op.length
  }
  return out
}

const FUNCTIONS = new Map<string, [number, number]>(Object.entries({
  if: [3, 3],
  concat: [1, 20],
  length: [1, 1],
  lower: [1, 1],
  upper: [1, 1],
  contains: [2, 2],
  round: [1, 2],
  floor: [1, 1],
  ceil: [1, 1],
  abs: [1, 1],
  min: [1, 20],
  max: [1, 20],
  now: [0, 0],
  today: [0, 0],
  dateAdd: [3, 3],
  dateBetween: [3, 3],
  format: [1, 1],
  empty: [1, 1],
  prop: [1, 1],
  let: [3, 3],
  lets: [3, 1 + 2 * FORMULA_VARS],
  at: [2, 2],
  first: [1, 1],
  last: [1, 1],
  slice: [2, 3],
  sort: [1, 1],
  reverse: [1, 1],
  join: [2, 2],
  unique: [1, 1],
  includes: [2, 2],
  flat: [1, 1],
  sum: [1, 20],
  filter: [2, 2],
  map: [2, 2],
  find: [2, 2],
  findIndex: [2, 2],
  some: [2, 2],
  every: [2, 2],
  test: [2, 2],
  match: [2, 2],
  replace: [3, 3],
  replaceAll: [3, 3],
  split: [2, 2],
  style: [1, 20],
  unstyle: [1, 20],
} as Record<string, [number, number]>))

export const FORMULA_FUNCTIONS: readonly { name: string; min: number; max: number }[] = [...FUNCTIONS].map(([name, [min, max]]) => ({ name, min, max }))
const CALLBACKS = new Set(['filter', 'map', 'find', 'findIndex', 'some', 'every'])
const NO_DOT = new Set(['if', 'let', 'lets', 'prop', 'now', 'today'])
const RESERVED = new Set(['true', 'false', 'not', 'and', 'or', 'current', 'index'])

export function parseFormula(src: string): Node {
  if (typeof src !== 'string' || !src.trim()) throw new FormulaError('The formula is empty')
  if (src.length > FORMULA_MAX) throw new FormulaError(`A formula has at most ${FORMULA_MAX} characters`)
  const tokens = tokenize(src)
  let at = 0
  let depth = 0
  const scope: string[] = []
  const peek = () => tokens[at]
  const isOp = (v: string) => peek()?.t === 'op' && peek()!.v === v
  const expect = (v: string) => {
    if (!isOp(v)) throw new FormulaError(`Expected "${v}"`)
    at++
  }
  const deeper = <T>(fn: () => T): T => {
    if (++depth > FORMULA_DEPTH) throw new FormulaError(`A formula nests at most ${FORMULA_DEPTH} levels`)
    try {
      return fn()
    } finally {
      depth--
    }
  }
  const binary = (next: () => Node, ops: string[], words: Record<string, string> = {}) => (): Node => {
    let a = next()
    for (;;) {
      const t = peek()
      const op = t?.t === 'op' && ops.includes(t.v) ? t.v : t?.t === 'id' && words[t.v] ? words[t.v]! : null
      if (!op) return a
      at++
      const b = next()
      a = { k: 'bin', op, a, b }
    }
  }
  const primary = (): Node =>
    deeper(() => {
      const t = peek()
      if (!t) throw new FormulaError('The formula ends too early')
      if (t.t === 'num') {
        at++
        return { k: 'lit', v: t.v }
      }
      if (t.t === 'str') {
        at++
        return { k: 'lit', v: t.v }
      }
      if (t.t === 'op' && t.v === '(') {
        at++
        const inner = or()
        expect(')')
        return inner
      }
      if (t.t === 'op' && t.v === '-') {
        at++
        return { k: 'neg', a: dotted() }
      }
      if (t.t === 'op' && t.v === '!') {
        at++
        return { k: 'not', a: dotted() }
      }
      if (t.t === 'op' && t.v === '[') {
        at++
        const items: Node[] = []
        if (!isOp(']')) {
          for (;;) {
            items.push(or())
            if (isOp(',')) at++
            else break
          }
        }
        expect(']')
        if (items.length > FORMULA_LIST) throw new FormulaError(`A list has at most ${FORMULA_LIST} items`)
        return { k: 'list', items }
      }
      if (t.t === 'id') {
        at++
        if (t.v === 'true' || t.v === 'false') return { k: 'lit', v: t.v === 'true' }
        if (t.v === 'not') return { k: 'not', a: dotted() }
        if (scope.includes(t.v) && !isOp('(')) return { k: 'var', name: t.v }
        if (t.v === 'let' || t.v === 'lets') return bindings(t.v)
        return callOf(t.v, [])
      }
      throw new FormulaError(`Unexpected "${t.v}"`)
    })
  const name = (): string => {
    const t = peek()
    if (t?.t !== 'id' || RESERVED.has(t.v)) throw new FormulaError('let() names each value with a word, such as let(total, 1 + 2, total * 2)')
    at++
    return t.v
  }
  const bindings = (fn: string): Node => {
    expect('(')
    const names: string[] = []
    const values: Node[] = []
    const before = scope.length
    try {
      for (;;) {
        const n = name()
        expect(',')
        values.push(or())
        names.push(n)
        scope.push(n)
        expect(',')
        if (fn === 'let' || names.length >= FORMULA_VARS) break
        const after = tokens[at + 1]
        if (peek()?.t !== 'id' || !(after?.t === 'op' && after.v === ',')) break
      }
      const body = or()
      expect(')')
      return { k: 'let', names, values, body }
    } finally {
      scope.length = before
    }
  }
  const callOf = (fn: string, receiver: Node[]): Node => {
    const arity = FUNCTIONS.get(fn)
    if (!arity) throw new FormulaError(`Unknown name "${fn}"`)
    expect('(')
    const args: Node[] = [...receiver]
    if (!isOp(')')) {
      for (;;) {
        const callback = CALLBACKS.has(fn) && args.length === 1
        if (callback) scope.push('current', 'index')
        try {
          args.push(or())
        } finally {
          if (callback) scope.length -= 2
        }
        if (isOp(',')) at++
        else break
      }
    }
    expect(')')
    if (args.length < arity[0] || args.length > arity[1]) throw new FormulaError(`${fn}() takes ${arity[0] === arity[1] ? arity[0] : `${arity[0]} to ${arity[1]}`} values`)
    if (fn === 'prop') {
      const n = args[0]
      if (n?.k !== 'lit' || typeof n.v !== 'string') throw new FormulaError('prop() takes the name of a property in quotes')
      return { k: 'prop', name: n.v }
    }
    return { k: 'call', fn, args }
  }
  const dotted = (): Node => {
    let a = primary()
    while (isOp('.')) {
      at++
      const t = peek()
      if (t?.t !== 'id' || NO_DOT.has(t.v)) throw new FormulaError('A dot is followed by a function, such as "text".upper()')
      at++
      const receiver = a
      a = deeper(() => callOf(t.v, [receiver]))
    }
    return a
  }
  const mul = binary(dotted, ['*', '/', '%'])
  const add = binary(mul, ['+', '-'])
  const cmp = binary(add, ['==', '!=', '<', '<=', '>', '>='])
  const and = binary(cmp, ['&&'], { and: '&&' })
  const or = binary(and, ['||'], { or: '||' })
  const tree = or()
  if (at < tokens.length) throw new FormulaError(`Unexpected "${(tokens[at] as Token).v}"`)
  return tree
}

export function formulaRefs(node: Node, out: Set<string> = new Set()): Set<string> {
  if (node.k === 'prop') out.add(node.name)
  else if (node.k === 'not' || node.k === 'neg') formulaRefs(node.a, out)
  else if (node.k === 'bin') formulaRefs(node.a, formulaRefs(node.b, out))
  else if (node.k === 'call') for (const a of node.args) formulaRefs(a, out)
  else if (node.k === 'list') for (const a of node.items) formulaRefs(a, out)
  else if (node.k === 'let') for (const a of [...node.values, node.body]) formulaRefs(a, out)
  return out
}

export type Env = { get: (name: string) => Value; now: Date; steps: { left: number }; vars?: Map<string, Value> }

const CHARS_PER_STEP = 64

function charge(env: Env, chars: number): void {
  env.steps.left -= Math.floor(chars / CHARS_PER_STEP)
  if (env.steps.left < 0) throw new FormulaError('The formula takes too many steps')
}

const isDate = (v: Value): v is DateValue => !!v && typeof v === 'object' && !Array.isArray(v)
const isList = (v: Value): v is Value[] => Array.isArray(v)
const DAY = 86_400_000
const DATE_LIMIT = 8.64e15
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/

function text(v: Value): string {
  if (v === null) return ''
  if (isList(v)) return capped(v.map(text).join(', '))
  if (isDate(v)) return dateText(v)
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(Math.round(v * 1e10) / 1e10)
  return String(v)
}

function dateText(v: DateValue): string {
  const iso = new Date(v.date).toISOString()
  return v.time ? `${iso.slice(0, 16)}Z` : iso.slice(0, 10)
}

const capped = (s: string) => {
  if (s.length > FORMULA_TEXT) throw new FormulaError(`A text in a formula has at most ${FORMULA_TEXT} characters`)
  return s
}

function num(v: Value, what: string): number {
  if (typeof v === 'number') return v
  if (typeof v === 'boolean') return v ? 1 : 0
  if (v === null) return 0
  if (typeof v === 'string' && v.trim() && Number.isFinite(Number(v))) return Number(v)
  throw new FormulaError(`${what} takes a number`)
}

function finite(n: number): number {
  if (!Number.isFinite(n)) throw new FormulaError('The result is not a number')
  return n
}

function truthy(v: Value): boolean {
  if (v === null) return false
  if (typeof v === 'boolean') return v
  if (typeof v === 'number') return v !== 0
  if (typeof v === 'string') return v !== ''
  if (isList(v)) return v.length > 0
  return true
}

function date(v: Value, what: string): DateValue {
  if (isDate(v)) return v
  if (typeof v === 'string' && (ISO_DAY.test(v) || ISO_TIME.test(v))) {
    const day = ISO_DAY.test(v)
    const ms = Date.parse(day ? `${v}T00:00:00Z` : v)
    if (Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === (day ? v : new Date(ms).toISOString().slice(0, 10))) return { date: ms, time: !day }
  }
  throw new FormulaError(`${what} takes a date`)
}

const UNITS = new Map<string, number>([['minutes', 60_000], ['hours', 3_600_000], ['days', DAY], ['weeks', 7 * DAY]])

function validDate(d: DateValue): DateValue {
  if (!Number.isFinite(d.date) || Math.abs(d.date) > DATE_LIMIT) throw new FormulaError('The date is out of range')
  return d
}

function shiftDate(d: DateValue, n: number, unit: string): DateValue {
  const ms = UNITS.get(unit)
  if (ms !== undefined) return validDate({ date: d.date + finite(n) * ms, time: d.time || unit === 'minutes' || unit === 'hours' })
  if (unit === 'months' || unit === 'years') {
    const t = new Date(d.date)
    t.setUTCMonth(t.getUTCMonth() + Math.trunc(finite(n)) * (unit === 'years' ? 12 : 1))
    return validDate({ date: t.getTime(), time: d.time })
  }
  throw new FormulaError('dateAdd() takes "minutes", "hours", "days", "weeks", "months" or "years"')
}

function between(a: DateValue, b: DateValue, unit: string): number {
  const ms = UNITS.get(unit)
  if (ms !== undefined) return Math.trunc((a.date - b.date) / ms)
  if (unit === 'months' || unit === 'years') {
    const x = new Date(a.date)
    const y = new Date(b.date)
    const months = (x.getUTCFullYear() - y.getUTCFullYear()) * 12 + (x.getUTCMonth() - y.getUTCMonth())
    return unit === 'years' ? Math.trunc(months / 12) : months
  }
  throw new FormulaError('dateBetween() takes "minutes", "hours", "days", "weeks", "months" or "years"')
}

function equal(a: Value, b: Value): boolean {
  if (isList(a) || isList(b)) return isList(a) && isList(b) && a.length === b.length && a.every((x, i) => equal(x, b[i]!))
  if (isDate(a) || isDate(b)) return isDate(a) && isDate(b) && a.date === b.date
  if (typeof a === 'number' || typeof b === 'number') {
    if (a === null || b === null) return a === b
    return typeof a === typeof b && a === b
  }
  return a === b
}

function order(a: Value, b: Value): number {
  if (isDate(a) && isDate(b)) return a.date - b.date
  if (typeof a === 'string' && typeof b === 'string') return a.localeCompare(b)
  return num(a, 'A comparison') - num(b, 'A comparison')
}

export function evaluate(node: Node, env: Env): Value {
  if (--env.steps.left < 0) throw new FormulaError('The formula takes too many steps')
  switch (node.k) {
    case 'lit':
      return node.v
    case 'prop':
      return env.get(node.name)
    case 'var': {
      const v = env.vars?.get(node.name)
      if (v === undefined) throw new FormulaError(`Unknown name "${node.name}"`)
      return v
    }
    case 'list':
      return node.items.map((a) => evaluate(a, env))
    case 'let': {
      const vars = new Map(env.vars)
      const inner = { ...env, vars }
      node.names.forEach((n, i) => vars.set(n, evaluate(node.values[i]!, inner)))
      return evaluate(node.body, inner)
    }
    case 'not':
      return !truthy(evaluate(node.a, env))
    case 'neg':
      return finite(-num(evaluate(node.a, env), 'Minus'))
    case 'bin': {
      if (node.op === '&&') return truthy(evaluate(node.a, env)) && truthy(evaluate(node.b, env))
      if (node.op === '||') return truthy(evaluate(node.a, env)) || truthy(evaluate(node.b, env))
      const a = evaluate(node.a, env)
      const b = evaluate(node.b, env)
      if (node.op !== '+') charge(env, (typeof a === 'string' ? a.length : 0) + (typeof b === 'string' ? b.length : 0))
      switch (node.op) {
        case '+':
          if (typeof a === 'string' || typeof b === 'string') {
            const joined = capped(text(a) + text(b))
            charge(env, joined.length)
            return joined
          }
          if (isDate(a) || isDate(b)) throw new FormulaError('Use dateAdd() to move a date')
          return finite(num(a, '+') + num(b, '+'))
        case '-':
          return finite(num(a, '-') - num(b, '-'))
        case '*':
          return finite(num(a, '*') * num(b, '*'))
        case '/': {
          const d = num(b, '/')
          if (d === 0) throw new FormulaError('Division by zero')
          return finite(num(a, '/') / d)
        }
        case '%': {
          const d = num(b, '%')
          if (d === 0) throw new FormulaError('Division by zero')
          return finite(num(a, '%') % d)
        }
        case '==':
          return equal(a, b)
        case '!=':
          return !equal(a, b)
        case '<':
          return order(a, b) < 0
        case '<=':
          return order(a, b) <= 0
        case '>':
          return order(a, b) > 0
        case '>=':
          return order(a, b) >= 0
      }
      throw new FormulaError(`Unknown operator ${node.op}`)
    }
    case 'call':
      return call(node.fn, node.args, env)
  }
}

function spend(env: Env, n: number): void {
  env.steps.left -= n
  if (env.steps.left < 0) throw new FormulaError('The formula takes too many steps')
}

function listed(v: Value[], env: Env): Value[] {
  if (v.length > FORMULA_LIST) throw new FormulaError(`A list has at most ${FORMULA_LIST} items`)
  spend(env, v.length)
  return v
}

function list(v: Value, what: string): Value[] {
  if (isList(v)) return v
  throw new FormulaError(`${what} takes a list`)
}

function key(v: Value): string {
  if (isList(v)) return `l[${v.map(key).join(',')}]`
  if (isDate(v)) return `d${v.date}`
  return `${typeof v}:${String(v)}`
}

const STYLES = new Set(['b', 'u', 'i', 'c', 's'])
const COLORS = new Set(['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'])

function styleName(v: Value, fn: string): string {
  const s = text(v)
  if (STYLES.has(s) || COLORS.has(s) || (s.endsWith('_background') && COLORS.has(s.slice(0, -'_background'.length)))) return s
  throw new FormulaError(`${fn}() takes "b", "u", "i", "c", "s", a colour such as "red" or a background such as "red_background"`)
}

function matching<T>(env: Env, work: (budget: { left: number }) => T): T {
  const budget = { left: Math.min(PATTERN_STEPS, Math.max(env.steps.left, 0) * CHARS_PER_STEP) }
  const before = budget.left
  try {
    return work(budget)
  } catch (err) {
    throw err instanceof PatternError ? new FormulaError(err.message) : err
  } finally {
    charge(env, before - Math.max(budget.left, 0))
  }
}

function callback(fn: string, args: Node[], env: Env): Value {
  const items = list(evaluate(args[0]!, env), `${fn}()`)
  spend(env, items.length)
  const check = (item: Value, i: number) => evaluate(args[1]!, { ...env, vars: new Map(env.vars).set('current', item).set('index', i) })
  const pass = (item: Value, i: number) => truthy(check(item, i))
  switch (fn) {
    case 'map':
      return listed(items.map(check), env)
    case 'filter':
      return items.filter(pass)
    case 'find':
      return items.find(pass) ?? null
    case 'findIndex':
      return items.findIndex(pass)
    case 'some':
      return items.some(pass)
    default:
      return items.every(pass)
  }
}

function call(fn: string, args: Node[], env: Env): Value {
  if (fn === 'if') return truthy(evaluate(args[0]!, env)) ? evaluate(args[1]!, env) : evaluate(args[2]!, env)
  if (CALLBACKS.has(fn)) return callback(fn, args, env)
  if (fn === 'now') return { date: env.now.getTime(), time: true }
  if (fn === 'today') return { date: Date.UTC(env.now.getUTCFullYear(), env.now.getUTCMonth(), env.now.getUTCDate()), time: false }
  const v = args.map((a) => evaluate(a, env))
  switch (fn) {
    case 'concat': {
      if (v.every(isList)) return listed(v.flat(), env)
      let out = ''
      for (const x of v) out = capped(out + text(x))
      charge(env, out.length)
      return out
    }
    case 'length':
      return isList(v[0]!) ? v[0].length : text(v[0]!).length
    case 'lower':
    case 'upper': {
      const t = text(v[0]!)
      charge(env, t.length)
      return capped(fn === 'lower' ? t.toLowerCase() : t.toUpperCase())
    }
    case 'contains': {
      const a = text(v[0]!)
      const b = text(v[1]!)
      charge(env, a.length + b.length)
      return a.toLowerCase().includes(b.toLowerCase())
    }
    case 'round': {
      const places = v.length > 1 ? Math.trunc(finite(num(v[1]!, 'round()'))) : 0
      if (places < 0 || places > 10) throw new FormulaError('round() keeps 0 to 10 decimals')
      const f = 10 ** places
      return finite(Math.round(num(v[0]!, 'round()') * f) / f)
    }
    case 'floor':
      return finite(Math.floor(num(v[0]!, 'floor()')))
    case 'ceil':
      return finite(Math.ceil(num(v[0]!, 'ceil()')))
    case 'abs':
      return finite(Math.abs(num(v[0]!, 'abs()')))
    case 'min':
    case 'max':
    case 'sum': {
      const all = v.flatMap((x) => (isList(x) ? x : [x]))
      spend(env, all.length)
      const ns = all.filter((x) => x !== null).map((x) => num(x, `${fn}()`))
      if (fn === 'sum') return finite(ns.reduce((a, b) => a + b, 0))
      return ns.length ? finite(fn === 'min' ? Math.min(...ns) : Math.max(...ns)) : null
    }
    case 'dateAdd':
      return shiftDate(date(v[0]!, 'dateAdd()'), num(v[1]!, 'dateAdd()'), text(v[2]!))
    case 'dateBetween':
      return between(date(v[0]!, 'dateBetween()'), date(v[1]!, 'dateBetween()'), text(v[2]!))
    case 'format':
      return text(v[0]!)
    case 'empty':
      return v[0] === null || v[0] === '' || v[0] === false || (isList(v[0]!) && v[0].length === 0)
    case 'at': {
      const items = list(v[0]!, 'at()')
      const i = Math.trunc(num(v[1]!, 'at()'))
      return items[i < 0 ? items.length + i : i] ?? null
    }
    case 'first':
      return list(v[0]!, 'first()')[0] ?? null
    case 'last': {
      const items = list(v[0]!, 'last()')
      return items[items.length - 1] ?? null
    }
    case 'slice': {
      const items = list(v[0]!, 'slice()')
      return listed(items.slice(Math.trunc(num(v[1]!, 'slice()')), v.length > 2 ? Math.trunc(num(v[2]!, 'slice()')) : undefined), env)
    }
    case 'sort': {
      const items = list(v[0]!, 'sort()')
      spend(env, Math.ceil(items.length * Math.log2(items.length + 1)))
      return [...items].sort(order)
    }
    case 'reverse':
      return listed([...list(v[0]!, 'reverse()')].reverse(), env)
    case 'join': {
      const out = capped(list(v[0]!, 'join()').map(text).join(text(v[1]!)))
      charge(env, out.length)
      return out
    }
    case 'unique': {
      const seen = new Set<string>()
      return listed(list(v[0]!, 'unique()').filter((x) => !seen.has(key(x)) && !!seen.add(key(x))), env)
    }
    case 'includes': {
      const [within, wanted] = v as [Value, Value]
      if (!isList(within)) {
        const a = text(within)
        charge(env, a.length)
        return a.includes(text(wanted))
      }
      spend(env, within.length)
      return within.some((x) => equal(x, wanted))
    }
    case 'flat':
      return listed(list(v[0]!, 'flat()').flatMap((x) => (isList(x) ? x : [x])), env)
    case 'test':
    case 'match':
    case 'replace':
    case 'replaceAll': {
      const input = capped(text(v[0]!))
      const p = matching(env, () => pattern(text(v[1]!)))
      return matching(env, (budget): Value => {
        if (fn === 'test') return search(p, input, 0, budget) !== null
        const once = fn === 'replace' ? search(p, input, 0, budget) : null
        const found: Found[] = fn === 'replace' ? (once ? [once] : []) : searchAll(p, input, budget, fn === 'match' ? FORMULA_LIST : FORMULA_TEXT + 1)
        if (fn === 'match') return found.map((f) => input.slice(f.start, f.end))
        const replacement = text(v[2]!)
        let out = ''
        let from = 0
        for (const f of found) {
          out = capped(out + input.slice(from, f.start) + expand(replacement, input, f))
          from = f.end
        }
        return capped(out + input.slice(from))
      })
    }
    case 'split': {
      const input = text(v[0]!)
      charge(env, input.length)
      return listed(input.split(text(v[1]!)).slice(0, FORMULA_LIST + 1), env)
    }
    case 'style':
    case 'unstyle':
      for (const s of v.slice(1)) styleName(s, fn)
      return text(v[0]!)
  }
  throw new FormulaError(`Unknown name "${fn}"`)
}

export type Output = string | number | boolean | null

export function output(v: Value): Output {
  if (isList(v)) return text(v)
  if (isDate(v)) return dateText(v)
  if (typeof v === 'string') return capped(v)
  return v
}
