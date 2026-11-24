export const FORMULA_MAX = 1_000
export const FORMULA_TOKENS = 400
export const FORMULA_DEPTH = 30
export const FORMULA_STEPS = 5_000
export const FORMULA_TEXT = 2_000

export type DateValue = { date: number; time: boolean }
export type Value = number | string | boolean | null | DateValue
export type Node =
  | { k: 'lit'; v: Value }
  | { k: 'prop'; name: string }
  | { k: 'not'; a: Node }
  | { k: 'neg'; a: Node }
  | { k: 'bin'; op: string; a: Node; b: Node }
  | { k: 'call'; fn: string; args: Node[] }

export class FormulaError extends Error {}

type Token = { t: 'num'; v: number } | { t: 'str'; v: string } | { t: 'id'; v: string } | { t: 'op'; v: string }

const OPS = ['==', '!=', '<=', '>=', '&&', '||', '+', '-', '*', '/', '%', '<', '>', '(', ')', ',', '!', '=']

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
    if (/[0-9.]/.test(c)) {
      const m = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(i))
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
} as Record<string, [number, number]>))

export function parseFormula(src: string): Node {
  if (typeof src !== 'string' || !src.trim()) throw new FormulaError('The formula is empty')
  if (src.length > FORMULA_MAX) throw new FormulaError(`A formula has at most ${FORMULA_MAX} characters`)
  const tokens = tokenize(src)
  let at = 0
  let depth = 0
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
        return { k: 'neg', a: primary() }
      }
      if (t.t === 'op' && t.v === '!') {
        at++
        return { k: 'not', a: primary() }
      }
      if (t.t === 'id') {
        at++
        if (t.v === 'true' || t.v === 'false') return { k: 'lit', v: t.v === 'true' }
        if (t.v === 'not') return { k: 'not', a: primary() }
        const arity = FUNCTIONS.get(t.v)
        if (!arity) throw new FormulaError(`Unknown name "${t.v}"`)
        expect('(')
        const args: Node[] = []
        if (!isOp(')')) {
          for (;;) {
            args.push(or())
            if (isOp(',')) at++
            else break
          }
        }
        expect(')')
        if (args.length < arity[0] || args.length > arity[1]) throw new FormulaError(`${t.v}() takes ${arity[0] === arity[1] ? arity[0] : `${arity[0]} to ${arity[1]}`} values`)
        if (t.v === 'prop') {
          const name = args[0]
          if (name?.k !== 'lit' || typeof name.v !== 'string') throw new FormulaError('prop() takes the name of a property in quotes')
          return { k: 'prop', name: name.v }
        }
        return { k: 'call', fn: t.v, args }
      }
      throw new FormulaError(`Unexpected "${t.v}"`)
    })
  const mul = binary(primary, ['*', '/', '%'])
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
  return out
}

export type Env = { get: (name: string) => Value; now: Date; steps: { left: number } }

const CHARS_PER_STEP = 64

function charge(env: Env, chars: number): void {
  env.steps.left -= Math.floor(chars / CHARS_PER_STEP)
  if (env.steps.left < 0) throw new FormulaError('The formula takes too many steps')
}

const isDate = (v: Value): v is DateValue => !!v && typeof v === 'object'
const DAY = 86_400_000
const DATE_LIMIT = 8.64e15
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/

function text(v: Value): string {
  if (v === null) return ''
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

function call(fn: string, args: Node[], env: Env): Value {
  if (fn === 'if') return truthy(evaluate(args[0]!, env)) ? evaluate(args[1]!, env) : evaluate(args[2]!, env)
  if (fn === 'now') return { date: env.now.getTime(), time: true }
  if (fn === 'today') return { date: Date.UTC(env.now.getUTCFullYear(), env.now.getUTCMonth(), env.now.getUTCDate()), time: false }
  const v = args.map((a) => evaluate(a, env))
  switch (fn) {
    case 'concat': {
      let out = ''
      for (const x of v) out = capped(out + text(x))
      charge(env, out.length)
      return out
    }
    case 'length':
      return text(v[0]!).length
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
    case 'max': {
      const ns = v.filter((x) => x !== null).map((x) => num(x, `${fn}()`))
      return ns.length ? finite(fn === 'min' ? Math.min(...ns) : Math.max(...ns)) : null
    }
    case 'dateAdd':
      return shiftDate(date(v[0]!, 'dateAdd()'), num(v[1]!, 'dateAdd()'), text(v[2]!))
    case 'dateBetween':
      return between(date(v[0]!, 'dateBetween()'), date(v[1]!, 'dateBetween()'), text(v[2]!))
    case 'format':
      return text(v[0]!)
    case 'empty':
      return v[0] === null || v[0] === '' || v[0] === false
  }
  throw new FormulaError(`Unknown name "${fn}"`)
}

export type Output = string | number | boolean | null

export function output(v: Value): Output {
  if (isDate(v)) return dateText(v)
  if (typeof v === 'string') return capped(v)
  return v
}
