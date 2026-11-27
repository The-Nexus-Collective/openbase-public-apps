import { describe, expect, it } from 'vitest'
import { evaluate, FORMULA_LIST, FormulaError, formulaRefs, output, parseFormula, type Value } from '../server/formula'
import { computeRows } from '../server/computed'
import { PATTERN_MAX, PATTERN_REPEAT } from '../server/formula-regex'

const NOW = new Date('2026-11-24T10:30:00Z')
const run = (src: string, props: Record<string, Value> = {}, steps = 5_000) =>
  output(evaluate(parseFormula(src), { get: (n) => (n in props ? props[n]! : (() => { throw new FormulaError(`No property named "${n}"`) })()), now: NOW, steps: { left: steps } }))

describe('formula lists', () => {
  it('builds, reads and joins lists', () => {
    expect(run('[1, 2, 3]')).toBe('1, 2, 3')
    expect(run('length([1, 2, 3]) + at([1, 2, 3], 1) + first([4]) + last([1, 5])')).toBe(14)
    expect(run('join(slice([1, 2, 3], 1, 2), "-")')).toBe('2')
    expect(run('join(concat([1, 2], [3]), "")')).toBe('123')
    expect(run('join(sort([3, 1, 2]), ",") + join(reverse(["a", "b"]), ",")')).toBe('1,2,3b,a')
    expect(run('join(unique([1, 1, 2]), ",") + join(flat([[1, 2], [3]]), ",")')).toBe('1,21,2,3')
    expect(run('includes([1, 2, 3], 4)')).toBe(false)
    expect(run('sum([1, 2, 3], 4, 5)')).toBe(15)
    expect(run('max([1, 9], 3)')).toBe(9)
    expect(run('empty([])')).toBe(true)
  })

  it('runs a callback over each item with current and index', () => {
    expect(run('join(map([1, 2, 3], current + index), ",")')).toBe('1,3,5')
    expect(run('join(filter([1, 2, 3], current > 1), ",")')).toBe('2,3')
    expect(run('find(["a", "b"], current == "b") + findIndex([1, 2], current > 100)')).toBe('b-1')
    expect(run('some([1, 2], current > 1) and every([1, 2], current > 0)')).toBe(true)
  })

  it('reads a multi-select property as a list of its labels', () => {
    const rows = [{ id: 'r', title: 'x', values: { m: ['o1', 'o2'] } as Record<string, unknown> }]
    computeRows({ properties: [
      { id: 'm', name: 'Tags', type: 'multi', slot: 'multi1', options: [{ id: 'o1', label: 'Finance', color: null }, { id: 'o2', label: 'Ops', color: null }] },
      { id: 'f', name: 'F', type: 'formula', slot: '', formula: 'prop("Tags").includes("Finance") and prop("Tags").length() == 2' },
    ] }, rows, new Map(), NOW)
    expect(rows[0]!.values.f).toBe(true)
  })

  it('caps how long a list grows', () => {
    const half = Array.from({ length: FORMULA_LIST / 2 + 1 }, () => '1').join(',')
    expect(() => run('concat(split(prop("T"), ","), split(prop("T"), ","))', { T: half }, 100_000)).toThrow(`at most ${FORMULA_LIST} items`)
  })
})

describe('formula variables and dots', () => {
  it('binds names with let and lets', () => {
    expect(run('let(person, "Alan", "Hello, " + person + "!")')).toBe('Hello, Alan!')
    expect(run('lets(base, 3, height, 8, base * height / 2)')).toBe(12)
    expect(run('lets(a, 2, b, a * 3, b)')).toBe(6)
  })

  it('keeps a name inside its let', () => {
    expect(() => parseFormula('let(x, 1, x) + x')).toThrow('Unknown name "x"')
    expect(() => parseFormula('let(true, 1, 2)')).toThrow('let()')
    expect(() => parseFormula('current + 1')).toThrow('Unknown name "current"')
  })

  it('calls a function on a value with a dot', () => {
    expect(run('" Notion ".upper().contains("NOT")')).toBe(true)
    expect(run('[1, 2, 3].map(current * 2).filter(current > 2).join(",")')).toBe('4,6')
    expect(run('-"ab".length()')).toBe(-2)
    expect(run('prop("Price").round()', { Price: 2.6 })).toBe(3)
    expect(() => parseFormula('1.prop("A")')).toThrow('A dot')
    expect([...formulaRefs(parseFormula('let(x, prop("A"), [x, prop("B")])'))]).toEqual(['A', 'B'])
  })
})

describe('formula styles', () => {
  it('keeps the text of a styled value', () => {
    expect(run('style("Notion", "b", "u", "red", "blue_background")')).toBe('Notion')
    expect(run('unstyle(style("Notion", "b"))')).toBe('Notion')
  })

  it('names a style it does not know', () => {
    expect(() => run('style("Notion", "huge")')).toThrow('style() takes')
  })
})

describe('formula patterns', () => {
  it('tests, matches and replaces as Notion does', () => {
    expect(run('test("Notion", "Not")')).toBe(true)
    expect(run('match("Notion 123 Notion 456", "\\\\d+").join("|")')).toBe('123|456')
    expect(run('replace("Notion Notion", "N", "M")')).toBe('Motion Notion')
    expect(run('replaceAll("Notion 123", "\\\\d", "")')).toBe('Notion ')
    expect(run('replaceAll("2026-11-24", "(\\\\d+)-(\\\\d+)-(\\\\d+)", "$3.$2.$1")')).toBe('24.11.2026')
    expect(run('split("apple,pear,orange", ",").length()')).toBe(3)
  })

  it('reads classes, anchors, alternation and lazy repeats', () => {
    expect(run('test("a1", "^[a-z]\\\\d$") and not test("ab1", "^[a-z]\\\\d$")')).toBe(true)
    expect(run('match("cat dog cow", "\\\\bc(at|ow)\\\\b").join(",")')).toBe('cat,cow')
    expect(run('match("<a><b>", "<.+?>").join(",")')).toBe('<a>,<b>')
    expect(run('match("aaa", "a{2}").join(",")')).toBe('aa')
    expect(run('replaceAll("xfoo foo", "\\\\bfoo", "-")')).toBe('xfoo -')
  })

  it('refuses patterns it cannot run safely', () => {
    expect(() => run('test("a", "(a)\\\\1")')).toThrow('refers back')
    expect(() => run('test("a", "(?=a)")')).toThrow('looks around')
    expect(() => run(`test("a", "${'a'.repeat(PATTERN_MAX + 1)}")`)).toThrow('at most')
    expect(() => run(`test("a", "a{${PATTERN_REPEAT + 1}}")`)).toThrow('at most')
    expect(() => run('test("a", "[a")')).toThrow('not closed')
  })

  it('stays quick on a pattern that backtracks without end elsewhere', () => {
    const input = `${'a'.repeat(1_000)}b`
    expect(run('test(prop("T"), "^(a+)+$")', { T: input }, 1_000_000)).toBe(false)
  })

  it('stops a pattern that runs out of steps', () => {
    expect(() => run('match(prop("T"), "(a|b|c|d)*x")', { T: 'abcd'.repeat(400) }, 50)).toThrow('too many steps')
  })
})
