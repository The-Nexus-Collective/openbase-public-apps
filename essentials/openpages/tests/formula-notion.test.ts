import { describe, expect, it } from 'vitest'
import type { DatabaseProperty } from '../openbase.app'
import { computeRows, type Linked } from '../server/computed'
import { evaluate, FormulaError, output, parseFormula, type Value } from '../server/formula'
import { formulaProblemIn, formulaProblemText, formulaWords, readFormulaProblem } from '../shared/formula-words'
import { previewFormula } from '../src/pages/formula-preview'

const NOW = new Date('2026-11-27T10:00:00Z')
const run = (src: string, props: Record<string, Value> = {}) =>
  output(evaluate(parseFormula(src), { get: (n) => (n in props ? props[n]! : (() => { throw new FormulaError('noProperty', { name: n }) })()), now: NOW, steps: { left: 5_000 } }))
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

describe('formula mistakes in every language', () => {
  it('[S600] names the mistake of a formula in the person’s language', () => {
    const preview = previewFormula([], { id: null, name: 'Total' }, 'prop("Missing") * 2', null)
    const problem = preview && 'problem' in preview ? preview.problem : null
    expect(problem).toEqual({ code: 'noProperty', params: { name: 'Missing' } })
    expect(formulaProblemText(formulaWords.de, problem!)).toBe('Keine Eigenschaft namens „Missing“')
    expect(formulaProblemText(formulaWords.pl, problem!)).toBe('Brak właściwości o nazwie „Missing”')
    expect(() => run('test("a", "(?=a)")')).toThrow(expect.objectContaining({ code: 'patternLookaround' }))
    expect(() => run('1 / 0')).toThrow('Division by zero')
  })

  it('has every mistake in every language with the same values filled in', () => {
    for (const words of Object.values(formulaWords)) for (const [code, en] of Object.entries(formulaWords.en.formulaErrors)) expect(placeholders(words.formulaErrors[code as keyof typeof words.formulaErrors])).toEqual(placeholders(en))
  })

  it('carries a mistake through an answer and an automation’s last error', () => {
    const err = new FormulaError('noProperty', { name: 'Cost' })
    expect(formulaProblemIn({ issues: ['formula', err.key()] })).toEqual({ code: 'noProperty', params: { name: 'Cost' } })
    expect(formulaProblemText(formulaWords.nb, readFormulaProblem(err.key('Total'))!)).toBe('Total: Ingen egenskap heter «Cost»')
    expect(readFormulaProblem('formula:not json')).toBeNull()
  })

  it('[S600] keeps the code of a mistake in its cell', () => {
    const rows = [{ id: 'r', title: 'x', values: {} as Record<string, unknown> }]
    computeRows({ properties: [{ id: 'f', name: 'F', type: 'formula', slot: '', formula: '1 / 0' }] }, rows, new Map(), NOW)
    expect(rows[0]!.values.f).toEqual({ error: 'Division by zero', code: 'divisionByZero', params: {} })
  })
})

describe('Notion formula functions', () => {
  it('picks the value of the first true condition with ifs', () => {
    expect(run('ifs(prop("S") > 90, "A", prop("S") > 70, "B", "C")', { S: 80 })).toBe('B')
    expect(run('ifs(false, 1, false, 2, 3)')).toBe(3)
    expect(() => parseFormula('ifs(true, 1)')).toThrow(expect.objectContaining({ code: 'takesRange' }))
    expect(() => parseFormula('ifs(true, 1, false, 2)')).toThrow(expect.objectContaining({ code: 'ifsPairs' }))
  })

  it('cuts a text with substring', () => {
    expect(run('substring("Notion", 0, 3)')).toBe('Not')
    expect(run('"Notion".substring(3)')).toBe('ion')
  })

  it('reads a number from a text, a date or true and false with toNumber', () => {
    expect(run('toNumber("2") + toNumber(true)')).toBe(3)
    expect(run('toNumber("12 apples")')).toBe(12)
    expect(run('toNumber("apples")')).toBeNull()
    expect(run('toNumber(today())')).toBe(Date.UTC(2026, 10, 27))
  })
})

