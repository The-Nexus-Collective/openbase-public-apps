export const PATTERN_MAX = 200
export const PATTERN_GROUPS = 9
export const PATTERN_PROGRAM = 2_000
export const PATTERN_REPEAT = 100
export const PATTERN_STEPS = 400_000

export class PatternError extends Error {}

type Test = (c: string) => boolean
type Ast =
  | { k: 'char'; test: Test }
  | { k: 'seq'; items: Ast[] }
  | { k: 'alt'; items: Ast[] }
  | { k: 'group'; n: number | null; a: Ast }
  | { k: 'repeat'; a: Ast; min: number; max: number; lazy: boolean }
  | { k: 'assert'; kind: '^' | '$' | 'b' | 'B' }

type Inst =
  | { op: 'char'; test: Test }
  | { op: 'split'; x: number; y: number }
  | { op: 'jmp'; x: number }
  | { op: 'save'; n: number }
  | { op: 'assert'; kind: '^' | '$' | 'b' | 'B' }
  | { op: 'match' }

export type Pattern = { prog: Inst[]; groups: number }
export type Found = { start: number; end: number; groups: (string | undefined)[] }

const DIGIT: Test = (c) => c >= '0' && c <= '9'
const WORD: Test = (c) => DIGIT(c) || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_'
const SPACE: Test = (c) => /\s/.test(c)
const not = (t: Test): Test => (c) => !t(c)
const CLASSES: Record<string, Test> = { d: DIGIT, D: not(DIGIT), w: WORD, W: not(WORD), s: SPACE, S: not(SPACE) }
const QUANTIFIER = /^\{\d+(,\d*)?\}/
const LITERAL_ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', f: '\f', v: '\v', '0': '\0' }

