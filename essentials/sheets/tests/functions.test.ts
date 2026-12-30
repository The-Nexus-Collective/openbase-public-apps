import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { emptyWorkbook } from '../server/write-xlsx'
import { readSheet, writeCells } from '../server/xlsx'
import { FUNCTIONS, functionNamed } from '../src/canvas/functions'

// The engine keeps its function names to itself, so the list in functions.ts is the app's own.
// Every name goes into a cell here: the engine answers an unknown one with #NAME?, whatever the
// arguments are, so a function the editor offers but no cell can compute fails this.

// The engine asks for its WebAssembly with `fetch`, which in Node refuses the file it is shipped as.
const network = globalThis.fetch
globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
  const url = String(input instanceof Request ? input.url : input)
  if (!url.startsWith('file:')) return network(input, init)
  return new Response(await readFile(fileURLToPath(url)), { headers: { 'content-type': 'application/wasm' } })
}) as typeof fetch

const call = (name: string, required: number) => `=${name}(${Array.from({ length: required }, () => '1').join(',')})`

const DATA = [['b', '2'], ['a', '1'], ['b', '3']]

const column = (...values: string[]) => [0, 1, 2].map((row) => [values[row] ?? '', '', ''])

const SPILLING = [
  { name: 'FILTER', formula: '=FILTER(A1:A3,B1:B3>1)', block: column('b', 'b') },
  { name: 'SORT', formula: '=SORT(A1:A3)', block: column('a', 'b', 'b') },
  { name: 'SORTBY', formula: '=SORTBY(A1:A3,B1:B3)', block: column('a', 'b', 'b') },
  { name: 'TRANSPOSE', formula: '=TRANSPOSE(A1:A3)', block: [['b', 'a', 'b'], ['', '', ''], ['', '', '']] },
  { name: 'UNIQUE', formula: '=UNIQUE(A1:A3)', block: column('b', 'a') },
]

const computed = async (formula: string) => {
  const data = await writeCells(emptyWorkbook(), { rows: DATA })
  const written = await writeCells(data.bytes, { at: 'D1', rows: [[formula]] })
  const read = await readSheet(written.bytes, { range: 'D1:F3' })
  return (read.cells ?? []).map((row) => row.map((c) => c.text))
}

describe('the functions the editor offers', () => {
  it('are all computed by the engine', async () => {
    const formulas = FUNCTIONS.map((f) => [call(f.name, f.args.filter((arg) => !arg.optional).flatMap((arg) => [arg.name, ...(arg.also ?? [])]).length)])
    const written = await writeCells(emptyWorkbook(), { rows: formulas })
    const read = await readSheet(written.bytes, { range: written.range })
    const unknown = (read.cells ?? []).flat().filter((c) => c.text === '#NAME?')
    expect(unknown.map((c) => c.formula)).toEqual([])
  })

  it('never put only part of a spilling result into the cell', async () => {
    const results = await Promise.all(SPILLING.filter((s) => functionNamed(s.name)).map(async (s) => ({ ...s, got: await computed(s.formula) })))
    const silent = results.filter(({ got, block }) => !got[0]?.[0]?.startsWith('#') && JSON.stringify(got) !== JSON.stringify(block))
    expect(silent.map((s) => s.name)).toEqual([])
  })

  it('are listed once each, in the order the list shows them', () => {
    const names = FUNCTIONS.map((f) => f.name)
    expect(names).toEqual([...new Set(names)].sort())
  })
})
