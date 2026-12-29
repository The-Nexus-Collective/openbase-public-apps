import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { emptyWorkbook } from '../server/write-xlsx'
import { readSheet, writeCells } from '../server/xlsx'
import { FUNCTIONS } from '../src/canvas/functions'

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

describe('the functions the editor offers', () => {
  it('are all computed by the engine', async () => {
    const formulas = FUNCTIONS.map((f) => [call(f.name, f.args.filter((arg) => !arg.optional).length)])
    const written = await writeCells(emptyWorkbook(), { rows: formulas })
    const read = await readSheet(written.bytes, { range: written.range })
    const unknown = (read.cells ?? []).flat().filter((c) => c.text === '#NAME?')
    expect(unknown.map((c) => c.formula)).toEqual([])
  })

  it('are listed once each, in the order the list shows them', () => {
    const names = FUNCTIONS.map((f) => f.name)
    expect(names).toEqual([...new Set(names)].sort())
  })
})