function parse(src: string): { ast: Ast; groups: number } {
  let at = 0
  let groups = 0
  const fail = (why: string): never => {
    throw new PatternError(why)
  }
  const escaped = (inClass: boolean): Test | string => {
    const c = src[at++]
    if (c === undefined) fail('The pattern ends with \\')
    const e = c as string
    if (CLASSES[e]) return CLASSES[e]
    if (LITERAL_ESCAPES[e] !== undefined) return LITERAL_ESCAPES[e]
    if (/[1-9]/.test(e)) fail('The pattern refers back to a group, which formulas do not support')
    if (!inClass && (e === 'b' || e === 'B')) return e
    if (/[A-Za-z]/.test(e)) fail(`The pattern uses \\${e}, which formulas do not support`)
    return e
  }
  const charClass = (): Test => {
    const negate = src[at] === '^'
    if (negate) at++
    const parts: Test[] = []
    let first = true
    for (;;) {
      const c = src[at]
      if (c === undefined) fail('A [ in the pattern is not closed with ]')
      if (c === ']' && !first) {
        at++
        break
      }
      first = false
      at++
      const lo = c === '\\' ? escaped(true) : (c as string)
      if (typeof lo === 'string' && src[at] === '-' && src[at + 1] !== undefined && src[at + 1] !== ']') {
        at++
        const d = src[at++] as string
        const hi = d === '\\' ? escaped(true) : d
        if (typeof hi !== 'string' || hi < lo) fail('A range in the pattern runs backwards')
        const h = hi as string
        parts.push((x) => x >= lo && x <= h)
        continue
      }
      parts.push(typeof lo === 'string' ? (x) => x === lo : lo)
    }
    const any: Test = (x) => parts.some((p) => p(x))
    return negate ? not(any) : any
  }
  const atom = (): Ast => {
    const c = src[at++] as string
    if (c === '(') {
      let n: number | null = null
      if (src[at] === '?') {
        if (src[at + 1] !== ':') fail('The pattern looks around or names a group, which formulas do not support')
        at += 2
      } else {
        if (++groups > PATTERN_GROUPS) fail(`A pattern has at most ${PATTERN_GROUPS} groups`)
        n = groups
      }
      const a = alt()
      if (src[at] !== ')') fail('A ( in the pattern is not closed with )')
      at++
      return { k: 'group', n, a }
    }
    if (c === '[') return { k: 'char', test: charClass() }
    if (c === '.') return { k: 'char', test: (x) => x !== '\n' }
    if (c === '^' || c === '$') return { k: 'assert', kind: c }
    if (c === '\\') {
      const e = escaped(false)
      if (e === 'b' || e === 'B') return { k: 'assert', kind: e }
      return { k: 'char', test: typeof e === 'string' ? (x) => x === e : e }
    }
    if ('*+?'.includes(c) || (c === '{' && QUANTIFIER.test(src.slice(at - 1)))) fail(`Nothing to repeat before "${c}" in the pattern`)
    if (c === ')') fail('A ) in the pattern has no (')
    return { k: 'char', test: (x) => x === c }
  }
  const number = (): number | null => {
    const m = /^\d+/.exec(src.slice(at))
    if (!m) return null
    at += m[0].length
    return Number(m[0])
  }
  const quantified = (a: Ast): Ast => {
    const c = src[at]
    let min: number
    let max: number
    if (c === '*' || c === '+' || c === '?') {
      at++
      min = c === '+' ? 1 : 0
      max = c === '?' ? 1 : Infinity
    } else if (c === '{' && QUANTIFIER.test(src.slice(at))) {
      at++
      min = number() as number
      max = min
      if (src[at] === ',') {
        at++
        max = number() ?? Infinity
      }
      at++
      if (max < min) fail('A {min,max} in the pattern runs backwards')
      if (min > PATTERN_REPEAT || (max !== Infinity && max > PATTERN_REPEAT)) fail(`A pattern repeats at most ${PATTERN_REPEAT} times`)
    } else return a
    if (a.k === 'assert') fail('An anchor in the pattern cannot repeat')
    const lazy = src[at] === '?'
    if (lazy) at++
    if (src[at] === '*' || src[at] === '+' || src[at] === '?' || (src[at] === '{' && QUANTIFIER.test(src.slice(at)))) fail('The pattern repeats a repeat')
    return { k: 'repeat', a, min, max, lazy }
  }
  const seq = (): Ast => {
    const items: Ast[] = []
    while (at < src.length && src[at] !== '|' && src[at] !== ')') items.push(quantified(atom()))
    return { k: 'seq', items }
  }
  const alt = (): Ast => {
    const items = [seq()]
    while (src[at] === '|') {
      at++
      items.push(seq())
    }
    return items.length === 1 ? items[0]! : { k: 'alt', items }
  }
  const ast = alt()
  if (at < src.length) fail('A ) in the pattern has no (')
  return { ast, groups }
}

function compile(ast: Ast, groups: number): Pattern {
  const prog: Inst[] = []
  const emit = (i: Inst): number => {
    if (prog.length >= PATTERN_PROGRAM) throw new PatternError('The pattern is too long once its repeats are spelled out')
    prog.push(i)
    return prog.length - 1
  }
  const split = (pc: number, next: number, other: number, lazy: boolean) => {
    prog[pc] = { op: 'split', x: lazy ? other : next, y: lazy ? next : other }
  }
  const gen = (a: Ast): void => {
    switch (a.k) {
      case 'char':
        emit({ op: 'char', test: a.test })
        return
      case 'assert':
        emit({ op: 'assert', kind: a.kind })
        return
      case 'seq':
        for (const x of a.items) gen(x)
        return
      case 'group':
        if (a.n !== null) emit({ op: 'save', n: a.n * 2 })
        gen(a.a)
        if (a.n !== null) emit({ op: 'save', n: a.n * 2 + 1 })
        return
      case 'alt': {
        const jumps: number[] = []
        a.items.forEach((item, i) => {
          if (i === a.items.length - 1) return gen(item)
          const s = emit({ op: 'jmp', x: 0 })
          gen(item)
          jumps.push(emit({ op: 'jmp', x: 0 }))
          prog[s] = { op: 'split', x: s + 1, y: prog.length }
        })
        for (const j of jumps) prog[j] = { op: 'jmp', x: prog.length }
        return
      }
      case 'repeat': {
        for (let i = 0; i < a.min; i++) gen(a.a)
        if (a.max === Infinity) {
          const s = emit({ op: 'jmp', x: 0 })
          gen(a.a)
          emit({ op: 'jmp', x: s })
          split(s, s + 1, prog.length, a.lazy)
          return
        }
        const holes: number[] = []
        for (let i = a.min; i < a.max; i++) {
          holes.push(emit({ op: 'jmp', x: 0 }))
          gen(a.a)
        }
        for (const h of holes) split(h, h + 1, prog.length, a.lazy)
      }
    }
  }
  gen(ast)
  emit({ op: 'match' })
  return { prog, groups }
}

