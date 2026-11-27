import { beforeAll, describe, expect, it } from 'vitest'
import type { DatabaseProperty } from '../openbase.app'
import { parseFormula } from '../server/formula'
import { formulaWords } from '../shared/formula-words'
import { previewFormula } from '../src/pages/formula-preview'
import { as } from './helpers'

const PRICE: DatabaseProperty = { id: 'p1', name: 'Price', type: 'number', slot: 'n1' }
const LAMP = { id: 'r1', title: 'Lamp', values: { p1: 4 } }

describe('the formula editor', () => {
  it('[S450] shows the result of the formula for a row while it is written', () => {
    expect(previewFormula([PRICE], { id: null, name: 'Total' }, 'prop("Price") * 2', LAMP)).toEqual({ value: 8, row: 'Lamp' })
  })

  it('[S451] names the mistake of a formula while it is written', () => {
    expect(previewFormula([PRICE], { id: null, name: 'Total' }, 'prop("Missing") * 2', LAMP)).toEqual({ error: 'No property named "Missing"', problem: { code: 'noProperty', params: { name: 'Missing' } } })
    expect(previewFormula([PRICE], { id: null, name: 'Total' }, 'prop("Price") / 0', LAMP)).toEqual({ error: 'Division by zero', problem: { code: 'divisionByZero', params: {} } })
  })

  it('checks a formula without a row to show it for', () => {
    expect(previewFormula([PRICE], { id: null, name: 'Total' }, 'prop("Price") * 2', null)).toEqual({ row: null })
  })

  it('lists examples that are formulas in every language', () => {
    for (const words of Object.values(formulaWords)) for (const entry of [...Object.values(words.formulaFunctions), ...Object.values(words.formulaBuiltins)]) expect(() => parseFormula(entry.example)).not.toThrow()
  })
})

const writer = as('manager')
const colleague = as('colleague')
let db = ''

beforeAll(async () => {
  const own = (await writer.action<{ own: string }>('enter', {})).own
  db = (await writer.action<{ id: string }>('createDatabase', { parent: own, title: 'Orders' })).id
  await writer.action('addProperty', { database: db, name: 'Price', type: 'number' })
})

describe('Ask AI in the formula editor', () => {
  it('[S452] writes a working formula from what the person describes', async () => {
    await writer.ai.script([{ match: 'FEDIT-DOUBLE', text: '```\nprop("Price") * 2\n```' }])
    expect(await writer.action('formulaWithAi', { database: db, mode: 'write', request: 'FEDIT-DOUBLE the price' })).toEqual({ formula: 'prop("Price") * 2' })
  })

  it('[S453] offers no formula the model got wrong', async () => {
    await writer.ai.script([{ match: 'FEDIT-WRONG', text: 'prop("Cost") * 2' }])
    await expect(writer.action('formulaWithAi', { database: db, mode: 'write', request: 'FEDIT-WRONG the price' })).rejects.toMatchObject({ status: 409, issues: ['ai_unclear'] })
  })

  it('[S454] explains a formula in plain words', async () => {
    await writer.ai.script([{ match: 'FEDIT-EXPLAIN', text: ' Doubles the price. ' }])
    expect(await writer.action('formulaWithAi', { database: db, mode: 'explain', formula: 'prop("Price") * 2 + 0 * length("FEDIT-EXPLAIN")', language: 'en' })).toEqual({ explanation: 'Doubles the price.' })
  })

  it('[S455] is only for someone who may change the database', async () => {
    await expect(colleague.action('formulaWithAi', { database: db, mode: 'write', request: 'double the price' })).rejects.toMatchObject({ status: expect.any(Number) })
  })
})