const TASKS: Linked = {
  schema: { properties: [
    { id: 'pts', name: 'Points', type: 'number', slot: 'number1' },
    { id: 'st', name: 'Status', type: 'select', slot: 'select1', options: [{ id: 'd', label: 'Done', color: null }, { id: 'o', label: 'Open', color: null }] },
    { id: 'fx', name: 'Double', type: 'formula', slot: '', formula: 'prop("Points") * 2' },
  ] },
  rows: new Map([
    ['t1', { title: 'Write', values: { pts: 3, st: 'd' } }],
    ['t2', { title: 'Review', values: { pts: 5, st: 'o' } }],
  ]),
  unread: new Set(['t9']),
}
const PROJECT: DatabaseProperty[] = [
  { id: 'rel', name: 'Tasks', type: 'relation', slot: 'relation1', relation: 'tasks' },
  { id: 'who', name: 'Owners', type: 'person', slot: 'person1' },
]
const computedFor = (formula: string, values: Record<string, unknown>, linked: Linked | null = TASKS) => {
  const rows = [{ id: 'p', title: 'Launch', values: { ...values } }]
  computeRows({ properties: [...PROJECT, { id: 'f', name: 'F', type: 'formula', slot: '', formula }] }, rows, new Map(linked ? [['rel', linked]] : []), NOW, new Map([['u1', 'Ada'], ['u2', 'Grace']]))
  return rows[0]!.values.f
}

describe('relations and people in formulas', () => {
  it('[S601] reads a property of each related page through current.prop', () => {
    expect(computedFor('prop("Tasks").filter(current.prop("Status") == "Open").map(current.prop("Points")).sum()', { rel: ['t1', 't2'] })).toBe(5)
    expect(computedFor('prop("Tasks").map(current.prop("Title")).join(" / ")', { rel: ['t1', 't2'] })).toBe('Write / Review')
    expect(computedFor('prop("Tasks")', { rel: ['t1', 't2'] })).toBe('Write, Review')
    expect(computedFor('prop("Tasks").first().prop("Points")', { rel: ['t2'] })).toBe(5)
  })

  it('[S601] names what a related page cannot give', () => {
    expect(computedFor('prop("Tasks").map(current.prop("Cost"))', { rel: ['t1'] })).toMatchObject({ code: 'noRelatedProperty', params: { name: 'Cost' } })
    expect(computedFor('prop("Tasks").map(current.prop("Double"))', { rel: ['t1'] })).toMatchObject({ code: 'relatedComputed' })
    expect(computedFor('prop("Tasks").map(current.prop("Points"))', { rel: ['t9'] })).toMatchObject({ code: 'relatedTooMany' })
    expect(computedFor('prop("Tasks").map(current.prop("Points"))', { rel: ['t1'] }, null)).toMatchObject({ code: 'relatedUnread' })
    expect(computedFor('5.prop("Points")', {})).toMatchObject({ code: 'needsPage' })
  })

  it('[S602] reads people as a list of their names', () => {
    expect(computedFor('prop("Owners").join(" & ")', { who: ['u1', 'u2'] })).toBe('Ada & Grace')
    expect(computedFor('prop("Owners").includes("Ada")', { who: ['u1'] })).toBe(true)
  })

  it('[S602] keeps a formula that counted people or related pages working', () => {
    expect(computedFor('prop("Owners") * 10 + prop("Tasks")', { who: ['u1', 'u2'], rel: ['t1'] })).toBe(21)
    expect(computedFor('prop("Tasks") == 2 and prop("Owners") > 0 and prop("Owners").length() == 1', { who: ['u1'], rel: ['t1', 't2'] })).toBe(true)
    expect(computedFor('if(prop("Tasks"), "linked", "none")', { rel: [] })).toBe('none')
  })
})