export function pattern(src: string): Pattern {
  if (src.length > PATTERN_MAX) throw new PatternError(`A pattern has at most ${PATTERN_MAX} characters`)
  const { ast, groups } = parse(src)
  return compile(ast, groups)
}

type Thread = { pc: number; caps: number[] }

export function search(p: Pattern, input: string, from: number, budget: { left: number }): Found | null {
  const { prog } = p
  const size = (p.groups + 1) * 2
  const mark = new Int32Array(prog.length).fill(-1)
  let generation = 0
  const word = (i: number) => i >= 0 && i < input.length && WORD(input[i]!)
  const add = (list: Thread[], pc: number, caps: number[], pos: number): void => {
    if (--budget.left < 0) throw new PatternError('The pattern takes too many steps')
    if (mark[pc] === generation) return
    mark[pc] = generation
    const inst = prog[pc]!
    switch (inst.op) {
      case 'jmp':
        return add(list, inst.x, caps, pos)
      case 'split':
        add(list, inst.x, caps, pos)
        return add(list, inst.y, caps, pos)
      case 'save': {
        const next = caps.slice()
        next[inst.n] = pos
        return add(list, pc + 1, next, pos)
      }
      case 'assert': {
        const holds = inst.kind === '^' ? pos === 0 : inst.kind === '$' ? pos === input.length : (word(pos - 1) !== word(pos)) === (inst.kind === 'b')
        if (holds) add(list, pc + 1, caps, pos)
        return
      }
      default:
        list.push({ pc, caps })
    }
  }
  let current: Thread[] = []
  let best: number[] | null = null
  for (let pos = from; pos <= input.length; pos++) {
    generation++
    if (!best) {
      const caps = new Array<number>(size).fill(-1)
      caps[0] = pos
      const seeded: Thread[] = []
      for (const t of current) {
        mark[t.pc] = generation
        seeded.push(t)
      }
      add(seeded, 0, caps, pos)
      current = seeded
    }
    if (!current.length && best) break
    const next: Thread[] = []
    generation++
    const c = input[pos]
    for (const t of current) {
      if (--budget.left < 0) throw new PatternError('The pattern takes too many steps')
      const inst = prog[t.pc]!
      if (inst.op === 'match') {
        best = t.caps.slice()
        best[1] = pos
        break
      }
      if (inst.op === 'char' && c !== undefined && inst.test(c)) add(next, t.pc + 1, t.caps, pos + 1)
    }
    current = next
  }
  if (!best) return null
  const groups: (string | undefined)[] = []
  for (let g = 1; g <= p.groups; g++) groups.push(best[g * 2]! >= 0 && best[g * 2 + 1]! >= 0 ? input.slice(best[g * 2], best[g * 2 + 1]) : undefined)
  return { start: best[0]!, end: best[1]!, groups }
}

export function searchAll(p: Pattern, input: string, budget: { left: number }, limit: number): Found[] {
  const out: Found[] = []
  let from = 0
  while (from <= input.length && out.length < limit) {
    const found = search(p, input, from, budget)
    if (!found) break
    out.push(found)
    from = found.end > found.start ? found.end : found.end + 1
  }
  return out
}

export function expand(replacement: string, input: string, found: Found): string {
  return replacement.replace(/\$([$&]|[1-9])/g, (_, k: string) => (k === '$' ? '$' : k === '&' ? input.slice(found.start, found.end) : (found.groups[Number(k) - 1] ?? '')))
}
