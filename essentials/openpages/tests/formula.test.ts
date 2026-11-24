import { describe, expect, it } from 'vitest'
import { evaluate, FORMULA_DEPTH, FORMULA_MAX, FORMULA_TEXT, FormulaError, output, parseFormula, type Value } from '../server/formula'
import { checkFormula, computeRows, renameInFormula, rollupValue } from '../server/computed'
import type { DatabaseProperty, DatabaseSchema } from '../openbase.app'

const NOW = new Date('2026-11-24T10:30:00Z')
const run = (src: string, props: Record<string, Value> = {}, steps = 5_000) =>
  output(evaluate(parseFormula(src), { get: (n) => (n in props ? props[n]! : (() => { throw new FormulaError(`No property named "${n}"`) })()), now: NOW, steps: { left: steps } }))

describe('formulas', () => {
  it('works out numbers, text, logic and dates', () => {
    expect(run('1 + 2 * 3 - 4 / 2')).toBe(5)
    expect(run('(1 + 2) * 3 % 4')).toBe(1)
    expect(run('-prop("Price") * prop("Count")', { Price: 2.5, Count: 4 })).toBe(-10)
    expect(run('concat("a", 1, true)')).toBe('a1true')
    expect(run('"Total: " + prop("Price")', { Price: 3 })).toBe('Total: 3')
    expect(run('if(prop("Done"), "✓", "open")', { Done: false })).toBe('open')
    expect(run('prop("A") > 2 and not (prop("B") == "x") or false', { A: 3, B: 'y' })).toBe(true)
    expect(run('upper("ab") + lower("CD") + length("héllo")')).toBe('ABcd5')
    expect(run('contains("Launch Tasks", "TASK")')).toBe(true)
    expect(run('round(2.346, 2) + floor(1.9) + ceil(0.1) + abs(-1)')).toBe(5.35)
    expect(run('min(3, prop("Empty"), 1) + max(2, 7)', { Empty: null })).toBe(8)
    expect(run('today()')).toBe('2026-11-24')
    expect(run('dateAdd(prop("Due"), 1, "months")', { Due: '2026-01-31' })).toBe('2026-03-03')
    expect(run('dateBetween(prop("Due"), today(), "days")', { Due: '2026-12-01' })).toBe(7)
    expect(run('format(now())')).toBe('2026-11-24T10:30Z')
    expect(run('empty(prop("X"))', { X: '' })).toBe(true)
  })

  it('names every mistake instead of failing the view', () => {
    expect(() => run('1 / 0')).toThrow('Division by zero')
    expect(() => run('nope(1)')).toThrow('Unknown name')
    expect(() => run('prop("Missing")')).toThrow('No property named')
    expect(() => run('if(1, 2)')).toThrow('if() takes 3 values')
    expect(() => run('"open')).toThrow('not closed')
    expect(() => run('1 +')).toThrow()
    expect(() => run('dateAdd(today(), 1, "fortnights")')).toThrow('dateAdd()')
    expect(() => run('prop(1)')).toThrow('prop() takes the name')
    for (const name of ['constructor()', 'toString()', '__proto__()', 'hasOwnProperty(1)']) expect(() => run(name)).toThrow('Unknown name')
    expect(() => run('dateAdd(today(), 1, "constructor")')).toThrow('dateAdd() takes')
    expect(() => run('dateBetween(today(), today(), "constructor")')).toThrow('dateBetween() takes')
    expect(() => run('dateAdd(today(), 1e20, "days")')).toThrow('out of range')
    expect(() => run('dateAdd(today(), 1e20, "months")')).toThrow('out of range')
    for (const big of ['1e999', '-1e999', 'max(1e999, 1)', 'round(5, 1e999)']) expect(() => run(big)).toThrow('too large')
    expect(() => run('prop("A") * prop("A")', { A: 1e200 })).toThrow('not a number')
    expect(() => run('dateAdd("2024-01-01 junk", 1, "days")')).toThrow('takes a date')
    expect(() => run('dateAdd("2024-02-30", 1, "days")')).toThrow('takes a date')
    expect(run('dateAdd("2024-01-01T10:00:00+02:00", 1, "hours")')).toBe('2024-01-01T09:00Z')
  })

  it('stays bounded on formulas made to be heavy', () => {
    expect(() => parseFormula('1'.repeat(FORMULA_MAX + 1))).toThrow('at most')
    expect(() => parseFormula(`${'('.repeat(FORMULA_DEPTH + 5)}1${')'.repeat(FORMULA_DEPTH + 5)}`)).toThrow('nests at most')
    expect(() => parseFormula(`${'-'.repeat(200)}1`)).toThrow()
    expect(() => parseFormula(Array.from({ length: 300 }, () => '1').join('+'))).toThrow('parts')
    const grow = (n: number): string => (n === 0 ? 'prop("S")' : `concat(${grow(n - 1)}, ${grow(n - 1)})`)
    expect(() => run(grow(4), { S: 'x'.repeat(200) })).toThrow(`at most ${FORMULA_TEXT} characters`)
    expect(() => run(Array.from({ length: 100 }, () => '1').join('+'), {}, 50)).toThrow('too many steps')
    expect(() => run(Array.from({ length: 39 }, () => 'prop("T") < prop("T")').join(' or '), { T: 'ą'.repeat(2_000) }, 1_000)).toThrow('too many steps')
  })

  it('gives every row the same room, wherever it is in the view', () => {
    const src = Array.from({ length: 39 }, () => 'prop("T") < prop("T")').join(' or ')
    const props: DatabaseProperty[] = [{ id: 't', name: 'T', type: 'text', slot: 'text1' }, ...Array.from({ length: 20 }, (_, i) => ({ id: `f${i}`, name: `F${i}`, type: 'formula' as const, slot: '', formula: src }))]
    const rows = Array.from({ length: 2_000 }, (_, i) => ({ id: `r${i}`, title: 'x', values: { t: 'ąź'.repeat(1_000) } as Record<string, unknown> }))
    computeRows({ properties: props }, rows, new Map(), NOW)
    expect(rows.filter((r) => typeof r.values.f19 !== 'boolean')).toEqual([])
  })

  it('marks a rollup whose linked rows were not all read, instead of a smaller number', () => {
    const schema: DatabaseSchema = { properties: [{ id: 'rel', name: 'Costs', type: 'relation', slot: 'relation1', relation: 'db2' }] }
    const sum: DatabaseProperty = { id: 'r1', name: 'Total', type: 'rollup', slot: '', rollup: { relation: 'rel', property: 'amt', aggregate: 'sum' } }
    const linked = { schema: { properties: [{ id: 'amt', name: 'Amount', type: 'number' as const, slot: 'number1' }] }, rows: new Map([['a', { title: 'A', values: { amt: 5 } }]]), unread: new Set(['b']) }
    expect(rollupValue(schema, sum, { id: 'x', title: 'x', values: { rel: ['a'] } }, linked)).toBe(5)
    expect(rollupValue(schema, sum, { id: 'y', title: 'y', values: { rel: ['a', 'b'] } }, linked)).toMatchObject({ error: expect.stringContaining('too many') })
  })

  it('checks references and loops between formulas when a formula is saved', () => {
    const schema: DatabaseSchema = {
      properties: [
        { id: 'p1', name: 'Price', type: 'number', slot: 'number1' },
        { id: 'f1', name: 'Gross', type: 'formula', slot: '', formula: 'prop("Net") * 1.2' },
      ],
    }
    expect(() => checkFormula(schema, { id: 'f2', name: 'Net' }, 'prop("Gross") - 1')).toThrow('refers to itself')
    expect(() => checkFormula(schema, { id: 'f2', name: 'Net' }, 'prop("Net")')).toThrow('refers to itself')
    expect(() => checkFormula(schema, { id: 'f2', name: 'Net' }, 'prop("Cost")')).toThrow('No property named')
    expect(checkFormula(schema, { id: 'f2', name: 'Net' }, 'prop("Price") + prop("Title")')).toBe('prop("Price") + prop("Title")')
    expect(renameInFormula('prop("Price") * prop( "price" ) + prop("Prices")', 'Price', 'Cost "net"')).toBe('prop("Cost \\"net\\"") * prop("Cost \\"net\\"") + prop("Prices")')
    expect(renameInFormula('prop("Price") * 2', 'Price', "Cost $& $' $$")).toBe('prop("Cost $& $\' $$") * 2')
  })

  it('gives each row its own values and keeps an error in its cell', () => {
    const props: DatabaseProperty[] = [
      { id: 'p1', name: 'Price', type: 'number', slot: 'number1' },
      { id: 'p2', name: 'Status', type: 'select', slot: 'select1', options: [{ id: 'o1', label: 'Open', color: null }] },
      { id: 'f1', name: 'Double', type: 'formula', slot: '', formula: 'prop("Price") * 2' },
      { id: 'f2', name: 'Label', type: 'formula', slot: '', formula: 'concat(prop("Title"), " ", prop("Status"), " ", prop("Double"))' },
      { id: 'f3', name: 'Broken', type: 'formula', slot: '', formula: '10 / prop("Price")' },
    ]
    const rows = [
      { id: 'r1', title: 'One', values: { p1: 3, p2: 'o1' } as Record<string, unknown> },
      { id: 'r2', title: 'Two', values: { p1: 0, p2: null } as Record<string, unknown> },
    ]
    computeRows({ properties: props }, rows, new Map(), NOW)
    expect(rows[0]!.values).toMatchObject({ f1: 6, f2: 'One Open 6', f3: 10 / 3 })
    expect(rows[1]!.values).toMatchObject({ f1: 0, f2: 'Two  0', f3: { error: 'Division by zero' } })
  })
})
